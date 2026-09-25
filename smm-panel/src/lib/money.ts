import { Prisma } from "@prisma/client";

/**
 * Money helpers built on Prisma.Decimal (decimal.js). Never use JS floats for balances.
 */
export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;
export type DecimalLike = Prisma.Decimal | number | string;

export const ZERO = new Prisma.Decimal(0);

export function toDecimal(v: DecimalLike): Prisma.Decimal {
  return v instanceof Prisma.Decimal ? v : new Prisma.Decimal(v);
}

/** Customer charge = rate per 1000 × quantity / 1000, rounded half-up to 4 dp. */
export function calculateCharge(ratePer1000: DecimalLike, quantity: number): Prisma.Decimal {
  return toDecimal(ratePer1000)
    .mul(quantity)
    .div(1000)
    .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

/** Refund for undelivered units, proportional to the charge. Never exceeds the charge. */
export function proportionalRefund(
  charge: DecimalLike,
  quantity: number,
  remains: number,
): Prisma.Decimal {
  if (quantity <= 0 || remains <= 0) return ZERO;
  const r = Math.min(remains, quantity);
  return toDecimal(charge).mul(r).div(quantity).toDecimalPlaces(4, Prisma.Decimal.ROUND_DOWN);
}
