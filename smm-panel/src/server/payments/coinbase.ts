import { env } from "../env";
import { PaymentError, WebhookVerificationError } from "../errors";
import { hmacSha256Hex, safeEqual } from "../security/crypto";
import type { CheckoutRequest, CheckoutSession, GatewayStatus, PaymentGateway } from "./types";

/**
 * Coinbase Commerce hosted charges (BTC, ETH, USDC, …). The adapter is isolated behind
 * PaymentGateway, so swapping to BTCPay Server means implementing the same 3 methods.
 */
const API = "https://api.commerce.coinbase.com";

interface Charge {
  id: string;
  code: string;
  hosted_url: string;
  metadata?: { transactionId?: string };
  pricing?: { local?: { amount: string; currency: string } };
  timeline?: { status: string; time: string }[];
  payments?: { value?: { local?: { amount: string } }; status: string }[];
}

async function commerceFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = env().COINBASE_COMMERCE_API_KEY;
  if (!key) throw new PaymentError("Crypto payments are not configured");
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      "X-CC-Api-Key": key,
      "X-CC-Version": "2018-03-22",
      "content-type": "application/json",
      ...init.headers,
    },
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as { data: T; error?: { message: string } };
  if (!res.ok)
    throw new PaymentError(`Coinbase Commerce error: ${json.error?.message ?? res.status}`);
  return json.data;
}

export function chargeState(charge: Pick<Charge, "timeline" | "payments">): GatewayStatus {
  const last = charge.timeline?.[charge.timeline.length - 1]?.status?.toUpperCase();
  const paidAmount = charge.payments
    ?.filter((p) => p.status?.toUpperCase() === "CONFIRMED")
    .reduce((sum, p) => sum + Number(p.value?.local?.amount ?? 0), 0);
  if (last === "COMPLETED" || last === "RESOLVED") {
    return {
      state: "paid",
      paidAmount: paidAmount !== undefined ? paidAmount.toFixed(2) : undefined,
    };
  }
  if (last === "EXPIRED") return { state: "expired" };
  if (last === "CANCELED" || last === "UNRESOLVED") return { state: "failed" };
  return { state: "pending" };
}

export const coinbaseGateway: PaymentGateway = {
  method: "CRYPTO",

  isConfigured: () =>
    Boolean(env().COINBASE_COMMERCE_API_KEY && env().COINBASE_COMMERCE_WEBHOOK_SECRET),

  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    const charge = await commerceFetch<Charge>("/charges", {
      method: "POST",
      body: JSON.stringify({
        name: `${env().APP_NAME} balance top-up`,
        description: `Deposit ${req.transactionId}`,
        pricing_type: "fixed_price",
        local_price: { amount: req.amount, currency: "USD" },
        metadata: { transactionId: req.transactionId, email: req.userEmail },
        redirect_url: req.successUrl,
        cancel_url: req.cancelUrl,
      }),
    });
    return { externalId: charge.code, redirectUrl: charge.hosted_url };
  },

  async fetchStatus(externalId: string): Promise<GatewayStatus> {
    return chargeState(await commerceFetch<Charge>(`/charges/${encodeURIComponent(externalId)}`));
  },
};

export interface CoinbaseEvent {
  id: string;
  type: string;
  data: Charge;
}

/** Verify `X-CC-Webhook-Signature` (HMAC-SHA256 of the raw body) and parse the event. */
export function verifyCoinbaseWebhook(rawBody: string, signature: string | null): CoinbaseEvent {
  const secret = env().COINBASE_COMMERCE_WEBHOOK_SECRET;
  if (!secret || !signature) throw new WebhookVerificationError();
  if (!safeEqual(hmacSha256Hex(secret, rawBody), signature)) throw new WebhookVerificationError();
  const parsed = JSON.parse(rawBody) as { event?: CoinbaseEvent };
  if (!parsed.event) throw new WebhookVerificationError("Malformed event");
  return parsed.event;
}
