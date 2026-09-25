import {
  fetch as undiciFetch,
  ProxyAgent,
  type Dispatcher,
  type RequestInit as UndiciRequestInit,
} from "undici";
import { ProviderError } from "../errors";
import { slidingWindow } from "../security/rate-limit";
import { childLogger } from "../observability/logger";
import { sleep } from "@/lib/utils";
import type { ProviderRuntimeConfig } from "./types";

const log = childLogger({ module: "provider-http" });

/** Errors where the request provably never reached the provider → safe to retry anything. */
const PRE_SEND_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export interface ProviderRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: string | URLSearchParams;
  /**
   * Idempotent calls (balance/services/status) retry on any transient failure.
   * Non-idempotent calls (add/cancel/refill) only retry when the request provably never
   * reached the provider; otherwise the error is surfaced as `ambiguous`.
   */
  idempotent: boolean;
  maxRetries?: number;
  /** Proxy dispatcher (resolved by the caller from the proxy pool) */
  dispatcher?: Dispatcher;
}

export interface ProviderHttpResponse {
  status: number;
  json: unknown;
  durationMs: number;
}

/** Exponential backoff with full jitter: random(0, base·2^attempt), capped. */
export function backoffDelay(attempt: number, baseMs = 500, capMs = 10_000): number {
  const exp = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.floor(Math.random() * exp);
}

/**
 * Per-provider rate limit gate. Waits up to `maxWaitMs` for a slot, otherwise throws a
 * transient error so the queue re-schedules the job with backoff.
 */
async function acquireProviderSlot(cfg: ProviderRuntimeConfig, maxWaitMs = 15_000): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    const r = await slidingWindow(`provider:${cfg.id}`, cfg.rateLimitPerMinute, 60_000);
    if (r.allowed) return;
    if (Date.now() + r.retryAfterMs > deadline) {
      throw new ProviderError(cfg.name, "Local rate limit reached for provider", {
        kind: "transient",
      });
    }
    await sleep(r.retryAfterMs + 25);
  }
}

function errorCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.cause?.code ?? e?.code;
}

export async function providerRequest(
  cfg: ProviderRuntimeConfig,
  opts: ProviderRequestOptions,
): Promise<ProviderHttpResponse> {
  const maxRetries = opts.maxRetries ?? (opts.idempotent ? 3 : 2);

  for (let attempt = 0; ; attempt++) {
    await acquireProviderSlot(cfg);
    const started = Date.now();
    try {
      const init: UndiciRequestInit = {
        method: opts.method ?? "POST",
        headers: { "user-agent": "PulseSMM/1.0", accept: "application/json", ...opts.headers },
        body: opts.body,
        signal: AbortSignal.timeout(cfg.timeoutMs),
        dispatcher: opts.dispatcher,
      };
      const res = await undiciFetch(opts.url, init);
      const durationMs = Date.now() - started;
      const text = await res.text();

      if (res.status === 429 || res.status === 503) {
        // Explicit "not now" — the request was not processed.
        throw new ProviderError(cfg.name, `HTTP ${res.status}`, { kind: "transient" });
      }
      if (res.status >= 500) {
        throw new ProviderError(cfg.name, `HTTP ${res.status}`, {
          kind: opts.idempotent ? "transient" : "ambiguous",
        });
      }

      let json: unknown;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        throw new ProviderError(cfg.name, `Invalid JSON response (HTTP ${res.status})`, {
          kind: opts.idempotent ? "transient" : "ambiguous",
        });
      }
      if (res.status >= 400 && !(json && typeof json === "object" && "error" in json)) {
        throw new ProviderError(cfg.name, `HTTP ${res.status}`, { kind: "rejected" });
      }
      return { status: res.status, json, durationMs };
    } catch (err) {
      const providerErr = classify(cfg.name, err, opts.idempotent);
      const canRetry = providerErr.kind === "transient" && attempt < maxRetries;
      if (!canRetry) throw providerErr;
      const delay = backoffDelay(attempt);
      log.warn(
        { provider: cfg.name, attempt, delay, err: providerErr.message },
        "retrying provider request",
      );
      await sleep(delay);
    }
  }
}

function classify(name: string, err: unknown, idempotent: boolean): ProviderError {
  if (err instanceof ProviderError) return err;
  const code = errorCode(err);
  if (code && PRE_SEND_ERROR_CODES.has(code)) {
    return new ProviderError(name, `Connection failed (${code})`, {
      kind: "transient",
      cause: err,
    });
  }
  const isTimeout =
    (err as Error)?.name === "TimeoutError" || (err as Error)?.name === "AbortError";
  const message = isTimeout ? "Request timed out" : `Network error${code ? ` (${code})` : ""}`;
  return new ProviderError(name, message, {
    kind: idempotent ? "transient" : "ambiguous",
    cause: err,
  });
}

/** Proxy dispatcher cache (one pool per proxy URL). */
const proxyAgents = new Map<string, ProxyAgent>();
export function proxyDispatcher(proxyUrl: string): Dispatcher {
  let agent = proxyAgents.get(proxyUrl);
  if (!agent) {
    agent = new ProxyAgent(proxyUrl);
    proxyAgents.set(proxyUrl, agent);
  }
  return agent;
}
