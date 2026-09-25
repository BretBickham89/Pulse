import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { debit } from "@/server/wallet/ledger";
import { completeDeposit } from "@/server/payments/deposits";
import { recomputeOrder } from "@/server/orders/lifecycle";
import { InsufficientFundsError } from "@/server/errors";
import { hasDb, makeCatalog, makeUser, resetState } from "./helpers";

describe.skipIf(!hasDb)("ledger & payments (integration)", () => {
  beforeEach(resetState);
  afterAll(() => prisma.$disconnect());

  it("never overdraws under concurrent debits", async () => {
    const user = await makeUser("10");
    const results = await Promise.allSettled(
      Array.from({ length: 25 }, () =>
        prisma.$transaction((tx) =>
          debit(tx, { userId: user.id, amount: "1", type: "ORDER", method: "BALANCE" }),
        ),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const insufficient = results.filter(
      (r) => r.status === "rejected" && r.reason instanceof InsufficientFundsError,
    ).length;
    expect(ok).toBe(10);
    expect(insufficient).toBe(15);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.balance.toFixed(4)).toBe("0.0000");
    expect(after.totalSpent.toFixed(4)).toBe("10.0000");
    expect(await prisma.transaction.count({ where: { userId: user.id } })).toBe(10);
  });

  it("credits a deposit exactly once (webhook redelivery / races) with bonus and invoice", async () => {
    const user = await makeUser("0");
    const tx = await prisma.transaction.create({
      data: {
        userId: user.id,
        type: "DEPOSIT",
        amount: "100",
        method: "STRIPE",
        status: "PENDING",
        externalId: "cs_test_1",
      },
    });
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => completeDeposit(tx.id, "100.00")),
    );
    expect(outcomes.filter((o) => o === "credited")).toHaveLength(1);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.balance.toFixed(2)).toBe("110.00"); // default tier: $100+ → 10%
    expect(await prisma.invoice.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.transaction.count({ where: { userId: user.id, type: "BONUS" } })).toBe(1);
  });

  it("holds underpaid deposits instead of crediting them", async () => {
    const user = await makeUser("0");
    const tx = await prisma.transaction.create({
      data: { userId: user.id, type: "DEPOSIT", amount: "50", method: "CRYPTO", status: "PENDING" },
    });
    expect(await completeDeposit(tx.id, "49.99")).toBe("mismatch");
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).balance.toFixed(2),
    ).toBe("0.00");
    expect((await prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } })).status).toBe(
      "FAILED",
    );
    expect(await prisma.alert.count({ where: { type: "payment_amount_mismatch" } })).toBe(1);
  });

  it("refunds undelivered units exactly once when an order finalizes", async () => {
    const user = await makeUser("0");
    const { service } = await makeCatalog();
    const order = await prisma.order.create({
      data: {
        userId: user.id,
        serviceId: service.id,
        link: "https://x.test",
        quantity: 1000,
        charge: "2.0000",
        status: "PROCESSING",
        parts: {
          create: [
            { sequence: 0, quantity: 500, status: "COMPLETED", remains: 0 },
            { sequence: 1, quantity: 500, status: "PARTIAL", remains: 250 },
          ],
        },
      },
    });
    await Promise.all(Array.from({ length: 5 }, () => recomputeOrder(order.id)));

    const final = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(final.status).toBe("PARTIAL");
    expect(final.remains).toBe(250);
    expect(final.refundedAmount.toFixed(4)).toBe("0.5000");
    expect(final.refillExpiresAt).not.toBeNull();
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).balance.toFixed(4),
    ).toBe("0.5000");
    expect(await prisma.transaction.count({ where: { orderId: order.id, type: "REFUND" } })).toBe(
      1,
    );
  });
});
