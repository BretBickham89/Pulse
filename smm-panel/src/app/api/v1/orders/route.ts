import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/server/auth/api-keys";
import { parseBody, route } from "@/server/api/http";
import { getPublicOrder } from "@/server/api/public-api";
import { createOrder } from "@/server/orders/order-service";
import { createOrderSchema } from "@/server/orders/schemas";
import { rateLimitHeaders } from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  service: z.coerce.number().int().positive(),
  link: z.string(),
  quantity: z.coerce.number().int().positive().optional(),
  comments: z.string().optional(),
  runs: z.coerce.number().int().min(2).optional(),
  interval: z.coerce.number().int().min(1).optional(),
});

export const POST = route(async (req) => {
  const { user, rateLimit } = await authenticateApiKey(req.headers);
  const body = await parseBody(req, bodySchema, 64 * 1024);
  const idempotencyKey = req.headers.get("idempotency-key")?.slice(0, 100) || undefined;

  const input = createOrderSchema.parse({
    serviceId: body.service,
    link: body.link,
    quantity: body.quantity,
    comments: body.comments,
    dripfeed:
      body.runs && body.interval ? { runs: body.runs, intervalMinutes: body.interval } : undefined,
  });
  const order = await createOrder(input, { userId: user.id, source: "API", idempotencyKey });
  return NextResponse.json(
    { data: await getPublicOrder(user.id, order.publicId) },
    { status: 201, headers: rateLimitHeaders(rateLimit) },
  );
});
