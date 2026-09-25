import { NextResponse } from "next/server";
import { authenticateApiKey } from "@/server/auth/api-keys";
import { route } from "@/server/api/http";
import { listPublicServices } from "@/server/api/public-api";
import { rateLimitHeaders } from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const { rateLimit } = await authenticateApiKey(req.headers);
  return NextResponse.json(
    { data: await listPublicServices() },
    { headers: rateLimitHeaders(rateLimit) },
  );
});
