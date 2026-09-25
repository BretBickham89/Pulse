import { NextResponse } from "next/server";
import { errorResponse, readBodyText } from "@/server/api/http";
import { chargeState, verifyCoinbaseWebhook, type CoinbaseEvent } from "@/server/payments/coinbase";
import { beginWebhook, finishWebhook } from "@/server/payments/webhook-log";
import { completeDeposit, failDeposit, findDeposit } from "@/server/payments/deposits";
import { clientIp } from "@/server/security/ip";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let event: CoinbaseEvent;
  try {
    event = verifyCoinbaseWebhook(
      await readBodyText(req, 512 * 1024),
      req.headers.get("x-cc-webhook-signature"),
    );
  } catch (err) {
    return errorResponse(err);
  }

  const log = await beginWebhook({
    source: "COINBASE",
    eventId: event.id,
    eventType: event.type,
    payload: { id: event.id, type: event.type, code: event.data.code },
    ip: clientIp(req.headers),
  });
  if (log.duplicate) return NextResponse.json({ received: true, duplicate: true });

  try {
    const deposit = await findDeposit({
      transactionId: event.data.metadata?.transactionId,
      externalId: event.data.code,
    });
    if (deposit) {
      if (event.type === "charge:confirmed" || event.type === "charge:resolved") {
        await completeDeposit(deposit.id, chargeState(event.data).paidAmount);
      } else if (event.type === "charge:failed") {
        await failDeposit(deposit.id, "FAILED", "Charge failed or expired");
      }
    }
    await finishWebhook(log.id);
    return NextResponse.json({ received: true });
  } catch (err) {
    await finishWebhook(log.id, (err as Error).message);
    return errorResponse(err);
  }
}
