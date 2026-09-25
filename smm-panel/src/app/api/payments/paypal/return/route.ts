import { NextResponse } from "next/server";
import { paypalGateway } from "@/server/payments/paypal";
import { completeDeposit, findDeposit } from "@/server/payments/deposits";
import { env } from "@/server/env";
import { logger } from "@/server/observability/logger";

export const dynamic = "force-dynamic";

/**
 * PayPal return URL: capture the approved order immediately so the balance shows up
 * without waiting for the webhook. Both paths are idempotent.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const orderId = url.searchParams.get("token");
  const base = env().APP_URL;
  if (!orderId) return NextResponse.redirect(`${base}/funds?status=cancelled`);
  try {
    const { transactionId, status } = await paypalGateway.captureOrder(orderId);
    const deposit = await findDeposit({ transactionId, externalId: orderId });
    if (deposit && status.state === "paid") {
      await completeDeposit(deposit.id, status.paidAmount);
      return NextResponse.redirect(`${base}/funds?status=success`);
    }
    return NextResponse.redirect(`${base}/funds?status=pending`);
  } catch (err) {
    logger.error({ err, orderId }, "paypal capture on return failed");
    return NextResponse.redirect(`${base}/funds?status=pending`);
  }
}
