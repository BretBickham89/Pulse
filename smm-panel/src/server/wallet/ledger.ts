import type { PaymentMethod, Prisma, Transaction, TransactionType } from "@prisma/client";
import type { TxClient } from "../db";
import { InsufficientFundsError, NotFoundError, ValidationError } from "../errors";
import { toDecimal, type DecimalLike } from "@/lib/money";

/**
 * The ledger is the ONLY place that mutates User.balance. Every mutation:
 *   1. runs inside the caller's DB transaction (so it commits/rolls back with the order,
 *      deposit, or refund it belongs to), and
 *   2. writes an immutable Transaction row with the resulting balance (audit trail).
 *
 * Debits use a conditional UPDATE (`WHERE balance >= amount`) instead of
 * read-check-write, which makes concurrent orders race-free without explicit row locks.
 */
interface LedgerEntry {
  userId: string;
  amount: DecimalLike;
  type: TransactionType;
  method: PaymentMethod;
  orderId?: string;
  description?: string;
  metadata?: Prisma.InputJsonValue;
}

export async function debit(tx: TxClient, entry: LedgerEntry): Promise<Transaction> {
  const amount = toDecimal(entry.amount);
  if (amount.lte(0)) throw new ValidationError("Debit amount must be positive");

  const res = await tx.user.updateMany({
    where: { id: entry.userId, balance: { gte: amount } },
    data: {
      balance: { decrement: amount },
      ...(entry.type === "ORDER" ? { totalSpent: { increment: amount } } : {}),
    },
  });
  const user = await tx.user.findUnique({ where: { id: entry.userId }, select: { balance: true } });
  if (!user) throw new NotFoundError("User");
  if (res.count === 0) throw new InsufficientFundsError(amount.toFixed(4), user.balance.toFixed(4));

  return tx.transaction.create({
    data: {
      userId: entry.userId,
      type: entry.type,
      amount: amount.neg(),
      balanceAfter: user.balance,
      method: entry.method,
      status: "COMPLETED",
      orderId: entry.orderId,
      description: entry.description,
      metadata: entry.metadata,
    },
  });
}

export async function credit(tx: TxClient, entry: LedgerEntry): Promise<Transaction> {
  const amount = toDecimal(entry.amount);
  if (amount.lte(0)) throw new ValidationError("Credit amount must be positive");

  const user = await tx.user.update({
    where: { id: entry.userId },
    data: {
      balance: { increment: amount },
      ...(entry.type === "REFUND" ? { totalSpent: { decrement: amount } } : {}),
    },
    select: { balance: true },
  });

  return tx.transaction.create({
    data: {
      userId: entry.userId,
      type: entry.type,
      amount,
      balanceAfter: user.balance,
      method: entry.method,
      status: "COMPLETED",
      orderId: entry.orderId,
      description: entry.description,
      metadata: entry.metadata,
    },
  });
}

/**
 * Admin balance adjustment (positive or negative). Negative adjustments may not take the
 * balance below zero.
 */
export async function adjust(
  tx: TxClient,
  userId: string,
  amount: DecimalLike,
  reason: string,
  adminId: string,
): Promise<Transaction> {
  const value = toDecimal(amount);
  if (value.isZero()) throw new ValidationError("Adjustment cannot be zero");
  const entry = {
    userId,
    amount: value.abs(),
    type: "ADJUSTMENT" as const,
    method: "ADMIN" as const,
    description: reason,
    metadata: { adminId },
  };
  return value.gt(0) ? credit(tx, entry) : debit(tx, entry);
}

/**
 * Settle a PENDING (or EXPIRED — late payments still count) deposit: flips its status with
 * a compare-and-set and credits the balance in the same transaction. Returns null when the
 * deposit was already settled, which makes webhook redelivery and the PayPal
 * return-URL/webhook race harmless.
 */
export async function settleDeposit(
  tx: TxClient,
  transactionId: string,
): Promise<Transaction | null> {
  const claimed = await tx.transaction.updateMany({
    where: { id: transactionId, type: "DEPOSIT", status: { in: ["PENDING", "EXPIRED"] } },
    data: { status: "COMPLETED" },
  });
  if (claimed.count === 0) return null;

  const deposit = await tx.transaction.findUniqueOrThrow({ where: { id: transactionId } });
  const user = await tx.user.update({
    where: { id: deposit.userId },
    data: { balance: { increment: deposit.amount } },
    select: { balance: true },
  });
  return tx.transaction.update({
    where: { id: transactionId },
    data: { balanceAfter: user.balance },
  });
}
