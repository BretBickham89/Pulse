import type { OrderPart, Provider } from "@prisma/client";
import { prisma } from "../db";
import { buildProvider } from "../providers/factory";
import { instrumented } from "../providers/instrumentation";
import { enqueueParts } from "../queue/queues";
import { childLogger } from "../observability/logger";
import { applyProviderStatus } from "./lifecycle";
import { chunk } from "@/lib/utils";
import type { BatchStatusResult } from "../providers/types";

const log = childLogger({ module: "order-sync" });

const SYNC_BATCH = 500;
const MULTI_STATUS_MAX = 100;
/** Don't re-poll a part more often than this */
const MIN_SYNC_INTERVAL_MS = 60_000;

/**
 * Poll providers for in-flight parts. Oldest-synced first so every part is visited
 * fairly even when there are more parts than one sweep handles. Uses the batched
 * status call (100 ids / request) where the adapter supports it.
 */
export async function syncProcessingParts(): Promise<{ checked: number; changed: number }> {
  const staleBefore = new Date(Date.now() - MIN_SYNC_INTERVAL_MS);
  const parts = await prisma.orderPart.findMany({
    where: {
      status: "PROCESSING",
      externalOrderId: { not: null },
      providerId: { not: null },
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: staleBefore } }],
    },
    include: { provider: true },
    orderBy: [{ lastSyncedAt: { sort: "asc", nulls: "first" } }],
    take: SYNC_BATCH,
  });

  const byProvider = new Map<string, { provider: Provider; parts: OrderPart[] }>();
  for (const p of parts) {
    if (!p.provider) continue;
    const entry = byProvider.get(p.provider.id) ?? { provider: p.provider, parts: [] };
    entry.parts.push(p);
    byProvider.set(p.provider.id, entry);
  }

  let changed = 0;
  await Promise.all(
    [...byProvider.values()].map(async ({ provider, parts: providerParts }) => {
      try {
        changed += await syncProvider(provider, providerParts);
      } catch (err) {
        log.warn(
          { provider: provider.name, err: (err as Error).message },
          "status sync failed for provider",
        );
      }
    }),
  );
  return { checked: parts.length, changed };
}

async function syncProvider(provider: Provider, parts: OrderPart[]): Promise<number> {
  const adapter = buildProvider(provider);
  let changed = 0;

  if (adapter.checkOrderStatuses) {
    for (const batch of chunk(parts, MULTI_STATUS_MAX)) {
      const ids = batch.map((p) => p.externalOrderId!);
      const results: BatchStatusResult = await instrumented(provider.id, "status_batch", () =>
        adapter.checkOrderStatuses!(ids),
      );
      for (const part of batch) {
        const r = results[part.externalOrderId!];
        if (!r || "error" in r) {
          await prisma.orderPart.update({
            where: { id: part.id },
            data: {
              lastSyncedAt: new Date(),
              lastError: r && "error" in r ? r.error.slice(0, 500) : "Missing from status response",
            },
          });
          continue;
        }
        if (await applyProviderStatus(part, r, "poll")) changed++;
        else
          await prisma.orderPart.update({
            where: { id: part.id },
            data: { lastSyncedAt: new Date() },
          });
      }
    }
  } else {
    for (const part of parts) {
      try {
        const r = await instrumented(provider.id, "status", () =>
          adapter.checkOrderStatus(part.externalOrderId!),
        );
        if (await applyProviderStatus(part, r, "poll")) changed++;
        else
          await prisma.orderPart.update({
            where: { id: part.id },
            data: { lastSyncedAt: new Date() },
          });
      } catch (err) {
        await prisma.orderPart.update({
          where: { id: part.id },
          data: { lastSyncedAt: new Date(), lastError: (err as Error).message.slice(0, 500) },
        });
      }
    }
  }
  return changed;
}

/**
 * Move drip-feed parts whose slot has arrived into the queue, and re-enqueue QUEUED
 * parts whose job was lost (e.g. Redis flushed). Safe to run on every worker replica.
 */
export async function dispatchDueParts(): Promise<number> {
  const now = new Date();
  const due = await prisma.orderPart.findMany({
    where: {
      status: "SCHEDULED",
      scheduledAt: { lte: now },
      order: { status: { in: ["PENDING", "PROCESSING"] } },
    },
    select: { id: true },
    take: 1000,
  });
  if (due.length) {
    await prisma.orderPart.updateMany({
      where: { id: { in: due.map((d) => d.id) }, status: "SCHEDULED" },
      data: { status: "QUEUED" },
    });
  }

  // Orphans: QUEUED for >2 minutes without being claimed.
  const orphans = await prisma.orderPart.findMany({
    where: {
      status: "QUEUED",
      placingAt: null,
      updatedAt: { lt: new Date(now.getTime() - 2 * 60_000) },
    },
    select: { id: true },
    take: 1000,
  });

  const ids = [...due.map((d) => d.id), ...orphans.map((o) => o.id)];
  await enqueueParts(ids);
  return ids.length;
}
