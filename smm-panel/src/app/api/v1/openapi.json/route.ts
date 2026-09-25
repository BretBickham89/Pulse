import { NextResponse } from "next/server";
import { openApiDocument } from "@/server/api/openapi";
import { env } from "@/server/env";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(openApiDocument(env().APP_URL), {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" },
  });
}
