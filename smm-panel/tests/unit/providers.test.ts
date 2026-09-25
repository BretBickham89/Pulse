import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the network layer and the Redis-backed limiter so adapters are tested in isolation.
const fetchMock = vi.fn();
vi.mock("undici", () => ({
  fetch: (...args: unknown[]) => fetchMock(...args),
  ProxyAgent: class {},
}));
vi.mock("@/server/security/rate-limit", () => ({
  slidingWindow: vi.fn(async () => ({ allowed: true, remaining: 1, retryAfterMs: 0, limit: 1 })),
}));

import { SMMPanelProvider } from "@/server/providers/smm-panel-provider";
import { JSONAPIProvider, getPath } from "@/server/providers/json-api-provider";
import { normalizeStatus } from "@/server/providers/types";
import { rankCandidates, type Candidate } from "@/server/providers/router";
import { ProviderError } from "@/server/errors";
import { Prisma } from "@prisma/client";

const cfg = {
  id: "p1",
  name: "TestProv",
  apiUrl: "https://prov.test/api/v2",
  apiKey: "k",
  rateLimitPerMinute: 60,
  timeoutMs: 1000,
  useProxy: false,
};
const json = (body: unknown, status = 200) => ({ status, text: async () => JSON.stringify(body) });

beforeEach(() => {
  fetchMock.mockReset();
});

describe("SMMPanelProvider", () => {
  const provider = new SMMPanelProvider(cfg);

  it("sends a form-encoded add and returns the order id", async () => {
    fetchMock.mockResolvedValueOnce(json({ order: 23501 }));
    const res = await provider.placeOrder({
      externalServiceId: "5",
      link: "https://x",
      quantity: 100,
    });
    expect(res.orderId).toBe("23501");
    const body = new URLSearchParams(String(fetchMock.mock.calls[0]![1].body));
    expect(Object.fromEntries(body)).toMatchObject({
      key: "k",
      action: "add",
      service: "5",
      link: "https://x",
      quantity: "100",
    });
  });

  it("treats {error} as a rejection (fail over, don't retry)", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "Not enough funds on balance" }));
    const err = await provider
      .placeOrder({ externalServiceId: "5", link: "https://x", quantity: 100 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe("rejected");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a 5xx on placement as ambiguous and does not retry (no double orders)", async () => {
    fetchMock.mockResolvedValue(json({}, 502));
    const err = await provider
      .placeOrder({ externalServiceId: "5", link: "https://x", quantity: 100 })
      .catch((e) => e);
    expect(err.kind).toBe("ambiguous");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a timeout on placement as ambiguous", async () => {
    // What AbortSignal.timeout() actually rejects with
    fetchMock.mockRejectedValue(
      new DOMException("The operation was aborted due to timeout", "TimeoutError"),
    );
    const err = await provider
      .placeOrder({ externalServiceId: "5", link: "https://x", quantity: 100 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe("ambiguous");
  });

  it("retries placement when the connection was refused (request never sent)", async () => {
    fetchMock
      .mockRejectedValueOnce(
        Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }),
      )
      .mockResolvedValueOnce(json({ order: 1 }));
    await expect(
      provider.placeOrder({ externalServiceId: "5", link: "https://x", quantity: 1 }),
    ).resolves.toEqual({
      orderId: "1",
      status: "PENDING",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries idempotent status calls on 5xx", async () => {
    fetchMock
      .mockResolvedValueOnce(json({}, 500))
      .mockResolvedValueOnce(json({ status: "In progress", remains: "10", start_count: "5" }));
    const s = await provider.checkOrderStatus("9");
    expect(s).toMatchObject({ status: "PROCESSING", remains: 10, startCount: 5 });
  });

  it("parses batch status with per-order errors", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ "1": { status: "Completed", remains: "0" }, "2": { error: "Incorrect order ID" } }),
    );
    const res = await provider.checkOrderStatuses(["1", "2", "3"]);
    expect(res["1"]).toMatchObject({ status: "COMPLETED" });
    expect(res["2"]).toEqual({ error: "Incorrect order ID" });
    expect(res["3"]).toEqual({ error: "Missing from response" });
  });
});

