import { NextResponse } from "next/server";
import { authenticateApiKey } from "@/server/auth/api-keys";
import { route } from "@/server/api/http";
import { rateLimitHeaders } from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const { user, rateLimit } = await authenticateApiKey(req.headers);
  return NextResponse.json(
    { balance: user.balance.toFixed(4), currency: "USD", email: user.email },
    { headers: rateLimitHeaders(rateLimit) },
  );
});
