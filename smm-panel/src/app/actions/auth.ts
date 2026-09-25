"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { hashPassword, passwordSchema } from "@/server/auth/password";
import { getSettings } from "@/server/settings/settings";
import { clientIp } from "@/server/security/ip";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { runAction, formToObject } from "@/server/actions/run";
import { ForbiddenError } from "@/server/errors";
import type { ActionResult } from "@/lib/action-result";

const registerSchema = z
  .object({
    name: z.string().trim().max(80).optional(),
    email: z.string().trim().toLowerCase().email("Enter a valid email").max(254),
    password: passwordSchema,
    confirm: z.string(),
    terms: z.literal("on", { errorMap: () => ({ message: "You must accept the terms" }) }),
  })
  .refine((v) => v.password === v.confirm, {
    message: "Passwords do not match",
    path: ["confirm"],
  });

export async function registerAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const settings = await getSettings();
    if (!settings.site.registrationEnabled)
      throw new ForbiddenError("Registration is currently closed");

    await enforceRateLimit(
      `register:${clientIp(headers())}`,
      5,
      3600_000,
      "Too many sign-ups from this network",
    );
    const data = registerSchema.parse(formToObject(form));
    try {
      await prisma.user.create({
        data: {
          email: data.email,
          name: data.name,
          passwordHash: await hashPassword(data.password),
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return { ok: false, error: "An account with this email already exists" };
      }
      throw err;
    }
    return { ok: true, message: "Account created" };
  });
}
