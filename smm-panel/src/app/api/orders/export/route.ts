import { prisma } from "@/server/db";
import { getCurrentUser } from "@/server/auth/session";
import { orderFiltersSchema } from "@/server/orders/schemas";
import { orderWhere } from "@/server/orders/queries";
import { toCsv } from "@/lib/csv";

export const dynamic = "force-dynamic";

const MAX_ROWS = 50_000;

/** Export the signed-in user's orders (current filters applied) as CSV. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const params = Object.fromEntries(new URL(req.url).searchParams);
  const filters = orderFiltersSchema.partial().parse(params);
  const orders = await prisma.order.findMany({
    where: orderWhere(filters, user.id),
    include: { service: { select: { name: true, publicId: true } } },
    orderBy: { createdAt: "desc" },
    take: MAX_ROWS,
  });

  const csv = toCsv(
    [
      "Order ID",
      "Date",
      "Service ID",
      "Service",
      "Link",
      "Quantity",
      "Charge (USD)",
      "Refunded (USD)",
      "Start count",
      "Remains",
      "Status",
    ],
    orders.map((o) => [
      o.publicId,
      o.createdAt,
      o.service.publicId,
      o.service.name,
      o.link,
      o.quantity,
      o.charge.toFixed(4),
      o.refundedAmount.toFixed(4),
      o.startCount,
      o.remains,
      o.status,
    ]),
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
