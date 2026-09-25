import Link from "next/link";
import { Plus } from "lucide-react";
import { prisma } from "@/server/db";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
import { formatRelative } from "@/lib/format";

export const metadata = { title: "Providers" };

export default async function ProvidersPage() {
  const providers = await prisma.provider.findMany({
    orderBy: [{ priority: "asc" }, { name: "asc" }],
    include: { _count: { select: { services: true, parts: true } } },
  });
  return (
    <>
      <PageHeader
        title="Providers"
        description="Wholesale APIs orders are routed to. Health-checked every 5 minutes."
        actions={
          <Button asChild>
            <Link href="/admin/providers/new">
              <Plus className="h-4 w-4" /> Add provider
            </Link>
          </Button>
        }
      />
      <Card>
        <CardContent className="pt-5">
          {providers.length === 0 ? (
            <EmptyState
              title="No providers"
              description="Add your first wholesale provider to start fulfilling orders."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Health</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead className="text-right">Success rate</TableHead>
                  <TableHead className="text-right">Services</TableHead>
                  <TableHead>Last check</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {providers.map((p) => {
                  const total = p.successCount + p.failCount;
                  return (
                    <TableRow key={p.id} className={!p.isActive ? "opacity-60" : ""}>
                      <TableCell>
                        <Link
                          href={`/admin/providers/${p.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {p.name}
                        </Link>
                        <p className="max-w-[240px] truncate text-xs text-muted-foreground">
                          {p.apiUrl}
                        </p>
                      </TableCell>
                      <TableCell>{p.apiType}</TableCell>
                      <TableCell>
                        <StatusBadge status={p.isActive ? p.health : "PAUSED"} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {p.balance ? `${p.balance.toFixed(2)} ${p.currency}` : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {total ? `${((p.successCount / total) * 100).toFixed(1)}%` : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{p._count.services}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {p.lastCheckedAt ? formatRelative(p.lastCheckedAt) : "never"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
