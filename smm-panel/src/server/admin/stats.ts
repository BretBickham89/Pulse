import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import type { VolumePoint } from "@/components/admin/volume-chart"; // type-only

const DAY = 86_400_000;

/** Aggregates for the admin overview. All money math stays in Postgres (NUMERIC). */
export async function adminOverview() {
  const since30 = new Date(Date.now() - 30 * DAY);
  const since1 = new Date(Date.now() - DAY);

  const [
    revenue30,
    revenue1,
    deposits30,
    margin30,
    statusCounts,
    users,
    newUsers,
    review,
    openTickets,
  ] = await Promise.all([
    prisma.order.aggregate({
      where: { createdAt: { gte: since30 } },
      _sum: { charge: true, refundedAmount: true },
      _count: true,
    }),
    prisma.order.aggregate({
      where: { createdAt: { gte: since1 } },
      _sum: { charge: true, refundedAmount: true },
      _count: true,
    }),
    prisma.transaction.aggregate({
      where: { type: "DEPOSIT", status: "COMPLETED", createdAt: { gte: since30 } },
      _sum: { amount: true },
    }),
    prisma.order.aggregate({
      where: { completedAt: { gte: since30 }, status: { in: ["COMPLETED", "PARTIAL"] } },
      _sum: { charge: true, refundedAmount: true, cost: true },
    }),
    prisma.order.groupBy({ by: ["status"], _count: true }),
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: since30 } } }),
    prisma.orderPart.count({ where: { status: "REVIEW" } }),
    prisma.ticket.count({ where: { status: { in: ["OPEN", "CUSTOMER_REPLY"] } } }),
  ]);

  const net = (s: { charge: Prisma.Decimal | null; refundedAmount: Prisma.Decimal | null }) =>
    (s.charge ?? new Prisma.Decimal(0)).sub(s.refundedAmount ?? 0);
  const netMargin = net(margin30._sum).sub(margin30._sum.cost ?? 0);

  return {
    revenue30: net(revenue30._sum),
    orders30: revenue30._count,
    revenue24h: net(revenue1._sum),
    orders24h: revenue1._count,
    deposits30: deposits30._sum.amount ?? new Prisma.Decimal(0),
    margin30: netMargin,
    statusCounts: Object.fromEntries(statusCounts.map((s) => [s.status, s._count])) as Record<
      string,
      number
    >,
    users,
    newUsers,
    review,
    openTickets,
  };
}

export async function orderVolume(days = 14): Promise<VolumePoint[]> {
  const rows = await prisma.$queryRaw<
    { day: Date; orders: bigint; revenue: Prisma.Decimal | null }[]
  >`
    SELECT date_trunc('day', "createdAt") AS day, COUNT(*)::bigint AS orders, SUM("charge" - "refundedAmount") AS revenue
    FROM "Order"
    WHERE "createdAt" >= date_trunc('day', NOW()) - make_interval(days => ${days - 1}::int)
    GROUP BY 1 ORDER BY 1`;
  const byDay = new Map(rows.map((r) => [r.day.toISOString().slice(0, 10), r]));
  const out: VolumePoint[] = [];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * DAY).toISOString().slice(0, 10);
    const r = byDay.get(d);
    out.push({
      date: d,
      orders: r ? Number(r.orders) : 0,
      revenue: r?.revenue ? Number(r.revenue) : 0,
    });
  }
  return out;
}
