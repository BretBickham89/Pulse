import { NextResponse } from "next/server";
import { errorResponse, readBodyText } from "@/server/api/http";
import { paypalGateway, verifyPayPalWebhook } from "@/server/payments/paypal";
import { beginWebhook, finishWebhook } from "@/server/payments/webhook-log";
import { completeDeposit, failDeposit, findDeposit } from "@/server/payments/deposits";
import { WebhookVerificationError } from "@/server/errors";
import { clientIp } from "@/server/security/ip";

export const dynamic = "force-dynamic";

interface PayPalEvent {
  id: string;
  event_type: string;
  resource: {
    id: string;
    custom_id?: string;
    status?: string;
    amount?: { value: string };
    purchase_units?: { custom_id?: string }[];
    supplementary_data?: { related_ids?: { order_id?: string } };
  };
}

export async function POST(req: Request) {
  let event: PayPalEvent;
  try {
    event = JSON.parse(await readBodyText(req, 512 * 1024)) as PayPalEvent;
    if (!(await verifyPayPalWebhook(req.headers, event))) throw new WebhookVerificationError();
  } catch (err) {
    return errorResponse(
      err instanceof SyntaxError ? new WebhookVerificationError("Malformed body") : err,
    );
  }

  const log = await beginWebhook({
    source: "PAYPAL",
    eventId: event.id,
    eventType: event.event_type,
    payload: event,
    ip: clientIp(req.headers),
  });
  if (log.duplicate) return NextResponse.json({ received: true, duplicate: true });

  try {
    const r = event.resource;
    switch (event.event_type) {
      case "CHECKOUT.ORDER.APPROVED": {
        // Buyer approved but may have closed the tab before the return URL captured it.
        const { transactionId, status } = await paypalGateway.captureOrder(r.id);
        const deposit = await findDeposit({ transactionId, externalId: r.id });
        if (deposit && status.state === "paid")
          await completeDeposit(deposit.id, status.paidAmount);
        break;
      }
      case "PAYMENT.CAPTURE.COMPLETED": {
        const deposit = await findDeposit({
          transactionId: r.custom_id,
          externalId: r.supplementary_data?.related_ids?.order_id,
        });
        if (deposit) await completeDeposit(deposit.id, r.amount?.value);
        break;
      }
      case "PAYMENT.CAPTURE.DENIED":
      case "PAYMENT.CAPTURE.DECLINED": {
        const deposit = await findDeposit({
          transactionId: r.custom_id,
          externalId: r.supplementary_data?.related_ids?.order_id,
        });
        if (deposit) await failDeposit(deposit.id, "FAILED", `PayPal ${event.event_type}`);
        break;
      }
    }
    await finishWebhook(log.id);
    return NextResponse.json({ received: true });
  } catch (err) {
    await finishWebhook(log.id, (err as Error).message);
    return errorResponse(err);
  }
}
