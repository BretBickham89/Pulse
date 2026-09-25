# syntax=docker/dockerfile:1.7
# Multi-stage build producing two runtime images from one Dockerfile:
#   --target web     Next.js standalone server (small, no dev deps)
#   --target worker  BullMQ worker (runs TypeScript via tsx)
#   --target migrate one-shot: prisma migrate deploy + seed

ARG NODE_VERSION=20-bookworm-slim

FROM node:${NODE_VERSION} AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# ── Dependencies (cached unless the lockfile changes) ──
FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --no-audit --no-fund

# ── Build ──
FROM deps AS build
COPY . .
RUN npx prisma generate && npx next build

# ── Web runtime ──
FROM base AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
RUN groupadd --system --gid 1001 app && useradd --system --uid 1001 --gid app app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
# Prisma engine for the standalone bundle
COPY --from=build --chown=app:app /app/node_modules/.prisma ./node_modules/.prisma
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

# ── Worker runtime ──
FROM base AS worker
ENV NODE_ENV=production PULSE_PROCESS=worker
RUN groupadd --system --gid 1001 app && useradd --system --uid 1001 --gid app app
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/package.json /app/tsconfig.json ./
COPY --from=build --chown=app:app /app/src ./src
COPY --from=build --chown=app:app /app/prisma ./prisma
USER app
CMD ["node_modules/.bin/tsx", "src/worker/index.ts"]

# ── Migrations + seed (run once per deploy) ──
FROM worker AS migrate
CMD ["sh", "-c", "npx prisma migrate deploy && npx prisma db seed"]
