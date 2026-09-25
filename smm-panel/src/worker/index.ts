/**
 * Background worker process (`npm run worker`). Runs separately from the Next.js web
 * process so placement/polling load never affects page latency, and so it can be scaled
 * horizontally — every job is safe to run on multiple replicas.
 */

import "dotenv/config"; // no-op when env comes from the container
import { Worker, type Job } from "bullmq";
import { bullConnectionOptions, createRedis } from "@/server/redis";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { logger } from "@/server/observability/logger";
import { captureException } from "@/server/observability/sentry";
import {
  MAINTENANCE_JOBS,
  PLACE_PART_ATTEMPTS,
  QUEUE_NAMES,
  maintenanceQueue,
  type PlacePartJob,
} from "@/server/queue/queues";
import { placePart } from "@/server/orders/processor";
import { dispatchDueParts, syncProcessingParts } from "@/server/orders/sync";
import { runAutoRefill, syncRefills } from "@/server/orders/refills";
import { runDueSubscriptions } from "@/server/orders/subscriptions";
import { runHealthChecks } from "@/server/providers/health";
import { reconcilePendingDeposits } from "@/server/payments/deposits";

env(); // fail fast on bad configuration

const ORDER_CONCURRENCY = Number(process.env.WORKER_ORDER_CONCURRENCY ?? 10);

async function pruneLogs(): Promise<Record<string, number>> {
  const day = 86_400_000;
  const [providerLogs, webhooks, alerts] = await Promise.all([
    prisma.providerLog.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - 30 * day) } },
    }),
    prisma.webhookLog.deleteMany({
      where: { processed: true, createdAt: { lt: new Date(Date.now() - 90 * day) } },
    }),
    prisma.alert.deleteMany({ where: { resolvedAt: { lt: new Date(Date.now() - 30 * day) } } }),
  ]);
  return { providerLogs: providerLogs.count, webhooks: webhooks.count, alerts: alerts.count };
}

const maintenanceHandlers: Record<string, () => Promise<unknown>> = {
  [MAINTENANCE_JOBS.statusSync.name]: syncProcessingParts,
  [MAINTENANCE_JOBS.dispatchDue.name]: dispatchDueParts,
  [MAINTENANCE_JOBS.healthCheck.name]: runHealthChecks,
  [MAINTENANCE_JOBS.subscriptions.name]: runDueSubscriptions,
  [MAINTENANCE_JOBS.autoRefill.name]: runAutoRefill,
  [MAINTENANCE_JOBS.refillSync.name]: syncRefills,
  [MAINTENANCE_JOBS.paymentReconcile.name]: reconcilePendingDeposits,
  [MAINTENANCE_JOBS.prune.name]: pruneLogs,
};

async function main(): Promise<void> {
  // Register repeatable jobs (idempotent: same name+interval = same scheduler).
  const mq = maintenanceQueue();
  for (const job of Object.values(MAINTENANCE_JOBS)) {
    await mq.upsertJobScheduler(
      job.name,
      { every: job.every },
      { name: job.name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
    );
  }

  const orderWorker = new Worker<PlacePartJob>(
    QUEUE_NAMES.orders,
    async (job: Job<PlacePartJob>) =>
      placePart(job.data.partId, {
        attemptsMade: job.attemptsMade,
        maxAttempts: job.opts.attempts ?? PLACE_PART_ATTEMPTS,
      }),
    { connection: createRedis(bullConnectionOptions), concurrency: ORDER_CONCURRENCY },
  );

  const maintenanceWorker = new Worker(
    QUEUE_NAMES.maintenance,
    async (job: Job) => {
      const handler = maintenanceHandlers[job.name];
      if (!handler) throw new Error(`Unknown maintenance job ${job.name}`);
      const started = Date.now();
      const result = await handler();
      logger.debug({ job: job.name, ms: Date.now() - started, result }, "maintenance job done");
      return result;
    },
    // Each sweep is a batch over the DB; running them in parallel is fine, but a single
    // job type is naturally serialized by the scheduler.
    { connection: createRedis(bullConnectionOptions), concurrency: 4 },
  );

  for (const w of [orderWorker, maintenanceWorker]) {
    w.on("failed", (job, err) => {
      logger.warn(
        {
          queue: w.name,
          job: job?.name,
          jobId: job?.id,
          attempts: job?.attemptsMade,
          err: err.message,
        },
        "job failed",
      );
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1))
        captureException(err, { queue: w.name, jobId: job.id });
    });
    w.on("error", (err) => captureException(err, { queue: w.name }));
  }

  logger.info({ concurrency: ORDER_CONCURRENCY }, "worker started");

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "worker shutting down (finishing in-flight jobs)");
    await Promise.allSettled([orderWorker.close(), maintenanceWorker.close()]);
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  logger.fatal({ err }, "worker failed to start");
  process.exit(1);
});
