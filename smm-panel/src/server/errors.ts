/**
 * Domain error hierarchy. Route handlers map these to HTTP responses via
 * `toErrorResponse`; anything that is not an AppError is treated as a 500 and
 * its message is never exposed to clients.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  /** Safe to show to end users */
  readonly expose: boolean;

  constructor(
    message: string,
    opts: { status?: number; code?: string; details?: unknown; expose?: boolean } = {},
  ) {
    super(message);
    this.name = new.target.name;
    this.status = opts.status ?? 500;
    this.code = opts.code ?? "internal_error";
    this.details = opts.details;
    this.expose = opts.expose ?? this.status < 500;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, { status: 422, code: "validation_error", details });
  }
}

export class AuthenticationError extends AppError {
  constructor(message = "Authentication required") {
    super(message, { status: 401, code: "unauthenticated" });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have access to this resource") {
    super(message, { status: 403, code: "forbidden" });
  }
}

export class NotFoundError extends AppError {
  constructor(resource = "Resource") {
    super(`${resource} not found`, { status: 404, code: "not_found" });
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, { status: 409, code: "conflict" });
  }
}

export class InsufficientFundsError extends AppError {
  constructor(required: string, available: string) {
    super(`Insufficient balance: order costs $${required}, available $${available}`, {
      status: 402,
      code: "insufficient_funds",
      details: { required, available },
    });
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number, message = "Too many requests") {
    super(message, { status: 429, code: "rate_limited", details: { retryAfterSeconds } });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message: string) {
    super(message, { status: 503, code: "service_unavailable", expose: true });
  }
}

/**
 * How a provider failure should be handled:
 *  - transient: request did not take effect (connection refused, 429, explicit 503) → retry same provider
 *  - rejected:  provider answered with an error (bad link, no funds, disabled service) → fail over
 *  - ambiguous: request may have taken effect (timeout / 5xx after send) → never blindly retry
 *               non-idempotent calls; route to admin review to avoid double placement
 */
export type ProviderErrorKind = "transient" | "rejected" | "ambiguous";

export class ProviderError extends AppError {
  readonly kind: ProviderErrorKind;
  readonly providerName: string;
  constructor(
    providerName: string,
    message: string,
    opts: { kind: ProviderErrorKind; cause?: unknown },
  ) {
    super(`[${providerName}] ${message}`, { status: 502, code: "provider_error", expose: false });
    this.kind = opts.kind;
    this.providerName = providerName;
    if (opts.cause) this.cause = opts.cause;
  }

  get retryable(): boolean {
    return this.kind === "transient";
  }
}

export class PaymentError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, { status: 400, code: "payment_error", details });
  }
}

export class WebhookVerificationError extends AppError {
  constructor(message = "Invalid webhook signature") {
    super(message, { status: 400, code: "invalid_signature" });
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
