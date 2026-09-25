import type { Redis } from "ioredis";
import { createRedis } from "../redis";

/**
 * One Redis pattern-subscription per web process, fanned out to SSE connections in
 * memory. Opening a Redis connection per browser tab would not scale.
 */
type Listener = (message: string) => void;

const globalForSub = globalThis as unknown as {
  orderSub?: { redis: Redis; listeners: Map<string, Set<Listener>> };
};

function hub() {
  if (!globalForSub.orderSub) {
    const redis = createRedis({ maxRetriesPerRequest: null });
    const listeners = new Map<string, Set<Listener>>();
    void redis.psubscribe("order-updates:*");
    redis.on("pmessage", (_pattern: string, channel: string, message: string) => {
      listeners.get(channel)?.forEach((fn) => fn(message));
    });
    globalForSub.orderSub = { redis, listeners };
  }
  return globalForSub.orderSub;
}

export function subscribe(channel: string, fn: Listener): () => void {
  const { listeners } = hub();
  const set = listeners.get(channel) ?? new Set<Listener>();
  set.add(fn);
  listeners.set(channel, set);
  return () => {
    set.delete(fn);
    if (set.size === 0) listeners.delete(channel);
  };
}
