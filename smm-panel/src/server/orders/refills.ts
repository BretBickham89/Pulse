import type { Refill } from "@prisma/client";
import { prisma } from "../db";
import { buildProvider } from "../providers/factory";
import { instrumented } from "../providers/instrumentation";
import { getSettings } from "../settings/settings";
import { ConflictError, ForbiddenError, NotFoundError, ProviderError } from "../errors";
import { childLogger } from "../observability/logger";
import { addOrderLog } from "./lifecycle";

const log = childLogger({ module: "refills" });

/** Minimum gap between refill requests for the same order */
const REFILL_COOLDOWN_MS = 24 * 3600_000;

export interface RefillEligibility {
  eligible: boolean;
  reason?: string;
}

export function refillEligibility(order: {
  status: string;
  refillExpiresAt: Date | null;
  service: { refillEnabled: boolean };
  refills: { createdAt: Date; status: string }[];
}): RefillEligibility {
  if (!order.service.refillEnabled)
    return { eligible: false, reason: "This service has no refill guarantee" };
  if (order.status !== "COMPLETED" && order.status !== "PARTIAL")
    return { eligible: false, reason: "Order is not completed yet" };
  if (!order.refillExpiresAt || order.refillExpiresAt < new Date())
    return { eligible: false, reason: "Refill period has expired" };
  const recent = order.refills.find(
    (r) =>
      r.status === "PENDING" ||
      r.status === "PROCESSING" ||
      Date.now() - r.createdAt.getTime() < REFILL_COOLDOWN_MS,
  );
  if (recent) return { eligible: false, reason: "A refill was requested in the last 24 hours" };
  return { eligible: true };
}

/**
 * Request a refill from the provider(s) that delivered the order. One Refill row per
 * delivered provider part. Providers verify drop-offs themselves.
 */
export async function requestRefill(
  orderId: string,
  opts: { userId?: string; auto?: boolean },
): Promise<Refill[]> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      service: true,
      refills: { orderBy: { createdAt: "desc" }, take: 5 },
      parts: {
        where: { externalOrderId: { not: null }, status: { in: ["COMPLETED", "PARTIAL"] } },
        include: { provider: true, serviceProvider: true },
      },
    },
  });
  if (!order || (opts.userId && order.userId !== opts.userId)) throw new NotFoundError("Order");

  const eligibility = refillEligibility(order);
  if (!eligibility.eligible) throw new ConflictError(eligibility.reason ?? "Refill not available");

  const refillable = order.parts.filter((p) => p.provider && p.serviceProvider?.refillSupported);
  if (refillable.length === 0)
    throw new ForbiddenError("The provider for this order does not support refills");

  const created: Refill[] = [];
  for (const part of refillable) {
    const provider = part.provider!;
    const adapter = buildProvider(provider);
    if (!adapter.requestRefill) continue;
    try {
      const refillId = await instrumented(provider.id, "refill", () =>
        adapter.requestRefill!(part.externalOrderId!),
      );
      created.push(
        await prisma.refill.create({
          data: {
            orderId,
            providerId: provider.id,
            externalOrderId: part.externalOrderId!,
            externalRefillId: refillId,
            status: "PROCESSING",
            auto: Boolean(opts.auto),
          },
        }),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      created.push(
        await prisma.refill.create({
          data: {
            orderId,
            providerId: provider.id,
            externalOrderId: part.externalOrderId!,
            status:
              err instanceof ProviderError && err.kind === "ambiguous" ? "PENDING" : "REJECTED",
            auto: Boolean(opts.auto),
            error: message.slice(0, 500),
          },
        }),
      );
    }
  }

  await addOrderLog(
    prisma,
    orderId,
    `${opts.auto ? "Automatic refill" : "Refill"} requested (${created.length} provider order(s))`,
    {
      actor: opts.auto ? "SYSTEM" : "USER",
    },
  );
  return created;
}

/** Auto-refill sweep: orders inside their refill window, not refilled within the interval. */
export async function runAutoRefill(): Promise<number> {
  const settings = await getSettings();
  if (!settings.refill.autoRefillEnabled) return 0;

  const cutoff = new Date(Date.now() - settings.refill.autoRefillIntervalHours * 3600_000);
  const orders = await prisma.order.findMany({
    where: {
      status: { in: ["COMPLETED", "PARTIAL"] },
      refillExpiresAt: { gt: new Date() },
      completedAt: { lt: cutoff },
      refills: { none: { createdAt: { gt: cutoff } } },
    },
    select: { id: true },
    take: 200,
  });

  let count = 0;
  for (const o of orders) {
    try {
      const r = await requestRefill(o.id, { auto: true });
      if (r.length) count++;
    } catch (err) {
      log.debug({ orderId: o.id, err: (err as Error).message }, "auto refill skipped");
    }
  }
  return count;
}

/** Poll provider refill status for in-flight refills. */
export async function syncRefills(): Promise<number> {
  const refills = await prisma.refill.findMany({
    where: { status: "PROCESSING", externalRefillId: { not: null } },
    include: { provider: true },
    take: 200,
  });
  let updated = 0;
  for (const r of refills) {
    const adapter = buildProvider(r.provider);
    if (!adapter.checkRefillStatus) continue;
    try {
      const raw = (
        await instrumented(r.providerId, "refill_status", () =>
          adapter.checkRefillStatus!(r.externalRefillId!),
        )
      ).toLowerCase();
      const status = raw.includes("complet")
        ? "COMPLETED"
        : raw.includes("reject") || raw.includes("cancel")
          ? "REJECTED"
          : "PROCESSING";
      if (status !== r.status) {
        await prisma.refill.update({ where: { id: r.id }, data: { status } });
        await addOrderLog(prisma, r.orderId, `Refill ${status.toLowerCase()}`, {
          actor: "PROVIDER",
        });
        updated++;
      }
    } catch (err) {
      log.warn({ refillId: r.id, err: (err as Error).message }, "refill status check failed");
    }
  }
  return updated;
}
