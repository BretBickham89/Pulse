import { prisma } from "@/server/db";
import { redis } from "@/server/redis";
import { invalidateSettingsCache } from "@/server/settings/settings";

export const hasDb = Boolean(process.env.TEST_DATABASE_URL);

/** Wipe all tables (FK-safe) and the test Redis DB. */
export async function resetState(): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(
    `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`,
  );
  await redis().flushdb();
  invalidateSettingsCache();
}

export async function makeUser(balance = "0") {
  return prisma.user.create({
    data: { email: `u${Math.random().toString(36).slice(2)}@test.dev`, passwordHash: "x", balance },
  });
}

export async function makeCatalog(opts: { providers?: number; maxQuantity?: number } = {}) {
  const category = await prisma.category.create({
    data: { name: "Test", slug: `t-${Math.random().toString(36).slice(2)}` },
  });
  const providers = [];
  for (let i = 0; i < (opts.providers ?? 1); i++) {
    providers.push(
      await prisma.provider.create({
        data: {
          name: `P${i}-${Math.random().toString(36).slice(2)}`,
          apiUrl: "https://p.test",
          apiKeyEncrypted: "unused",
          health: "HEALTHY",
        },
      }),
    );
  }
  const service = await prisma.service.create({
    data: {
      name: "Views",
      categoryId: category.id,
      platform: "generic",
      ratePer1000: "2.0000",
      minQuantity: 10,
      maxQuantity: 100_000,
      refillEnabled: true,
      refillDays: 30,
      providers: {
        create: providers.map((p, i) => ({
          providerId: p.id,
          externalServiceId: String(i + 1),
          costPer1000: String(1 + i * 0.1), // P0 cheapest
          maxQuantity: opts.maxQuantity ?? 100_000,
        })),
      },
    },
  });
  return { category, providers, service };
}
