import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Provider } from "@prisma/client";
import { ProviderError } from "@/server/errors";
import type { SMMProvider } from "@/server/providers/types";

// Scriptable fake adapters keyed by provider name prefix (P0, P1, ...).
const behaviour = new Map<string, () => Promise<{ orderId: string; status: string }>>();
vi.mock("@/server/providers/factory", () => ({
  buildProvider: (row: Provider): Partial<SMMProvider> => ({
    name: row.name,
    placeOrder: () =>
      (
        behaviour.get(row.name.split("-")[0]!) ??
        (async () => ({ orderId: "ext-default", status: "PENDING" }))
      )(),
  }),
}));

import { prisma } from "@/server/db";
import { createOrder } from "@/server/orders/order-service";
import { placePart } from "@/server/orders/processor";
import { InsufficientFundsError, ValidationError } from "@/server/errors";
import { hasDb, makeCatalog, makeUser, resetState } from "./helpers";

const ctx = { attemptsMade: 0, maxAttempts: 5 };

describe.skipIf(!hasDb)("order pipeline (integration)", () => {
  beforeEach(async () => {
    behaviour.clear();
    await resetState();
  });
  afterAll(() => prisma.$disconnect());

  it("charges the balance and splits oversize orders into parts", async () => {
    const user = await makeUser("100");
    const { service } = await makeCatalog({ maxQuantity: 1000 });
    const order = await createOrder(
      { serviceId: service.id, link: "https://example.com/a", quantity: 2500 },
      { userId: user.id, source: "WEB" },
    );

    expect(order.charge.toFixed(4)).toBe("5.0000");
    const parts = await prisma.orderPart.findMany({
      where: { orderId: order.id },
      orderBy: { sequence: "asc" },
    });
    expect(parts.map((p) => p.quantity)).toEqual([834, 833, 833]);
    expect(parts.every((p) => p.status === "QUEUED")).toBe(true);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).balance.toFixed(4),
    ).toBe("95.0000");
  });

  it("rejects orders the user can't afford without creating anything", async () => {
    const user = await makeUser("1");
    const { service } = await makeCatalog();
    await expect(
      createOrder(
        { serviceId: service.id, link: "https://example.com/a", quantity: 1000 },
        { userId: user.id, source: "WEB" },
      ),
    ).rejects.toBeInstanceOf(InsufficientFundsError);
    expect(await prisma.order.count()).toBe(0);
  });

  it("validates quantity bounds and link format", async () => {
    const user = await makeUser("100");
    const { service } = await makeCatalog();
    await expect(
      createOrder(
        { serviceId: service.id, link: "https://example.com/a", quantity: 5 },
        { userId: user.id, source: "WEB" },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createOrder(
        { serviceId: service.id, link: "not a link", quantity: 100 },
        { userId: user.id, source: "WEB" },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("is idempotent per Idempotency-Key", async () => {
    const user = await makeUser("100");
    const { service } = await makeCatalog();
    const input = { serviceId: service.id, link: "https://example.com/a", quantity: 1000 };
    const [a, b] = await Promise.all([
      createOrder(input, { userId: user.id, source: "API", idempotencyKey: "k1" }),
      createOrder(input, { userId: user.id, source: "API", idempotencyKey: "k1" }),
    ]);
    expect(a.id).toBe(b.id);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).balance.toFixed(4),
    ).toBe("98.0000");
  });

  it("places with the cheapest provider", async () => {
    const user = await makeUser("100");
    const { service, providers } = await makeCatalog({ providers: 2 });
    behaviour.set("P0", async () => ({ orderId: "A-1", status: "PENDING" }));
    const order = await createOrder(
      { serviceId: service.id, link: "https://example.com/a", quantity: 1000 },
      { userId: user.id, source: "WEB" },
    );
    const part = await prisma.orderPart.findFirstOrThrow({ where: { orderId: order.id } });

    expect(await placePart(part.id, ctx)).toBe("placed");
    const placed = await prisma.orderPart.findUniqueOrThrow({ where: { id: part.id } });
    expect(placed).toMatchObject({
      status: "PROCESSING",
      externalOrderId: "A-1",
      providerId: providers[0]!.id,
      placingAt: null,
    });
    expect(placed.cost.toFixed(4)).toBe("1.0000");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      "PROCESSING",
    );
  });

  it("fails over to the next provider when one rejects", async () => {
    const user = await makeUser("100");
    const { service, providers } = await makeCatalog({ providers: 2 });
    behaviour.set("P0", async () => {
      throw new ProviderError("P0", "Not enough funds", { kind: "rejected" });
    });
    behaviour.set("P1", async () => ({ orderId: "B-9", status: "PENDING" }));
    const order = await createOrder(
      { serviceId: service.id, link: "https://example.com/a", quantity: 1000 },
      { userId: user.id, source: "WEB" },
    );
    const part = await prisma.orderPart.findFirstOrThrow({ where: { orderId: order.id } });

    expect(await placePart(part.id, ctx)).toBe("placed");
    const placed = await prisma.orderPart.findUniqueOrThrow({ where: { id: part.id } });
    expect(placed).toMatchObject({
      providerId: providers[1]!.id,
      externalOrderId: "B-9",
      triedProviderIds: [providers[0]!.id],
    });
  });

  it("fails and fully refunds when every provider rejects", async () => {
    const user = await makeUser("10");
    const { service } = await makeCatalog({ providers: 2 });
    for (const p of ["P0", "P1"]) {
      behaviour.set(p, async () => {
        throw new ProviderError(p, "Service disabled", { kind: "rejected" });
      });
    }
    const order = await createOrder(
      { serviceId: service.id, link: "https://example.com/a", quantity: 1000 },
      { userId: user.id, source: "WEB" },
    );
    const part = await prisma.orderPart.findFirstOrThrow({ where: { orderId: order.id } });

    expect(await placePart(part.id, ctx)).toBe("failed");
    const final = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(final.status).toBe("CANCELLED");
    expect(final.refundedAmount.toFixed(4)).toBe("2.0000");
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).balance.toFixed(4),
    ).toBe("10.0000");
  });

  it("routes ambiguous failures to REVIEW instead of re-placing (no double orders)", async () => {
    const user = await makeUser("100");
    const { service } = await makeCatalog({ providers: 2 });
    behaviour.set("P0", async () => {
      throw new ProviderError("P0", "Request timed out", { kind: "ambiguous" });
    });
    const order = await createOrder(
      { serviceId: service.id, link: "https://example.com/a", quantity: 1000 },
      { userId: user.id, source: "WEB" },
    );
    const part = await prisma.orderPart.findFirstOrThrow({ where: { orderId: order.id } });

    expect(await placePart(part.id, ctx)).toBe("review");
    expect((await prisma.orderPart.findUniqueOrThrow({ where: { id: part.id } })).status).toBe(
      "REVIEW",
    );
    expect(await prisma.alert.count({ where: { type: "order_needs_review" } })).toBe(1);
    // A duplicate job for the same part is a no-op.
    expect(await placePart(part.id, ctx)).toBe("skipped");
  });

  it("detects a crash mid-placement and routes to REVIEW", async () => {
    const user = await makeUser("100");
    const { service } = await makeCatalog();
    const order = await createOrder(
      { serviceId: service.id, link: "https://example.com/a", quantity: 1000 },
      { userId: user.id, source: "WEB" },
    );
    const part = await prisma.orderPart.findFirstOrThrow({ where: { orderId: order.id } });
    // Simulate a worker that set placingAt and died before recording the result.
    await prisma.orderPart.update({ where: { id: part.id }, data: { placingAt: new Date() } });

    expect(await placePart(part.id, ctx)).toBe("review");
  });

  it("retries transient errors via the queue, then fails over on the last attempt", async () => {
    const user = await makeUser("100");
    const { service, providers } = await makeCatalog({ providers: 2 });
    behaviour.set("P0", async () => {
      throw new ProviderError("P0", "HTTP 503", { kind: "transient" });
    });
    behaviour.set("P1", async () => ({ orderId: "B-2", status: "PENDING" }));
    const order = await createOrder(
      { serviceId: service.id, link: "https://example.com/a", quantity: 1000 },
      { userId: user.id, source: "WEB" },
    );
    const part = await prisma.orderPart.findFirstOrThrow({ where: { orderId: order.id } });

    await expect(placePart(part.id, { attemptsMade: 0, maxAttempts: 3 })).rejects.toBeInstanceOf(
      ProviderError,
    );
    expect((await prisma.orderPart.findUniqueOrThrow({ where: { id: part.id } })).status).toBe(
      "QUEUED",
    );

    expect(await placePart(part.id, { attemptsMade: 2, maxAttempts: 3 })).toBe("placed");
    expect((await prisma.orderPart.findUniqueOrThrow({ where: { id: part.id } })).providerId).toBe(
      providers[1]!.id,
    );
  });
});
