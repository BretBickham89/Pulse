import { Prisma, type Order, type OrderSource } from "@prisma/client";
import { prisma } from "../db";
import { debit } from "../wallet/ledger";
import { getSettings } from "../settings/settings";
import { enqueueParts, orderQueueDepth } from "../queue/queues";
import { maxProviderQuantity } from "../providers/router";
import {
  enforceRateLimit,
  incrementDailyCounter,
  decrementDailyCounter,
} from "../security/rate-limit";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "../errors";
import { addOrderLog, recomputeOrder, OPEN_ORDER_STATUSES } from "./lifecycle";
import { buildProvider } from "../providers/factory";
import { instrumented } from "../providers/instrumentation";
import { parseComments, planParts } from "./planning";
import type { CreateOrderInput } from "./schemas";
import { validateLink } from "@/lib/link-validators";
import { calculateCharge } from "@/lib/money";
import { childLogger } from "../observability/logger";

const log = childLogger({ module: "order-service" });

export interface CreateOrderContext {
  userId: string;
  source: OrderSource;
  idempotencyKey?: string;
  subscriptionId?: string;
  /** Skip per-minute velocity limit (bulk upload applies its own) */
  skipVelocity?: boolean;
}

/**
 * Validate, charge, persist, and enqueue a customer order.
 *
 * Order of checks is deliberate: cheap/abuse checks (queue congestion, velocity, daily
 * cap) run before any DB work; the balance debit and order insert share one DB
 * transaction so a customer is never charged for an order that doesn't exist.
 */
export async function createOrder(
  input: CreateOrderInput,
  ctx: CreateOrderContext,
): Promise<Order> {
  const settings = await getSettings();

  if (ctx.idempotencyKey) {
    const existing = await prisma.order.findUnique({
      where: { userId_idempotencyKey: { userId: ctx.userId, idempotencyKey: ctx.idempotencyKey } },
    });
    if (existing) return existing;
  }

  // ── Congestion & velocity controls ──
  if ((await orderQueueDepth()) > settings.orders.maxQueueDepth) {
    throw new ServiceUnavailableError(
      "We are experiencing high demand. Please retry in a few minutes.",
    );
  }
  if (!ctx.skipVelocity) {
    await enforceRateLimit(
      `orders:user:${ctx.userId}`,
      settings.orders.maxOrdersPerMinutePerUser,
      60_000,
      "You are placing orders too quickly. Please slow down.",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: ctx.userId },
    select: { isBanned: true, dailyOrderLimit: true },
  });
  if (!user) throw new NotFoundError("User");
  if (user.isBanned) throw new ForbiddenError("Your account is suspended");

  const dailyKey = `orders:${ctx.userId}`;
  const dailyCount = await incrementDailyCounter(dailyKey);
  const dailyLimit = user.dailyOrderLimit ?? settings.orders.dailyOrderLimitPerUser;
  if (dailyCount > dailyLimit) {
    await decrementDailyCounter(dailyKey);
    throw new AppError(`Daily order limit of ${dailyLimit} reached`, {
      status: 429,
      code: "daily_limit",
    });
  }

  try {
    return await createOrderInner(input, ctx, settings.orders);
  } catch (err) {
    await decrementDailyCounter(dailyKey); // failed orders don't count against the cap
    throw err;
  }
}

