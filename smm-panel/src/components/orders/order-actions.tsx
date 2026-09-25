"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Copy, Loader2, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { cancelOrderAction, refillOrderAction } from "@/app/actions/orders";
import type { ActionResult } from "@/lib/action-result";

export function OrderActions({
  orderId,
  duplicateHref,
  canRefill,
  refillReason,
  canCancel,
}: {
  orderId: string;
  duplicateHref: string;
  canRefill: boolean;
  refillReason?: string;
  canCancel: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  const run = (fn: () => Promise<ActionResult>, confirmMsg?: string) => {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    start(async () => setResult(await fn()));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" asChild>
          <Link href={duplicateHref}>
            <Copy className="h-4 w-4" /> Order again
          </Link>
        </Button>
        <Button
          variant="outline"
          disabled={!canRefill || pending}
          title={canRefill ? "Request a refill" : refillReason}
          onClick={() => run(() => refillOrderAction(orderId))}
        >
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}{" "}
          Refill
        </Button>
        {canCancel && (
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() =>
              run(
                () => cancelOrderAction(orderId),
                "Cancel this order? Undelivered units will be refunded.",
              )
            }
          >
            <XCircle className="h-4 w-4" /> Cancel
          </Button>
        )}
      </div>
      {!canRefill && refillReason && (
        <p className="text-xs text-muted-foreground">Refill: {refillReason}</p>
      )}
      {result &&
        (result.ok ? (
          result.message && <Alert tone="success">{result.message}</Alert>
        ) : (
          <Alert tone="error">{result.error}</Alert>
        ))}
    </div>
  );
}
