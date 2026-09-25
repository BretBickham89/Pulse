"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Papa from "papaparse";
import { z } from "zod";
import { prisma } from "@/server/db";
import { assertUser } from "@/server/auth/session";
import { createOrder, cancelOrder } from "@/server/orders/order-service";
import { requestRefill } from "@/server/orders/refills";
import { createOrderSchema } from "@/server/orders/schemas";
import { nextRunAfter } from "@/server/orders/subscriptions";
import { getSettings } from "@/server/settings/settings";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { runAction, formToObject } from "@/server/actions/run";
import { AppError, NotFoundError, ValidationError } from "@/server/errors";
import { validateLink } from "@/lib/link-validators";
import type { ActionResult } from "@/lib/action-result";

function orderInputFromForm(form: FormData) {
  const raw = formToObject(form);
  return createOrderSchema.parse({
    serviceId: raw.serviceId,
    link: raw.link,
    quantity: raw.quantity,
    comments: raw.comments,
    dripfeed: raw.dripfeed === "on" ? { runs: raw.runs, intervalMinutes: raw.interval } : undefined,
  });
}

export async function placeOrderAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  let orderId: string | undefined;
  const result = await runAction<undefined>(async () => {
    const user = await assertUser();
    const input = orderInputFromForm(form);
    // Form token makes double-submits (double click, back+resubmit) idempotent.
    const idempotencyKey = z
      .string()
      .uuid()
      .optional()
      .parse(form.get("idempotencyKey") ?? undefined);
    const order = await createOrder(input, { userId: user.id, source: "WEB", idempotencyKey });
    orderId = order.id;
    return { ok: true };
  });
  if (result.ok && orderId) {
    revalidatePath("/dashboard");
    redirect(`/orders/${orderId}?placed=1`);
  }
  return result;
}

export async function cancelOrderAction(orderId: string): Promise<ActionResult> {
  return runAction(async () => {
    const user = await assertUser();
    await cancelOrder(orderId, { userId: user.id, isAdmin: false });
    revalidatePath(`/orders/${orderId}`);
    return { ok: true, message: "Cancellation requested. Undelivered units will be refunded." };
  });
}

export async function refillOrderAction(orderId: string): Promise<ActionResult> {
  return runAction(async () => {
    const user = await assertUser();
    await enforceRateLimit(`refill:${user.id}`, 20, 3600_000);
    const refills = await requestRefill(orderId, { userId: user.id });
    revalidatePath(`/orders/${orderId}`);
    return {
      ok: true,
      message: `Refill requested (${refills.length} provider order${refills.length === 1 ? "" : "s"})`,
    };
  });
}

export interface BulkRowResult {
  row: number;
  ok: boolean;
  message: string;
}

const MAX_BULK_BYTES = 1024 * 1024;

/**
 * Bulk upload: CSV with columns service,link,quantity. Every row is an independent order
 * (one failure doesn't block the others). Velocity is capped per upload instead of per row.
 */
export async function bulkOrderAction(
  _prev: ActionResult<BulkRowResult[]> | null,
  form: FormData,
): Promise<ActionResult<BulkRowResult[]>> {
  return runAction(async () => {
    const user = await assertUser();
    const settings = await getSettings();
    await enforceRateLimit(
      `bulk:${user.id}`,
      5,
      3600_000,
      "Bulk uploads are limited to 5 per hour",
    );

    const file = form.get("file");
    const pasted = String(form.get("rows") ?? "");
    let text = pasted;
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_BULK_BYTES) throw new ValidationError("File must be under 1 MB");
      text = await file.text();
    }
    if (!text.trim()) throw new ValidationError("Upload a CSV file or paste rows");

    const parsed = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true });
    let rows = parsed.data;
    if (rows[0] && /service/i.test(rows[0][0] ?? "")) rows = rows.slice(1); // header row
    if (rows.length > settings.orders.maxBulkRows) {
      throw new ValidationError(`At most ${settings.orders.maxBulkRows} rows per upload`);
    }

    const results: BulkRowResult[] = [];
    for (const [i, cols] of rows.entries()) {
      const [service, link, quantity] = cols.map((c) => c?.trim());
      try {
        const input = createOrderSchema.parse({ serviceId: Number(service), link, quantity });
        const order = await createOrder(input, {
          userId: user.id,
          source: "BULK",
          skipVelocity: true,
        });
        results.push({ row: i + 1, ok: true, message: `Order #${order.publicId} created` });
      } catch (err) {
        const message =
          err instanceof z.ZodError
            ? (err.issues[0]?.message ?? "Invalid row")
            : err instanceof AppError && err.expose
              ? err.message
              : "Failed";
        results.push({ row: i + 1, ok: false, message });
        // Stop early once funds run out — the remaining rows would fail the same way.
        if (err instanceof AppError && err.code === "insufficient_funds") break;
      }
    }
    revalidatePath("/orders");
    const okCount = results.filter((r) => r.ok).length;
    return { ok: true, message: `${okCount} of ${rows.length} orders created`, data: results };
  });
}

// ───────────── Subscriptions ─────────────

const subscriptionSchema = z.object({
  serviceId: z.string().min(1),
  link: z.string().min(1),
  quantity: z.coerce.number().int().positive(),
  frequency: z.enum(["HOURLY", "DAILY", "WEEKLY", "MONTHLY"]),
  maxRuns: z.coerce.number().int().min(1).max(10_000).optional(),
});

export async function createSubscriptionAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const user = await assertUser();
    const data = subscriptionSchema.parse(formToObject(form));
    const service = await prisma.service.findFirst({
      where: { id: data.serviceId, isActive: true },
    });
    if (!service) throw new NotFoundError("Service");
    const link = validateLink(data.link, service.platform);
    if (!link.ok) throw new ValidationError(link.error);
    if (data.quantity < service.minQuantity || data.quantity > service.maxQuantity) {
      throw new ValidationError(
        `Quantity must be between ${service.minQuantity} and ${service.maxQuantity}`,
      );
    }
    const active = await prisma.subscription.count({
      where: { userId: user.id, status: { in: ["ACTIVE", "PAUSED"] } },
    });
    if (active >= 50) throw new ValidationError("You can have at most 50 subscriptions");

    await prisma.subscription.create({
      data: {
        userId: user.id,
        serviceId: service.id,
        link: link.normalized,
        quantity: data.quantity,
        frequency: data.frequency,
        maxRuns: data.maxRuns,
        nextRunAt: new Date(), // first run on the next scheduler tick
      },
    });
    revalidatePath("/subscriptions");
    return {
      ok: true,
      message: "Subscription created — the first order will be placed within a minute.",
    };
  });
}

export async function setSubscriptionStatusAction(
  id: string,
  status: "ACTIVE" | "PAUSED" | "CANCELLED",
): Promise<ActionResult> {
  return runAction(async () => {
    const user = await assertUser();
    const sub = await prisma.subscription.findFirst({ where: { id, userId: user.id } });
    if (!sub || sub.status === "CANCELLED" || sub.status === "COMPLETED")
      throw new NotFoundError("Subscription");
    await prisma.subscription.update({
      where: { id },
      data: {
        status,
        // Resuming schedules the next run from now rather than firing a backlog.
        ...(status === "ACTIVE" && sub.nextRunAt < new Date()
          ? { nextRunAt: nextRunAfter(new Date(), sub.frequency) }
          : {}),
      },
    });
    revalidatePath("/subscriptions");
    return { ok: true };
  });
}
