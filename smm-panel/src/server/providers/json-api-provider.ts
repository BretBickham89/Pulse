import { z } from "zod";
import type { Dispatcher } from "undici";
import { ProviderError } from "../errors";
import { providerRequest } from "./http";
import {
  normalizeStatus,
  toIntOrNull,
  type OrderInput,
  type PlaceOrderResult,
  type ProviderOrderStatus,
  type ProviderRuntimeConfig,
  type ProviderService,
  type SMMProvider,
  type StatusResponse,
} from "./types";

/**
 * Declarative adapter for custom JSON REST APIs. Instead of writing a class per vendor,
 * admins describe endpoints in `Provider.config`:
 *
 * {
 *   "headers": { "Authorization": "Bearer {{key}}" },
 *   "errorPath": "error.message",
 *   "endpoints": {
 *     "balance":  { "method": "GET",  "path": "/v1/balance", "map": { "balance": "data.amount", "currency": "data.currency" } },
 *     "services": { "method": "GET",  "path": "/v1/services", "listPath": "data",
 *                   "map": { "id": "id", "name": "title", "rate": "price_per_k", "min": "min", "max": "max", "category": "group" } },
 *     "placeOrder": { "method": "POST", "path": "/v1/orders",
 *                   "body": { "service_id": "{{service}}", "url": "{{link}}", "amount": "{{quantity}}" },
 *                   "map": { "orderId": "data.id", "status": "data.state" } },
 *     "status":   { "method": "GET",  "path": "/v1/orders/{{orderId}}",
 *                   "map": { "status": "data.state", "remains": "data.left", "startCount": "data.initial" } },
 *     "cancel":   { "method": "POST", "path": "/v1/orders/{{orderId}}/cancel", "map": { "success": "ok" } }
 *   },
 *   "statusMap": { "delivering": "PROCESSING", "finished": "COMPLETED" }
 * }
 *
 * `{{placeholders}}` are substituted (URL-encoded in paths). `map` values are dot paths.
 */
const endpointSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  path: z.string().startsWith("/"),
  body: z.record(z.unknown()).optional(),
  listPath: z.string().optional(),
  map: z.record(z.string()).default({}),
});

export const jsonProviderConfigSchema = z.object({
  headers: z.record(z.string()).default({}),
  errorPath: z.string().optional(),
  endpoints: z.object({
    balance: endpointSchema,
    services: endpointSchema,
    placeOrder: endpointSchema,
    status: endpointSchema,
    cancel: endpointSchema.optional(),
    refill: endpointSchema.optional(),
  }),
  statusMap: z
    .record(z.enum(["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "CANCELLED"]))
    .default({}),
});

export type JsonProviderConfig = z.infer<typeof jsonProviderConfigSchema>;
type Endpoint = z.infer<typeof endpointSchema>;

export function getPath(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj;
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    if (Array.isArray(acc) && /^\d+$/.test(key)) return acc[Number(key)];
    return (acc as Record<string, unknown>)[key];
  }, obj);
}

function interpolate(
  template: string,
  vars: Record<string, string | number | undefined>,
  encode: boolean,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const v = vars[name];
    if (v === undefined) return "";
    return encode ? encodeURIComponent(String(v)) : String(v);
  });
}

/** Substitute placeholders in a body template, preserving numeric types for whole-value placeholders. */
function interpolateBody(
  value: unknown,
  vars: Record<string, string | number | undefined>,
): unknown {
  if (typeof value === "string") {
    const whole = value.match(/^\{\{(\w+)\}\}$/);
    if (whole) return vars[whole[1]!];
    return interpolate(value, vars, false);
  }
  if (Array.isArray(value)) return value.map((v) => interpolateBody(v, vars));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolateBody(v, vars)]));
  }
  return value;
}

export class JSONAPIProvider implements SMMProvider {
  readonly name: string;
  private readonly config: JsonProviderConfig;

  constructor(
    private readonly cfg: ProviderRuntimeConfig,
    private readonly getDispatcher: () => Promise<Dispatcher | undefined> = async () => undefined,
  ) {
    this.name = cfg.name;
    const parsed = jsonProviderConfigSchema.safeParse(cfg.config);
    if (!parsed.success) {
      throw new ProviderError(cfg.name, `Invalid JSON provider config: ${parsed.error.message}`, {
        kind: "rejected",
      });
    }
    this.config = parsed.data;
  }

