import type { ApiKey, User } from "@prisma/client";
import { prisma } from "../db";
import { getSettings } from "../settings/settings";
import { randomToken, sha256 } from "../security/crypto";
import { clientIp } from "../security/ip";
import { enforceRateLimit, type RateLimitResult } from "../security/rate-limit";
import { AuthenticationError, ConflictError, ForbiddenError } from "../errors";

export const API_KEY_PREFIX = "psk_";

/**
 * API keys are 256-bit random tokens. Only the SHA-256 hash is stored (a fast hash is
 * appropriate for high-entropy secrets; bcrypt would make every API call slow).
 * The plaintext is shown to the user exactly once.
 */
export async function createApiKey(
  userId: string,
  name: string,
): Promise<{ key: string; record: ApiKey }> {
  const settings = await getSettings();
  const active = await prisma.apiKey.count({ where: { userId, revokedAt: null } });
  if (active >= settings.api.maxKeysPerUser) {
    throw new ConflictError(`You can have at most ${settings.api.maxKeysPerUser} active API keys`);
  }
  const key = `${API_KEY_PREFIX}${randomToken(32)}`;
  const record = await prisma.apiKey.create({
    data: {
      userId,
      name: name.trim().slice(0, 60) || "Default",
      prefix: key.slice(0, API_KEY_PREFIX.length + 6),
      keyHash: sha256(key),
      rateLimitPerMin: settings.api.defaultKeyRateLimitPerMin,
    },
  });
  return { key, record };
}

export async function revokeApiKey(userId: string, keyId: string): Promise<void> {
  await prisma.apiKey.updateMany({
    where: { id: keyId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export interface ApiPrincipal {
  user: Pick<User, "id" | "email" | "balance" | "role">;
  apiKey: Pick<ApiKey, "id" | "rateLimitPerMin">;
  rateLimit: RateLimitResult;
}

/**
 * Authenticate a public-API request via `X-Api-Key` (or `key` in the SMM v2 body).
 * Applies per-IP throttling *before* the DB lookup (cheap rejection of key-guessing),
 * then the per-key limit.
 */
export async function authenticateApiKey(
  headers: Headers,
  bodyKey?: string | null,
): Promise<ApiPrincipal> {
  const settings = await getSettings();
  const ip = clientIp(headers);
  await enforceRateLimit(`api:ip:${ip}`, settings.api.ipRequestsPerMinute, 60_000);

  const raw = headers.get("x-api-key") ?? bodyKey ?? "";
  if (!raw.startsWith(API_KEY_PREFIX) || raw.length > 100)
    throw new AuthenticationError("Invalid API key");

  const apiKey = await prisma.apiKey.findUnique({
    where: { keyHash: sha256(raw) },
    include: {
      user: { select: { id: true, email: true, balance: true, role: true, isBanned: true } },
    },
  });
  if (!apiKey || apiKey.revokedAt) throw new AuthenticationError("Invalid API key");
  if (apiKey.user.isBanned) throw new ForbiddenError("Account suspended");

  const rateLimit = await enforceRateLimit(`api:key:${apiKey.id}`, apiKey.rateLimitPerMin, 60_000);

  // Usage stats; not awaited on the hot path.
  void prisma.apiKey
    .update({
      where: { id: apiKey.id },
      data: { lastUsedAt: new Date(), lastUsedIp: ip, requestCount: { increment: 1 } },
    })
    .catch(() => undefined);

  return {
    user: apiKey.user,
    apiKey: { id: apiKey.id, rateLimitPerMin: apiKey.rateLimitPerMin },
    rateLimit,
  };
}
