/**
 * Pure order-planning logic (no I/O) — unit tested in tests/orders/planning.test.ts.
 */

export interface PartPlan {
  sequence: number;
  quantity: number;
  scheduledAt: Date;
}

export interface PlanInput {
  /** Units per run (the whole order when not drip-fed) */
  quantityPerRun: number;
  runs: number;
  intervalMinutes: number;
  /** Largest quantity a single provider order may have */
  maxPerPart: number;
  now: Date;
}

/** Split `total` into the fewest near-equal chunks each ≤ max. 2500 / 1000 → [834, 833, 833]. */
export function splitQuantity(total: number, max: number): number[] {
  if (!Number.isInteger(total) || total <= 0)
    throw new Error("Quantity must be a positive integer");
  if (!Number.isInteger(max) || max <= 0)
    throw new Error("Max per part must be a positive integer");
  const n = Math.ceil(total / max);
  const base = Math.floor(total / n);
  const extra = total % n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Expand an order into provider-facing parts:
 *   - drip-feed: `runs` runs spaced `intervalMinutes` apart
 *   - splitting: each run split further when it exceeds the provider maximum
 * Parts from the same run share a scheduledAt.
 */
export function planParts(input: PlanInput): PartPlan[] {
  const { quantityPerRun, runs, intervalMinutes, maxPerPart, now } = input;
  if (runs < 1) throw new Error("Runs must be at least 1");
  const parts: PartPlan[] = [];
  let sequence = 0;
  for (let run = 0; run < runs; run++) {
    const scheduledAt = new Date(now.getTime() + run * intervalMinutes * 60_000);
    for (const quantity of splitQuantity(quantityPerRun, maxPerPart)) {
      parts.push({ sequence: sequence++, quantity, scheduledAt });
    }
  }
  return parts;
}

/** Parse custom comments (one per line); quantity equals the number of comments. */
export function parseComments(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((c) => c.trim())
    .filter(Boolean);
}
