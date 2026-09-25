# Pulse SMM Panel

A full-stack social-media-marketing reseller panel: customers buy engagement services, the
platform routes each order to the best wholesale provider, tracks delivery, and refunds
anything that isn't delivered — automatically.

**Stack:** Next.js 14 (App Router) · TypeScript (strict) · Tailwind + shadcn/ui · PostgreSQL + Prisma ·
Redis + BullMQ · NextAuth (JWT) · Stripe / PayPal / Coinbase Commerce · Pino · Vitest · Docker

---

## Contents

- [Quick start](#quick-start)
- [Architecture](#architecture)
- [Order lifecycle](#order-lifecycle)
- [Public API](#public-api)
- [Webhooks](#webhooks)
- [Security](#security)
- [Configuration](#configuration)
- [Testing](#testing)
- [Deployment](#deployment)
- [Design decisions and trade-offs](#design-decisions-and-trade-offs)
- [Compliance](#compliance)

---

## Quick start

### Docker (full stack)

```bash
cp .env.example .env
# Set these two to random values:
#   ENCRYPTION_KEY=$(openssl rand -base64 32)
#   NEXTAUTH_SECRET=$(openssl rand -base64 32)
docker compose up --build
```

The `migrate` container runs migrations and the seed, then `web` (http://localhost:3000)
and `worker` start. Look for the seed's log line: it prints the admin's generated password
when `SEED_ADMIN_PASSWORD` is empty.

The seed also creates a **dev-only mock provider** (`/api/dev/mock-provider`) with sample
services, so you can place orders and watch them move through the pipeline without
real provider credentials. Orders finish in about 2 minutes. A link containing `partial`
ends PARTIAL at 60%, and one containing `reject` gets rejected by the provider.

### Local development

```bash
npm install
cp .env.example .env              # fill ENCRYPTION_KEY and NEXTAUTH_SECRET
docker compose up -d postgres redis
npm run db:migrate                # prisma migrate dev
npm run db:seed
npm run dev                       # web on :3000
npm run worker:dev                # in a second terminal
```

| Script                                                       | Purpose                                                           |
| ------------------------------------------------------------ | ----------------------------------------------------------------- |
| `npm run dev` / `build` / `start`                            | Next.js                                                           |
| `npm run worker`                                             | Background worker (placement, polling, health checks, schedulers) |
| `npm test`                                                   | Unit tests. Set `TEST_DATABASE_URL` to also run integration tests |
| `npm run lint` · `typecheck` · `format`                      | ESLint · `tsc --noEmit` · Prettier                                |
| `npm run db:migrate` · `db:deploy` · `db:seed` · `db:studio` | Prisma                                                            |

---

## Architecture

```
                ┌───────────────────────── Next.js (web) ─────────────────────────┐
 Browser ──────▶│ middleware: CSP nonce · CSRF origin check · auth gate · HTTPS   │
                │ RSC pages + Server Actions (dashboard, admin)                    │
 API clients ──▶│ /api/v1 (REST, X-Api-Key) · /api/v2 (SMM-panel compatible)       │
 Gateways ─────▶│ /api/webhooks/{stripe,paypal,coinbase,providers/:id}             │
                │ /api/orders/stream (SSE) ◀── Redis pub/sub                       │
                └───────┬──────────────────────────────┬──────────────────────────┘
                        │ Prisma                       │ enqueue
                        ▼                              ▼
                  PostgreSQL ◀──────────────────── Redis (BullMQ, rate limits, locks)
                        ▲                              │
                        │                              ▼
                ┌───────┴──────────── worker (horizontally scalable) ─────────────┐
                │ order-placement: route → place → failover (concurrency N)       │
                │ maintenance (repeatable): status-sync 1m · dispatch-due 30s ·   │
                │   provider-health 5m · subscriptions 1m · auto-refill 1h ·      │
                │   refill-sync 10m · payment-reconcile 15m · prune 24h           │
                └────────────────────────────────┬────────────────────────────────┘
                                                 ▼
                                   Wholesale provider APIs (SMM v2 / JSON)
```

**PostgreSQL is the source of truth; Redis is disposable.** Every maintenance job is a
sweep over database state, so a lost Redis job gets re-derived. For example,
`dispatch-due-parts` re-enqueues orphaned `QUEUED` parts.

### Source layout

```
prisma/                 schema.prisma, migrations/, seed.ts
src/
  app/                  routes: (auth), (app) customer area, admin/, api/, docs/
    actions/            server actions (auth, orders, account, admin)
  components/           ui/ (shadcn primitives), orders/, admin/, shared/, layout/
  lib/                  isomorphic helpers: money, link validators, csv, format
  server/               domain layer (never imported by client components)
    providers/          SMMProvider interface, SMM v2 + JSON adapters, HTTP client,
                        routing/scoring, health checks, webhook parsing
    orders/             planning (split/drip-feed), creation, processor (placement +
                        failover), lifecycle (aggregation + refunds), sync, refills,
                        subscriptions, realtime
    payments/           gateways (stripe, paypal, coinbase), deposits, bonus, webhook log
    wallet/ledger.ts    the only code that mutates balances
    security/           AES-GCM crypto, Redis rate limiters, client IP / allow-lists
    auth/               NextAuth options, session guards, API keys
    api/                OpenAPI generation, serializers, route helpers
    observability/      pino logger, alerts, Sentry hook
    queue/              BullMQ queues and job options
    settings/           runtime settings (validated JSON, admin-editable)
  worker/index.ts       worker entry point
tests/unit, tests/integration
```

### Data model highlights

| Model                              | Notes                                                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `ServiceProvider`                  | Maps one service to _many_ providers (external id, cost, min/max, priority, success/failure counters). Failover depends on it. |
| `Order` → `OrderPart`              | The customer-facing order is 1..N provider-facing parts (splitting, drip-feed). The order status is derived from its parts.    |
| `Transaction`                      | An immutable ledger. Every balance change writes a row with `balanceAfter`.                                                    |
| `Invoice`                          | Generated automatically when a deposit settles (sequential numbers).                                                           |
| `WebhookLog`                       | `@@unique([source, eventId])` provides idempotency for every inbound webhook.                                                  |
| `OrderLog`, `ProviderLog`, `Alert` | Audit trail, provider call log, ops alerts.                                                                                    |

---

## Order lifecycle

```
submit ─▶ validate (link per platform, min/max, drip-feed rules)
       ─▶ congestion check (queue depth) · per-user velocity (orders/min) · daily cap
       ─▶ DB transaction { create Order + parts ; debit balance (conditional UPDATE) }
       ─▶ enqueue due parts (future drip-feed runs are picked up by dispatch-due)

worker ─▶ lock part ─▶ rank providers (cost × reliability × health)
       ─▶ velocity spacing per provider ─▶ set placingAt ─▶ call provider
            ok          → PROCESSING (+ externalOrderId, cost)
            rejected    → next provider (failover); none left → FAILED
            transient   → throw → BullMQ exponential backoff; last attempt → failover
            ambiguous   → REVIEW (admin decides: retry / link external id / fail)

poll (1m, batched 100/call) or provider webhook ─▶ update parts
       ─▶ all parts terminal? finalize once (compare-and-set) + refund undelivered units
       ─▶ Redis pub/sub ─▶ SSE ─▶ customer dashboard refreshes live
```

**Why REVIEW exists:** SMM provider APIs have no idempotency keys. If `action=add` times
out, the provider may have accepted the order anyway, and a blind retry would place (and
pay for) it twice. Errors are classified as _transient_ (provably not processed),
_rejected_ (the provider said no), or _ambiguous_. Only ambiguous ones reach a human. The
same logic covers worker crashes: `placingAt` is written before the call, so a part found
`QUEUED` with `placingAt` set is known to have been interrupted mid-call.

**Money invariants** (enforced in code and covered by integration tests):

- Balance debits use `UPDATE … WHERE balance >= amount`, so concurrent orders can't overdraw.
- An order is finalized by a compare-and-set on its status, and the refund happens in the
  same transaction. A refund can never be issued twice.
- Deposits settle with a compare-and-set on `PENDING → COMPLETED`, so webhook redelivery
  and the PayPal return-URL/webhook race are harmless.
- Underpaid deposits are held (`FAILED` + critical alert) and never credited.

---

## Public API

Interactive docs: **`/docs`** (Swagger UI). Raw spec: **`/api/v1/openapi.json`**, which is
generated from the Zod schemas.

Authenticate with the `X-Api-Key` header. Customers create keys under **API access**. Keys
are shown once and only their SHA-256 hash is stored.

| Method | Path                        | Description                                                        |
| ------ | --------------------------- | ------------------------------------------------------------------ |
| `GET`  | `/api/v1/account`           | Balance                                                            |
| `GET`  | `/api/v1/services`          | Active services (`id`, `rate` per 1000, `min`, `max`, `refill`, …) |
| `POST` | `/api/v1/orders`            | Create an order. Send an `Idempotency-Key` header for safe retries |
| `GET`  | `/api/v1/orders/:id`        | Order status                                                       |
| `POST` | `/api/v1/orders/:id/refill` | Request a refill (eligible services, inside the refill window)     |

```bash
curl -X POST https://panel.example.com/api/v1/orders \
  -H "X-Api-Key: psk_..." -H "Idempotency-Key: 6f1c…" -H "Content-Type: application/json" \
  -d '{"service": 4, "link": "https://www.tiktok.com/@user/video/123", "quantity": 1000}'
# 201 {"data":{"id":6,"status":"PENDING","charge":"0.2000","remains":1000,...}}
```

For drip-feed, add `"runs": 5, "interval": 60`, where `quantity` is per run. For comment
services, send `"comments": "one\ntwo"` in place of `quantity`.

Errors look like `{ "error": { "code", "message", "details?" } }`. The codes are
`validation_error` (422), `insufficient_funds` (402), `rate_limited` (429, with
`Retry-After`), `service_unavailable` (503, queue congestion), `unauthenticated` (401),
and `not_found` (404). Every response carries `X-RateLimit-Limit` and
`X-RateLimit-Remaining`.

### SMM-panel compatible endpoint

`POST /api/v2` accepts the de-facto standard panel protocol (`key`, `action=services|add|status|refill|cancel|balance`,
form-encoded, with batched `status` of up to 100 ids). Resellers can add this site as a provider in
any standard panel without custom code.

---

## Webhooks

| Endpoint                              | Verification                                     | Events handled                                                                    |
| ------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------- |
| `/api/webhooks/stripe`                | `Stripe-Signature`, checked against the raw body | `checkout.session.completed`, `async_payment_succeeded/failed`, `expired`         |
| `/api/webhooks/paypal`                | PayPal `verify-webhook-signature` API            | `CHECKOUT.ORDER.APPROVED` (captures), `PAYMENT.CAPTURE.COMPLETED/DENIED/DECLINED` |
| `/api/webhooks/coinbase`              | `X-CC-Webhook-Signature` (HMAC-SHA256)           | `charge:confirmed`, `charge:resolved`, `charge:failed`                            |
| `/api/webhooks/providers/:providerId` | See below                                        | Order status updates                                                              |

**Provider webhooks** are optional, because polling always runs. Generate a secret on the
provider's admin page and give it to the provider:

```
POST /api/webhooks/providers/<providerId>
X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>

{"order": "23501", "status": "Completed", "remains": 0, "start_count": 1200}
# or an array, or {"orders": [...]}
```

The timestamp is part of the MAC and must fall within ±5 minutes, which blocks replays. An
optional IP/CIDR allow-list is configured per provider. All webhooks are idempotent through
`WebhookLog`: a redelivered event that was already processed is acknowledged with no side
effects, and a previously _failed_ one is processed again.

Payment redirects work without webhooks too. The **payment-reconcile** job polls the
gateway for deposits still pending after 10 minutes, and expires abandoned ones.

---

## Security

| Concern          | Implementation                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Input validation | Zod on every server action, route, webhook, setting and provider config                                                                                                  |
| SQL injection    | Prisma parameterized queries. The single raw query uses tagged-template parameters                                                                                       |
| XSS              | React escaping + **nonce-based CSP** (`strict-dynamic`) set per request in middleware                                                                                    |
| CSRF             | Server Actions (Next verifies Origin/Host) + middleware origin check on cookie-authenticated API mutations. NextAuth's CSRF token for sign-in                            |
| Passwords        | bcrypt (cost 12). Constant-time path for unknown emails. Login throttled per account and per IP                                                                          |
| Secrets at rest  | Provider API keys, proxy credentials and webhook secrets use AES-256-GCM, with key rotation through `ENCRYPTION_KEY_PREVIOUS`. The UI treats provider keys as write-only |
| API keys         | 256-bit random. Only the SHA-256 hash is stored. Per-key and per-IP rate limits. Banning a user revokes their keys                                                       |
| Security headers | HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, COOP (the Helmet set)                                                                               |
| HTTPS            | Redirects when `APP_URL` is https, plus `upgrade-insecure-requests`                                                                                                      |
| CORS             | `/api/v1` only allows the origins listed in `CORS_ORIGINS`                                                                                                               |
| Request size     | Bodies are streamed with hard caps (64 KB for the API, 1 MB for webhooks). Server Actions are capped at 2 MB                                                             |
| Client IP        | `X-Forwarded-For` is parsed with `TRUSTED_PROXY_COUNT`, so it can't be spoofed to dodge limits                                                                           |
| CSV export       | Formula-injection neutralized                                                                                                                                            |
| Logging          | Pino redacts passwords, keys, tokens and auth headers                                                                                                                    |

### Abuse & load controls

Per-user orders/minute, a per-user daily cap (overridable per user), per-IP and per-key
API limits, and deposit attempts/hour are all Redis sliding windows (atomic Lua), so they
hold across instances. **Queue congestion** control refuses new orders with 503 while the
placement queue is deeper than `maxQueueDepth`. **Provider velocity** is enforced per
provider through `rateLimitPerMinute` and `minDelayMs`. The **proxy pool** does
health-based or round-robin selection, benches failing proxies, and rotates on failure.
All limits are editable at runtime under **Admin → Settings**.

---

## Configuration

Environment variables are listed in [`.env.example`](.env.example) and validated with Zod
at startup (`src/server/env.ts`). Business settings (limits, bonus tiers, deposit bounds,
enabled gateways) live in the database and are edited under Admin → Settings.

Payment methods appear to customers only when enabled in settings **and** their keys are
present:

| Gateway           | Env                                                                            | Webhook URL to register  |
| ----------------- | ------------------------------------------------------------------------------ | ------------------------ |
| Stripe            | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`                                   | `/api/webhooks/stripe`   |
| PayPal            | `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_MODE` | `/api/webhooks/paypal`   |
| Coinbase Commerce | `COINBASE_COMMERCE_API_KEY`, `COINBASE_COMMERCE_WEBHOOK_SECRET`                | `/api/webhooks/coinbase` |

Apple Pay and Google Pay run through Stripe Checkout. Enable the wallets in the Stripe
dashboard.

### Adding providers

Go to **Admin → Providers → Add provider**.

- **SMM panel API v2**: the standard `POST key=&action=` format. Use this for most providers.
- **Custom JSON API**: describe the endpoints in the config field. It supports header and
  body templates (`{{key}}`, `{{service}}`, `{{link}}`, `{{quantity}}`, `{{orderId}}`),
  dot-path response mapping, and a `statusMap`. Example in
  `src/server/providers/json-api-provider.ts`.

After saving, click **Test connection**. Then pick services from the provider catalog on
the same page and **Import selected** with a markup. Add more providers to a service under
Admin → Services → _service_ to enable failover.

### Monitoring

- Pino JSON logs (`LOG_LEVEL`). Every admin mutation is logged with `audit: true`.
- `/api/health` checks the DB and Redis, for load balancer probes.
- Alerts (provider down after 3 failed checks, low provider balance, failed orders, parts
  needing review, payment amount mismatch) appear on the admin overview and go to
  `ALERT_WEBHOOK_URL` (Slack/Discord-compatible), deduplicated while unresolved.
- Sentry: `npm i @sentry/nextjs`, then call `registerErrorReporter(Sentry.captureException)`.
  Every error path already goes through `captureException` (`src/server/observability/sentry.ts`).

---

## Testing

```bash
npm test                                   # 71 unit tests
TEST_DATABASE_URL=postgresql://…/pulse_test npm test   # + 14 integration tests
```

- **Unit**: pricing and refund math, split/drip-feed planning, status aggregation, bonus
  tiers, link validators, AES-GCM (tamper and rotation), webhook signatures (tamper and
  replay), CIDR allow-lists, CSV injection, provider adapters (retry vs. ambiguous
  classification, batch status, JSON mapping), and provider ranking.
- **Integration** (real Postgres + Redis): 25 concurrent debits against a $10 balance
  (exactly 10 succeed), 6 concurrent webhook deliveries (exactly one credit, bonus and
  invoice), underpayment hold, exactly-once refunds under concurrent finalization, order
  splitting, idempotency keys, cheapest-provider routing, failover, all-providers-reject →
  full refund, ambiguous → REVIEW, crash-mid-placement detection, and transient retry →
  failover on the last attempt.

CI (`.github/workflows/smm-panel.yml`) runs format, lint, typecheck, all tests against
Postgres and Redis service containers, and a production build.

---

## Deployment

The app is two processes built from one image: **web** (stateless, scale on traffic) and
**worker** (scale on queue depth). Both are safe to run as multiple replicas.

**AWS (recommended):** ECS Fargate with two services built from the `web` and `worker`
Dockerfile targets, RDS PostgreSQL (Multi-AZ), and ElastiCache Redis with
`maxmemory-policy noeviction`, which BullMQ requires. Put an ALB in front of `web` with a
health check on `/api/health`, and set `TRUSTED_PROXY_COUNT=1`. Run the `migrate` target
as a one-off ECS task before each deploy. Keep secrets in Secrets Manager.

**Vercel:** deploy the web app to Vercel with a managed Postgres (Neon/Supabase) and a
**TCP** Redis (Upstash's Redis protocol endpoint works; its REST API does not). The worker
must run on a long-lived host such as Fly.io, Railway, ECS or a VM, because Vercel
functions can't hold BullMQ workers. SSE falls back to polling when a platform closes
long-lived responses.

**Production checklist:** HTTPS `APP_URL`, strong `NEXTAUTH_SECRET` and `ENCRYPTION_KEY`,
`ENABLE_MOCK_PROVIDER=false` (the default), delete the seeded mock provider, register the
payment webhooks, set `ALERT_WEBHOOK_URL`, enable Postgres backups and PITR, and turn on
Redis persistence.

```bash
docker build --target web -t pulse-web .
docker build --target worker -t pulse-worker .
docker build --target migrate -t pulse-migrate .
```

---

## Design decisions and trade-offs

| Spec item                              | What was built                                                | Why                                                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Bull                                   | **BullMQ**                                                    | Bull's maintained successor: TypeScript-native, job schedulers, better concurrency.                                                     |
| tRPC or REST                           | **Server Actions** (UI) + **REST** (public API)               | Server Actions give typed calls with built-in CSRF protection and no extra layer. The external API needs plain REST/OpenAPI either way. |
| `express-rate-limit`, Helmet           | **Redis Lua limiters**, headers in `next.config` + middleware | Express middleware doesn't run in Next route handlers, and in-memory limiters break with more than one instance.                        |
| `Service.providerId/externalServiceId` | `ServiceProvider` mapping table                               | Failover "to Provider B with the same service mapping" needs 1:N mappings.                                                              |
| `Order.providerId/externalOrderId`     | `OrderPart` rows                                              | Splitting and drip-feed turn one order into N provider orders.                                                                          |
| Real-time: WebSockets or polling       | **SSE** + Redis pub/sub, falling back to polling              | Updates only flow server → client, and SSE works through proxies and serverless-friendly infra.                                         |
| Bulk CSV/Excel                         | CSV upload/paste, CSV export                                  | Avoids the unmaintained `xlsx` npm package (known CVEs). Excel and Sheets export CSV natively.                                          |
| Auto-refill "track drop-offs"          | Periodic provider refill requests inside the refill window    | Providers measure drops themselves. Measuring them here would mean scraping third-party platforms.                                      |
| Sentry                                 | Dependency-free hook                                          | One-line enable. No vendor SDK in the default bundle.                                                                                   |

---

## Compliance

Selling engagement ("views", "followers", "likes") can violate the terms of service of the
platforms involved. In some jurisdictions it is also regulated: the U.S. FTC's rule on
consumer reviews and testimonials (16 CFR Part 465) prohibits selling or buying fake
indicators of social media influence for commercial misrepresentation. Get legal advice
for your market, write clear terms of service, and pick providers whose delivery methods
you understand. This codebase does not include anything built to evade platform
detection.
