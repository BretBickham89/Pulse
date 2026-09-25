import type { LogActor, OrderPart, OrderPartStatus, OrderStatus, Prisma } from "@prisma/client";
import { prisma, type TxClient } from "../db";
import { credit } from "../wallet/ledger";
import { publishOrderUpdate } from "./realtime";
import { childLogger } from "../observability/logger";
import { proportionalRefund, toDecimal } from "@/lib/money";
import type { StatusResponse } from "../providers/types";

const log = childLogger({ module: "order-lifecycle" });

export const TERMINAL_PART_STATUSES: OrderPartStatus[] = [
  "COMPLETED",
  "PARTIAL",
  "CANCELLED",
  "FAILED",
];
export const OPEN_ORDER_STATUSES: OrderStatus[] = ["PENDING", "PROCESSING"];

export async function addOrderLog(
  db: TxClient | typeof prisma,
  orderId: string,
  message: string,
  opts: { status?: OrderStatus; actor?: LogActor; meta?: Prisma.InputJsonValue } = {},
): Promise<void> {
  await db.orderLog.create({
    data: { orderId, message, status: opts.status, actor: opts.actor ?? "SYSTEM", meta: opts.meta },
  });
}

/** Units actually delivered by a part in a terminal state. */
export function deliveredByPart(p: Pick<OrderPart, "status" | "quantity" | "remains">): number {
  switch (p.status) {
    case "COMPLETED":
      return p.quantity;
    case "PARTIAL":
      return Math.max(0, p.quantity - Math.min(p.remains ?? p.quantity, p.quantity));
    default:
      return 0;
  }
}

export interface Aggregate {
  status: OrderStatus;
  delivered: number;
  remains: number;
  terminal: boolean;
}

/** Derive the customer-facing order status from its parts (pure; unit tested). */
export function aggregateParts(
  orderQuantity: number,
  parts: Pick<OrderPart, "status" | "quantity" | "remains">[],
): Aggregate {
  const terminal =
    parts.length > 0 && parts.every((p) => TERMINAL_PART_STATUSES.includes(p.status));
  if (!terminal) {
    const anyPlaced = parts.some((p) => p.status !== "QUEUED" && p.status !== "SCHEDULED");
    const inFlightRemains = parts.reduce(
      (sum, p) =>
        sum +
        (TERMINAL_PART_STATUSES.includes(p.status)
          ? p.quantity - deliveredByPart(p)
          : (p.remains ?? p.quantity)),
      0,
    );
    return {
      status: anyPlaced ? "PROCESSING" : "PENDING",
      delivered: orderQuantity - inFlightRemains,
      remains: inFlightRemains,
      terminal: false,
    };
  }
  const delivered = Math.min(
    orderQuantity,
    parts.reduce((sum, p) => sum + deliveredByPart(p), 0),
  );
  const remains = orderQuantity - delivered;
  const status: OrderStatus =
    remains === 0 ? "COMPLETED" : delivered === 0 ? "CANCELLED" : "PARTIAL";
  return { status, delivered, remains, terminal: true };
}

/**
 * Recompute an order from its parts. When all parts are terminal, the order is finalized
 * exactly once (conditional update on an open status) and undelivered units are refunded
 * in the same DB transaction — so a refund can never be issued twice, even if two
 * workers finish the last parts concurrently.
 */
