import "server-only";
import { cache } from "react";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import type { User } from "@prisma/client";
import { prisma } from "../db";
import { authOptions } from "./options";
import { AuthenticationError, ForbiddenError } from "../errors";

export type SessionUser = Pick<
  User,
  "id" | "email" | "name" | "role" | "balance" | "totalSpent" | "isBanned" | "createdAt"
>;

/**
 * Current user, re-read from the database (fresh balance, role, ban status).
 * Memoized per request via React cache().
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      balance: true,
      totalSpent: true,
      isBanned: true,
      createdAt: true,
    },
  });
  if (!user || user.isBanned) return null;
  return user;
});

/** For pages: redirect to login when signed out. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN") redirect("/dashboard");
  return user;
}

/** For server actions / route handlers: throw instead of redirecting. */
export async function assertUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthenticationError();
  return user;
}

export async function assertAdmin(): Promise<SessionUser> {
  const user = await assertUser();
  if (user.role !== "ADMIN") throw new ForbiddenError();
  return user;
}
