/**
 * Seed: admin user, default categories, and (outside production) a mock provider with
 * sample services so the panel is usable immediately after `docker compose up`.
 * Idempotent — safe to run repeatedly.
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/server/auth/password";
import { encrypt } from "../src/server/security/crypto";

const prisma = new PrismaClient();

const CATEGORIES = [
  { name: "Instagram", slug: "instagram", icon: "instagram", platform: "instagram", sortOrder: 1 },
  { name: "TikTok", slug: "tiktok", icon: "music", platform: "tiktok", sortOrder: 2 },
  { name: "YouTube", slug: "youtube", icon: "youtube", platform: "youtube", sortOrder: 3 },
  { name: "X / Twitter", slug: "twitter", icon: "twitter", platform: "twitter", sortOrder: 4 },
  { name: "Twitch", slug: "twitch", icon: "twitch", platform: "twitch", sortOrder: 5 },
  { name: "Spotify", slug: "spotify", icon: "music", platform: "spotify", sortOrder: 6 },
];

async function main() {
  const email = (process.env.SEED_ADMIN_EMAIL ?? "admin@example.com").toLowerCase();
  // No known default password: if none is configured, generate one and print it once.
  const generated = !process.env.SEED_ADMIN_PASSWORD;
  const password = process.env.SEED_ADMIN_PASSWORD || randomBytes(12).toString("base64url");

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    await prisma.user.update({ where: { email }, data: { role: "ADMIN" } });
    console.log(`✓ admin user ${email} (exists, password unchanged)`);
  } else {
    await prisma.user.create({
      data: {
        email,
        name: "Administrator",
        role: "ADMIN",
        passwordHash: await hashPassword(password),
      },
    });
    console.log(
      `✓ admin user ${email}${generated ? ` — generated password: ${password}  (change it after first login)` : ""}`,
    );
  }

  const categories = new Map<string, string>();
  for (const c of CATEGORIES) {
    const row = await prisma.category.upsert({ where: { slug: c.slug }, update: {}, create: c });
    categories.set(c.slug, row.id);
  }
  console.log(`✓ ${CATEGORIES.length} categories`);

  if (process.env.NODE_ENV === "production" && process.env.ENABLE_MOCK_PROVIDER !== "true") return;

  const appUrl = process.env.APP_URL ?? "http://localhost:3000";
  const provider = await prisma.provider.upsert({
    where: { name: "Mock Provider (dev)" },
    update: {},
    create: {
      name: "Mock Provider (dev)",
      apiUrl: process.env.MOCK_PROVIDER_URL ?? `${appUrl}/api/dev/mock-provider`,
      apiKeyEncrypted: encrypt("mock-provider-key"),
      apiType: "SMM",
      rateLimitPerMinute: 600,
    },
  });

  const samples = [
    {
      cat: "instagram",
      name: "Instagram Post Views — Instant",
      platform: "instagram",
      rate: "0.25",
      min: 100,
      max: 1_000_000,
      ext: "1",
      cost: "0.10",
      dripfeed: true,
      cancel: true,
    },
    {
      cat: "instagram",
      name: "Instagram Followers — 30 day refill",
      platform: "instagram",
      rate: "2.40",
      min: 10,
      max: 50_000,
      ext: "2",
      cost: "0.80",
      refill: 30,
      providerMax: 5000,
    },
    {
      cat: "instagram",
      name: "Instagram Custom Comments",
      platform: "instagram",
      rate: "12.00",
      min: 1,
      max: 100,
      ext: "4",
      cost: "5.00",
      comments: true,
    },
    {
      cat: "tiktok",
      name: "TikTok Video Views",
      platform: "tiktok",
      rate: "0.20",
      min: 100,
      max: 1_000_000,
      ext: "1",
      cost: "0.10",
      dripfeed: true,
      cancel: true,
    },
    {
      cat: "tiktok",
      name: "TikTok Likes",
      platform: "tiktok",
      rate: "0.90",
      min: 10,
      max: 20_000,
      ext: "3",
      cost: "0.30",
      cancel: true,
    },
    {
      cat: "youtube",
      name: "YouTube Views — Retention",
      platform: "youtube",
      rate: "1.50",
      min: 100,
      max: 100_000,
      ext: "1",
      cost: "0.10",
      dripfeed: true,
    },
    {
      cat: "twitch",
      name: "Twitch Followers",
      platform: "twitch",
      rate: "1.80",
      min: 10,
      max: 5_000,
      ext: "2",
      cost: "0.80",
    },
  ];

  for (const s of samples) {
    const existing = await prisma.service.findFirst({ where: { name: s.name } });
    if (existing) continue;
    await prisma.service.create({
      data: {
        name: s.name,
        categoryId: categories.get(s.cat)!,
        platform: s.platform,
        type: s.comments ? "CUSTOM_COMMENTS" : "DEFAULT",
        ratePer1000: s.rate,
        minQuantity: s.min,
        maxQuantity: s.max,
        dripfeedEnabled: Boolean(s.dripfeed),
        refillEnabled: Boolean(s.refill),
        refillDays: s.refill ?? null,
        cancelEnabled: Boolean(s.cancel),
        averageTime: "~2 minutes (mock)",
        description: "Demo service fulfilled by the built-in mock provider.",
        providers: {
          create: {
            providerId: provider.id,
            externalServiceId: s.ext,
            costPer1000: s.cost,
            minQuantity: s.min,
            maxQuantity: s.providerMax ?? s.max,
            refillSupported: Boolean(s.refill),
            cancelSupported: Boolean(s.cancel),
          },
        },
      },
    });
  }
  console.log(`✓ mock provider + ${samples.length} sample services`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