async function createOrderInner(
  input: CreateOrderInput,
  ctx: CreateOrderContext,
  limits: Awaited<ReturnType<typeof getSettings>>["orders"],
): Promise<Order> {
  const service = await prisma.service.findFirst({
    where:
      typeof input.serviceId === "number" ? { publicId: input.serviceId } : { id: input.serviceId },
  });
  if (!service || !service.isActive) throw new NotFoundError("Service");

  const link = validateLink(input.link, service.platform);
  if (!link.ok) throw new ValidationError(link.error, { field: "link" });

  // Comment services: quantity is derived from the comment list.
  let comments: string | undefined;
  let quantityPerRun = input.quantity ?? 0;
  if (service.type === "CUSTOM_COMMENTS") {
    const list = parseComments(input.comments ?? "");
    if (list.length === 0)
      throw new ValidationError("Enter at least one comment", { field: "comments" });
    comments = list.join("\n");
    quantityPerRun = list.length;
  }

  if (quantityPerRun < service.minQuantity || quantityPerRun > service.maxQuantity) {
    throw new ValidationError(
      `Quantity must be between ${service.minQuantity} and ${service.maxQuantity}`,
      {
        field: "quantity",
      },
    );
  }

  let runs = 1;
  let intervalMinutes = 0;
  if (input.dripfeed) {
    if (!service.dripfeedEnabled)
      throw new ValidationError("Drip-feed is not available for this service");
    if (comments) throw new ValidationError("Drip-feed cannot be combined with custom comments");
    if (input.dripfeed.runs > limits.maxDripfeedRuns) {
      throw new ValidationError(`Drip-feed runs cannot exceed ${limits.maxDripfeedRuns}`);
    }
    if (input.dripfeed.intervalMinutes < limits.minDripfeedIntervalMinutes) {
      throw new ValidationError(
        `Drip-feed interval must be at least ${limits.minDripfeedIntervalMinutes} minutes`,
      );
    }
    runs = input.dripfeed.runs;
    intervalMinutes = input.dripfeed.intervalMinutes;
  }

  const maxPerPart = await maxProviderQuantity(service.id);
  if (maxPerPart <= 0) throw new ServiceUnavailableError("This service is temporarily unavailable");
  if (comments && quantityPerRun > maxPerPart) {
    throw new ValidationError(`Comment orders are limited to ${maxPerPart} comments`);
  }

  const totalQuantity = quantityPerRun * runs;
  const charge = calculateCharge(service.ratePer1000, totalQuantity);
  const now = new Date();
  const plan = planParts({ quantityPerRun, runs, intervalMinutes, maxPerPart, now });

  let order: Order;
  try {
    order = await prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          userId: ctx.userId,
          serviceId: service.id,
          link: link.normalized,
          quantity: totalQuantity,
          charge,
          remains: totalQuantity,
          source: ctx.source,
          comments,
          dripfeed: runs > 1,
          runs: runs > 1 ? runs : null,
          intervalMinutes: runs > 1 ? intervalMinutes : null,
          idempotencyKey: ctx.idempotencyKey,
          subscriptionId: ctx.subscriptionId,
          parts: {
            create: plan.map((p) => ({
              sequence: p.sequence,
              quantity: p.quantity,
              scheduledAt: p.scheduledAt,
              status: p.scheduledAt.getTime() <= now.getTime() ? "QUEUED" : "SCHEDULED",
            })),
          },
        },
      });
      await debit(tx, {
        userId: ctx.userId,
        amount: charge,
        type: "ORDER",
        method: "BALANCE",
        orderId: created.id,
        description: `Order #${created.publicId}: ${totalQuantity.toLocaleString()} × ${service.name}`,
      });
      await addOrderLog(
        tx,
        created.id,
        `Order placed (${plan.length} part${plan.length > 1 ? "s" : ""}), charged $${charge.toFixed(4)}`,
        {
          status: "PENDING",
          actor: ctx.source === "SUBSCRIPTION" ? "SYSTEM" : "USER",
          meta: { source: ctx.source, runs, intervalMinutes },
        },
      );
      return created;
    });
  } catch (err) {
    // Concurrent retry with the same Idempotency-Key: return the order that won.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002" &&
      ctx.idempotencyKey
    ) {
      const existing = await prisma.order.findUnique({
        where: {
          userId_idempotencyKey: { userId: ctx.userId, idempotencyKey: ctx.idempotencyKey },
        },
      });
      if (existing) return existing;
    }
    throw err;
  }

  // Enqueue after commit. If Redis is unavailable the parts stay QUEUED and the
  // dispatch sweeper picks them up — the order is never lost.
  const dueParts = await prisma.orderPart.findMany({
    where: { orderId: order.id, status: "QUEUED" },
    select: { id: true },
  });
  await enqueueParts(dueParts.map((p) => p.id)).catch((err: unknown) =>
    log.error({ err, orderId: order.id }, "enqueue failed; sweeper will retry"),
  );
  log.info(
    { orderId: order.id, userId: ctx.userId, quantity: totalQuantity, parts: plan.length },
    "order created",
  );
  return order;
}

/**
 * Cancel an order: parts not yet sent are cancelled locally; parts already at a provider
 * get a provider cancel request (final state then arrives via status sync).
 */
export async function cancelOrder(
  orderId: string,
  actor: { userId: string; isAdmin: boolean },
): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { service: true, parts: { include: { provider: true, serviceProvider: true } } },
  });
  if (!order || (!actor.isAdmin && order.userId !== actor.userId)) throw new NotFoundError("Order");
  if (!OPEN_ORDER_STATUSES.includes(order.status))
    throw new ConflictError("Only pending or processing orders can be cancelled");
  if (!actor.isAdmin && !order.service.cancelEnabled)
    throw new ForbiddenError("This service does not support cancellation");

  const local = order.parts.filter((p) => p.status === "QUEUED" || p.status === "SCHEDULED");
  for (const p of local) {
    // Conditional on status so a part the worker just claimed isn't clobbered.
    await prisma.orderPart.updateMany({
      where: { id: p.id, status: { in: ["QUEUED", "SCHEDULED"] }, placingAt: null },
      data: { status: "CANCELLED", remains: p.quantity, completedAt: new Date() },
    });
  }

  const remote = order.parts.filter(
    (p) => p.status === "PROCESSING" && p.provider && p.externalOrderId,
  );
  for (const p of remote) {
    if (!p.serviceProvider?.cancelSupported) continue;
    try {
      const adapter = buildProvider(p.provider!);
      await instrumented(p.provider!.id, "cancel", () => adapter.cancelOrder(p.externalOrderId!));
    } catch (err) {
      log.warn({ err, partId: p.id }, "provider cancel failed");
    }
  }

  await addOrderLog(prisma, orderId, `Cancellation requested`, {
    actor: actor.isAdmin ? "ADMIN" : "USER",
  });
  await recomputeOrder(orderId);
}
