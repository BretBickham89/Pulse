import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import type { OrderFilters } from "./schemas";

/** Build the Prisma filter for order listings (user dashboard, admin, CSV export). */
export function orderWhere(
  filters: Partial<OrderFilters>,
  userId?: string,
): Prisma.OrderWhereInput {
  const where: Prisma.OrderWhereInput = {};
  if (userId) where.userId = userId;
  if (filters.status) where.status = filters.status;
  if (filters.serviceId) where.serviceId = filters.serviceId;
  if (filters.from || filters.to) {
    where.createdAt = {
      ...(filters.from ? { gte: filters.from } : {}),
      ...(filters.to ? { lte: filters.to } : {}),
    };
  }
  if (filters.q) {
    const asNumber = Number(filters.q.replace(/^#/, ""));
    where.OR = [
      { link: { contains: filters.q, mode: "insensitive" } },
      ...(Number.isInteger(asNumber) && asNumber > 0 ? [{ publicId: asNumber }] : []),
    ];
  }
  return where;
}

export async function listOrders(filters: OrderFilters, userId?: string) {
  const where = orderWhere(filters, userId);
  const [items, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: {
        service: { select: { name: true, publicId: true } },
        user: { select: { email: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (filters.page - 1) * filters.pageSize,
      take: filters.pageSize,
    }),
    prisma.order.count({ where }),
  ]);
  return { items, total, pages: Math.max(1, Math.ceil(total / filters.pageSize)) };
}
