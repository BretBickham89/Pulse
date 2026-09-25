import type { SubscriptionFrequency } from "@prisma/client";
import { prisma } from "../db";
import { createOrder } from "./order-service";
import { AppError, InsufficientFundsError } from "../errors";
import { childLogger } from "../observability/logger";

const log = childLogger({ module: "subscriptions" });

export function nextRunAfter(from: Date, frequency: SubscriptionFrequency): Date {
  const d = new Date(from);
  switch (frequency) {
    case "HOURLY":
      d.setUTCHours(d.getUTCHours() + 1);
      break;
    case "DAILY":
      d.setUTCDate(d.getUTCDate() + 1);
      break;
    case "WEEKLY":
      d.setUTCDate(d.getUTCDate() + 7);
      break;
    case "MONTHLY":
      d.setUTCMonth(d.getUTCMonth() + 1);
      break;
  }
  return d;
}

/**
 * Run due subscriptions. Each subscription is claimed by advancing nextRunAt with a
 * compare-and-set, so concurrent workers never double-order. Insufficient funds pauses
 * the subscription rather than retrying forever.
 */
export async function runDueSubscriptions(): Promise<number> {
  const due = await prisma.subscription.findMany({
    where: { status: "ACTIVE", nextRunAt: { lte: new Date() } },
    take: 100,
    orderBy: { nextRunAt: "asc" },
  });

  let ran = 0;
  for (const sub of due) {
    const next = nextRunAfter(
      sub.nextRunAt < new Date() ? new Date() : sub.nextRunAt,
      sub.frequency,
    );
    const claimed = await prisma.subscription.updateMany({
      where: { id: sub.id, nextRunAt: sub.nextRunAt, status: "ACTIVE" },
      data: { nextRunAt: next },
    });
    if (claimed.count === 0) continue;

    try {
      await createOrder(
        { serviceId: sub.serviceId, link: sub.link, quantity: sub.quantity },
        {
          userId: sub.userId,
          source: "SUBSCRIPTION",
          subscriptionId: sub.id,
          idempotencyKey: `sub:${sub.id}:${sub.nextRunAt.toISOString()}`,
          skipVelocity: true,
        },
      );
      const runsCompleted = sub.runsCompleted + 1;
      await prisma.subscription.update({
        where: { id: sub.id },
        data: {
          runsCompleted,
          lastRunAt: new Date(),
          lastError: null,
          status: sub.maxRuns && runsCompleted >= sub.maxRuns ? "COMPLETED" : "ACTIVE",
        },
      });
      ran++;
    } catch (err) {
      const message = err instanceof AppError ? err.message : "Unexpected error";
      await prisma.subscription.update({
        where: { id: sub.id },
        data: {
          lastError: message,
          // Out of funds → pause; the user resumes after topping up.
          ...(err instanceof InsufficientFundsError ? { status: "PAUSED" } : {}),
        },
      });
      log.warn({ subscriptionId: sub.id, err: message }, "subscription run failed");
    }
  }
  return ran;
}
