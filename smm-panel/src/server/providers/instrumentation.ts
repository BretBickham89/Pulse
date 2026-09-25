import { prisma } from "../db";
import { ProviderError } from "../errors";
import { childLogger } from "../observability/logger";

const log = childLogger({ module: "provider-calls" });

/**
 * Wrap a provider call: records a ProviderLog row (admin → Providers → logs) and keeps
 * the provider's rolling success/failure counters used by routing and health checks.
 */
export async function instrumented<T>(
  providerId: string,
  action: string,
  fn: () => Promise<T>,
): Promise<T> {
  const started = Date.now();
  try {
    const result = await fn();
    const durationMs = Date.now() - started;
    await prisma.$transaction([
      prisma.providerLog.create({ data: { providerId, action, success: true, durationMs } }),
      prisma.provider.update({
        where: { id: providerId },
        data: { successCount: { increment: 1 } },
      }),
    ]);
    return result;
  } catch (err) {
    const durationMs = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    // "rejected" business errors (bad link etc.) are not a provider health problem.
    const healthFailure = !(err instanceof ProviderError) || err.kind !== "rejected";
    await prisma
      .$transaction([
        prisma.providerLog.create({
          data: { providerId, action, success: false, durationMs, message: message.slice(0, 1000) },
        }),
        ...(healthFailure
          ? [
              prisma.provider.update({
                where: { id: providerId },
                data: { failCount: { increment: 1 }, lastError: message.slice(0, 500) },
              }),
            ]
          : []),
      ])
      .catch((logErr: unknown) => log.error({ err: logErr }, "failed to record provider log"));
    throw err;
  }
}
