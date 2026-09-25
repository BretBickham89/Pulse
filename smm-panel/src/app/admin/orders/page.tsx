import { prisma } from "@/server/db";
import { listOrders } from "@/server/orders/queries";
import { orderFiltersSchema } from "@/server/orders/schemas";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, PageHeader, Pagination } from "@/components/shared/page";
import { OrdersTable } from "@/components/orders/orders-table";
import Link from "next/link";

export const metadata = { title: "All orders" };

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Record<string, string | undefined>;
}) {
  const parsed = orderFiltersSchema.safeParse(searchParams);
  const filters = parsed.success ? parsed.data : orderFiltersSchema.parse({});
  const [{ items, pages, total }, review] = await Promise.all([
    listOrders(filters),
    prisma.orderPart.findMany({
      where: { status: "REVIEW" },
      include: {
        order: { select: { id: true, publicId: true } },
        provider: { select: { name: true } },
      },
      take: 50,
    }),
  ]);

  return (
    <>
      <PageHeader title="Orders" description={`${total.toLocaleString()} matching orders`} />
      {review.length > 0 && (
        <Card className="mb-6 border-warning/50">
          <CardHeader>
            <CardTitle>Needs review ({review.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {review.map((p) => (
              <Link
                key={p.id}
                href={`/admin/orders/${p.order.id}`}
                className="flex justify-between rounded px-2 py-1 hover:bg-accent"
              >
                <span>
                  Order #{p.order.publicId} · part #{p.sequence + 1} ·{" "}
                  {p.provider?.name ?? "no provider"}
                </span>
                <span className="max-w-md truncate text-muted-foreground">{p.lastError}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="pt-5">
          <form className="mb-4 grid gap-2 sm:grid-cols-5">
            <Input
              name="q"
              placeholder="Link or #id"
              defaultValue={searchParams.q}
              className="sm:col-span-2"
            />
            <Select name="status" defaultValue={searchParams.status ?? ""}>
              <option value="">All statuses</option>
              {["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "CANCELLED"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <Input type="date" name="from" defaultValue={searchParams.from} />
            <Button type="submit" variant="secondary">
              Filter
            </Button>
          </form>
          {items.length ? (
            <OrdersTable orders={items} hrefBase="/admin/orders" showUser />
          ) : (
            <EmptyState title="No orders" />
          )}
          <Pagination
            page={filters.page}
            pages={pages}
            basePath="/admin/orders"
            params={searchParams}
          />
        </CardContent>
      </Card>
    </>
  );
}
