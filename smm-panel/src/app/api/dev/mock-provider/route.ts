import { NextResponse } from "next/server";
import { redis } from "@/server/redis";

export const dynamic = "force-dynamic";

/**
 * DEVELOPMENT-ONLY mock wholesale provider implementing the SMM v2 API, so the complete
 * order pipeline (placement → polling → completion/partial → refunds) can be exercised
 * locally without real provider credentials. Disabled in production unless
 * ENABLE_MOCK_PROVIDER=true.
 *
 * Simulation: orders complete ~2 minutes after placement, delivering linearly. Links
 * containing "partial" end PARTIAL at 60%; links containing "reject" are refused.
 */
const MOCK_KEY = "mock-provider-key";
const DURATION_MS = 2 * 60_000;

const SERVICES = [
  {
    service: 1,
    name: "Mock Views",
    category: "Mock",
    type: "Default",
    rate: "0.10",
    min: 100,
    max: 100000,
    refill: false,
    cancel: true,
    dripfeed: true,
  },
  {
    service: 2,
    name: "Mock Followers",
    category: "Mock",
    type: "Default",
    rate: "0.80",
    min: 10,
    max: 5000,
    refill: true,
    cancel: false,
    dripfeed: true,
  },
  {
    service: 3,
    name: "Mock Likes",
    category: "Mock",
    type: "Default",
    rate: "0.30",
    min: 10,
    max: 20000,
    refill: false,
    cancel: true,
    dripfeed: false,
  },
  {
    service: 4,
    name: "Mock Custom Comments",
    category: "Mock",
    type: "Custom Comments",
    rate: "5.00",
    min: 1,
    max: 100,
    refill: false,
    cancel: false,
    dripfeed: false,
  },
];

interface MockOrder {
  id: number;
  service: number;
  link: string;
  quantity: number;
  createdAt: number;
  cancelled?: boolean;
}

function status(o: MockOrder) {
  const elapsed = Date.now() - o.createdAt;
  const partial = o.link.includes("partial");
  const target = partial ? Math.floor(o.quantity * 0.6) : o.quantity;
  const progress = Math.min(1, elapsed / DURATION_MS);
  const delivered = Math.floor(target * progress);
  let s =
    elapsed < 10_000 ? "Pending" : progress < 1 ? "In progress" : partial ? "Partial" : "Completed";
  if (o.cancelled) s = delivered > 0 ? "Partial" : "Canceled";
  const rate = Number(SERVICES.find((x) => x.service === o.service)?.rate ?? 0);
  return {
    charge: ((rate * o.quantity) / 1000).toFixed(4),
    start_count: "1000",
    status: s,
    remains: String(o.quantity - delivered),
    currency: "USD",
  };
}

async function load(id: string): Promise<MockOrder | null> {
  const raw = await redis().get(`mock:order:${id}`);
  return raw ? (JSON.parse(raw) as MockOrder) : null;
}

export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production" && process.env.ENABLE_MOCK_PROVIDER !== "true") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const text = await req.text();
  const p = Object.fromEntries(new URLSearchParams(text));
  if (p.key !== MOCK_KEY) return NextResponse.json({ error: "Invalid API key" });

  switch (p.action) {
    case "balance":
      return NextResponse.json({ balance: "1000.00", currency: "USD" });
    case "services":
      return NextResponse.json(SERVICES);
    case "add": {
      if (!p.link || p.link.includes("reject"))
        return NextResponse.json({ error: "Incorrect link" });
      const svc = SERVICES.find((s) => String(s.service) === p.service);
      if (!svc) return NextResponse.json({ error: "Incorrect service ID" });
      const quantity = p.comments ? p.comments.split("\n").length : Number(p.quantity);
      if (!(quantity >= svc.min && quantity <= svc.max))
        return NextResponse.json({ error: "Quantity out of range" });
      const id = await redis().incr("mock:order:seq");
      const order: MockOrder = {
        id: 100000 + id,
        service: svc.service,
        link: p.link,
        quantity,
        createdAt: Date.now(),
      };
      await redis().set(`mock:order:${order.id}`, JSON.stringify(order), "EX", 7 * 86400);
      return NextResponse.json({ order: order.id });
    }
    case "status": {
      if (p.orders) {
        const out: Record<string, unknown> = {};
        for (const id of p.orders.split(",")) {
          const o = await load(id);
          out[id] = o ? status(o) : { error: "Incorrect order ID" };
        }
        return NextResponse.json(out);
      }
      const o = await load(p.order ?? "");
      return NextResponse.json(o ? status(o) : { error: "Incorrect order ID" });
    }
    case "cancel": {
      const out = [];
      for (const id of (p.orders ?? "").split(",")) {
        const o = await load(id);
        if (o) {
          o.cancelled = true;
          await redis().set(`mock:order:${id}`, JSON.stringify(o), "EX", 7 * 86400);
        }
        out.push({ order: Number(id), cancel: o ? 1 : { error: "Incorrect order ID" } });
      }
      return NextResponse.json(out);
    }
    case "refill":
      return NextResponse.json({ refill: String(Date.now()) });
    case "refill_status":
      return NextResponse.json({ status: "Completed" });
    default:
      return NextResponse.json({ error: "Incorrect request" });
  }
}
