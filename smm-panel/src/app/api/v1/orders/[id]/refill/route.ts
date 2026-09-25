import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/server/auth/api-keys";
import { route } from "@/server/api/http";
import { findOrderIdByPublicId } from "@/server/api/public-api";
import { requestRefill } from "@/server/orders/refills";
import { rateLimitHeaders } from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

export const POST = route<{ params: { id: string } }>(async (req, { params }) => {
  const { user, rateLimit } = await authenticateApiKey(req.headers);
  const publicId = z.coerce.number().int().positive().parse(params.id);
  const orderId = await findOrderIdByPublicId(user.id, publicId);
  const refills = await requestRefill(orderId, { userId: user.id });
  return NextResponse.json(
    { data: { refills: refills.length } },
    { status: 202, headers: rateLimitHeaders(rateLimit) },
  );
});
