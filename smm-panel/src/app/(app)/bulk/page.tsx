import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page";
import { getSettings } from "@/server/settings/settings";
import { BulkForm } from "./bulk-form";

export const metadata = { title: "Bulk order" };

export default async function BulkPage() {
  const settings = await getSettings();
  return (
    <>
      <PageHeader
        title="Bulk order"
        description={`Place up to ${settings.orders.maxBulkRows} orders at once from a CSV file.`}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="pt-5">
            <BulkForm />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Format</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>One order per line with three columns:</p>
            <pre className="rounded bg-muted p-2 font-mono text-xs text-foreground">
              service,link,quantity
            </pre>
            <p>
              <code>service</code> is the numeric service ID shown on the Services page. A header
              row is optional. Each row is processed independently; processing stops if your balance
              runs out.
            </p>
            <p>Exporting from Excel/Google Sheets: File → Download → CSV.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
