import { describe, expect, it } from "vitest";
import type { OrderPartStatus } from "@prisma/client";
import { aggregateParts, deliveredByPart } from "@/server/orders/lifecycle";

const part = (status: OrderPartStatus, quantity: number, remains: number | null = null) => ({
  status,
  quantity,
  remains,
});

describe("aggregateParts", () => {
  it("is PENDING while nothing has been placed", () => {
    expect(aggregateParts(100, [part("QUEUED", 100)])).toMatchObject({
      status: "PENDING",
      terminal: false,
    });
    expect(aggregateParts(200, [part("QUEUED", 100), part("SCHEDULED", 100)]).status).toBe(
      "PENDING",
    );
  });

  it("is PROCESSING once any part is in flight", () => {
    const agg = aggregateParts(200, [part("PROCESSING", 100, 40), part("SCHEDULED", 100)]);
    expect(agg).toMatchObject({ status: "PROCESSING", terminal: false, remains: 140 });
  });

  it("keeps REVIEW parts non-terminal", () => {
    expect(aggregateParts(100, [part("REVIEW", 100)]).terminal).toBe(false);
  });

  it("is COMPLETED when everything delivered", () => {
    expect(
      aggregateParts(200, [part("COMPLETED", 100, 0), part("COMPLETED", 100, 0)]),
    ).toMatchObject({
      status: "COMPLETED",
      remains: 0,
      terminal: true,
    });
  });

  it("is PARTIAL when some units were not delivered", () => {
    const agg = aggregateParts(300, [
      part("COMPLETED", 100, 0),
      part("PARTIAL", 100, 30),
      part("FAILED", 100, 100),
    ]);
    expect(agg).toMatchObject({ status: "PARTIAL", delivered: 170, remains: 130, terminal: true });
  });

  it("is CANCELLED when nothing was delivered", () => {
    expect(aggregateParts(100, [part("CANCELLED", 50, 50), part("FAILED", 50)]).status).toBe(
      "CANCELLED",
    );
  });

  it("clamps provider-reported remains above quantity", () => {
    expect(deliveredByPart(part("PARTIAL", 100, 250))).toBe(0);
  });
});
