import { PrismaClient } from "@prisma/client";

/**
 * Prisma singleton. In dev, Next.js hot reload re-evaluates modules, so the client is
 * cached on globalThis to avoid exhausting the connection pool.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export type TxClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
