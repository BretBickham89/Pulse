"use client";

import { useEffect, useState } from "react";
import { useFormState } from "react-dom";
import { Bitcoin, CreditCard, Wallet } from "lucide-react";
import { Input, Label } from "@/components/ui/input";
import { FormFeedback, SubmitButton } from "@/components/shared/form-controls";
import { createDepositAction } from "@/app/actions/account";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

const METHODS = {
  STRIPE: { label: "Card / Apple Pay / Google Pay", icon: CreditCard },
  PAYPAL: { label: "PayPal", icon: Wallet },
  CRYPTO: { label: "Crypto", icon: Bitcoin },
} as const;

type Method = keyof typeof METHODS;

export function DepositForm({
  methods,
  min,
  max,
  bonusTiers,
}: {
  methods: Method[];
  min: number;
  max: number;
  bonusTiers: { minAmount: number; percent: number }[];
}) {
  const [state, action] = useFormState(createDepositAction, null);
  const [method, setMethod] = useState<Method | undefined>(methods[0]);
  const [amount, setAmount] = useState(25);

  useEffect(() => {
    if (state?.ok && state.data?.redirectUrl) window.location.assign(state.data.redirectUrl);
  }, [state]);

  const tier = [...bonusTiers]
    .sort((a, b) => b.minAmount - a.minAmount)
    .find((t) => amount >= t.minAmount);
  const bonus = tier ? Math.round(amount * tier.percent) / 100 : 0;

  if (!methods.length) {
    return (
      <p className="text-sm text-muted-foreground">
        No payment methods are configured yet. Please contact support.
      </p>
    );
  }

  return (
    <form action={action} className="space-y-5">
      <FormFeedback state={state && !state.ok ? state : null} />
      <input type="hidden" name="method" value={method} />
      <div className="grid gap-2 sm:grid-cols-3">
        {methods.map((m) => {
          const { label, icon: Icon } = METHODS[m];
          return (
            <button
              type="button"
              key={m}
              onClick={() => setMethod(m)}
              className={cn(
                "flex flex-col items-center gap-2 rounded-lg border p-4 text-sm transition-colors",
                method === m
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "hover:bg-accent",
              )}
            >
              <Icon className="h-5 w-5" />
              {label}
            </button>
          );
        })}
      </div>
      <div className="space-y-2">
        <Label htmlFor="amount">Amount (USD)</Label>
        <Input
          id="amount"
          name="amount"
          type="number"
          min={min}
          max={max}
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(Number(e.target.value))}
        />
        <div className="flex flex-wrap gap-2">
          {[10, 25, 50, 100, 250, 500]
            .filter((v) => v >= min && v <= max)
            .map((v) => (
              <button
                type="button"
                key={v}
                onClick={() => setAmount(v)}
                className="rounded-full border px-3 py-1 text-xs hover:bg-accent"
              >
                ${v}
              </button>
            ))}
        </div>
      </div>
      {bonusTiers.length > 0 && (
        <div className="rounded-md bg-accent px-4 py-3 text-sm">
          {bonus > 0 ? (
            <p>
              You&apos;ll receive <strong>{formatUsd(amount + bonus)}</strong> ({formatUsd(bonus)}{" "}
              bonus)
            </p>
          ) : (
            <p className="text-muted-foreground">
              Bonuses: {bonusTiers.map((t) => `$${t.minAmount}+ → ${t.percent}%`).join(" · ")}
            </p>
          )}
        </div>
      )}
      <SubmitButton
        className="w-full"
        pendingText="Redirecting to checkout…"
        disabled={!method || amount < min || amount > max}
      >
        Pay {formatUsd(amount || 0)}
      </SubmitButton>
    </form>
  );
}
