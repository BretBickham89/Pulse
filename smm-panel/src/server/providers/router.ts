import type { Provider, ServiceProvider } from "@prisma/client";
import { prisma } from "../db";
import { toDecimal } from "@/lib/money";

export type Candidate = ServiceProvider & { provider: Provider };

/**
 * Score a mapping for provider selection. Lower is better.
 *
 *   score = cost × (1 + 2 × failureRate) × healthPenalty  (+ priority as tie-breaker)
 *
 * A provider 10% cheaper but failing 20% of orders loses to a reliable one, because a
 * failed placement costs latency, a failover, and customer trust.
 */
export function scoreCandidate(c: Candidate): number {
  const cost = toDecimal(c.costPer1000).toNumber();
  const total = c.successCount + c.failureCount;
  // Laplace smoothing so new mappings aren't judged on 1–2 samples.
  const failureRate = (c.failureCount + 1) / (total + 10);
  const healthPenalty =
    c.provider.health === "DEGRADED" ? 1.5 : c.provider.health === "UNKNOWN" ? 1.1 : 1;
  return cost * (1 + 2 * failureRate) * healthPenalty;
}

export function rankCandidates(candidates: Candidate[]): Candidate[] {
  return [...candidates].sort((a, b) => {
    const diff = scoreCandidate(a) - scoreCandidate(b);
    if (Math.abs(diff) > 1e-9) return diff;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.provider.priority - b.provider.priority;
  });
}

/**
 * Ordered provider candidates able to fulfil `quantity` units of a service, excluding
 * providers that are inactive, DOWN, or already failed for this part (failover chain).
 */
export async function selectProviders(
  serviceId: string,
  quantity: number,
  excludeProviderIds: string[] = [],
): Promise<Candidate[]> {
  const mappings = await prisma.serviceProvider.findMany({
    where: {
      serviceId,
      isActive: true,
      minQuantity: { lte: quantity },
      providerId: { notIn: excludeProviderIds },
      provider: { isActive: true, health: { not: "DOWN" } },
    },
    include: { provider: true },
  });
  return rankCandidates(mappings);
}

/** Largest single-order quantity any active mapping accepts (drives order splitting). */
export async function maxProviderQuantity(serviceId: string): Promise<number> {
  const agg = await prisma.serviceProvider.aggregate({
    where: { serviceId, isActive: true, provider: { isActive: true, health: { not: "DOWN" } } },
    _max: { maxQuantity: true },
  });
  return agg._max.maxQuantity ?? 0;
}
