import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

/**
 * Edge middleware — the first line of defence for every request:
 *  1. HTTPS enforcement (behind a TLS-terminating proxy)
 *  2. Nonce-based Content-Security-Policy (Next attaches the nonce to its own scripts)
 *  3. CSRF: state-changing requests to cookie-authenticated endpoints must be same-origin
 *     (server actions get this check from Next itself; this covers route handlers)
 *  4. CORS for the public API
 *  5. Auth gating for the dashboard and admin areas (role checked again server-side)
 */
const USER_PREFIXES = [
  "/dashboard",
  "/services",
  "/orders",
  "/funds",
  "/api-access",
  "/tickets",
  "/subscriptions",
  "/bulk",
];
const ADMIN_PREFIX = "/admin";
/** Authenticated by API key or signature, not cookies → exempt from origin checks */
const CSRF_EXEMPT = [
  "/api/v1/",
  "/api/v2",
  "/api/webhooks/",
  "/api/auth/",
  "/api/payments/paypal/return",
  "/api/dev/",
];

function buildCsp(nonce: string, isDev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://cdn.jsdelivr.net${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...((process.env.APP_URL ?? "").startsWith("https://") ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = (process.env.CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Api-Key, Idempotency-Key",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isDev = process.env.NODE_ENV !== "production";

  // 1. HTTPS — only when the public URL is HTTPS (so plain-HTTP local/prod-mode runs work)
  const enforceHttps = !isDev && (process.env.APP_URL ?? "").startsWith("https://");
  if (enforceHttps && req.headers.get("x-forwarded-proto") === "http") {
    const url = req.nextUrl.clone();
    url.protocol = "https:";
    return NextResponse.redirect(url, 308);
  }

  // 4. CORS preflight for the public API
  if (pathname.startsWith("/api/v1/") && req.method === "OPTIONS") {
    return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
  }

  // 3. CSRF origin check for cookie-authenticated mutations
  if (
    pathname.startsWith("/api/") &&
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    !CSRF_EXEMPT.some((p) => pathname.startsWith(p))
  ) {
    const origin = req.headers.get("origin");
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (!origin || !host || new URL(origin).host !== host) {
      return NextResponse.json(
        { error: { code: "forbidden", message: "Cross-origin request blocked" } },
        { status: 403 },
      );
    }
  }

  // 5. Auth gating
  const needsUser = USER_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const needsAdmin = pathname === ADMIN_PREFIX || pathname.startsWith(`${ADMIN_PREFIX}/`);
  if (needsUser || needsAdmin) {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    if (!token) {
      const url = new URL("/login", req.url);
      url.searchParams.set("callbackUrl", pathname);
      return NextResponse.redirect(url);
    }
    if (needsAdmin && token.role !== "ADMIN")
      return NextResponse.redirect(new URL("/dashboard", req.url));
  }

  // 2. CSP with per-request nonce (skipped for API responses, which are JSON)
  if (pathname.startsWith("/api/")) {
    const res = NextResponse.next();
    for (const [k, v] of Object.entries(corsHeaders(req.headers.get("origin"))))
      res.headers.set(k, v);
    return res;
  }
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce, isDev);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  matcher: [
    // Everything except static assets
    "/((?!_next/static|_next/image|favicon.ico|robots.txt).*)",
  ],
};
