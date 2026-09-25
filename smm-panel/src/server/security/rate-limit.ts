import { randomUUID } from "node:crypto";
import { redis } from "../redis";
import { RateLimitError } from "../errors";

/**
 * Redis-backed limiters shared by every app instance and worker.
 *
 * `express-rate-limit` only works on Express middleware chains; Next.js route handlers
 * need a storage-agnostic limiter, and in-memory limiters break under horizontal scaling.
 * These use atomic Lua scripts so concurrent requests can't race past the limit.
 */

// Sliding-window log: exact, O(log n) per call, memory bounded by `limit`.
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, window)
  return {1, limit - count - 1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local retry = window
if oldest[2] then retry = tonumber(oldest[2]) + window - now end
return {0, 0, retry}
`;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Milliseconds until a slot frees up (0 when allowed) */
  retryAfterMs: number;
  limit: number;
}

export async function slidingWindow(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const res = (await redis().eval(
    SLIDING_WINDOW_LUA,
    1,
    `rl:${key}`,
    Date.now(),
    windowMs,
    limit,
    randomUUID(),
  )) as [number, number, number];
  return { allowed: res[0] === 1, remaining: res[1], retryAfterMs: Math.max(0, res[2]), limit };
}

/** Throws RateLimitError when the limit is exceeded. */
export async function enforceRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  message?: string,
): Promise<RateLimitResult> {
  const result = await slidingWindow(key, limit, windowMs);
  if (!result.allowed) {
    throw new RateLimitError(Math.ceil(result.retryAfterMs / 1000), message);
  }
  return result;
}

/**
 * Minimum spacing between actions (velocity control). Returns 0 if the caller may proceed
 * now (and reserves the slot), otherwise the milliseconds to wait.
 */
export async function acquireSpacing(key: string, minDelayMs: number): Promise<number> {
  if (minDelayMs <= 0) return 0;
  const ok = await redis().set(`sp:${key}`, "1", "PX", minDelayMs, "NX");
  if (ok === "OK") return 0;
  const ttl = await redis().pttl(`sp:${key}`);
  return ttl > 0 ? ttl : minDelayMs;
}

/** Fixed daily counter (UTC day). Returns the count after increment. */
export async function incrementDailyCounter(key: string): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const fullKey = `daily:${key}:${day}`;
  const count = await redis().incr(fullKey);
  if (count === 1) await redis().expire(fullKey, 60 * 60 * 26);
  return count;
}

export async function decrementDailyCounter(key: string): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  await redis().decr(`daily:${key}:${day}`);
}

export function rateLimitHeaders(r: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(r.limit),
    "X-RateLimit-Remaining": String(r.remaining),
  };
  if (!r.allowed) headers["Retry-After"] = String(Math.ceil(r.retryAfterMs / 1000));
  return headers;
}
