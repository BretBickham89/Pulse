import { Prisma, type WebhookSource } from "@prisma/client";
import { prisma } from "../db";

/**
 * Webhook idempotency. Every inbound event is recorded under (source, eventId) before
 * processing. A redelivery of an already-processed event is acknowledged without side
 * effects; a redelivery of a previously *failed* event is re-processed.
 */
export async function beginWebhook(input: {
  source: WebhookSource;
  eventId: string;
  eventType?: string;
  payload: unknown;
  ip?: string;
  providerId?: string;
}): Promise<{ id: string; duplicate: boolean }> {
  try {
    const row = await prisma.webhookLog.create({
      data: {
        source: input.source,
        eventId: input.eventId,
        eventType: input.eventType,
        payload: input.payload as Prisma.InputJsonValue,
        ip: input.ip,
        providerId: input.providerId,
      },
    });
    return { id: row.id, duplicate: false };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const existing = await prisma.webhookLog.findUniqueOrThrow({
        where: { source_eventId: { source: input.source, eventId: input.eventId } },
      });
      return { id: existing.id, duplicate: existing.processed };
    }
    throw err;
  }
}

export async function finishWebhook(id: string, error?: string): Promise<void> {
  await prisma.webhookLog.update({
    where: { id },
    data: error
      ? { error: error.slice(0, 1000), processed: false }
      : { processed: true, processedAt: new Date(), error: null },
  });
}