  private async call(
    endpoint: Endpoint,
    vars: Record<string, string | number | undefined>,
    idempotent: boolean,
  ): Promise<unknown> {
    const allVars = { ...vars, key: this.cfg.apiKey };
    const base = this.cfg.apiUrl.replace(/\/+$/, "");
    const url = base + interpolate(endpoint.path, allVars, true);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.config.headers))
      headers[k] = interpolate(v, allVars, false);

    let body: string | undefined;
    if (endpoint.body && endpoint.method !== "GET") {
      headers["content-type"] = "application/json";
      body = JSON.stringify(interpolateBody(endpoint.body, allVars));
    }

    const { json } = await providerRequest(this.cfg, {
      url,
      method: endpoint.method,
      headers,
      body,
      idempotent,
      dispatcher: this.cfg.useProxy ? await this.getDispatcher() : undefined,
    });

    const err = getPath(json, this.config.errorPath ?? "error");
    if (err) {
      throw new ProviderError(this.name, typeof err === "string" ? err : JSON.stringify(err), {
        kind: "rejected",
      });
    }
    return json;
  }

  private mapped(json: unknown, endpoint: Endpoint, field: string): unknown {
    return getPath(json, endpoint.map[field] ?? field);
  }

  async getBalance(): Promise<{ balance: string; currency: string }> {
    const ep = this.config.endpoints.balance;
    const json = await this.call(ep, {}, true);
    const balance = this.mapped(json, ep, "balance");
    if (balance === undefined || balance === null) {
      throw new ProviderError(this.name, "Balance not found in response", { kind: "rejected" });
    }
    return {
      balance: String(balance),
      currency: String(this.mapped(json, ep, "currency") ?? "USD"),
    };
  }

  async getServices(): Promise<ProviderService[]> {
    const ep = this.config.endpoints.services;
    const json = await this.call(ep, {}, true);
    const list = getPath(json, ep.listPath);
    if (!Array.isArray(list))
      throw new ProviderError(this.name, "Services list not found", { kind: "rejected" });
    return list.map((item) => ({
      externalServiceId: String(this.mapped(item, ep, "id")),
      name: String(this.mapped(item, ep, "name") ?? ""),
      category: String(this.mapped(item, ep, "category") ?? "Other"),
      type: String(this.mapped(item, ep, "type") ?? "Default"),
      rate: String(this.mapped(item, ep, "rate") ?? "0"),
      min: toIntOrNull(this.mapped(item, ep, "min")) ?? 1,
      max: toIntOrNull(this.mapped(item, ep, "max")) ?? 1_000_000,
      refill: Boolean(this.mapped(item, ep, "refill")),
      cancel: Boolean(this.mapped(item, ep, "cancel")),
      dripfeed: Boolean(this.mapped(item, ep, "dripfeed")),
    }));
  }

  async placeOrder(order: OrderInput): Promise<PlaceOrderResult> {
    const ep = this.config.endpoints.placeOrder;
    const json = await this.call(
      ep,
      {
        service: order.externalServiceId,
        link: order.link,
        quantity: order.quantity,
        comments: order.comments,
      },
      false,
    );
    const orderId = this.mapped(json, ep, "orderId");
    if (orderId === undefined || orderId === null) {
      throw new ProviderError(this.name, "No order id in response", { kind: "ambiguous" });
    }
    return {
      orderId: String(orderId),
      status: String(this.mapped(json, ep, "status") ?? "PENDING"),
    };
  }

  async checkOrderStatus(externalOrderId: string): Promise<StatusResponse> {
    const ep = this.config.endpoints.status;
    const json = await this.call(ep, { orderId: externalOrderId }, true);
    const rawStatus = String(this.mapped(json, ep, "status") ?? "");
    const charge = this.mapped(json, ep, "charge");
    return {
      status: normalizeStatus(
        rawStatus,
        this.config.statusMap as Record<string, ProviderOrderStatus>,
      ),
      rawStatus,
      remains: toIntOrNull(this.mapped(json, ep, "remains")),
      startCount: toIntOrNull(this.mapped(json, ep, "startCount")),
      charge: charge === undefined || charge === null ? null : String(charge),
    };
  }

  async cancelOrder(externalOrderId: string): Promise<boolean> {
    const ep = this.config.endpoints.cancel;
    if (!ep) throw new ProviderError(this.name, "Cancel is not supported", { kind: "rejected" });
    const json = await this.call(ep, { orderId: externalOrderId }, false);
    return Boolean(this.mapped(json, ep, "success") ?? true);
  }

  async requestRefill(externalOrderId: string): Promise<string> {
    const ep = this.config.endpoints.refill;
    if (!ep) throw new ProviderError(this.name, "Refill is not supported", { kind: "rejected" });
    const json = await this.call(ep, { orderId: externalOrderId }, false);
    return String(this.mapped(json, ep, "refillId") ?? externalOrderId);
  }
}
