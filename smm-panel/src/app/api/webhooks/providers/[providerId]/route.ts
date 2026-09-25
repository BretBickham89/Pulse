import { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { errorResponse, readBodyText } from "@/server/api/http";
import { NotFoundError, ForbiddenError, ValidationError } from "@/server/errors";
import { decrypt, sha256 } from "@/server/security/crypto";
import { clientIp, ipAllowed } from "@/server/security/ip";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { beginWebhook, finishWebhook } from "@/server/payments/webhook-log";
import { parseProviderUpdates, verifyProviderSignature } from "@/server/providers/webhooks";
import { applyProviderStatus } from "@/server/orders/lifecycle";

export const dynamic = "force-dynamic";

/**
 * Provider push notifications (order completed / partial / cancelled).
 * Security layers: per-IP throttle → provider IP allow-list → HMAC signature with
 * timestamp → idempotency on the payload hash.
 */
export async function POST(req: Request, { params }: { params: { providerId: string } }) {
  const ip = clientIp(req.headers);
  let logId: string | undefined;
  try {
    await enforceRateLimit(`webhook:provider:${ip}`, 600, 60_000);

    const provider = await prisma.provider.findUnique({ where: { id: params.providerId } });
    if (!provider?.webhookSecretEncrypted || !provider.isActive) throw new NotFoundError("Webhook");
    if (!ipAllowed(ip, provider.webhookIps)) throw new ForbiddenError("IP not allowed");

    const raw = await readBodyText(req, 1024 * 1024);
    verifyProviderSignature(
      decrypt(provider.webhookSecretEncrypted),
      raw,
      req.headers.get("x-signature"),
    );

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new ValidationError("Body must be JSON");
    }

    const log = await beginWebhook({
      source: "PROVIDER",
      eventId: sha256(raw),
      payload,
      ip,
      providerId: provider.id,
    });
    logId = log.id;
    if (log.duplicate) return NextResponse.json({ received: true, duplicate: true });

    const updates = parseProviderUpdates(payload);
    let applied = 0;
    for (const u of updates) {
      const part = await prisma.orderPart.findUnique({
        where: {
          providerId_externalOrderId: {
            providerId: provider.id,
            externalOrderId: u.externalOrderId,
          },
        },
      });
      if (part && (await applyProviderStatus(part, u.status, "webhook"))) applied++;
    }
    await finishWebhook(log.id);
    return NextResponse.json({ received: true, applied });
  } catch (err) {
    if (logId) await finishWebhook(logId, (err as Error).message);
    return errorResponse(err);
  }
}
