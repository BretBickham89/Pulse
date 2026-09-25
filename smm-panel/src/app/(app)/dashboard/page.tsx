import Link from "next/link";
import { DollarSign, ListOrdered, Loader, Repeat } from "lucide-react";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { getCatalog } from "@/server/catalog/catalog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, StatCard } from "@/components/shared/page";
import { OrdersTable } from "@/components/orders/orders-table";
import { OrderForm } from "@/components/orders/order-form";
import { LiveRefresh } from "@/components/orders/live-refresh";
import { formatNumber, formatUsd } from "@/lib/format";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const user = await requireUser();
  const [totalOrders, activeOrders, activeSubs, recent, catalog] = await Promise.all([
    prisma.order.count({ where: { userId: user.id } }),
    prisma.order.count({ where: { userId: user.id, status: { in: ["PENDING", "PROCESSING"] } } }),
    prisma.subscription.count({ where: { userId: user.id, status: "ACTIVE" } }),
    prisma.order.findMany({
      where: { userId: user.id },
      include: { service: { select: { name: true, publicId: true } } },
      orderBy: { createdAt: "desc" },
      take: 8,
    }),
    getCatalog(),
  ]);

  return (
    <>
      <PageHeader
        title={`Welcome${user.name ? `, ${user.name}` : ""}`}
        description="Your orders at a glance"
        actions={<LiveRefresh />}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Balance" value={formatUsd(user.balance.toString())} icon={DollarSign} />
        <StatCard
          label="Total spent"
          value={formatUsd(user.totalSpent.toString())}
          icon={DollarSign}
        />
        <StatCard
          label="Total orders"
          value={formatNumber(totalOrders)}
          hint={`${activeOrders} in progress`}
          icon={ListOrdered}
        />
        <StatCard
          label="Active subscriptions"
          value={formatNumber(activeSubs)}
          icon={activeSubs ? Repeat : Loader}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>Recent orders</CardTitle>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/orders">View all</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {recent.length ? (
              <OrdersTable orders={recent} />
            ) : (
              <EmptyState
                title="No orders yet"
                description="Use the quick order form to place your first order."
              />
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Quick order</CardTitle>
          </CardHeader>
          <CardContent>
            <OrderForm
              compact
              categories={catalog.categories}
              services={catalog.services}
              balance={user.balance.toString()}
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
