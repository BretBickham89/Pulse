import type { AlertLevel, Prisma } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { logger } from "./logger";
import { captureException } from "./sentry";

export interface AlertInput {
  level: AlertLevel;
  type: string;
  message: string;
  /** While an unresolved alert with this key exists, repeats are suppressed */
  dedupeKey?: string;
  meta?: Record<string, unknown>;
}

/**
 * Raise an operational alert: persisted for the admin dashboard, logged, and pushed
 * to ALERT_WEBHOOK_URL (Slack/Discord-compatible `{ text }` payload) when configured.
 */
export async function raiseAlert(input: AlertInput): Promise<void> {
  try {
    if (input.dedupeKey) {
      const existing = await prisma.alert.findFirst({
        where: { dedupeKey: input.dedupeKey, resolvedAt: null },
        select: { id: true },
      });
      if (existing) return;
    }
    await prisma.alert.create({
      data: {
        level: input.level,
        type: input.type,
        message: input.message,
        dedupeKey: input.dedupeKey,
        meta: (input.meta ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });

    const log = input.level === "CRITICAL" ? logger.error.bind(logger) : logger.warn.bind(logger);
    log({ alert: input.type, ...input.meta }, input.message);

    const url = env().ALERT_WEBHOOK_URL;
    if (url) {
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: `[${input.level}] ${input.type}: ${input.message}` }),
        signal: AbortSignal.timeout(5000),
      }).catch((err: unknown) => logger.warn({ err }, "alert webhook delivery failed"));
    }
  } catch (err) {
    // Alerting must never break the calling code path.
    captureException(err, { where: "raiseAlert" });
    logger.error({ err }, "failed to raise alert");
  }
}

export async function resolveAlerts(dedupeKey: string): Promise<void> {
  await prisma.alert.updateMany({
    where: { dedupeKey, resolvedAt: null },
    data: { resolvedAt: new Date() },
  });
}
