import { prisma } from "../db";
import { NotFoundError } from "../errors";
import {
  serializeOrder,
  serializeService,
  type PublicOrder,
  type PublicService,
} from "./serializers";

/** Query helpers shared by /api/v1 and the /api/v2 compatibility layer. */

export async function listPublicServices(): Promise<PublicService[]> {
  const services = await prisma.service.findMany({
    where: { isActive: true, category: { isActive: true } },
    include: { category: { select: { name: true } } },
    orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }, { publicId: "asc" }],
  });
  return services.map(serializeService);
}

export async function getPublicOrder(userId: string, publicId: number): Promise<PublicOrder> {
  const order = await prisma.order.findFirst({
    where: { publicId, userId },
    include: { service: { select: { publicId: true } } },
  });
  if (!order) throw new NotFoundError("Order");
  return serializeOrder(order);
}

export async function findOrderIdByPublicId(userId: string, publicId: number): Promise<string> {
  const order = await prisma.order.findFirst({ where: { publicId, userId }, select: { id: true } });
  if (!order) throw new NotFoundError("Order");
  return order.id;
}
