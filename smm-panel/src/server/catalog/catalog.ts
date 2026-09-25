import { prisma } from "../db";

/** Serializable service shape for client components (Decimals → strings). */
export interface CatalogService {
  id: string;
  publicId: number;
  name: string;
  categoryId: string;
  categoryName: string;
  type: "DEFAULT" | "CUSTOM_COMMENTS";
  platform: string;
  rate: string;
  min: number;
  max: number;
  description: string | null;
  dripfeed: boolean;
  refill: boolean;
  refillDays: number | null;
  cancel: boolean;
  averageTime: string | null;
}

export interface CatalogCategory {
  id: string;
  name: string;
  icon: string | null;
}

export async function getCatalog(): Promise<{
  categories: CatalogCategory[];
  services: CatalogService[];
}> {
  const categories = await prisma.category.findMany({
    where: { isActive: true, services: { some: { isActive: true } } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: {
      services: { where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { publicId: "asc" }] },
    },
  });
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, icon: c.icon })),
    services: categories.flatMap((c) =>
      c.services.map((s) => ({
        id: s.id,
        publicId: s.publicId,
        name: s.name,
        categoryId: c.id,
        categoryName: c.name,
        type: s.type,
        platform: s.platform,
        rate: s.ratePer1000.toFixed(4),
        min: s.minQuantity,
        max: s.maxQuantity,
        description: s.description,
        dripfeed: s.dripfeedEnabled,
        refill: s.refillEnabled,
        refillDays: s.refillDays,
        cancel: s.cancelEnabled,
        averageTime: s.averageTime,
      })),
    ),
  };
}
