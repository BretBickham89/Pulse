import type { PaymentMethod, Transaction } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { getSettings } from "../settings/settings";
import { credit, settleDeposit } from "../wallet/ledger";
import { enforceRateLimit } from "../security/rate-limit";
import { NotFoundError, PaymentError, ValidationError } from "../errors";
import { raiseAlert } from "../observability/alerts";
import { childLogger } from "../observability/logger";
import { computeBonus } from "./bonus";
import { stripeGateway } from "./stripe";
import { paypalGateway } from "./paypal";
import { coinbaseGateway } from "./coinbase";
import type { PaymentGateway } from "./types";
import { toDecimal } from "@/lib/money";

const log = childLogger({ module: "deposits" });

export const GATEWAYS: Partial<Record<PaymentMethod, PaymentGateway>> = {
  STRIPE: stripeGateway,
  PAYPAL: paypalGateway,
  CRYPTO: coinbaseGateway,
};

export async function enabledMethods(): Promise<PaymentMethod[]> {
  const { payments } = await getSettings();
  const enabled: PaymentMethod[] = [];
  if (payments.stripeEnabled && stripeGateway.isConfigured()) enabled.push("STRIPE");
  if (payments.paypalEnabled && paypalGateway.isConfigured()) enabled.push("PAYPAL");
  if (payments.cryptoEnabled && coinbaseGateway.isConfigured()) enabled.push("CRYPTO");
  return enabled;
}

/**
 * Step 1 of the payment flow: create a PENDING transaction, then a hosted checkout at
 * the gateway. The transaction id travels in gateway metadata so webhooks can find it.
 */
export async function createDeposit(
  user: { id: string; email: string },
  method: PaymentMethod,
  amountInput: number,
): Promise<{ transaction: Transaction; redirectUrl: string }> {
  const { payments } = await getSettings();
  const amount = toDecimal(amountInput).toDecimalPlaces(2);
  if (amount.lt(payments.minDeposit))
    throw new ValidationError(`Minimum deposit is $${payments.minDeposit}`);
  if (amount.gt(payments.maxDeposit))
    throw new ValidationError(`Maximum deposit is $${payments.maxDeposit}`);

  const gateway = GATEWAYS[method];
  if (!gateway || !(await enabledMethods()).includes(method))
    throw new PaymentError("This payment method is unavailable");

  await enforceRateLimit(
    `deposits:${user.id}`,
    10,
    3600_000,
    "Too many payment attempts. Try again later.",
  );

  const transaction = await prisma.transaction.create({
    data: {
      userId: user.id,
      type: "DEPOSIT",
      amount,
      method,
      status: "PENDING",
      description: `Deposit via ${method.toLowerCase()}`,
    },
  });

  const base = env().APP_URL;
  try {
    const session = await gateway.createCheckout({
      transactionId: transaction.id,
      amount: amount.toFixed(2),
      userEmail: user.email,
      successUrl:
        method === "PAYPAL"
          ? `${base}/api/payments/paypal/return?tx=${transaction.id}`
          : `${base}/funds?status=success&tx=${transaction.id}`,
      cancelUrl: `${base}/funds?status=cancelled&tx=${transaction.id}`,
    });
    const updated = await prisma.transaction.update({
      where: { id: transaction.id },
      data: { externalId: session.externalId },
    });
    return { transaction: updated, redirectUrl: session.redirectUrl };
  } catch (err) {
    await prisma.transaction.update({
      where: { id: transaction.id },
      data: { status: "FAILED", metadata: { error: (err as Error).message } },
    });
    log.error({ err, transactionId: transaction.id }, "checkout creation failed");
    throw err instanceof PaymentError
      ? err
      : new PaymentError("Could not start checkout. Please try again.");
  }
}

/**
 * Step 3: gateway confirmed payment. Idempotent — safe to call from webhooks, return
 * URLs and the reconciliation job concurrently; the balance is credited exactly once.
 * Underpayments are held for review instead of being credited.
 */
