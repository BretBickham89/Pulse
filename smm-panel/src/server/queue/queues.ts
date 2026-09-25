import { Queue, type JobsOptions } from "bullmq";
import { bullConnectionOptions, createRedis } from "../redis";

/**
 * Queue topology
 *
 *  order-placement  one job per OrderPart → pick provider → place → failover.
 *                   Concurrency-limited worker; retried with exponential backoff.
 *  maintenance      repeatable housekeeping jobs (see MAINTENANCE_JOBS). Each job is a
 *                   sweep over DB state, so a lost/duplicated tick is harmless — the
 *                   database, not Redis, is the source of truth.
 */
export const QUEUE_NAMES = {
  orders: "order-placement",
  maintenance: "maintenance",
} as const;

export const MAINTENANCE_JOBS = {
  statusSync: { name: "status-sync", every: 60_000 },
  dispatchDue: { name: "dispatch-due-parts", every: 30_000 },
  healthCheck: { name: "provider-health", every: 5 * 60_000 },
  subscriptions: { name: "subscriptions", every: 60_000 },
  autoRefill: { name: "auto-refill", every: 60 * 60_000 },
  refillSync: { name: "refill-sync", every: 10 * 60_000 },
  paymentReconcile: { name: "payment-reconcile", every: 15 * 60_000 },
  prune: { name: "prune-logs", every: 24 * 60 * 60_000 },
} as const;

export interface PlacePartJob {
  partId: string;
}

export const PLACE_PART_ATTEMPTS = 5;

export const placePartJobOptions: JobsOptions = {
  attempts: PLACE_PART_ATTEMPTS,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 3600 },
};

const globalForQueues = globalThis as unknown as { queues?: Record<string, Queue> };

function getQueue<T>(name: string): Queue<T> {
  globalForQueues.queues ??= {};
  let q = globalForQueues.queues[name];
  if (!q) {
    q = new Queue(name, { connection: createRedis(bullConnectionOptions) });
    globalForQueues.queues[name] = q;
  }
  return q as Queue<T>;
}

export const orderQueue = (): Queue<PlacePartJob> => getQueue<PlacePartJob>(QUEUE_NAMES.orders);
export const maintenanceQueue = (): Queue => getQueue(QUEUE_NAMES.maintenance);

/**
 * Enqueue placement jobs. jobId = partId dedupes while a job is pending; the processor
 * itself is idempotent (guards on part status), so a duplicate is always safe.
 */
export async function enqueueParts(partIds: string[]): Promise<void> {
  if (partIds.length === 0) return;
  await orderQueue().addBulk(
    partIds.map((partId) => ({
      name: "place",
      data: { partId },
      opts: { ...placePartJobOptions, jobId: partId },
    })),
  );
}

/** Jobs waiting to be processed — used for congestion control. */
export async function orderQueueDepth(): Promise<number> {
  const counts = await orderQueue().getJobCounts("waiting", "delayed", "prioritized");
  return (counts.waiting ?? 0) + (counts.delayed ?? 0) + (counts.prioritized ?? 0);
}
