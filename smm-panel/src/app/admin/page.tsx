import Link from "next/link";
import { AlertTriangle, DollarSign, LifeBuoy, ListOrdered, TrendingUp, Users } from "lucide-react";
import { prisma } from "@/server/db";
import { adminOverview, orderVolume } from "@/server/admin/stats";
import { orderQueueDepth } from "@/server/queue/queues";
import { resolveAlertAction } from "@/app/actions/admin";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
import { ActionButton } from "@/components/admin/action-controls";
import { VolumeChart } from "@/components/admin/volume-chart";
import { formatNumber, formatRelative, formatUsd } from "@/lib/format";

export const metadata = { title: "Admin overview" };

export default async function AdminOverviewPage() {
  const [stats, volume, providers, alerts, queueDepth] = await Promise.all([
    adminOverview(),
    orderVolume(14),
    prisma.provider.findMany({ orderBy: [{ isActive: "desc" }, { priority: "asc" }] }),
    prisma.alert.findMany({
      where: { resolvedAt: null },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
    orderQueueDepth().catch(() => -1),
  ]);

  return (
    <>
      <PageHeader title="Overview" description="Revenue, order flow and provider health." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Revenue (30d)"
          value={formatUsd(stats.revenue30.toString())}
          hint={`${formatUsd(stats.revenue24h.toString())} last 24h`}
          icon={DollarSign}
        />
        <StatCard
          label="Gross margin (30d)"
          value={formatUsd(stats.margin30.toString())}
          hint="Completed orders, net of refunds & cost"
          icon={TrendingUp}
        />
        <StatCard
          label="Orders (30d)"
          value={formatNumber(stats.orders30)}
          hint={`${stats.orders24h} last 24h`}
          icon={ListOrdered}
        />
        <StatCard
          label="Users"
          value={formatNumber(stats.users)}
          hint={`+${stats.newUsers} last 30d · deposits ${formatUsd(stats.deposits30.toString())}`}
          icon={Users}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Orders per day</CardTitle>
          </CardHeader>
          <CardContent>
            <VolumeChart data={volume} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Pipeline</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {(["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "CANCELLED"] as const).map((s) => (
              <div key={s} className="flex items-center justify-between">
                <StatusBadge status={s} />
                <span className="tabular-nums">{formatNumber(stats.statusCounts[s] ?? 0)}</span>
              </div>
            ))}
            <div className="space-y-2 border-t pt-3">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Queue depth</span>
                <span className="tabular-nums">
                  {queueDepth < 0 ? "unavailable" : formatNumber(queueDepth)}
                </span>
              </div>
              <Link href="/admin/orders?review=1" className="flex justify-between hover:underline">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <AlertTriangle className="h-3.5 w-3.5" /> Parts needing review
                </span>
                <span className={stats.review ? "font-semibold text-warning" : ""}>
                  {stats.review}
                </span>
              </Link>
              <Link href="/admin/tickets" className="flex justify-between hover:underline">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <LifeBuoy className="h-3.5 w-3.5" /> Open tickets
                </span>
                <span>{stats.openTickets}</span>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Provider health</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Provider</TableHead>
                  <TableHead>Health</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Checked</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {providers.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Link
                        href={`/admin/providers/${p.id}`}
                        className="font-medium hover:underline"
                      >
                        {p.name}
                      </Link>
                      {!p.isActive && (
                        <Badge variant="secondary" className="ml-2">
                          off
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={p.health} />
                    </TableCell>
                    <TableCell
                      className={`text-right tabular-nums ${p.balance && p.balance.lt(p.lowBalanceThreshold) ? "text-destructive" : ""}`}
                    >
                      {p.balance ? `${p.balance.toFixed(2)} ${p.currency}` : "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {p.lastCheckedAt ? formatRelative(p.lastCheckedAt) : "never"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Open alerts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {alerts.length === 0 && <p className="text-sm text-muted-foreground">All clear.</p>}
            {alerts.map((a) => (
              <div
                key={a.id}
                className="flex items-start justify-between gap-3 rounded-md border p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        a.level === "CRITICAL"
                          ? "destructive"
                          : a.level === "WARNING"
                            ? "warning"
                            : "secondary"
                      }
                    >
                      {a.level.toLowerCase()}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatRelative(a.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 break-words text-sm">{a.message}</p>
                </div>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  action={resolveAlertAction.bind(null, a.id)}
                >
                  Resolve
                </ActionButton>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