export async function completeDeposit(
  transactionId: string,
  paidAmount?: string,
): Promise<"credited" | "duplicate" | "mismatch"> {
  const pending = await prisma.transaction.findUnique({ where: { id: transactionId } });
  if (!pending || pending.type !== "DEPOSIT") throw new NotFoundError("Deposit");
  if (pending.status === "COMPLETED") return "duplicate";

  if (paidAmount !== undefined && toDecimal(paidAmount).lt(pending.amount)) {
    await prisma.transaction.update({
      where: { id: transactionId },
      data: { status: "FAILED", metadata: { reason: "amount_mismatch", paidAmount } },
    });
    await raiseAlert({
      level: "CRITICAL",
      type: "payment_amount_mismatch",
      message: `Deposit ${transactionId} expected $${pending.amount.toFixed(2)} but gateway reported $${paidAmount}`,
      meta: { transactionId, userId: pending.userId },
    });
    return "mismatch";
  }

  const { payments } = await getSettings();
  const result = await prisma.$transaction(async (tx) => {
    const settled = await settleDeposit(tx, transactionId);
    if (!settled) return null;

    const bonus = computeBonus(settled.amount, payments.bonusTiers);
    if (bonus.gt(0)) {
      await credit(tx, {
        userId: settled.userId,
        amount: bonus,
        type: "BONUS",
        method: "SYSTEM",
        description: `Deposit bonus on $${settled.amount.toFixed(2)}`,
        metadata: { depositId: settled.id },
      });
    }
    await tx.invoice.create({
      data: {
        userId: settled.userId,
        transactionId: settled.id,
        amount: settled.amount,
        bonus,
        method: settled.method,
      },
    });
    return settled;
  });

  if (!result) return "duplicate";
  log.info(
    { transactionId, userId: result.userId, amount: result.amount.toFixed(2) },
    "deposit credited",
  );
  return "credited";
}

export async function failDeposit(
  transactionId: string,
  status: "FAILED" | "EXPIRED",
  reason: string,
): Promise<void> {
  await prisma.transaction.updateMany({
    where: { id: transactionId, type: "DEPOSIT", status: "PENDING" },
    data: { status, metadata: { reason } },
  });
}

/** Resolve our transaction from gateway references (metadata first, then external id). */
export async function findDeposit(opts: {
  transactionId?: string | null;
  externalId?: string | null;
}): Promise<Transaction | null> {
  if (opts.transactionId) {
    const tx = await prisma.transaction.findUnique({ where: { id: opts.transactionId } });
    if (tx) return tx;
  }
  if (opts.externalId)
    return prisma.transaction.findUnique({ where: { externalId: opts.externalId } });
  return null;
}

/**
 * Reconcile stale pending deposits against the gateway (covers missed/failed webhooks),
 * and expire ones that were abandoned.
 */
export async function reconcilePendingDeposits(): Promise<{ credited: number; expired: number }> {
  const { payments } = await getSettings();
  const pending = await prisma.transaction.findMany({
    where: {
      type: "DEPOSIT",
      status: "PENDING",
      externalId: { not: null },
      createdAt: { lt: new Date(Date.now() - 10 * 60_000) },
    },
    take: 100,
    orderBy: { createdAt: "asc" },
  });

  let credited = 0;
  let expired = 0;
  for (const tx of pending) {
    const gateway = GATEWAYS[tx.method];
    if (!gateway?.isConfigured()) continue;
    try {
      const status = await gateway.fetchStatus(tx.externalId!);
      if (status.state === "paid") {
        if ((await completeDeposit(tx.id, status.paidAmount)) === "credited") credited++;
      } else if (status.state === "failed") {
        await failDeposit(tx.id, "FAILED", "Gateway reported failure");
      } else if (
        status.state === "expired" ||
        Date.now() - tx.createdAt.getTime() > payments.pendingExpiryHours * 3600_000
      ) {
        await failDeposit(tx.id, "EXPIRED", "Checkout expired");
        expired++;
      }
    } catch (err) {
      log.warn({ transactionId: tx.id, err: (err as Error).message }, "reconcile check failed");
    }
  }
  return { credited, expired };
}
