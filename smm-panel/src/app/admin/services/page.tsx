import Link from "next/link";
import { Plus } from "lucide-react";
import { prisma } from "@/server/db";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState, PageHeader } from "@/components/shared/page";
import { formatUsd } from "@/lib/format";

export const metadata = { title: "Services" };

export default async function AdminServicesPage() {
  const services = await prisma.service.findMany({
    include: {
      category: true,
      providers: { include: { provider: { select: { name: true } } } },
      _count: { select: { orders: true } },
    },
    orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }, { publicId: "asc" }],
  });
  return (
    <>
      <PageHeader
        title="Services"
        description="Import from providers on each provider's page, or create manually."
        actions={
          <Button asChild>
            <Link href="/admin/services/new">
              <Plus className="h-4 w-4" /> New service
            </Link>
          </Button>
        }
      />
      <Card>
        <CardContent className="pt-5">
          {services.length === 0 ? (
            <EmptyState title="No services yet" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>Service</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">Best cost</TableHead>
                  <TableHead>Providers</TableHead>
                  <TableHead className="text-right">Orders</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {services.map((s) => {
                  const best = s.providers
                    .filter((p) => p.isActive)
                    .sort((a, b) => a.costPer1000.cmp(b.costPer1000))[0];
                  const margin = best ? s.ratePer1000.sub(best.costPer1000) : null;
                  return (
                    <TableRow key={s.id}>
                      <TableCell className="text-muted-foreground">#{s.publicId}</TableCell>
                      <TableCell>
                        <Link
                          href={`/admin/services/${s.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {s.name}
                        </Link>
                        <div className="mt-1 flex gap-1">
                          <Badge variant="secondary">{s.category.name}</Badge>
                          {!s.isActive && <Badge variant="destructive">inactive</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatUsd(s.ratePer1000.toString())}
                      </TableCell>
                      <TableCell
                        className={`text-right tabular-nums ${margin && margin.lte(0) ? "text-destructive" : ""}`}
                      >
                        {best ? formatUsd(best.costPer1000.toString()) : "—"}
                      </TableCell>
                      <TableCell className="text-xs">
                        {s.providers.length ? (
                          s.providers.map((p) => p.provider.name).join(", ")
                        ) : (
                          <span className="text-destructive">none — not orderable</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{s._count.orders}</TableCell>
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
