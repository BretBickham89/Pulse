import Link from "next/link";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { enabledMethods } from "@/server/payments/deposits";
import { getSettings } from "@/server/settings/settings";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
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
import { formatDate, formatUsd } from "@/lib/format";
import { DepositForm } from "./deposit-form";

export const metadata = { title: "Add funds" };

const STATUS_MESSAGES: Record<string, { tone: "success" | "warning" | "info"; text: string }> = {
  success: {
    tone: "success",
    text: "Payment received. Your balance updates as soon as the payment provider confirms it (usually seconds).",
  },
  pending: {
    tone: "info",
    text: "Your payment is being confirmed. This page will reflect it shortly.",
  },
  cancelled: { tone: "warning", text: "Checkout was cancelled. No charge was made." },
};

export default async function FundsPage({ searchParams }: { searchParams: { status?: string } }) {
  const user = await requireUser();
  const [methods, settings, transactions] = await Promise.all([
    enabledMethods(),
    getSettings(),
    prisma.transaction.findMany({
      where: { userId: user.id },
      include: { invoice: { select: { id: true, number: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);
  const banner = searchParams.status ? STATUS_MESSAGES[searchParams.status] : undefined;

  return (
    <>
      <PageHeader
        title="Add funds"
        description={`Current balance: ${formatUsd(user.balance.toString())}`}
      />
      {banner && (
        <Alert tone={banner.tone} className="mb-4">
          {banner.text}
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Top up balance</CardTitle>
          </CardHeader>
          <CardContent>
            <DepositForm
              methods={methods.filter(
                (m): m is "STRIPE" | "PAYPAL" | "CRYPTO" =>
                  m === "STRIPE" || m === "PAYPAL" || m === "CRYPTO",
              )}
              min={settings.payments.minDeposit}
              max={settings.payments.maxDeposit}
              bonusTiers={settings.payments.bonusTiers}
            />
          </CardContent>
        </Card>
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Transactions</CardTitle>
          </CardHeader>
          <CardContent>
            {transactions.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Balance</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transactions.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {formatDate(t.createdAt)}
                      </TableCell>
                      <TableCell>
                        <p className="capitalize">{t.type.toLowerCase()}</p>
                        <p className="max-w-[220px] truncate text-xs text-muted-foreground">
                          {t.description}
                        </p>
                      </TableCell>
                      <TableCell
                        className={`text-right tabular-nums ${t.amount.isNegative() ? "" : "text-success"}`}
                      >
                        {t.amount.isNegative() ? "−" : "+"}
                        {formatUsd(t.amount.abs().toString())}
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">
                        {t.balanceAfter ? formatUsd(t.balanceAfter.toString()) : "—"}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={t.status} />
                      </TableCell>
                      <TableCell>
                        {t.invoice && (
                          <Link
                            href={`/funds/invoices/${t.invoice.id}`}
                            className="text-xs text-primary hover:underline"
                          >
                            Invoice #{t.invoice.number}
                          </Link>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No transactions yet" />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
