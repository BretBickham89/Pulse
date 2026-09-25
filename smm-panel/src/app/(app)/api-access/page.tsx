import Link from "next/link";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { env } from "@/server/env";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState, PageHeader, StatCard } from "@/components/shared/page";
import { formatDate, formatNumber, formatRelative } from "@/lib/format";
import { CreateKeyForm, RevokeKeyButton } from "./api-key-manager";

export const metadata = { title: "API access" };

export default async function ApiAccessPage() {
  const user = await requireUser();
  const [keys, apiOrders] = await Promise.all([
    prisma.apiKey.findMany({
      where: { userId: user.id, revokedAt: null },
      orderBy: { createdAt: "desc" },
    }),
    prisma.order.count({ where: { userId: user.id, source: "API" } }),
  ]);
  const base = env().APP_URL;
  const totalRequests = keys.reduce((s, k) => s + k.requestCount, 0);

  return (
    <>
      <PageHeader
        title="API access"
        description="Automate ordering from your own app or reseller panel."
        actions={
          <Button variant="outline" asChild>
            <Link href="/docs" target="_blank">
              Full API reference
            </Link>
          </Button>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Active keys" value={keys.length} />
        <StatCard label="API requests" value={formatNumber(totalRequests)} />
        <StatCard label="Orders via API" value={formatNumber(apiOrders)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>API keys</CardTitle>
            <CardDescription>Keys are shown once at creation and stored hashed.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <CreateKeyForm />
            {keys.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Key</TableHead>
                    <TableHead>Last used</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {keys.map((k) => (
                    <TableRow key={k.id}>
                      <TableCell>
                        <p className="font-medium">{k.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {k.rateLimitPerMin}/min · created {formatDate(k.createdAt)}
                        </p>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{k.prefix}…</TableCell>
                      <TableCell className="text-muted-foreground">
                        {k.lastUsedAt ? formatRelative(k.lastUsedAt) : "Never"}
                      </TableCell>
                      <TableCell>
                        <RevokeKeyButton id={k.id} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No API keys" description="Generate a key to get started." />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Quick start</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              <p className="mb-1 font-medium">REST (v1)</p>
              <pre className="overflow-x-auto rounded bg-muted p-3 text-xs">{`curl -X POST ${base}/api/v1/orders \\
  -H "X-Api-Key: psk_..." \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{"service": 101, "link": "https://...", "quantity": 1000}'`}</pre>
            </div>
            <div>
              <p className="mb-1 font-medium">SMM panel compatible (v2)</p>
              <pre className="overflow-x-auto rounded bg-muted p-3 text-xs">{`POST ${base}/api/v2
key=psk_...&action=add&service=101&link=...&quantity=1000`}</pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Supports actions: services, add, status (single or up to 100 ids), refill, cancel,
                balance. Add this URL as a provider in any standard SMM panel.
              </p>
            </div>
            <div className="text-xs text-muted-foreground">
              Responses include <code>X-RateLimit-Limit</code> / <code>X-RateLimit-Remaining</code>.
              On <code>429</code>, wait for <code>Retry-After</code> seconds.
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
