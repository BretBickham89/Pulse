import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { getSettings } from "@/server/settings/settings";
import { Card, CardContent } from "@/components/ui/card";
import { formatDate, formatUsd } from "@/lib/format";
import { PrintButton } from "./print-button";

export const metadata = { title: "Invoice" };

const METHOD_LABEL: Record<string, string> = {
  STRIPE: "Card (Stripe)",
  PAYPAL: "PayPal",
  CRYPTO: "Cryptocurrency",
};

/** Printable receipt, auto-generated when a deposit is credited. Browsers "Save as PDF". */
export default async function InvoicePage({ params }: { params: { id: string } }) {
  const user = await requireUser();
  const [invoice, settings] = await Promise.all([
    prisma.invoice.findFirst({
      where: { id: params.id, ...(user.role === "ADMIN" ? {} : { userId: user.id }) },
      include: { user: true, transaction: true },
    }),
    getSettings(),
  ]);
  if (!invoice) notFound();
  const total = invoice.amount.add(invoice.bonus);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex justify-end">
        <PrintButton />
      </div>
      <Card className="print:border-0 print:shadow-none">
        <CardContent className="space-y-8 p-8">
          <div className="flex justify-between">
            <div>
              <p className="text-2xl font-bold">{settings.site.name}</p>
              <p className="text-sm text-muted-foreground">{settings.site.supportEmail}</p>
            </div>
            <div className="text-right">
              <p className="text-lg font-semibold">
                Invoice #{String(invoice.number).padStart(6, "0")}
              </p>
              <p className="text-sm text-muted-foreground">{formatDate(invoice.issuedAt)}</p>
              <p className="mt-1 text-xs font-semibold uppercase text-success">Paid</p>
            </div>
          </div>
          <div>
            <p className="text-xs uppercase text-muted-foreground">Billed to</p>
            <p className="font-medium">{invoice.user.name ?? invoice.user.email}</p>
            <p className="text-sm text-muted-foreground">{invoice.user.email}</p>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 font-medium">Description</th>
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b">
                <td className="py-3">
                  Account balance top-up via {METHOD_LABEL[invoice.method] ?? invoice.method}
                </td>
                <td className="py-3 text-right tabular-nums">
                  {formatUsd(invoice.amount.toString())}
                </td>
              </tr>
              {invoice.bonus.gt(0) && (
                <tr className="border-b">
                  <td className="py-3">Deposit bonus (complimentary)</td>
                  <td className="py-3 text-right tabular-nums">
                    {formatUsd(invoice.bonus.toString())}
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td className="py-3 font-medium">Amount paid</td>
                <td className="py-3 text-right font-semibold tabular-nums">
                  {formatUsd(invoice.amount.toString())}
                </td>
              </tr>
              <tr>
                <td className="text-muted-foreground">Credited to balance</td>
                <td className="text-right tabular-nums text-muted-foreground">
                  {formatUsd(total.toString())}
                </td>
              </tr>
            </tfoot>
          </table>
          <p className="text-xs text-muted-foreground">
            Reference: {invoice.transaction.externalId ?? invoice.transactionId}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
