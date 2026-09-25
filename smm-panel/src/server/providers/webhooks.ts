import { z } from "zod";
import { hmacSha256Hex, safeEqual } from "../security/crypto";
import { WebhookVerificationError } from "../errors";
import { normalizeStatus, toIntOrNull, type StatusResponse } from "./types";

/**
 * Inbound provider status callbacks.
 *
 * Signature header:  X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 * Including the timestamp in the MAC and enforcing a tolerance window blocks replays.
 */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export function signProviderPayload(
  secret: string,
  body: string,
  timestamp = Math.floor(Date.now() / 1000),
): string {
  return `t=${timestamp},v1=${hmacSha256Hex(secret, `${timestamp}.${body}`)}`;
}

export function verifyProviderSignature(
  secret: string,
  body: string,
  header: string | null,
  now = Date.now(),
): void {
  if (!header) throw new WebhookVerificationError("Missing signature");
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const [k, ...v] = kv.trim().split("=");
      return [k, v.join("=")];
    }),
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1) throw new WebhookVerificationError("Malformed signature");
  if (Math.abs(now / 1000 - t) > SIGNATURE_TOLERANCE_SECONDS)
    throw new WebhookVerificationError("Signature expired");
  if (!safeEqual(hmacSha256Hex(secret, `${t}.${body}`), parts.v1))
    throw new WebhookVerificationError();
}

const updateSchema = z
  .object({
    order: z.union([z.string(), z.number()]).optional(),
    order_id: z.union([z.string(), z.number()]).optional(),
    status: z.string(),
    remains: z.union([z.string(), z.number()]).optional().nullable(),
    start_count: z.union([z.string(), z.number()]).optional().nullable(),
    charge: z.union([z.string(), z.number()]).optional().nullable(),
  })
  .refine((v) => v.order !== undefined || v.order_id !== undefined, {
    message: "order is required",
  });

export interface ProviderStatusUpdate {
  externalOrderId: string;
  status: StatusResponse;
}

/** Accepts a single update, an array, or `{ orders: [...] }`. */
export function parseProviderUpdates(payload: unknown): ProviderStatusUpdate[] {
  const list = Array.isArray(payload)
    ? payload
    : payload &&
        typeof payload === "object" &&
        Array.isArray((payload as { orders?: unknown }).orders)
      ? (payload as { orders: unknown[] }).orders
      : [payload];
  return list.slice(0, 500).map((item) => {
    const u = updateSchema.parse(item);
    return {
      externalOrderId: String(u.order ?? u.order_id),
      status: {
        status: normalizeStatus(u.status),
        rawStatus: u.status,
        remains: toIntOrNull(u.remains),
        startCount: toIntOrNull(u.start_count),
        charge: u.charge !== undefined && u.charge !== null ? String(u.charge) : null,
      },
    };
  });
}
