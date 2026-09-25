import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { getProvider } from "@/server/providers/factory";
import {
  importServicesAction,
  rotateWebhookSecretAction,
  testProviderAction,
} from "@/app/actions/admin";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/alert";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PageHeader, StatCard } from "@/components/shared/page";
import { StatusBadge } from "@/components/shared/status-badge";
import { SubmitButton } from "@/components/shared/form-controls";
import { ActionButton, ActionForm, SecretRevealButton } from "@/components/admin/action-controls";
import { ProviderForm } from "@/components/admin/provider-form";
import { PLATFORMS, PLATFORM_RULES } from "@/lib/link-validators";
import { formatDate } from "@/lib/format";

export const metadata = { title: "Provider" };

async function ProviderCatalog({ providerId }: { providerId: string }) {
  let services;
  try {
    const { adapter } = await getProvider(providerId);
    services = await adapter.getServices();
  } catch (err) {
    return <Alert tone="error">Could not load services: {(err as Error).message}</Alert>;
  }
  const [mapped, categories] = await Promise.all([
    prisma.serviceProvider.findMany({ where: { providerId }, select: { externalServiceId: true } }),
    prisma.category.findMany({ orderBy: { sortOrder: "asc" } }),
  ]);
  const mappedIds = new Set(mapped.map((m) => m.externalServiceId));
  return (
    <ActionForm action={importServicesAction.bind(null, providerId)} className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-4">
        <Select name="categoryId" aria-label="Target category">
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select name="platform" aria-label="Link validation">
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {PLATFORM_RULES[p].label}
            </option>
          ))}
        </Select>
        <div className="flex items-center gap-2">
          <Label htmlFor="markupPercent" className="whitespace-nowrap">
            Markup %
          </Label>
          <Input id="markupPercent" name="markupPercent" type="number" defaultValue={50} min={0} />
        </div>
        <SubmitButton>Import selected</SubmitButton>
      </div>
      <div className="max-h-[480px] overflow-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead />
              <TableHead>ID</TableHead>
              <TableHead>Name</TableHead>
              <TableHead className="text-right">Rate</TableHead>
              <TableHead className="text-right">Min–Max</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {services.slice(0, 1000).map((s) => (
              <TableRow
                key={s.externalServiceId}
                className={mappedIds.has(s.externalServiceId) ? "opacity-50" : ""}
              >
                <TableCell>
                  <input
                    type="checkbox"
                    name="externalIds"
                    value={s.externalServiceId}
                    disabled={mappedIds.has(s.externalServiceId)}
                    aria-label={`Select ${s.name}`}
                  />
                </TableCell>
                <TableCell className="font-mono text-xs">{s.externalServiceId}</TableCell>
                <TableCell>
                  <p className="text-sm">{s.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.category}
                    {s.refill ? " · refill" : ""}
                    {s.cancel ? " · cancel" : ""}
                  </p>
                </TableCell>
                <TableCell className="text-right tabular-nums">{s.rate}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {s.min.toLocaleString()}–{s.max.toLocaleString()}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </ActionForm>
  );
}

export default async function ProviderPage({ params }: { params: { id: string } }) {
  const provider = await prisma.provider.findUnique({
    where: { id: params.id },
    include: {
      logs: { orderBy: { createdAt: "desc" }, take: 30 },
      _count: { select: { services: true, parts: true } },
    },
  });
  if (!provider) notFound();
  const total = provider.successCount + provider.failCount;
  const webhookUrl = `${env().APP_URL}/api/webhooks/providers/${provider.id}`;

  return (
    <>
      <PageHeader
        title={provider.name}
        description={provider.apiUrl}
        actions={
          <ActionButton variant="outline" action={testProviderAction.bind(null, provider.id)}>
            Test connection
          </ActionButton>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <StatCard
          label="Health"
          value={<StatusBadge status={provider.health} />}
          hint={provider.lastError ?? undefined}
        />
        <StatCard
          label="Balance"
          value={provider.balance ? `${provider.balance.toFixed(2)} ${provider.currency}` : "—"}
        />
        <StatCard
          label="API success rate"
          value={total ? `${((provider.successCount / total) * 100).toFixed(1)}%` : "—"}
          hint={`${total} calls`}
        />
        <StatCard
          label="Orders routed"
          value={provider._count.parts}
          hint={`${provider._count.services} mapped services`}
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Configuration</CardTitle>
          </CardHeader>
          <CardContent>
            <ProviderForm provider={provider} />
          </CardContent>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Status webhook</CardTitle>
              <CardDescription>Optional push updates (polling runs regardless).</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <code className="block break-all rounded bg-muted p-2 text-xs">
                POST {webhookUrl}
              </code>
              <p className="text-xs text-muted-foreground">
                Header{" "}
                <code>
                  X-Signature: t=&lt;unix&gt;,v1=&lt;hex HMAC-SHA256(secret, &quot;t.body&quot;)&gt;
                </code>
                . Body: <code>{`{"order":"123","status":"Completed","remains":0}`}</code> or an
                array.
              </p>
              <p className="text-xs">
                Secret:{" "}
                {provider.webhookSecretEncrypted ? "configured" : "not set (webhook disabled)"}
              </p>
              <SecretRevealButton
                action={rotateWebhookSecretAction.bind(null, provider.id)}
                label={provider.webhookSecretEncrypted ? "Rotate secret" : "Generate secret"}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Recent API calls</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead className="text-right">ms</TableHead>
                    <TableHead>Result</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {provider.logs.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatDate(l.createdAt)}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{l.action}</TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {l.durationMs}
                      </TableCell>
                      <TableCell className="text-xs">
                        {l.success ? (
                          <span className="text-success">ok</span>
                        ) : (
                          <span className="text-destructive">{l.message}</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </div>
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Provider catalog</CardTitle>
          <CardDescription>
            Select services to import into your catalog with a markup. Already-mapped services are
            dimmed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense
            fallback={<p className="text-sm text-muted-foreground">Loading provider services…</p>}
          >
            <ProviderCatalog providerId={provider.id} />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}
