import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import { adjustBalanceAction, updateUserAction } from "@/app/actions/admin";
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
import { PageHeader, StatCard } from "@/components/shared/page";
import { StatusBadge } from "@/components/shared/status-badge";
import { SubmitButton } from "@/components/shared/form-controls";
import { ActionForm } from "@/components/admin/action-controls";
import { OrdersTable } from "@/components/orders/orders-table";
import { formatDate, formatUsd } from "@/lib/format";

export const metadata = { title: "User" };

export default async function AdminUserPage({ params }: { params: { id: string } }) {
  const user = await prisma.user.findUnique({
    where: { id: params.id },
    include: {
      orders: {
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { service: { select: { name: true, publicId: true } } },
      },
      transactions: { orderBy: { createdAt: "desc" }, take: 15 },
      _count: { select: { orders: true, apiKeys: { where: { revokedAt: null } } } },
    },
  });
  if (!user) notFound();

  return (
    <>
      <PageHeader
        title={user.email}
        description={`Joined ${formatDate(user.createdAt)} · last login ${user.lastLoginAt ? formatDate(user.lastLoginAt) : "never"} ${user.lastLoginIp ? `from ${user.lastLoginIp}` : ""}`}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <StatCard label="Balance" value={formatUsd(user.balance.toString())} />
        <StatCard label="Total spent" value={formatUsd(user.totalSpent.toString())} />
        <StatCard label="Orders" value={user._count.orders} />
        <StatCard label="Active API keys" value={user._count.apiKeys} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Account</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={updateUserAction.bind(null, user.id)} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="role">Role</Label>
                  <Select id="role" name="role" defaultValue={user.role}>
                    <option value="USER">User</option>
                    <option value="ADMIN">Admin</option>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="dailyOrderLimit">Daily order limit (blank = default)</Label>
                  <Input
                    id="dailyOrderLimit"
                    name="dailyOrderLimit"
                    type="number"
                    min={1}
                    defaultValue={user.dailyOrderLimit ?? ""}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="isBanned" defaultChecked={user.isBanned} /> Banned
                (also revokes API keys)
              </label>
              <Input
                name="bannedReason"
                placeholder="Ban reason"
                defaultValue={user.bannedReason ?? ""}
              />
              <SubmitButton>Save</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Adjust balance</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm
              action={adjustBalanceAction.bind(null, user.id)}
              className="space-y-4"
              resetOnSuccess
            >
              <div className="space-y-2">
                <Label htmlFor="amount">Amount (negative to deduct)</Label>
                <Input id="amount" name="amount" type="number" step="0.0001" required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reason">Reason (shown to user)</Label>
                <Input id="reason" name="reason" required minLength={3} />
              </div>
              <SubmitButton>Apply adjustment</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Recent orders</CardTitle>
        </CardHeader>
        <CardContent>
          <OrdersTable orders={user.orders} hrefBase="/admin/orders" />
        </CardContent>
      </Card>
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Ledger</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Method</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Balance after</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {user.transactions.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="text-muted-foreground">{formatDate(t.createdAt)}</TableCell>
                  <TableCell>
                    {t.type}
                    <p className="max-w-xs truncate text-xs text-muted-foreground">
                      {t.description}
                    </p>
                  </TableCell>
                  <TableCell>{t.method}</TableCell>
                  <TableCell className="text-right tabular-nums">{t.amount.toFixed(4)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {t.balanceAfter?.toFixed(4) ?? "—"}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={t.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
