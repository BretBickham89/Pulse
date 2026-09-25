"use client";

import { useState, useTransition } from "react";
import { useFormState } from "react-dom";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/alert";
import { FormFeedback, SubmitButton } from "@/components/shared/form-controls";
import { createApiKeyAction, revokeApiKeyAction } from "@/app/actions/account";

export function CreateKeyForm() {
  const [state, action] = useFormState(createApiKeyAction, null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <form action={action} className="flex gap-2">
        <Input name="name" placeholder="Key name (e.g. My panel)" maxLength={60} />
        <SubmitButton>Generate</SubmitButton>
      </form>
      {state && !state.ok && <FormFeedback state={state} />}
      {state?.ok && state.data && (
        <Alert tone="warning" className="space-y-2">
          <p className="font-medium">{state.message}</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 break-all rounded bg-background px-2 py-1 font-mono text-xs">
              {state.data.key}
            </code>
            <Button
              size="icon"
              variant="outline"
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(state.data!.key);
                setCopied(true);
              }}
              aria-label="Copy key"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
        </Alert>
      )}
    </div>
  );
}

export function RevokeKeyButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      className="text-destructive"
      disabled={pending}
      onClick={() => {
        if (
          window.confirm("Revoke this key? Integrations using it will stop working immediately.")
        ) {
          start(async () => void (await revokeApiKeyAction(id)));
        }
      }}
    >
      Revoke
    </Button>
  );
}
