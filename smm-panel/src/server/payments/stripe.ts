import Stripe from "stripe";
import { env } from "../env";
import { PaymentError, WebhookVerificationError } from "../errors";
import type { CheckoutRequest, CheckoutSession, GatewayStatus, PaymentGateway } from "./types";

let client: Stripe | undefined;

export function stripeClient(): Stripe {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) throw new PaymentError("Stripe is not configured");
  client ??= new Stripe(key, { typescript: true, maxNetworkRetries: 2 });
  return client;
}

/**
 * Stripe Checkout. Cards, Apple Pay and Google Pay are all served by Checkout's
 * automatic payment methods (enable wallets in the Stripe dashboard).
 */
export const stripeGateway: PaymentGateway = {
  method: "STRIPE",

  isConfigured: () => Boolean(env().STRIPE_SECRET_KEY && env().STRIPE_WEBHOOK_SECRET),

  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    const cents = Math.round(Number(req.amount) * 100);
    const session = await stripeClient().checkout.sessions.create(
      {
        mode: "payment",
        customer_email: req.userEmail,
        client_reference_id: req.transactionId,
        metadata: { transactionId: req.transactionId },
        payment_intent_data: { metadata: { transactionId: req.transactionId } },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: cents,
              product_data: { name: `${env().APP_NAME} balance top-up` },
            },
          },
        ],
        success_url: req.successUrl,
        cancel_url: req.cancelUrl,
        expires_at: Math.floor(Date.now() / 1000) + 60 * 60, // 1h
      },
      // Stripe-side idempotency: a retried create returns the same session.
      { idempotencyKey: `deposit-${req.transactionId}` },
    );
    if (!session.url) throw new PaymentError("Stripe did not return a checkout URL");
    return { externalId: session.id, redirectUrl: session.url };
  },

  async fetchStatus(externalId: string): Promise<GatewayStatus> {
    const s = await stripeClient().checkout.sessions.retrieve(externalId);
    const paidAmount = s.amount_total !== null ? (s.amount_total / 100).toFixed(2) : undefined;
    if (s.payment_status === "paid" || s.payment_status === "no_payment_required")
      return { state: "paid", paidAmount };
    if (s.status === "expired") return { state: "expired" };
    return { state: "pending" };
  },
};

/** Verify and parse a Stripe webhook using the raw request body. */
export function constructStripeEvent(rawBody: string, signature: string | null): Stripe.Event {
  const secret = env().STRIPE_WEBHOOK_SECRET;
  if (!secret || !signature) throw new WebhookVerificationError();
  try {
    return stripeClient().webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw new WebhookVerificationError();
  }
}
