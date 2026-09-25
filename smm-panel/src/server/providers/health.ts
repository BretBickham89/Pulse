import type { Provider, ProviderHealth } from "@prisma/client";
import { prisma } from "../db";
import { redis } from "../redis";
import { buildProvider } from "./factory";
import { instrumented } from "./instrumentation";
import { raiseAlert, resolveAlerts } from "../observability/alerts";
import { childLogger } from "../observability/logger";
import { toDecimal } from "@/lib/money";

const log = childLogger({ module: "provider-health" });

/** Consecutive failed health checks before a provider is marked DOWN (removed from routing). */
export const DOWN_AFTER_FAILURES = 3;
const HEALTH_FAIL_KEY = (id: string) => `provider-health-fails:${id}`;

export interface HealthCheckResult {
  providerId: string;
  name: string;
  ok: boolean;
  health: ProviderHealth;
  latencyMs: number;
  balance?: string;
  error?: string;
}

/**
 * Ping a provider via the cheap `balance` action. Updates health, cached balance and
 * raises alerts for outages and low balance. Consecutive failures are tracked in Redis
 * (shared across worker replicas); the cumulative `failCount` is reset on success.
 */
export async function checkProviderHealth(
  provider: Provider,
  consecutiveFailures: number,
): Promise<HealthCheckResult> {
  const started = Date.now();
  const adapter = buildProvider(provider);
  try {
    const { balance, currency } = await instrumented(provider.id, "health_check", () =>
      adapter.getBalance(),
    );
    const latencyMs = Date.now() - started;
    const health: ProviderHealth = latencyMs > provider.timeoutMs * 0.7 ? "DEGRADED" : "HEALTHY";
    await prisma.provider.update({
      where: { id: provider.id },
      data: {
        health,
        balance: toDecimal(balance),
        currency,
        lastCheckedAt: new Date(),
        lastError: null,
        failCount: 0,
      },
    });
    await resolveAlerts(`provider-down:${provider.id}`);

    if (toDecimal(balance).lt(provider.lowBalanceThreshold)) {
      await raiseAlert({
        level: "WARNING",
        type: "provider_low_balance",
        message: `${provider.name} balance is ${balance} ${currency} (threshold ${provider.lowBalanceThreshold.toString()})`,
        dedupeKey: `provider-low-balance:${provider.id}`,
        meta: { providerId: provider.id, balance },
      });
    } else {
      await resolveAlerts(`provider-low-balance:${provider.id}`);
    }
    return { providerId: provider.id, name: provider.name, ok: true, health, latencyMs, balance };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const failures = consecutiveFailures + 1;
    const health: ProviderHealth = failures >= DOWN_AFTER_FAILURES ? "DOWN" : "DEGRADED";
    const error = err instanceof Error ? err.message : String(err);
    await prisma.provider.update({
      where: { id: provider.id },
      data: { health, lastCheckedAt: new Date(), lastError: error.slice(0, 500) },
    });
    if (health === "DOWN") {
      await raiseAlert({
        level: "CRITICAL",
        type: "provider_down",
        message: `${provider.name} failed ${failures} consecutive health checks: ${error}`,
        dedupeKey: `provider-down:${provider.id}`,
        meta: { providerId: provider.id },
      });
    }
    log.warn({ provider: provider.name, failures, error }, "provider health check failed");
    return { providerId: provider.id, name: provider.name, ok: false, health, latencyMs, error };
  }
}

/** Health-check all active providers (run every 5 minutes by the worker). */
export async function runHealthChecks(): Promise<HealthCheckResult[]> {
  const providers = await prisma.provider.findMany({ where: { isActive: true } });
  return Promise.all(
    providers.map(async (p) => {
      const key = HEALTH_FAIL_KEY(p.id);
      const prev = Number((await redis().get(key)) ?? 0);
      const result = await checkProviderHealth(p, prev);
      if (result.ok) await redis().del(key);
      else await redis().set(key, String(prev + 1), "EX", 60 * 60 * 24);
      return result;
    }),
  );
}
