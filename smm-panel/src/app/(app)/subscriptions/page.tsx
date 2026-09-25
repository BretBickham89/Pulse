import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { getCatalog } from "@/server/catalog/catalog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState, PageHeader } from "@/components/shared/page";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatDate, formatNumber } from "@/lib/format";
import { SubscriptionForm } from "./subscription-form";
import { SubscriptionRowActions } from "./subscription-row-actions";

export const metadata = { title: "Subscriptions" };

export default async function SubscriptionsPage() {
  const user = await requireUser();
  const [subs, catalog] = await Promise.all([
    prisma.subscription.findMany({
      where: { userId: user.id },
      include: { service: { select: { name: true, publicId: true } } },
      orderBy: { createdAt: "desc" },
    }),
    getCatalog(),
  ]);

  return (
    <>
      <PageHeader
        title="Subscriptions"
        description="Recurring orders placed automatically on a schedule. Paused automatically if your balance runs out."
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="pt-5">
            {subs.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Service</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead>Every</TableHead>
                    <TableHead>Runs</TableHead>
                    <TableHead>Next run</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {subs.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell>
                        <p className="max-w-[200px] truncate font-medium">{s.service.name}</p>
                        <p className="max-w-[200px] truncate text-xs text-muted-foreground">
                          {s.link}
                        </p>
                        {s.lastError && <p className="text-xs text-destructive">{s.lastError}</p>}
                      </TableCell>
                      <TableCell className="tabular-nums">{formatNumber(s.quantity)}</TableCell>
                      <TableCell className="capitalize">{s.frequency.toLowerCase()}</TableCell>
                      <TableCell className="tabular-nums">
                        {s.runsCompleted}
                        {s.maxRuns ? ` / ${s.maxRuns}` : ""}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {s.status === "ACTIVE" ? formatDate(s.nextRunAt) : "—"}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={s.status} />
                      </TableCell>
                      <TableCell>
                        <SubscriptionRowActions id={s.id} status={s.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState
                title="No subscriptions"
                description="Automate recurring delivery, e.g. views on every new post daily."
              />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>New subscription</CardTitle>
          </CardHeader>
          <CardContent>
            <SubscriptionForm services={catalog.services} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
