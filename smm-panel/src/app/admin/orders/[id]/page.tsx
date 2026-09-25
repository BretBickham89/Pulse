import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import {
  adminCancelOrderAction,
  failPartAction,
  linkPartAction,
  overrideOrderStatusAction,
  refundOrderAction,
  retryPartAction,
} from "@/app/actions/admin";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page";
import { StatusBadge } from "@/components/shared/status-badge";
import { SubmitButton } from "@/components/shared/form-controls";
import { ActionButton, ActionForm } from "@/components/admin/action-controls";
import { OrderTimeline } from "@/components/orders/order-timeline";
import { formatDate, formatNumber, formatUsd } from "@/lib/format";

export const metadata = { title: "Order" };

export default async function AdminOrderPage({ params }: { params: { id: string } }) {
  const order = await prisma.order.findUnique({
    where: { id: params.id },
    include: {
      user: { select: { id: true, email: true } },
      service: true,
      parts: { orderBy: { sequence: "asc" }, include: { provider: { select: { name: true } } } },
      logs: { orderBy: { createdAt: "desc" } },
      transactions: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!order) notFound();
  const open = order.status === "PENDING" || order.status === "PROCESSING";
  const margin = order.charge.sub(order.refundedAmount).sub(order.cost);

  return (
    <>
      <PageHeader
        title={`Order #${order.publicId}`}
        description={`${order.service.name} · ${formatDate(order.createdAt)}`}
        actions={<StatusBadge status={order.status} />}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardContent className="grid gap-4 pt-5 sm:grid-cols-3">
              {[
                [
                  "Customer",
                  <Link
                    key="u"
                    href={`/admin/users/${order.user.id}`}
                    className="text-primary hover:underline"
                  >
                    {order.user.email}
                  </Link>,
                ],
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
                ["Source", order.source],
                ["Quantity", formatNumber(order.quantity)],
                [
                  "Start / remains",
                  `${formatNumber(order.startCount)} / ${formatNumber(order.remains)}`,
                ],
                ["Charge", formatUsd(order.charge.toString())],
                ["Refunded", formatUsd(order.refundedAmount.toString())],
                ["Provider cost", formatUsd(order.cost.toString())],
                ["Margin", formatUsd(margin.toString())],
              ].map(([k, v]) => (
                <div key={String(k)}>
                  <p className="text-xs text-muted-foreground">{k}</p>
                  <div className="text-sm font-medium">{v}</div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Provider parts</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead>Provider</TableHead>
                    <TableHead>External ID</TableHead>
                    <TableHead>Scheduled</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.parts.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>{p.sequence + 1}</TableCell>
                      <TableCell className="tabular-nums">
                        {formatNumber(p.quantity)}
                        {p.remains ? (
                          <span className="text-muted-foreground"> ({p.remains} left)</span>
                        ) : null}
                      </TableCell>
                      <TableCell>{p.provider?.name ?? "—"}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {p.externalOrderId ?? "—"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatDate(p.scheduledAt)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={p.status} />
                        {p.lastError && (
                          <p className="mt-1 max-w-[220px] text-xs text-destructive">
                            {p.lastError}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="space-y-2">
                        {(p.status === "REVIEW" || p.status === "FAILED") && open && (
                          <ActionButton
                            size="sm"
                            variant="outline"
                            action={retryPartAction.bind(null, p.id)}
                            confirm="Only retry if you verified the order was NOT placed at the provider. Continue?"
                          >
                            Retry
                          </ActionButton>
                        )}
                        {p.status === "REVIEW" && (
                          <>
                            <ActionButton
                              size="sm"
                              variant="ghost"
                              action={failPartAction.bind(null, p.id)}
                              confirm="Mark failed and refund these units?"
                            >
                              Fail
                            </ActionButton>
                            <ActionForm
                              action={linkPartAction.bind(null, p.id)}
                              className="flex gap-1"
                            >
                              <Input
                                name="externalOrderId"
                                placeholder="Provider order id"
                                className="h-8 w-32 text-xs"
                              />
                              <SubmitButton size="sm" variant="outline">
                                Link
                              </SubmitButton>
                            </ActionForm>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid gap-6 sm:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Refund</CardTitle>
              </CardHeader>
              <CardContent>
                <ActionForm
                  action={refundOrderAction.bind(null, order.id)}
                  className="space-y-3"
                  resetOnSuccess
                >
                  <div className="space-y-1">
                    <Label htmlFor="amount">
                      Amount (max {order.charge.sub(order.refundedAmount).toFixed(4)})
                    </Label>
                    <Input
                      id="amount"
                      name="amount"
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      required
                    />
                  </div>
                  <Input name="reason" placeholder="Reason" required />
                  <SubmitButton variant="outline">Issue refund</SubmitButton>
                </ActionForm>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Override status</CardTitle>
              </CardHeader>
              <CardContent>
                <ActionForm
                  action={overrideOrderStatusAction.bind(null, order.id)}
                  className="space-y-3"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <Select name="status" defaultValue={order.status}>
                      {["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "CANCELLED"].map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </Select>
                    <Input name="remains" type="number" min={0} placeholder="Remains" />
                  </div>
                  <Input name="note" placeholder="Audit note" required />
                  <SubmitButton variant="outline">Set status</SubmitButton>
                </ActionForm>
                {open && (
                  <div className="mt-4 border-t pt-4">
                    <ActionButton
                      variant="destructive"
                      size="sm"
                      action={adminCancelOrderAction.bind(null, order.id)}
                      confirm="Cancel this order at the provider and refund undelivered units?"
                    >
                      Cancel order
                    </ActionButton>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Money trail</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {order.transactions.map((t) => (
                <div key={t.id} className="flex justify-between">
                  <span className="text-muted-foreground">
                    {t.type.toLowerCase()} · {t.method.toLowerCase()}
                  </span>
                  <span className="tabular-nums">{t.amount.toFixed(4)}</span>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Audit log</CardTitle>
            </CardHeader>
            <CardContent>
              <OrderTimeline logs={order.logs} showMeta />
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
