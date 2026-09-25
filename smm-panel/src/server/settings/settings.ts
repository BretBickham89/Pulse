import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";

/**
 * Runtime-editable settings (admin → Settings). Each top-level group is one row in the
 * `Setting` table; missing keys fall back to schema defaults so new settings roll out
 * without migrations. Cached per process for a short TTL.
 */
export const settingsSchema = z.object({
  site: z
    .object({
      name: z.string().min(1).max(60).default("Pulse SMM"),
      supportEmail: z.string().email().default("support@example.com"),
      registrationEnabled: z.boolean().default(true),
      /** Shown as a banner when set */
      announcement: z.string().max(500).default(""),
    })
    .default({}),
  orders: z
    .object({
      dailyOrderLimitPerUser: z.number().int().min(1).default(500),
      maxOrdersPerMinutePerUser: z.number().int().min(1).default(20),
      /** New orders are refused while the placement queue holds more jobs than this */
      maxQueueDepth: z.number().int().min(10).default(5000),
      /** Max parts a single drip-feed may be split into */
      maxDripfeedRuns: z.number().int().min(2).max(1000).default(100),
      minDripfeedIntervalMinutes: z.number().int().min(1).default(5),
      maxBulkRows: z.number().int().min(1).max(5000).default(500),
    })
    .default({}),
  refill: z
    .object({
      autoRefillEnabled: z.boolean().default(true),
      /**
       * Hours between automatic refill requests for orders inside their refill window.
       * Providers verify drops themselves and no-op when nothing has dropped.
       */
      autoRefillIntervalHours: z.number().int().min(1).max(720).default(24),
    })
    .default({}),
  payments: z
    .object({
      minDeposit: z.number().min(1).default(5),
      maxDeposit: z.number().min(1).default(10000),
      stripeEnabled: z.boolean().default(true),
      paypalEnabled: z.boolean().default(true),
      cryptoEnabled: z.boolean().default(true),
      /** e.g. deposit $100+ → +10% */
      bonusTiers: z
        .array(z.object({ minAmount: z.number().min(0), percent: z.number().min(0).max(100) }))
        .default([
          { minAmount: 100, percent: 10 },
          { minAmount: 500, percent: 15 },
        ]),
      pendingExpiryHours: z.number().int().min(1).default(24),
    })
    .default({}),
  api: z
    .object({
      defaultKeyRateLimitPerMin: z.number().int().min(1).default(120),
      ipRequestsPerMinute: z.number().int().min(1).default(300),
      maxKeysPerUser: z.number().int().min(1).default(5),
    })
    .default({}),
});

export type Settings = z.infer<typeof settingsSchema>;
export type SettingsGroup = keyof Settings;
export const SETTINGS_GROUPS = Object.keys(settingsSchema.shape) as SettingsGroup[];

const TTL_MS = 15_000;
let cache: { value: Settings; at: number } | undefined;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const rows = await prisma.setting.findMany({ where: { key: { in: SETTINGS_GROUPS } } });
  const raw: Record<string, unknown> = {};
  for (const row of rows) raw[row.key] = row.value;
  const parsed = settingsSchema.safeParse(raw);
  // A corrupt row must never take the site down; fall back to defaults for that group.
  const value = parsed.success ? parsed.data : settingsSchema.parse({});
  cache = { value, at: Date.now() };
  return value;
}

export async function updateSettingsGroup<K extends SettingsGroup>(
  group: K,
  value: unknown,
): Promise<Settings[K]> {
  const parsed = settingsSchema.shape[group].parse(value) as Settings[K];
  await prisma.setting.upsert({
    where: { key: group },
    create: { key: group, value: parsed as Prisma.InputJsonValue },
    update: { value: parsed as Prisma.InputJsonValue },
  });
  cache = undefined;
  return parsed;
}

export function invalidateSettingsCache(): void {
  cache = undefined;
}
