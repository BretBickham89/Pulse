"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/server/db";
import { assertUser } from "@/server/auth/session";
import { createApiKey, revokeApiKey } from "@/server/auth/api-keys";
import { createDeposit } from "@/server/payments/deposits";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { runAction, formToObject } from "@/server/actions/run";
import { NotFoundError } from "@/server/errors";
import type { ActionResult } from "@/lib/action-result";

// ───────────── Deposits ─────────────

const depositSchema = z.object({
  method: z.enum(["STRIPE", "PAYPAL", "CRYPTO"]),
  amount: z.coerce.number().positive("Enter an amount").max(1_000_000),
});

export async function createDepositAction(
  _prev: ActionResult<{ redirectUrl: string }> | null,
  form: FormData,
): Promise<ActionResult<{ redirectUrl: string }>> {
  return runAction(async () => {
    const user = await assertUser();
    const { method, amount } = depositSchema.parse(formToObject(form));
    const { redirectUrl } = await createDeposit({ id: user.id, email: user.email }, method, amount);
    // The client navigates (external URL) — keeps CSP form-action strict.
    return { ok: true, data: { redirectUrl } };
  });
}

// ───────────── API keys ─────────────

export async function createApiKeyAction(
  _prev: ActionResult<{ key: string }> | null,
  form: FormData,
): Promise<ActionResult<{ key: string }>> {
  return runAction(async () => {
    const user = await assertUser();
    await enforceRateLimit(`apikey-create:${user.id}`, 10, 3600_000);
    const name = z
      .string()
      .trim()
      .max(60)
      .default("Default")
      .parse(form.get("name") ?? undefined);
    const { key } = await createApiKey(user.id, name);
    revalidatePath("/api-access");
    return { ok: true, message: "Copy your key now — it won't be shown again.", data: { key } };
  });
}

export async function revokeApiKeyAction(keyId: string): Promise<ActionResult> {
  return runAction(async () => {
    const user = await assertUser();
    await revokeApiKey(user.id, keyId);
    revalidatePath("/api-access");
    return { ok: true };
  });
}

// ───────────── Tickets ─────────────

const ticketSchema = z.object({
  subject: z.string().trim().min(3, "Subject is too short").max(150),
  message: z.string().trim().min(5, "Message is too short").max(5000),
  orderId: z.string().optional(),
});

export async function createTicketAction(
  _prev: ActionResult<{ id: string }> | null,
  form: FormData,
): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const user = await assertUser();
    await enforceRateLimit(
      `ticket:${user.id}`,
      10,
      3600_000,
      "Too many tickets. Please wait before opening another.",
    );
    const data = ticketSchema.parse(formToObject(form));
    let orderId: string | undefined;
    if (data.orderId) {
      const publicId = Number(data.orderId.replace("#", ""));
      const order = Number.isInteger(publicId)
        ? await prisma.order.findFirst({
            where: { userId: user.id, publicId },
            select: { id: true },
          })
        : null;
      orderId = order?.id;
    }
    const ticket = await prisma.ticket.create({
      data: {
        userId: user.id,
        subject: data.subject,
        orderId,
        messages: { create: { authorId: user.id, body: data.message } },
      },
    });
    revalidatePath("/tickets");
    return { ok: true, message: "Ticket created", data: { id: ticket.id } };
  });
}

export async function replyTicketAction(
  ticketId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const user = await assertUser();
    await enforceRateLimit(`ticket-reply:${user.id}`, 30, 3600_000);
    const body = z.string().trim().min(1, "Message is empty").max(5000).parse(form.get("message"));
    const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, userId: user.id } });
    if (!ticket) throw new NotFoundError("Ticket");
    await prisma.$transaction([
      prisma.ticketMessage.create({ data: { ticketId, authorId: user.id, body } }),
      prisma.ticket.update({ where: { id: ticketId }, data: { status: "CUSTOMER_REPLY" } }),
    ]);
    revalidatePath(`/tickets/${ticketId}`);
    return { ok: true };
  });
}
