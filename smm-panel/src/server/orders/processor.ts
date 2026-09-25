import { prisma } from "../db";
import { redis } from "../redis";
import { ProviderError } from "../errors";
import { buildProvider } from "../providers/factory";
import { instrumented } from "../providers/instrumentation";
import { selectProviders, type Candidate } from "../providers/router";
import { acquireSpacing } from "../security/rate-limit";
import { raiseAlert } from "../observability/alerts";
import { childLogger } from "../observability/logger";
import { addOrderLog, recomputeOrder } from "./lifecycle";
import { calculateCharge } from "@/lib/money";
import { sleep } from "@/lib/utils";

const log = childLogger({ module: "order-processor" });

/** Max time we'll hold a worker slot waiting for a provider's velocity window. */
const MAX_SPACING_WAIT_MS = 30_000;
const LOCK_TTL_MS = 5 * 60_000;

export interface PlaceContext {
  /** Attempts already made for this job (BullMQ attemptsMade) */
  attemptsMade: number;
  maxAttempts: number;
}

export type PlaceOutcome = "placed" | "skipped" | "failed" | "review";

/**
 * Place one OrderPart with a provider, failing over across ranked candidates.
 *
 * Safety properties:
 *  - Idempotent: only acts on parts in QUEUED; duplicate jobs are no-ops.
 *  - Exclusive: a Redis lock prevents two workers placing the same part.
 *  - Crash-safe: `placingAt` is written before the provider call. A part found QUEUED
 *    with placingAt set means a worker died mid-call → REVIEW, never a blind re-place.
 *  - Transient errors propagate so BullMQ retries with exponential backoff; on the last
 *    attempt they are treated as a provider failure and we fail over.
 */
export async function placePart(partId: string, ctx: PlaceContext): Promise<PlaceOutcome> {
  const lockKey = `lock:part:${partId}`;
  const locked = await redis().set(lockKey, "1", "PX", LOCK_TTL_MS, "NX");
  if (locked !== "OK") return "skipped";

  try {
    const part = await prisma.orderPart.findUnique({
      where: { id: partId },
      include: { order: { include: { service: true } } },
    });
    if (!part || part.status !== "QUEUED") return "skipped";

    if (part.placingAt && !part.externalOrderId) {
      await markReview(
        part.id,
        part.orderId,
        "Previous placement attempt was interrupted; provider state unknown",
      );
      return "review";
    }

    const candidates = (
      await selectProviders(part.order.serviceId, part.quantity, part.triedProviderIds)
    ).filter((c) => c.maxQuantity >= part.quantity);

    const isLastAttempt = ctx.attemptsMade + 1 >= ctx.maxAttempts;

    for (const candidate of candidates) {
      const outcome = await tryCandidate(
        part.id,
        part.orderId,
        part.quantity,
        part.order.link,
        part.order.comments,
        candidate,
        isLastAttempt,
      );
      if (outcome === "next") continue;
      return outcome;
    }

    await failPart(
      part.id,
      part.orderId,
      candidates.length
        ? "All providers rejected the order"
        : "No available provider for this service",
    );
    return "failed";
  } finally {
    await redis().del(lockKey);
  }
}

