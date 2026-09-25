import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { errorResponse, readBodyText } from "@/server/api/http";
import { constructStripeEvent } from "@/server/payments/stripe";
import { beginWebhook, finishWebhook } from "@/server/payments/webhook-log";
import { completeDeposit, failDeposit, findDeposit } from "@/server/payments/deposits";
import { clientIp } from "@/server/security/ip";

export const dynamic = "force-dynamic";

/**
 * Stripe webhook. Signature is verified against the *raw* body before anything else;
 * then the event is recorded (idempotency) and applied.
 */
export async function POST(req: Request) {
  let event: Stripe.Event;
  try {
    const raw = await readBodyText(req, 512 * 1024);
    event = constructStripeEvent(raw, req.headers.get("stripe-signature"));
  } catch (err) {
    return errorResponse(err);
  }

  const log = await beginWebhook({
    source: "STRIPE",
    eventId: event.id,
    eventType: event.type,
    payload: { id: event.id, type: event.type, object: (event.data.object as { id?: string }).id },
    ip: clientIp(req.headers),
  });
  if (log.duplicate) return NextResponse.json({ received: true, duplicate: true });

  try {
    if (event.type.startsWith("checkout.session.")) {
      const session = event.data.object as Stripe.Checkout.Session;
      const deposit = await findDeposit({
        transactionId: session.metadata?.transactionId,
        externalId: session.id,
      });
      if (deposit) {
        switch (event.type) {
          case "checkout.session.completed":
          case "checkout.session.async_payment_succeeded":
            // Delayed methods (bank debits) complete with payment_status "unpaid" first.
            if (session.payment_status === "paid") {
              await completeDeposit(deposit.id, ((session.amount_total ?? 0) / 100).toFixed(2));
            }
            break;
          case "checkout.session.async_payment_failed":
            await failDeposit(deposit.id, "FAILED", "Payment failed");
            break;
          case "checkout.session.expired":
            await failDeposit(deposit.id, "EXPIRED", "Checkout expired");
            break;
        }
      }
    }
    await finishWebhook(log.id);
    return NextResponse.json({ received: true });
  } catch (err) {
    await finishWebhook(log.id, (err as Error).message);
    // Non-2xx makes Stripe retry with backoff.
    return errorResponse(err);
  }
}