describe("JSONAPIProvider", () => {
  const config = {
    headers: { Authorization: "Bearer {{key}}" },
    endpoints: {
      balance: { method: "GET", path: "/balance", map: { balance: "data.amount" } },
      services: {
        method: "GET",
        path: "/services",
        listPath: "items",
        map: { id: "sid", rate: "price" },
      },
      placeOrder: {
        method: "POST",
        path: "/orders",
        body: { service: "{{service}}", url: "{{link}}", qty: "{{quantity}}" },
        map: { orderId: "data.id" },
      },
      status: {
        method: "GET",
        path: "/orders/{{orderId}}",
        map: { status: "state", remains: "left" },
      },
    },
    statusMap: { delivering: "PROCESSING" },
  };
  const provider = new JSONAPIProvider({ ...cfg, apiUrl: "https://json.test/v1", config });

  it("maps request templates and response paths", async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { id: 77 } }));
    const res = await provider.placeOrder({
      externalServiceId: "9",
      link: "https://l",
      quantity: 250,
    });
    expect(res.orderId).toBe("77");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://json.test/v1/orders");
    expect(init.headers.Authorization).toBe("Bearer k");
    expect(JSON.parse(init.body)).toEqual({ service: "9", url: "https://l", qty: 250 });
  });

  it("url-encodes path placeholders and applies statusMap", async () => {
    fetchMock.mockResolvedValueOnce(json({ state: "delivering", left: 3 }));
    const s = await provider.checkOrderStatus("a/b");
    expect(fetchMock.mock.calls[0]![0]).toBe("https://json.test/v1/orders/a%2Fb");
    expect(s).toMatchObject({ status: "PROCESSING", remains: 3 });
  });

  it("rejects invalid config at construction", () => {
    expect(() => new JSONAPIProvider({ ...cfg, config: { endpoints: {} } })).toThrow(ProviderError);
  });

  it("getPath handles arrays and missing keys", () => {
    expect(getPath({ a: [{ b: 1 }] }, "a.0.b")).toBe(1);
    expect(getPath({ a: null }, "a.b.c")).toBeUndefined();
  });
});

describe("status normalization", () => {
  it.each([
    ["In progress", "PROCESSING"],
    ["Completed", "COMPLETED"],
    ["Canceled", "CANCELLED"],
    ["Partial", "PARTIAL"],
    ["Something new", "PROCESSING"],
  ])("%s → %s", (raw, expected) => expect(normalizeStatus(raw)).toBe(expected));
});

describe("provider routing", () => {
  const cand = (
    id: string,
    cost: string,
    ok: number,
    fail: number,
    health = "HEALTHY",
    priority = 0,
  ) =>
    ({
      id,
      costPer1000: new Prisma.Decimal(cost),
      successCount: ok,
      failureCount: fail,
      priority,
      provider: { health, priority: 0 },
    }) as unknown as Candidate;

  it("prefers cheaper providers at equal reliability", () => {
    expect(
      rankCandidates([cand("a", "1.0", 100, 0), cand("b", "0.8", 100, 0)]).map((c) => c.id),
    ).toEqual(["b", "a"]);
  });
  it("penalizes unreliable providers even if cheaper", () => {
    expect(
      rankCandidates([cand("cheap-flaky", "0.9", 50, 50), cand("solid", "1.0", 100, 0)])[0]!.id,
    ).toBe("solid");
  });
  it("penalizes degraded health", () => {
    expect(
      rankCandidates([cand("deg", "1.0", 10, 0, "DEGRADED"), cand("ok", "1.2", 10, 0)])[0]!.id,
    ).toBe("ok");
  });
  it("breaks ties with mapping priority", () => {
    expect(
      rankCandidates([cand("x", "1", 0, 0, "HEALTHY", 5), cand("y", "1", 0, 0, "HEALTHY", 1)])[0]!
        .id,
    ).toBe("y");
  });
});
