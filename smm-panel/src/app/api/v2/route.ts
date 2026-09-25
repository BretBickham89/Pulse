import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/server/auth/api-keys";
import { readBodyText } from "@/server/api/http";
import { listPublicServices, findOrderIdByPublicId } from "@/server/api/public-api";
import { SMM_V2_STATUS } from "@/server/api/serializers";
import { createOrder, cancelOrder } from "@/server/orders/order-service";
import { requestRefill } from "@/server/orders/refills";
import { createOrderSchema } from "@/server/orders/schemas";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { captureException } from "@/server/observability/sentry";

export const dynamic = "force-dynamic";

/**
 * SMM-panel-compatible API ("API v2"). Lets customers who run their own panels add this
 * site as a provider with zero custom code. Mirrors the conventions of the format:
 * form-encoded POST, `key` + `action`, errors as HTTP 200 `{ "error": "..." }`.
 */
const idList = (raw: string | undefined) =>
  (raw ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, 100);

export async function POST(req: Request) {
  try {
    const text = await readBodyText(req, 64 * 1024);
    const params = (req.headers.get("content-type") ?? "").includes("json")
      ? (JSON.parse(text || "{}") as Record<string, string>)
      : Object.fromEntries(new URLSearchParams(text));
    const { user } = await authenticateApiKey(req.headers, params.key);

    switch (params.action) {
      case "balance": {
        const u = await prisma.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { balance: true },
        });
        return NextResponse.json({ balance: u.balance.toFixed(4), currency: "USD" });
      }
      case "services": {
        const services = await listPublicServices();
        return NextResponse.json(
          services.map((s) => ({
            service: s.id,
            name: s.name,
            type: s.type,
            category: s.category,
            rate: s.rate,
            min: String(s.min),
            max: String(s.max),
            refill: s.refill,
            cancel: s.cancel,
            dripfeed: s.dripfeed,
          })),
        );
      }
      case "add": {
        const input = createOrderSchema.parse({
          serviceId: z.coerce.number().int().parse(params.service),
          link: params.link,
          quantity: params.quantity,
          comments: params.comments,
          dripfeed:
            params.runs && params.interval
              ? { runs: params.runs, intervalMinutes: params.interval }
              : undefined,
        });
        const order = await createOrder(input, { userId: user.id, source: "API" });
        return NextResponse.json({ order: order.publicId });
      }
      case "status": {
        const ids = params.orders ? idList(params.orders) : idList(params.order);
        const orders = await prisma.order.findMany({
          where: { userId: user.id, publicId: { in: ids } },
        });
        const byId = new Map(orders.map((o) => [o.publicId, o]));
        const format = (id: number) => {
          const o = byId.get(id);
          if (!o) return { error: "Incorrect order ID" };
          return {
            charge: o.charge.toFixed(4),
            start_count: o.startCount !== null ? String(o.startCount) : "0",
            status: SMM_V2_STATUS[o.status],
            remains: String(o.remains ?? o.quantity),
            currency: "USD",
          };
        };
        if (params.orders)
          return NextResponse.json(Object.fromEntries(ids.map((id) => [String(id), format(id)])));
        return NextResponse.json(ids[0] ? format(ids[0]) : { error: "Incorrect order ID" });
      }
      case "refill": {
        const orderId = await findOrderIdByPublicId(user.id, Number(params.order));
        const refills = await requestRefill(orderId, { userId: user.id });
        return NextResponse.json({ refill: refills[0]?.id ?? null });
      }
      case "cancel": {
        const results = [];
        for (const id of idList(params.orders ?? params.order)) {
          try {
            await cancelOrder(await findOrderIdByPublicId(user.id, id), {
              userId: user.id,
              isAdmin: false,
            });
            results.push({ order: id, cancel: 1 });
          } catch (err) {
            results.push({
              order: id,
              cancel: {
                error: err instanceof AppError && err.expose ? err.message : "Cannot cancel",
              },
            });
          }
        }
        return NextResponse.json(results);
      }
      default:
        return NextResponse.json({ error: "Incorrect request" });
    }
  } catch (err) {
    if (err instanceof z.ZodError)
      return NextResponse.json({ error: err.issues[0]?.message ?? "Incorrect request" });
    if (err instanceof AppError && err.expose) {
      const status = err.status === 401 || err.status === 429 ? err.status : 200;
      return NextResponse.json({ error: err.message }, { status });
    }
    captureException(err, { where: "api-v2" });
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
