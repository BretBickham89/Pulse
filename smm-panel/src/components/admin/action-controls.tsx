"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useFormState } from "react-dom";
import { Loader2 } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { FormFeedback } from "@/components/shared/form-controls";
import type { ActionResult } from "@/lib/action-result";

/** Button that invokes a (pre-bound) server action, with optional confirmation. */
export function ActionButton({
  action,
  children,
  confirm,
  ...props
}: Omit<ButtonProps, "onClick" | "action"> & {
  action: () => Promise<ActionResult<unknown>>;
  confirm?: string;
  children: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        {...props}
        disabled={pending || props.disabled}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          start(async () => setResult(await action()));
        }}
      >
        {pending && <Loader2 className="h-4 w-4 animate-spin" />}
        {children}
      </Button>
      {result && !result.ok && <span className="text-xs text-destructive">{result.error}</span>}
      {result?.ok && result.message && (
        <span className="text-xs text-success">{result.message}</span>
      )}
    </span>
  );
}

/** Form bound to a server action with inline success/error feedback. */
export function ActionForm<T>({
  action,
  children,
  className,
  resetOnSuccess,
}: {
  action: (prev: ActionResult<T> | null, form: FormData) => Promise<ActionResult<T>>;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const [state, formAction] = useFormState(action, null);
  return (
    <form
      action={formAction}
      className={className}
      key={resetOnSuccess && state?.ok ? Math.random() : undefined}
    >
      <div className="mb-3 empty:hidden">
        <FormFeedback state={state} />
      </div>
      {children}
    </form>
  );
}

/** Shows a one-time secret returned by an action (e.g. webhook secret). */
export function SecretRevealButton({
  action,
  label,
}: {
  action: () => Promise<ActionResult<{ secret: string }>>;
  label: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult<{ secret: string }> | null>(null);
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => {
          if (window.confirm("Generate a new secret? The old one stops working immediately."))
            start(async () => setResult(await action()));
        }}
      >
        {label}
      </Button>
      {result?.ok && result.data && (
        <div className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
          <p>{result.message}</p>
          <code className="mt-1 block break-all font-mono">{result.data.secret}</code>
        </div>
      )}
      {result && !result.ok && <p className="text-xs text-destructive">{result.error}</p>}
    </div>
  );
}