export async function recomputeOrder(orderId: string): Promise<void> {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        parts: { orderBy: { sequence: "asc" } },
        service: { select: { refillEnabled: true, refillDays: true } },
      },
    });
    if (!order) return null;

    const agg = aggregateParts(order.quantity, order.parts);
    const startCount =
      order.startCount ?? order.parts.find((p) => p.startCount !== null)?.startCount ?? null;

    if (!agg.terminal) {
      if (
        order.status === agg.status &&
        order.remains === agg.remains &&
        order.startCount === startCount
      )
        return null;
      if (!OPEN_ORDER_STATUSES.includes(order.status)) return null; // already finalized (e.g. admin override)
      const updated = await tx.order.update({
        where: { id: orderId },
        data: { status: agg.status, remains: agg.remains, startCount },
      });
      if (order.status !== agg.status) {
        await addOrderLog(tx, orderId, `Order is now ${agg.status.toLowerCase()}`, {
          status: agg.status,
        });
      }
      return updated;
    }

    const now = new Date();
    const claimed = await tx.order.updateMany({
      where: { id: orderId, status: { in: OPEN_ORDER_STATUSES } },
      data: {
        status: agg.status,
        remains: agg.remains,
        startCount,
        completedAt: now,
        refillExpiresAt:
          order.service.refillEnabled && order.service.refillDays && agg.delivered > 0
            ? new Date(now.getTime() + order.service.refillDays * 86_400_000)
            : null,
      },
    });
    if (claimed.count === 0) return null; // someone else finalized it

    const refund = proportionalRefund(order.charge, order.quantity, agg.remains).sub(
      order.refundedAmount,
    );
    if (refund.gt(0)) {
      await credit(tx, {
        userId: order.userId,
        amount: refund,
        type: "REFUND",
        method: "SYSTEM",
        orderId,
        description: `Refund for ${agg.remains} undelivered units on order #${order.publicId}`,
      });
      await tx.order.update({
        where: { id: orderId },
        data: { refundedAmount: { increment: refund } },
      });
    }
    await addOrderLog(
      tx,
      orderId,
      agg.status === "COMPLETED"
        ? "Order completed"
        : `Order ${agg.status.toLowerCase()}: ${agg.delivered}/${order.quantity} delivered` +
            (refund.gt(0) ? `, refunded $${refund.toFixed(4)}` : ""),
      { status: agg.status, meta: { delivered: agg.delivered, refund: refund.toFixed(4) } },
    );
    return tx.order.findUnique({ where: { id: orderId } });
  });

  if (result) {
    await publishOrderUpdate(result.userId, {
      orderId: result.id,
      publicId: result.publicId,
      status: result.status,
      remains: result.remains,
      startCount: result.startCount,
      updatedAt: result.updatedAt.toISOString(),
    });
  }
}

/**
 * Apply a provider status report (polling or webhook) to a part. Returns true when
 * something changed. Terminal parts are never moved back.
 */
export async function applyProviderStatus(
  part: OrderPart,
  s: StatusResponse,
  source: "poll" | "webhook",
): Promise<boolean> {
  if (TERMINAL_PART_STATUSES.includes(part.status)) return false;

  let status: OrderPartStatus = part.status;
  let remains = s.remains ?? part.remains;
  switch (s.status) {
    case "COMPLETED":
      status = "COMPLETED";
      remains = 0;
      break;
    case "PARTIAL":
      status = "PARTIAL";
      remains = Math.min(s.remains ?? part.quantity, part.quantity);
      break;
    case "CANCELLED":
      status = "CANCELLED";
      remains = part.quantity;
      break;
    default:
      status = "PROCESSING";
  }

  const changed =
    status !== part.status ||
    remains !== part.remains ||
    (s.startCount ?? part.startCount) !== part.startCount;
  const terminal = TERMINAL_PART_STATUSES.includes(status);

  await prisma.$transaction(async (tx) => {
    await tx.orderPart.update({
      where: { id: part.id },
      data: {
        status,
        remains,
        startCount: s.startCount ?? part.startCount,
        lastSyncedAt: new Date(),
        completedAt: terminal ? new Date() : undefined,
        // Providers sometimes report their real charge; keep our cost accurate for margins.
        ...(s.charge && terminal ? { cost: toDecimal(s.charge) } : {}),
      },
    });
    if (changed && status !== part.status) {
      await addOrderLog(
        tx,
        part.orderId,
        `Part #${part.sequence + 1}: provider reports "${s.rawStatus}"`,
        {
          actor: "PROVIDER",
          meta: { partId: part.id, remains, startCount: s.startCount, source },
        },
      );
    }
  });

  if (changed) {
    log.debug({ partId: part.id, status, remains }, "part status updated");
    await recomputeOrder(part.orderId);
  }
  return changed;
}
