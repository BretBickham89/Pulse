import { describe, expect, it } from "vitest";
import { parseComments, planParts, splitQuantity } from "@/server/orders/planning";

describe("splitQuantity", () => {
  it("returns a single chunk when under the max", () => {
    expect(splitQuantity(800, 1000)).toEqual([800]);
  });
  it("splits into the fewest near-equal chunks", () => {
    expect(splitQuantity(2500, 1000)).toEqual([834, 833, 833]);
    expect(splitQuantity(3000, 1000)).toEqual([1000, 1000, 1000]);
  });
  it("always sums to the total and respects the max", () => {
    for (const [total, max] of [
      [1, 1],
      [99999, 5000],
      [12345, 777],
      [10, 3],
    ] as const) {
      const parts = splitQuantity(total, max);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      expect(Math.max(...parts)).toBeLessThanOrEqual(max);
      expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
    }
  });
  it("rejects invalid input", () => {
    expect(() => splitQuantity(0, 10)).toThrow();
    expect(() => splitQuantity(10, 0)).toThrow();
    expect(() => splitQuantity(1.5, 10)).toThrow();
  });
});

describe("planParts", () => {
  const now = new Date("2026-01-01T00:00:00Z");

  it("creates one immediate part for a simple order", () => {
    const plan = planParts({
      quantityPerRun: 500,
      runs: 1,
      intervalMinutes: 0,
      maxPerPart: 1000,
      now,
    });
    expect(plan).toEqual([{ sequence: 0, quantity: 500, scheduledAt: now }]);
  });

  it("schedules drip-feed runs at the interval", () => {
    const plan = planParts({
      quantityPerRun: 100,
      runs: 3,
      intervalMinutes: 30,
      maxPerPart: 1000,
      now,
    });
    expect(plan.map((p) => p.scheduledAt.toISOString())).toEqual([
      "2026-01-01T00:00:00.000Z",
      "2026-01-01T00:30:00.000Z",
      "2026-01-01T01:00:00.000Z",
    ]);
    expect(plan.map((p) => p.sequence)).toEqual([0, 1, 2]);
  });

  it("combines drip-feed and splitting with sequential numbering", () => {
    const plan = planParts({
      quantityPerRun: 1500,
      runs: 2,
      intervalMinutes: 60,
      maxPerPart: 1000,
      now,
    });
    expect(plan).toHaveLength(4);
    expect(plan.map((p) => p.quantity)).toEqual([750, 750, 750, 750]);
    expect(plan[1]!.scheduledAt).toEqual(now);
    expect(plan[2]!.scheduledAt).toEqual(new Date(now.getTime() + 3600_000));
  });
});

describe("parseComments", () => {
  it("drops blank lines and trims", () => {
    expect(parseComments("  great!\r\n\n nice \n")).toEqual(["great!", "nice"]);
  });
});
