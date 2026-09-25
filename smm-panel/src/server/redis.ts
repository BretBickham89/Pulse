import IORedis, { type Redis, type RedisOptions } from "ioredis";
import { env } from "./env";

const globalForRedis = globalThis as unknown as { redis?: Redis };

/** BullMQ requires maxRetriesPerRequest=null on connections it uses for blocking commands. */
export const bullConnectionOptions: RedisOptions = {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
};

export function createRedis(options: RedisOptions = {}): Redis {
  return new IORedis(env().REDIS_URL, { lazyConnect: false, ...options });
}

/** Shared general-purpose connection (rate limiting, caching, pub/sub publishing). */
export function redis(): Redis {
  if (!globalForRedis.redis) {
    globalForRedis.redis = createRedis({ maxRetriesPerRequest: 2 });
  }
  return globalForRedis.redis;
}
