import { env } from "../env";
import { PaymentError } from "../errors";
import type { CheckoutRequest, CheckoutSession, GatewayStatus, PaymentGateway } from "./types";

/** PayPal Orders v2 (Express Checkout successor) over plain REST. */
function baseUrl(): string {
  return env().PAYPAL_MODE === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}

let token: { value: string; expiresAt: number } | undefined;

async function accessToken(): Promise<string> {
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  const { PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET } = env();
  if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET)
    throw new PaymentError("PayPal is not configured");
  const res = await fetch(`${baseUrl()}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new PaymentError(`PayPal auth failed (HTTP ${res.status})`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return token.value;
}

async function paypalFetch<T>(
  path: string,
  init: RequestInit & { idempotencyKey?: string } = {},
): Promise<T> {
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${await accessToken()}`,
      "content-type": "application/json",
      ...(init.idempotencyKey ? { "PayPal-Request-Id": init.idempotencyKey } : {}),
      ...init.headers,
    },
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & {
    message?: string;
    details?: { issue?: string }[];
  };
  if (!res.ok) {
    // ORDER_ALREADY_CAPTURED is success for our purposes (idempotent capture)
    if (json.details?.some((d) => d.issue === "ORDER_ALREADY_CAPTURED")) return json;
    throw new PaymentError(`PayPal error: ${json.message ?? res.status}`);
  }
  return json;
}

interface PayPalOrder {
  id: string;
  status: "CREATED" | "SAVED" | "APPROVED" | "VOIDED" | "COMPLETED" | "PAYER_ACTION_REQUIRED";
  links?: { rel: string; href: string }[];
  purchase_units?: {
    custom_id?: string;
    payments?: {
      captures?: { status: string; amount: { value: string; currency_code: string } }[];
    };
  }[];
}

export const paypalGateway: PaymentGateway & {
  captureOrder(orderId: string): Promise<{ transactionId?: string; status: GatewayStatus }>;
} = {
  method: "PAYPAL",

  isConfigured: () => Boolean(env().PAYPAL_CLIENT_ID && env().PAYPAL_CLIENT_SECRET),

  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    const order = await paypalFetch<PayPalOrder>("/v2/checkout/orders", {
      method: "POST",
      idempotencyKey: `deposit-${req.transactionId}`,
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            reference_id: req.transactionId,
            custom_id: req.transactionId,
            description: `${env().APP_NAME} balance top-up`,
            amount: { currency_code: "USD", value: req.amount },
          },
        ],
        application_context: {
          brand_name: env().APP_NAME,
          user_action: "PAY_NOW",
          shipping_preference: "NO_SHIPPING",
          return_url: req.successUrl,
          cancel_url: req.cancelUrl,
        },
      }),
    });
    const approve = order.links?.find((l) => l.rel === "approve" || l.rel === "payer-action");
    if (!approve) throw new PaymentError("PayPal did not return an approval link");
    return { externalId: order.id, redirectUrl: approve.href };
  },

  async fetchStatus(externalId: string): Promise<GatewayStatus> {
    const order = await paypalFetch<PayPalOrder>(
      `/v2/checkout/orders/${encodeURIComponent(externalId)}`,
    );
    return orderStatus(order);
  },

  /** Capture an approved order (called from the return URL and the APPROVED webhook). */
  async captureOrder(orderId: string) {
    const order = await paypalFetch<PayPalOrder>(
      `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
      {
        method: "POST",
        idempotencyKey: `capture-${orderId}`,
        body: "{}",
      },
    );
    // ORDER_ALREADY_CAPTURED returns an error body; re-read the order for the truth.
    const fresh = order.status
      ? order
      : await paypalFetch<PayPalOrder>(`/v2/checkout/orders/${encodeURIComponent(orderId)}`);
    return { transactionId: fresh.purchase_units?.[0]?.custom_id, status: orderStatus(fresh) };
  },
};

function orderStatus(order: PayPalOrder): GatewayStatus {
  const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
  if (order.status === "COMPLETED" && capture?.status === "COMPLETED") {
    return { state: "paid", paidAmount: capture.amount.value };
  }
  if (order.status === "VOIDED" || capture?.status === "DECLINED") return { state: "failed" };
  return { state: "pending" };
}

/** Verify a webhook via PayPal's verify-webhook-signature API. */
export async function verifyPayPalWebhook(headers: Headers, event: unknown): Promise<boolean> {
  const webhookId = env().PAYPAL_WEBHOOK_ID;
  if (!webhookId) return false;
  const res = await paypalFetch<{ verification_status: string }>(
    "/v1/notifications/verify-webhook-signature",
    {
      method: "POST",
      body: JSON.stringify({
        auth_algo: headers.get("paypal-auth-algo"),
        cert_url: headers.get("paypal-cert-url"),
        transmission_id: headers.get("paypal-transmission-id"),
        transmission_sig: headers.get("paypal-transmission-sig"),
        transmission_time: headers.get("paypal-transmission-time"),
        webhook_id: webhookId,
        webhook_event: event,
      }),
    },
  );
  return res.verification_status === "SUCCESS";
}
