import type { Dispatcher } from "undici";
import { prisma } from "../db";
import { redis } from "../redis";
import { decrypt } from "../security/crypto";
import { proxyDispatcher } from "../providers/http";
import { childLogger } from "../observability/logger";

const log = childLogger({ module: "proxy-pool" });

export type ProxyStrategy = "round-robin" | "health";

export interface LeasedProxy {
  id: string;
  displayHost: string;
  dispatcher: Dispatcher;
}

/** A proxy is benched after this many consecutive-ish failures (reset on success). */
const MAX_FAILS = 5;

/**
 * Proxy selection for outbound calls that should not originate from the app's IP
 * (provider APIs flagged `useProxy`, link reachability checks).
 *
 *  - round-robin: shared Redis cursor → even spread across instances
 *  - health: prefer the lowest failure ratio, then lowest latency
 */
export async function leaseProxy(
  strategy: ProxyStrategy = "health",
  exclude: string[] = [],
): Promise<LeasedProxy | null> {
  const proxies = await prisma.proxy.findMany({
    where: { isActive: true, failCount: { lt: MAX_FAILS }, id: { notIn: exclude } },
    orderBy: { createdAt: "asc" },
  });
  if (proxies.length === 0) return null;

  let chosen = proxies[0]!;
  if (strategy === "round-robin") {
    const cursor = await redis().incr("proxy:rr");
    chosen = proxies[cursor % proxies.length]!;
  } else {
    chosen = [...proxies].sort((a, b) => {
      const ra = a.failCount / (a.successCount + a.failCount + 1);
      const rb = b.failCount / (b.successCount + b.failCount + 1);
      if (ra !== rb) return ra - rb;
      return (a.lastLatencyMs ?? 1e9) - (b.lastLatencyMs ?? 1e9);
    })[0]!;
  }

  return {
    id: chosen.id,
    displayHost: chosen.displayHost,
    dispatcher: proxyDispatcher(decrypt(chosen.urlEncrypted)),
  };
}

export async function reportProxyResult(
  id: string,
  ok: boolean,
  latencyMs?: number,
  error?: string,
): Promise<void> {
  await prisma.proxy.update({
    where: { id },
    data: ok
      ? {
          successCount: { increment: 1 },
          failCount: 0,
          lastLatencyMs: latencyMs,
          lastUsedAt: new Date(),
          lastError: null,
        }
      : { failCount: { increment: 1 }, lastUsedAt: new Date(), lastError: error?.slice(0, 500) },
  });
}

/**
 * Run `fn` through a proxy, rotating to a different proxy on failure.
 * Falls back to a direct connection when no proxies are configured.
 */
export async function withProxyRotation<T>(
  fn: (dispatcher: Dispatcher | undefined) => Promise<T>,
  opts: { attempts?: number; strategy?: ProxyStrategy } = {},
): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const tried: string[] = [];
  let lastError: unknown;

  for (let i = 0; i < attempts; i++) {
    const proxy = await leaseProxy(opts.strategy, tried);
    if (!proxy) {
      if (tried.length === 0) return fn(undefined); // no proxies configured
      break;
    }
    tried.push(proxy.id);
    const started = Date.now();
    try {
      const result = await fn(proxy.dispatcher);
      await reportProxyResult(proxy.id, true, Date.now() - started);
      return result;
    } catch (err) {
      lastError = err;
      await reportProxyResult(proxy.id, false, undefined, (err as Error).message);
      log.warn(
        { proxy: proxy.displayHost, err: (err as Error).message },
        "proxy request failed, rotating",
      );
    }
  }
  throw lastError ?? new Error("All proxies failed");
}

/** Parse and validate a proxy URL; returns the safe-to-display host. */
export function parseProxyUrl(raw: string): { url: string; displayHost: string } {
  const url = new URL(raw.trim());
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("Proxy must be http:// or https://");
  if (!url.hostname || !url.port) throw new Error("Proxy must include host and port");
  return { url: url.toString(), displayHost: `${url.hostname}:${url.port}` };
}
