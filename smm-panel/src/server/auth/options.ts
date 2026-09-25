import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { z } from "zod";
import { prisma } from "../db";
import { slidingWindow } from "../security/rate-limit";
import { redis } from "../redis";
import { childLogger } from "../observability/logger";
import { DUMMY_HASH, verifyPassword } from "./password";

const log = childLogger({ module: "auth" });

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

/**
 * NextAuth with a credentials provider and stateless JWT sessions.
 * The JWT only carries id + role; anything that can change (balance, ban status) is
 * re-read from the DB by `requireUser()` on each request.
 */
export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt", maxAge: 7 * 24 * 3600 },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      name: "Email",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(raw, req) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;

        const forwarded = (req?.headers?.["x-forwarded-for"] as string | undefined)
          ?.split(",")[0]
          ?.trim();
        const ip = forwarded ?? "unknown";

        // Brute-force protection: per account and per IP.
        const [byEmail, byIp] = await Promise.all([
          slidingWindow(`login:email:${email}`, 5, 15 * 60_000),
          slidingWindow(`login:ip:${ip}`, 30, 15 * 60_000),
        ]);
        if (!byEmail.allowed || !byIp.allowed) {
          log.warn({ email, ip }, "login rate limited");
          throw new Error("Too many login attempts. Please try again in a few minutes.");
        }

        const user = await prisma.user.findUnique({ where: { email } });
        const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
        if (!user || !valid) return null;
        if (user.isBanned) throw new Error("This account has been suspended.");

        // Successful login resets the per-account counter so only failures accumulate.
        await redis().del(`rl:login:email:${email}`);
        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date(), lastLoginIp: ip },
        });
        return { id: user.id, email: user.email, name: user.name, role: user.role };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as unknown as { role: "USER" | "ADMIN" }).role;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as "USER" | "ADMIN";
      }
      return session;
    },
  },
};
