import type { Dispatcher } from "undici";
import { ProviderError } from "../errors";
import { providerRequest } from "./http";
import {
  normalizeStatus,
  toIntOrNull,
  type BatchStatusResult,
  type OrderInput,
  type PlaceOrderResult,
  type ProviderRuntimeConfig,
  type ProviderService,
  type SMMProvider,
  type StatusResponse,
} from "./types";

type Json = Record<string, unknown>;

/**
 * Adapter for the de-facto standard SMM panel API ("API v2"):
 *   POST {apiUrl}  (application/x-www-form-urlencoded)
 *   key=...&action=services|add|status|refill|refill_status|cancel|balance
 * Errors come back as HTTP 200 with `{ "error": "..." }`.
 */
export class SMMPanelProvider implements SMMProvider {
  readonly name: string;

  constructor(
    private readonly cfg: ProviderRuntimeConfig,
    private readonly getDispatcher: () => Promise<Dispatcher | undefined> = async () => undefined,
  ) {
    this.name = cfg.name;
  }

  private async call<T = unknown>(
    action: string,
    params: Record<string, string | number | undefined>,
    idempotent: boolean,
  ): Promise<T> {
    const body = new URLSearchParams({ key: this.cfg.apiKey, action });
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "") body.set(k, String(v));
    }
    const { json } = await providerRequest(this.cfg, {
      url: this.cfg.apiUrl,
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      idempotent,
      dispatcher: this.cfg.useProxy ? await this.getDispatcher() : undefined,
    });
    if (json && typeof json === "object" && !Array.isArray(json) && "error" in json) {
      throw new ProviderError(this.name, String((json as Json).error), { kind: "rejected" });
    }
    return json as T;
  }

  async getBalance(): Promise<{ balance: string; currency: string }> {
    const res = await this.call<Json>("balance", {}, true);
    if (res?.balance === undefined)
      throw new ProviderError(this.name, "Malformed balance response", { kind: "rejected" });
    return { balance: String(res.balance), currency: String(res.currency ?? "USD") };
  }

  async getServices(): Promise<ProviderService[]> {
    const res = await this.call<Json[]>("services", {}, true);
    if (!Array.isArray(res))
      throw new ProviderError(this.name, "Malformed services response", { kind: "rejected" });
    return res
      .filter((s) => s && s.service !== undefined)
      .map((s) => ({
        externalServiceId: String(s.service),
        name: String(s.name ?? ""),
        category: String(s.category ?? "Other"),
        type: String(s.type ?? "Default"),
        rate: String(s.rate ?? "0"),
        min: toIntOrNull(s.min) ?? 1,
        max: toIntOrNull(s.max) ?? 1_000_000,
        refill: s.refill === true || s.refill === 1 || s.refill === "1",
        cancel: s.cancel === true || s.cancel === 1 || s.cancel === "1",
        dripfeed: s.dripfeed === true || s.dripfeed === 1 || s.dripfeed === "1",
      }));
  }

  async placeOrder(order: OrderInput): Promise<PlaceOrderResult> {
    const res = await this.call<Json>(
      "add",
      {
        service: order.externalServiceId,
        link: order.link,
        quantity: order.comments ? undefined : order.quantity,
        comments: order.comments,
        runs: order.runs,
        interval: order.interval,
      },
      false,
    );
    if (res?.order === undefined || res.order === null) {
      // 200 without an order id: we can't know whether it was placed.
      throw new ProviderError(this.name, "No order id in response", { kind: "ambiguous" });
    }
    return { orderId: String(res.order), status: "PENDING" };
  }

  private parseStatus(s: Json): StatusResponse {
    const rawStatus = String(s.status ?? "");
    return {
      status: normalizeStatus(rawStatus),
      rawStatus,
      startCount: toIntOrNull(s.start_count),
      remains: toIntOrNull(s.remains),
      charge: s.charge !== undefined && s.charge !== null ? String(s.charge) : null,
    };
  }

  async checkOrderStatus(externalOrderId: string): Promise<StatusResponse> {
    const res = await this.call<Json>("status", { order: externalOrderId }, true);
    return this.parseStatus(res);
  }

  async checkOrderStatuses(externalOrderIds: string[]): Promise<BatchStatusResult> {
    if (externalOrderIds.length === 0) return {};
    const res = await this.call<Record<string, Json>>(
      "status",
      { orders: externalOrderIds.join(",") },
      true,
    );
    const out: BatchStatusResult = {};
    for (const id of externalOrderIds) {
      const entry = res?.[id];
      if (!entry) out[id] = { error: "Missing from response" };
      else if ("error" in entry) out[id] = { error: String(entry.error) };
      else out[id] = this.parseStatus(entry);
    }
    return out;
  }

  async cancelOrder(externalOrderId: string): Promise<boolean> {
    const res = await this.call<Json[] | Json>("cancel", { orders: externalOrderId }, false);
    const entry = Array.isArray(res) ? res[0] : res;
    const cancel = entry?.cancel;
    if (cancel && typeof cancel === "object" && "error" in cancel) {
      throw new ProviderError(this.name, String((cancel as Json).error), { kind: "rejected" });
    }
    return Boolean(cancel);
  }

  async requestRefill(externalOrderId: string): Promise<string> {
    const res = await this.call<Json>("refill", { order: externalOrderId }, false);
    if (res?.refill === undefined)
      throw new ProviderError(this.name, "No refill id in response", { kind: "ambiguous" });
    return String(res.refill);
  }

  async checkRefillStatus(externalRefillId: string): Promise<string> {
    const res = await this.call<Json>("refill_status", { refill: externalRefillId }, true);
    return String(res?.status ?? "Pending");
  }
}
