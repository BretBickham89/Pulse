import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { refillEligibility } from "@/server/orders/refills";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/shared/page";
import { StatusBadge } from "@/components/shared/status-badge";
import { OrderActions } from "@/components/orders/order-actions";
import { OrderTimeline } from "@/components/orders/order-timeline";
import { LiveRefresh } from "@/components/orders/live-refresh";
import { formatDate, formatNumber, formatUsd } from "@/lib/format";

export const metadata = { title: "Order details" };

export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { placed?: string };
}) {
  const user = await requireUser();
  const order = await prisma.order.findFirst({
    where: { id: params.id, userId: user.id },
    include: {
      service: true,
      logs: { orderBy: { createdAt: "desc" } },
      refills: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!order) notFound();

  const delivered = order.quantity - (order.remains ?? order.quantity);
  const progress = order.quantity ? Math.round((delivered / order.quantity) * 100) : 0;
  const refill = refillEligibility(order);
  const canCancel =
    order.service.cancelEnabled && (order.status === "PENDING" || order.status === "PROCESSING");
  const dup = new URLSearchParams({
    service: order.serviceId,
    link: order.link,
    quantity: String(order.runs ? order.quantity / order.runs : order.quantity),
  });

  const rows: [string, React.ReactNode][] = [
    ["Service", `#${order.service.publicId} · ${order.service.name}`],
    [
      "Link",
      <a
        key="l"
        href={order.link}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="break-all text-primary hover:underline"
      >
        {order.link}
      </a>,
    ],
    ["Quantity", formatNumber(order.quantity)],
    ["Start count", formatNumber(order.startCount)],
    ["Remains", formatNumber(order.remains)],
    ["Charge", formatUsd(order.charge.toString())],
    ["Refunded", formatUsd(order.refundedAmount.toString())],
    ["Drip-feed", order.dripfeed ? `${order.runs} runs every ${order.intervalMinutes} min` : "No"],
    ["Refill until", order.refillExpiresAt ? formatDate(order.refillExpiresAt) : "—"],
    ["Created", formatDate(order.createdAt)],
  ];

  return (
    <>
      <PageHeader
        title={`Order #${order.publicId}`}
        actions={
          <div className="flex items-center gap-3">
            <LiveRefresh orderId={order.id} />
            <StatusBadge status={order.status} />
          </div>
        }
      />
      {searchParams.placed && (
        <Alert tone="success" className="mb-4">
          Order placed! You can follow its progress here in real time.
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardContent className="pt-5">
              <div className="mb-2 flex justify-between text-sm">
                <span className="text-muted-foreground">Delivery progress</span>
                <span className="font-medium tabular-nums">
                  {formatNumber(delivered)} / {formatNumber(order.quantity)} ({progress}%)
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <dl className="mt-5 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {rows.map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="text-sm font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Actions</CardTitle>
            </CardHeader>
            <CardContent>
              <OrderActions
                orderId={order.id}
                duplicateHref={`/orders/new?${dup.toString()}`}
                canRefill={refill.eligible}
                refillReason={refill.reason}
                canCancel={canCancel}
              />
              {order.refills.length > 0 && (
                <ul className="mt-4 space-y-1 text-sm">
                  {order.refills.map((r) => (
                    <li key={r.id} className="flex items-center justify-between">
                      <span className="text-muted-foreground">
                        {r.auto ? "Auto refill" : "Refill"} · {formatDate(r.createdAt)}
                      </span>
                      <StatusBadge status={r.status} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Timeline</CardTitle>
          </CardHeader>
          <CardContent>
            <OrderTimeline logs={order.logs} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
