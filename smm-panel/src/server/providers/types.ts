/**
 * Provider abstraction. Every wholesale API is adapted to this interface so the order
 * pipeline never deals with provider-specific formats.
 */

/** Normalized provider-side order status */
export type ProviderOrderStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "PARTIAL" | "CANCELLED";

export interface ProviderService {
  externalServiceId: string;
  name: string;
  category: string;
  type: string;
  /** Provider's price per 1000 in its currency */
  rate: string;
  min: number;
  max: number;
  refill: boolean;
  cancel: boolean;
  dripfeed: boolean;
}

export interface OrderInput {
  externalServiceId: string;
  link: string;
  quantity: number;
  /** Newline-separated custom comments, for comment services */
  comments?: string;
  /** Native provider drip-feed (not used when the panel schedules parts itself) */
  runs?: number;
  interval?: number;
}

export interface PlaceOrderResult {
  orderId: string;
  status: string;
}

export interface StatusResponse {
  status: ProviderOrderStatus;
  /** Raw status string as returned by the provider, for logs */
  rawStatus: string;
  startCount: number | null;
  remains: number | null;
  /** What the provider charged us, if reported */
  charge: string | null;
}

/** Result of a multi-status call; per-order errors don't fail the whole batch. */
export type BatchStatusResult = Record<string, StatusResponse | { error: string }>;

export interface SMMProvider {
  readonly name: string;
  getBalance(): Promise<{ balance: string; currency: string }>;
  getServices(): Promise<ProviderService[]>;
  placeOrder(order: OrderInput): Promise<PlaceOrderResult>;
  checkOrderStatus(externalOrderId: string): Promise<StatusResponse>;
  /** Optional batched status (SMM v2 supports up to 100 ids per call) */
  checkOrderStatuses?(externalOrderIds: string[]): Promise<BatchStatusResult>;
  cancelOrder(externalOrderId: string): Promise<boolean>;
  /** Returns the provider refill id */
  requestRefill?(externalOrderId: string): Promise<string>;
  checkRefillStatus?(externalRefillId: string): Promise<string>;
}

export interface ProviderRuntimeConfig {
  id: string;
  name: string;
  apiUrl: string;
  apiKey: string;
  rateLimitPerMinute: number;
  timeoutMs: number;
  useProxy: boolean;
  /** Adapter-specific configuration (JSON API mapping) */
  config?: unknown;
}

const STATUS_MAP: Record<string, ProviderOrderStatus> = {
  pending: "PENDING",
  queued: "PENDING",
  "in progress": "PROCESSING",
  inprogress: "PROCESSING",
  in_progress: "PROCESSING",
  processing: "PROCESSING",
  active: "PROCESSING",
  running: "PROCESSING",
  completed: "COMPLETED",
  complete: "COMPLETED",
  done: "COMPLETED",
  success: "COMPLETED",
  partial: "PARTIAL",
  partially_completed: "PARTIAL",
  canceled: "CANCELLED",
  cancelled: "CANCELLED",
  refunded: "CANCELLED",
  failed: "CANCELLED",
  fail: "CANCELLED",
  error: "CANCELLED",
};

/** Map a provider's free-text status to our normalized enum. Unknown → PROCESSING (keep polling). */
export function normalizeStatus(
  raw: string,
  overrides?: Record<string, ProviderOrderStatus>,
): ProviderOrderStatus {
  const key = raw.trim().toLowerCase();
  return overrides?.[key] ?? STATUS_MAP[key] ?? "PROCESSING";
}

export function toIntOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}
