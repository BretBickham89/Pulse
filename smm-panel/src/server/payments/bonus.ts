import { toDecimal, ZERO, type Decimal, type DecimalLike } from "@/lib/money";

export interface BonusTier {
  minAmount: number;
  percent: number;
}

/**
 * Deposit bonus: the highest tier whose threshold the deposit meets applies
 * (tiers don't stack). e.g. [{100,10},{500,15}] → $250 deposit earns $25.
 */
export function computeBonus(amount: DecimalLike, tiers: BonusTier[]): Decimal {
  const value = toDecimal(amount);
  const tier = [...tiers]
    .filter((t) => value.gte(t.minAmount) && t.percent > 0)
    .sort((a, b) => b.minAmount - a.minAmount)[0];
  if (!tier) return ZERO;
  return value.mul(tier.percent).div(100).toDecimalPlaces(2);
}
