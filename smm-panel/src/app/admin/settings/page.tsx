import { prisma } from "@/server/db";
import { getSettings, SETTINGS_GROUPS } from "@/server/settings/settings";
import {
  addProxyAction,
  deleteProxyAction,
  saveSettingsAction,
  toggleProxyAction,
} from "@/app/actions/admin";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page";
import { SubmitButton } from "@/components/shared/form-controls";
import { ActionButton, ActionForm } from "@/components/admin/action-controls";
import { formatRelative } from "@/lib/format";

export const metadata = { title: "Settings" };

const DESCRIPTIONS: Record<string, string> = {
  site: "Branding, support contact, registration toggle and announcement banner.",
  orders:
    "Velocity controls: per-user daily cap, orders/minute, queue congestion threshold, drip-feed and bulk limits.",
  refill: "Automatic refill requests for orders within their guarantee window.",
  payments: "Deposit limits, enabled gateways (keys come from env), bonus tiers, pending expiry.",
  api: "Per-key and per-IP API rate limits, max keys per user.",
};

export default async function SettingsPage() {
  const [settings, proxies] = await Promise.all([
    getSettings(),
    prisma.proxy.findMany({ orderBy: { createdAt: "asc" } }),
  ]);
  return (
    <>
      <PageHeader
        title="Settings"
        description="Validated against a schema on save; changes apply within ~15 seconds across all instances."
      />
      <div className="grid gap-6 xl:grid-cols-2">
        {SETTINGS_GROUPS.map((group) => (
          <Card key={group}>
            <CardHeader>
              <CardTitle className="capitalize">{group}</CardTitle>
              <CardDescription>{DESCRIPTIONS[group]}</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={saveSettingsAction.bind(null, group)} className="space-y-3">
                <Textarea
                  name="value"
                  rows={10}
                  className="font-mono text-xs"
                  defaultValue={JSON.stringify(settings[group], null, 2)}
                />
                <SubmitButton size="sm">Save {group}</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Proxy pool</CardTitle>
          <CardDescription>
            Used for providers with “route through proxy” enabled. Health-based selection; a proxy
            is benched after 5 consecutive failures. Credentials are encrypted at rest.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ActionForm action={addProxyAction} className="grid gap-2 sm:grid-cols-4" resetOnSuccess>
            <Textarea
              name="proxies"
              rows={3}
              placeholder={"http://user:pass@host:port\nhttp://host2:port"}
              className="font-mono text-xs sm:col-span-2"
            />
            <Input name="label" placeholder="Label (optional)" />
            <SubmitButton>Add proxies</SubmitButton>
          </ActionForm>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Host</TableHead>
                <TableHead>Label</TableHead>
                <TableHead className="text-right">OK / fail</TableHead>
                <TableHead className="text-right">Latency</TableHead>
                <TableHead>Last used</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {proxies.map((p) => (
                <TableRow key={p.id} className={!p.isActive ? "opacity-50" : ""}>
                  <TableCell className="font-mono text-xs">{p.displayHost}</TableCell>
                  <TableCell>{p.label}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.successCount} / {p.failCount}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.lastLatencyMs ? `${p.lastLatencyMs}ms` : "—"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {p.lastUsedAt ? formatRelative(p.lastUsedAt) : "never"}
                  </TableCell>
                  <TableCell className="flex gap-1">
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      action={toggleProxyAction.bind(null, p.id, !p.isActive)}
                    >
                      {p.isActive ? "Disable" : "Enable"}
                    </ActionButton>
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      action={deleteProxyAction.bind(null, p.id)}
                      confirm="Delete proxy?"
                    >
                      Delete
                    </ActionButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
