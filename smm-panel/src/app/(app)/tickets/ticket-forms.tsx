"use client";

import { useEffect } from "react";
import { useFormState } from "react-dom";
import { useRouter } from "next/navigation";
import { Input, Label, Textarea } from "@/components/ui/input";
import { FieldError, FormFeedback, SubmitButton } from "@/components/shared/form-controls";
import { createTicketAction } from "@/app/actions/account";
import type { ActionResult } from "@/lib/action-result";

export function NewTicketForm({ defaultOrder }: { defaultOrder?: string }) {
  const [state, action] = useFormState(createTicketAction, null);
  const router = useRouter();
  useEffect(() => {
    if (state?.ok && state.data) router.push(`/tickets/${state.data.id}`);
  }, [state, router]);
  return (
    <form action={action} className="space-y-4">
      <FormFeedback state={state && !state.ok ? state : null} />
      <div className="space-y-2">
        <Label htmlFor="subject">Subject</Label>
        <Input id="subject" name="subject" required maxLength={150} />
        <FieldError state={state} name="subject" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="orderId">Related order ID (optional)</Label>
        <Input id="orderId" name="orderId" placeholder="#10234" defaultValue={defaultOrder} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="message">Message</Label>
        <Textarea id="message" name="message" rows={6} required maxLength={5000} />
        <FieldError state={state} name="message" />
      </div>
      <SubmitButton>Open ticket</SubmitButton>
    </form>
  );
}

export function ReplyForm({
  action: serverAction,
}: {
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
}) {
  const [state, action] = useFormState(serverAction, null);
  return (
    <form action={action} className="space-y-3" key={state?.ok ? Date.now() : "reply"}>
      <FormFeedback state={state && !state.ok ? state : null} />
      <Textarea name="message" rows={4} placeholder="Write a reply…" required maxLength={5000} />
      <SubmitButton>Send reply</SubmitButton>
    </form>
  );
}
