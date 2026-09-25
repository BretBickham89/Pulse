import { describe, expect, it } from "vitest";
import { calculateCharge, proportionalRefund } from "@/lib/money";
import { computeBonus } from "@/server/payments/bonus";

describe("calculateCharge", () => {
  it("prices per 1000 units with 4dp precision", () => {
    expect(calculateCharge("1.25", 1000).toFixed(4)).toBe("1.2500");
    expect(calculateCharge("0.37", 150).toFixed(4)).toBe("0.0555");
    expect(calculateCharge("2.40", 12000).toFixed(4)).toBe("28.8000");
  });
  it("avoids floating point drift", () => {
    // 0.1 * 3 in floats is 0.30000000000000004
    expect(calculateCharge("0.1", 3000).toFixed(4)).toBe("0.3000");
  });
  it("rounds half-up at the 4th decimal", () => {
    expect(calculateCharge("0.00005", 1000).toFixed(4)).toBe("0.0001");
  });
});

describe("proportionalRefund", () => {
  it("refunds undelivered share", () => {
    expect(proportionalRefund("10", 1000, 400).toFixed(4)).toBe("4.0000");
  });
  it("never exceeds the charge", () => {
    expect(proportionalRefund("10", 1000, 5000).toFixed(4)).toBe("10.0000");
  });
  it("rounds down so we never over-refund", () => {
    expect(proportionalRefund("1", 3, 1).toFixed(4)).toBe("0.3333");
  });
  it("is zero when fully delivered", () => {
    expect(proportionalRefund("10", 1000, 0).isZero()).toBe(true);
  });
});

describe("computeBonus", () => {
  const tiers = [
    { minAmount: 100, percent: 10 },
    { minAmount: 500, percent: 15 },
  ];
  it("applies no bonus under the lowest tier", () => {
    expect(computeBonus(99.99, tiers).isZero()).toBe(true);
  });
  it("applies the highest qualifying tier only (no stacking)", () => {
    expect(computeBonus(100, tiers).toFixed(2)).toBe("10.00");
    expect(computeBonus(750, tiers).toFixed(2)).toBe("112.50");
  });
  it("is order independent", () => {
    expect(computeBonus(600, [...tiers].reverse()).toFixed(2)).toBe("90.00");
  });
});