async function tryCandidate(
  partId: string,
  orderId: string,
  quantity: number,
  link: string,
  comments: string | null,
  candidate: Candidate,
  isLastAttempt: boolean,
): Promise<PlaceOutcome | "next"> {
  const provider = candidate.provider;

  // Velocity control: minimum spacing between placements at this provider.
  const wait = await acquireSpacing(`provider-place:${provider.id}`, provider.minDelayMs);
  if (wait > MAX_SPACING_WAIT_MS) {
    throw new ProviderError(provider.name, "Provider velocity window busy", { kind: "transient" });
  }
  if (wait > 0) {
    await sleep(wait);
    await acquireSpacing(`provider-place:${provider.id}`, provider.minDelayMs);
  }

  const claimed = await prisma.orderPart.updateMany({
    where: { id: partId, status: "QUEUED", placingAt: null },
    data: {
      placingAt: new Date(),
      providerId: provider.id,
      serviceProviderId: candidate.id,
      attempts: { increment: 1 },
    },
  });
  if (claimed.count === 0) return "skipped";

  try {
    const adapter = buildProvider(provider);
    const result = await instrumented(provider.id, "add", () =>
      adapter.placeOrder({
        externalServiceId: candidate.externalServiceId,
        link,
        quantity,
        comments: comments ?? undefined,
      }),
    );

    const cost = calculateCharge(candidate.costPer1000, quantity);
    await prisma.$transaction(async (tx) => {
      await tx.orderPart.update({
        where: { id: partId },
        data: {
          status: "PROCESSING",
          externalOrderId: result.orderId,
          cost,
          remains: quantity,
          submittedAt: new Date(),
          placingAt: null,
          lastError: null,
        },
      });
      await tx.order.update({ where: { id: orderId }, data: { cost: { increment: cost } } });
      await tx.serviceProvider.update({
        where: { id: candidate.id },
        data: { successCount: { increment: 1 } },
      });
      await addOrderLog(
        tx,
        orderId,
        `Sent to provider (${provider.name}), external id ${result.orderId}`,
        {
          meta: { partId, providerId: provider.id, externalOrderId: result.orderId },
        },
      );
    });
    await recomputeOrder(orderId);
    log.info({ partId, provider: provider.name, externalOrderId: result.orderId }, "part placed");
    return "placed";
  } catch (err) {
    const perr =
      err instanceof ProviderError
        ? err
        : new ProviderError(provider.name, (err as Error)?.message ?? "Unknown error", {
            kind: "ambiguous",
            cause: err,
          });

    if (perr.kind === "ambiguous") {
      await markReview(partId, orderId, perr.message);
      return "review";
    }

    // Request provably did not take effect → release the claim.
    await prisma.orderPart.update({
      where: { id: partId },
      data: { placingAt: null, lastError: perr.message.slice(0, 500) },
    });

    if (perr.kind === "transient" && !isLastAttempt) throw perr; // BullMQ retries with backoff

    await prisma.$transaction([
      prisma.orderPart.update({
        where: { id: partId },
        data: { triedProviderIds: { push: provider.id } },
      }),
      prisma.serviceProvider.update({
        where: { id: candidate.id },
        data: { failureCount: { increment: 1 } },
      }),
    ]);
    await addOrderLog(
      prisma,
      orderId,
      `Provider ${provider.name} failed: ${perr.message}. Trying next provider.`,
      {
        meta: { partId, providerId: provider.id, kind: perr.kind },
      },
    );
    return "next";
  }
}

async function markReview(partId: string, orderId: string, reason: string): Promise<void> {
  await prisma.orderPart.update({
    where: { id: partId },
    data: { status: "REVIEW", lastError: reason.slice(0, 500) },
  });
  await addOrderLog(prisma, orderId, `Placement needs manual review: ${reason}`, {
    meta: { partId },
  });
  await raiseAlert({
    level: "WARNING",
    type: "order_needs_review",
    message: `Order part #${partId.slice(-6)} needs review: ${reason}`,
    dedupeKey: `part-review:${partId}`,
    meta: { partId, orderId },
  });
}

async function failPart(partId: string, orderId: string, reason: string): Promise<void> {
  const { quantity } = await prisma.orderPart.findUniqueOrThrow({
    where: { id: partId },
    select: { quantity: true },
  });
  const part = await prisma.orderPart.update({
    where: { id: partId },
    data: {
      status: "FAILED",
      remains: quantity,
      lastError: reason,
      completedAt: new Date(),
      placingAt: null,
    },
  });
  await addOrderLog(prisma, orderId, `Part #${part.sequence + 1} failed: ${reason}`, {
    meta: { partId },
  });
  const { publicId } = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { publicId: true },
  });
  // One alert per order (not per part) keeps the ops feed readable for split orders.
  await raiseAlert({
    level: "WARNING",
    type: "order_failed",
    message: `Order #${publicId} could not be placed: ${reason}`,
    dedupeKey: `order-failed:${orderId}`,
    meta: { partId, orderId },
  });
  await recomputeOrder(orderId);
}
