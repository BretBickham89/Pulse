import type { Provider } from "@prisma/client";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { SubmitButton } from "@/components/shared/form-controls";
import { ActionForm } from "@/components/admin/action-controls";
import { saveProviderAction } from "@/app/actions/admin";

const JSON_EXAMPLE = `{
  "headers": { "Authorization": "Bearer {{key}}" },
  "endpoints": {
    "balance":    { "method": "GET",  "path": "/balance", "map": { "balance": "data.balance" } },
    "services":   { "method": "GET",  "path": "/services", "listPath": "data",
                    "map": { "id": "id", "name": "name", "rate": "rate", "min": "min", "max": "max", "category": "category" } },
    "placeOrder": { "method": "POST", "path": "/orders",
                    "body": { "service": "{{service}}", "link": "{{link}}", "quantity": "{{quantity}}" },
                    "map": { "orderId": "data.id" } },
    "status":     { "method": "GET",  "path": "/orders/{{orderId}}",
                    "map": { "status": "data.status", "remains": "data.remains", "startCount": "data.start_count" } }
  }
}`;

/** Provider create/edit. The API key is write-only: never rendered back to the browser. */
export function ProviderForm({ provider }: { provider?: Provider }) {
  return (
    <ActionForm action={saveProviderAction.bind(null, provider?.id ?? null)} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" defaultValue={provider?.name} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="apiType">API type</Label>
          <Select id="apiType" name="apiType" defaultValue={provider?.apiType ?? "SMM"}>
            <option value="SMM">SMM panel API v2</option>
            <option value="JSON">Custom JSON API</option>
          </Select>
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="apiUrl">API URL</Label>
          <Input
            id="apiUrl"
            name="apiUrl"
            type="url"
            placeholder="https://provider.example/api/v2"
            defaultValue={provider?.apiUrl}
            required
          />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="apiKey">
            API key{" "}
            {provider && (
              <span className="text-muted-foreground">(leave blank to keep current)</span>
            )}
          </Label>
          <Input
            id="apiKey"
            name="apiKey"
            type="password"
            autoComplete="off"
            required={!provider}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="rateLimitPerMinute">Rate limit (calls/min)</Label>
          <Input
            id="rateLimitPerMinute"
            name="rateLimitPerMinute"
            type="number"
            min={1}
            defaultValue={provider?.rateLimitPerMinute ?? 60}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="minDelayMs">Min delay between orders (ms)</Label>
          <Input
            id="minDelayMs"
            name="minDelayMs"
            type="number"
            min={0}
            defaultValue={provider?.minDelayMs ?? 0}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="timeoutMs">Timeout (ms)</Label>
          <Input
            id="timeoutMs"
            name="timeoutMs"
            type="number"
            min={1000}
            defaultValue={provider?.timeoutMs ?? 15000}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="priority">Priority (tie-break)</Label>
          <Input
            id="priority"
            name="priority"
            type="number"
            defaultValue={provider?.priority ?? 0}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="lowBalanceThreshold">Low balance alert at</Label>
          <Input
            id="lowBalanceThreshold"
            name="lowBalanceThreshold"
            type="number"
            step="0.01"
            min={0}
            defaultValue={provider?.lowBalanceThreshold.toString() ?? "50"}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="webhookIps">Webhook IP allow-list</Label>
          <Input
            id="webhookIps"
            name="webhookIps"
            placeholder="1.2.3.4, 10.0.0.0/24"
            defaultValue={provider?.webhookIps.join(", ")}
          />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="config">Adapter config (JSON — required for custom JSON APIs)</Label>
          <Textarea
            id="config"
            name="config"
            rows={8}
            className="font-mono text-xs"
            placeholder={JSON_EXAMPLE}
            defaultValue={provider?.config ? JSON.stringify(provider.config, null, 2) : ""}
          />
        </div>
      </div>
      <div className="flex gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="isActive" defaultChecked={provider?.isActive ?? true} />{" "}
          Active
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="useProxy" defaultChecked={provider?.useProxy} /> Route
          through proxy pool
        </label>
      </div>
      <SubmitButton>Save provider</SubmitButton>
    </ActionForm>
  );
}
