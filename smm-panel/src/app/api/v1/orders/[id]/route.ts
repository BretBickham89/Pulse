import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/server/auth/api-keys";
import { route } from "@/server/api/http";
import { getPublicOrder } from "@/server/api/public-api";
import { rateLimitHeaders } from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

export const GET = route<{ params: { id: string } }>(async (req, { params }) => {
  const { user, rateLimit } = await authenticateApiKey(req.headers);
  const id = z.coerce.number().int().positive().parse(params.id);
  return NextResponse.json(
    { data: await getPublicOrder(user.id, id) },
    { headers: rateLimitHeaders(rateLimit) },
  );
});
