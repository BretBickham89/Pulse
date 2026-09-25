"use client";

import { useFormState } from "react-dom";
import { Input, Label, Select } from "@/components/ui/input";
import { FormFeedback, SubmitButton } from "@/components/shared/form-controls";
import { createSubscriptionAction } from "@/app/actions/orders";
import type { CatalogService } from "@/server/catalog/catalog";

export function SubscriptionForm({ services }: { services: CatalogService[] }) {
  const [state, action] = useFormState(createSubscriptionAction, null);
  return (
    <form action={action} className="space-y-4">
      <FormFeedback state={state} />
      <div className="space-y-2">
        <Label htmlFor="serviceId">Service</Label>
        <Select id="serviceId" name="serviceId" required>
          {services
            .filter((s) => s.type === "DEFAULT")
            .map((s) => (
              <option key={s.id} value={s.id}>
                #{s.publicId} · {s.name}
              </option>
            ))}
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="link">Link</Label>
        <Input id="link" name="link" required />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <Label htmlFor="quantity">Quantity per run</Label>
          <Input id="quantity" name="quantity" type="number" min={1} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="frequency">Frequency</Label>
          <Select id="frequency" name="frequency" defaultValue="DAILY">
            <option value="HOURLY">Hourly</option>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
          </Select>
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="maxRuns">Stop after (runs, optional)</Label>
        <Input id="maxRuns" name="maxRuns" type="number" min={1} placeholder="Unlimited" />
      </div>
      <SubmitButton className="w-full">Create subscription</SubmitButton>
    </form>
  );
}
