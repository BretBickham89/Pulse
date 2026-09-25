import { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { redis } from "@/server/redis";

export const dynamic = "force-dynamic";

/** Liveness/readiness probe for load balancers and container orchestrators. */
export async function GET() {
  const checks = await Promise.allSettled([prisma.$queryRaw`SELECT 1`, redis().ping()]);
  const [db, cache] = checks.map((c) => c.status === "fulfilled");
  const ok = db && cache;
  return NextResponse.json(
    { status: ok ? "ok" : "degraded", db, redis: cache },
    { status: ok ? 200 : 503 },
  );
}
