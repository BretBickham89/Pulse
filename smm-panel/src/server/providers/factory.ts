import type { Provider } from "@prisma/client";
import { prisma } from "../db";
import { decrypt } from "../security/crypto";
import { leaseProxy } from "../proxies/pool";
import { NotFoundError } from "../errors";
import { SMMPanelProvider } from "./smm-panel-provider";
import { JSONAPIProvider } from "./json-api-provider";
import type { ProviderRuntimeConfig, SMMProvider } from "./types";

type ProviderRow = Pick<
  Provider,
  | "id"
  | "name"
  | "apiUrl"
  | "apiKeyEncrypted"
  | "apiType"
  | "rateLimitPerMinute"
  | "timeoutMs"
  | "useProxy"
  | "config"
  | "updatedAt"
>;

/**
 * Adapter instances are cached per provider and invalidated when the row's updatedAt
 * changes (so admin edits take effect without restarting workers).
 */
const cache = new Map<string, { version: number; adapter: SMMProvider }>();

export function buildProvider(row: ProviderRow): SMMProvider {
  const version = row.updatedAt.getTime();
  const cached = cache.get(row.id);
  if (cached && cached.version === version) return cached.adapter;

  const cfg: ProviderRuntimeConfig = {
    id: row.id,
    name: row.name,
    apiUrl: row.apiUrl,
    apiKey: decrypt(row.apiKeyEncrypted),
    rateLimitPerMinute: row.rateLimitPerMinute,
    timeoutMs: row.timeoutMs,
    useProxy: row.useProxy,
    config: row.config ?? undefined,
  };
  const dispatcher = async () => (await leaseProxy("health"))?.dispatcher;
  const adapter =
    row.apiType === "JSON"
      ? new JSONAPIProvider(cfg, dispatcher)
      : new SMMPanelProvider(cfg, dispatcher);
  cache.set(row.id, { version, adapter });
  return adapter;
}

export async function getProvider(
  providerId: string,
): Promise<{ row: Provider; adapter: SMMProvider }> {
  const row = await prisma.provider.findUnique({ where: { id: providerId } });
  if (!row) throw new NotFoundError("Provider");
  return { row, adapter: buildProvider(row) };
}
