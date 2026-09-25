import type { PaymentMethod } from "@prisma/client";

export interface CheckoutRequest {
  transactionId: string;
  /** USD, 2 decimal places */
  amount: string;
  userEmail: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSession {
  externalId: string;
  redirectUrl: string;
}

export type GatewayPaymentState = "paid" | "pending" | "failed" | "expired";

export interface GatewayStatus {
  state: GatewayPaymentState;
  /** Amount actually paid in USD, when known */
  paidAmount?: string;
}

/** Common contract for payment gateways used by deposits and reconciliation. */
export interface PaymentGateway {
  readonly method: PaymentMethod;
  isConfigured(): boolean;
  createCheckout(req: CheckoutRequest): Promise<CheckoutSession>;
  /** Server-side lookup used by the reconciliation job for missed webhooks */
  fetchStatus(externalId: string): Promise<GatewayStatus>;
}
