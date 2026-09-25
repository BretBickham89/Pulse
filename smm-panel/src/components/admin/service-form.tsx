import type { Category, Service } from "@prisma/client";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { SubmitButton } from "@/components/shared/form-controls";
import { ActionForm } from "@/components/admin/action-controls";
import { saveServiceAction } from "@/app/actions/admin";
import { PLATFORMS, PLATFORM_RULES } from "@/lib/link-validators";

export function ServiceForm({
  service,
  categories,
}: {
  service?: Service;
  categories: Category[];
}) {
  const check = (name: string, label: string, checked?: boolean) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={checked} /> {label}
    </label>
  );
  return (
    <ActionForm action={saveServiceAction.bind(null, service?.id ?? null)} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" defaultValue={service?.name} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="categoryId">Category</Label>
          <Select id="categoryId" name="categoryId" defaultValue={service?.categoryId}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="platform">Link validation</Label>
          <Select id="platform" name="platform" defaultValue={service?.platform ?? "generic"}>
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {PLATFORM_RULES[p].label}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="type">Type</Label>
          <Select id="type" name="type" defaultValue={service?.type ?? "DEFAULT"}>
            <option value="DEFAULT">Default (quantity)</option>
            <option value="CUSTOM_COMMENTS">Custom comments</option>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="ratePer1000">Selling rate per 1000 (USD)</Label>
          <Input
            id="ratePer1000"
            name="ratePer1000"
            type="number"
            step="0.0001"
            min="0.0001"
            defaultValue={service?.ratePer1000.toString()}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="minQuantity">Min quantity</Label>
          <Input
            id="minQuantity"
            name="minQuantity"
            type="number"
            min={1}
            defaultValue={service?.minQuantity ?? 100}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="maxQuantity">Max quantity</Label>
          <Input
            id="maxQuantity"
            name="maxQuantity"
            type="number"
            min={1}
            defaultValue={service?.maxQuantity ?? 10000}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="refillDays">Refill days</Label>
          <Input
            id="refillDays"
            name="refillDays"
            type="number"
            min={1}
            defaultValue={service?.refillDays ?? ""}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="averageTime">Average time (display)</Label>
          <Input
            id="averageTime"
            name="averageTime"
            placeholder="e.g. 1–6 hours"
            defaultValue={service?.averageTime ?? ""}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sortOrder">Sort order</Label>
          <Input
            id="sortOrder"
            name="sortOrder"
            type="number"
            defaultValue={service?.sortOrder ?? 0}
          />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="description">Description</Label>
          <Textarea
            id="description"
            name="description"
            defaultValue={service?.description ?? ""}
            rows={3}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-4">
        {check("isActive", "Active", service?.isActive ?? true)}
        {check("dripfeedEnabled", "Drip-feed", service?.dripfeedEnabled)}
        {check("refillEnabled", "Refill", service?.refillEnabled)}
        {check("cancelEnabled", "Cancel", service?.cancelEnabled)}
      </div>
      <SubmitButton>Save service</SubmitButton>
    </ActionForm>
  );
}
