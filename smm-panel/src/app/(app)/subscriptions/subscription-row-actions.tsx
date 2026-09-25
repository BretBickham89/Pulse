"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { setSubscriptionStatusAction } from "@/app/actions/orders";

export function SubscriptionRowActions({ id, status }: { id: string; status: string }) {
  const [pending, start] = useTransition();
  if (status === "CANCELLED" || status === "COMPLETED") return null;
  return (
    <div className="flex gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          start(
            async () =>
              void (await setSubscriptionStatusAction(
                id,
                status === "ACTIVE" ? "PAUSED" : "ACTIVE",
              )),
          )
        }
      >
        {status === "ACTIVE" ? "Pause" : "Resume"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => {
          if (window.confirm("Cancel this subscription?"))
            start(async () => void (await setSubscriptionStatusAction(id, "CANCELLED")));
        }}
      >
        Cancel
      </Button>
    </div>
  );
}
