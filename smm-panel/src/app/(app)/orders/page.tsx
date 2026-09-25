import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { requireUser } from "@/server/auth/session";
import { listOrders } from "@/server/orders/queries";
import { orderFiltersSchema } from "@/server/orders/schemas";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, PageHeader, Pagination } from "@/components/shared/page";
import { OrdersTable } from "@/components/orders/orders-table";
import { LiveRefresh } from "@/components/orders/live-refresh";

export const metadata = { title: "Orders" };

const STATUSES = ["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "CANCELLED"] as const;

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Record<string, string | undefined>;
}) {
  const user = await requireUser();
  const parsed = orderFiltersSchema.safeParse(searchParams);
  const filters = parsed.success ? parsed.data : orderFiltersSchema.parse({});
  const { items, pages } = await listOrders(filters, user.id);

  const exportParams = new URLSearchParams();
  for (const k of ["status", "q", "from", "to"] as const)
    if (searchParams[k]) exportParams.set(k, searchParams[k]!);

  return (
    <>
      <PageHeader
        title="Orders"
        description="Track delivery, request refills, or reorder."
        actions={
          <>
            <LiveRefresh />
            <Button variant="outline" asChild>
              <a href={`/api/orders/export?${exportParams.toString()}`}>
                <Download className="h-4 w-4" /> Export CSV
              </a>
            </Button>
            <Button asChild>
              <Link href="/orders/new">
                <Plus className="h-4 w-4" /> New order
              </Link>
            </Button>
          </>
        }
      />
      <Card>
        <CardContent className="pt-5">
          <form className="mb-4 grid gap-2 sm:grid-cols-5" method="get">
            <Input
              name="q"
              placeholder="Search link or #id"
              defaultValue={searchParams.q}
              className="sm:col-span-2"
            />
            <Select name="status" defaultValue={searchParams.status ?? ""}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </option>
              ))}
            </Select>
            <Input
              type="date"
              name="from"
              defaultValue={searchParams.from}
              aria-label="From date"
            />
            <div className="flex gap-2">
              <Input type="date" name="to" defaultValue={searchParams.to} aria-label="To date" />
              <Button type="submit" variant="secondary">
                Filter
              </Button>
            </div>
          </form>
          {items.length ? (
            <OrdersTable orders={items} />
          ) : (
            <EmptyState title="No orders found" description="Try adjusting your filters." />
          )}
          <Pagination page={filters.page} pages={pages} basePath="/orders" params={searchParams} />
        </CardContent>
      </Card>
    </>
  );
}
