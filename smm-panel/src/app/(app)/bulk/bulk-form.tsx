"use client";

import { useFormState } from "react-dom";
import { Input, Label, Textarea } from "@/components/ui/input";
import { FormFeedback, SubmitButton } from "@/components/shared/form-controls";
import { bulkOrderAction } from "@/app/actions/orders";
import { cn } from "@/lib/utils";

export function BulkForm() {
  const [state, action] = useFormState(bulkOrderAction, null);
  return (
    <div className="space-y-4">
      <form action={action} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="file">CSV file</Label>
          <Input id="file" name="file" type="file" accept=".csv,text/csv" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="rows">…or paste rows</Label>
          <Textarea
            id="rows"
            name="rows"
            rows={8}
            placeholder={"service,link,quantity\n101,https://instagram.com/p/abc,1000"}
            className="font-mono text-xs"
          />
        </div>
        <SubmitButton pendingText="Placing orders…">Submit bulk order</SubmitButton>
      </form>
      <FormFeedback state={state} />
      {state?.ok && state.data && (
        <ul className="max-h-80 space-y-1 overflow-auto rounded-md border p-3 text-sm">
          {state.data.map((r) => (
            <li key={r.row} className={cn(r.ok ? "text-success" : "text-destructive")}>
              Row {r.row}: {r.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
