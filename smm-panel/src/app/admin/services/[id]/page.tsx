import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import { deleteMappingAction, saveMappingAction } from "@/app/actions/admin";
import { scoreCandidate } from "@/server/providers/router";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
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
import { ServiceForm } from "@/components/admin/service-form";
import { formatUsd } from "@/lib/format";

export const metadata = { title: "Service" };

export default async function AdminServicePage({ params }: { params: { id: string } }) {
  const [service, categories, providers] = await Promise.all([
    prisma.service.findUnique({
      where: { id: params.id },
      include: { providers: { include: { provider: true } } },
    }),
    prisma.category.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.provider.findMany({ orderBy: { name: "asc" } }),
  ]);
  if (!service) notFound();
  const ranked = [...service.providers].sort((a, b) => scoreCandidate(a) - scoreCandidate(b));

  return (
    <>
      <PageHeader title={`#${service.publicId} · ${service.name}`} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <ServiceForm service={service} categories={categories} />
          </CardContent>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Provider routing</CardTitle>
              <CardDescription>
                Ranked by cost × reliability. Orders fail over down this list.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Provider</TableHead>
                    <TableHead>Ext. ID</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                    <TableHead className="text-right">Margin</TableHead>
                    <TableHead className="text-right">OK / fail</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ranked.map((m, i) => (
                    <TableRow key={m.id} className={!m.isActive ? "opacity-50" : ""}>
                      <TableCell>
                        <span className="mr-1 text-muted-foreground">{i + 1}.</span>
                        {m.provider.name} <StatusBadge status={m.provider.health} />
                      </TableCell>
                      <TableCell className="font-mono text-xs">{m.externalServiceId}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatUsd(m.costPer1000.toString())}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatUsd(service.ratePer1000.sub(m.costPer1000).toString())}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {m.successCount} / {m.failureCount}
                      </TableCell>
                      <TableCell>
                        <ActionButton
                          size="sm"
                          variant="ghost"
                          action={deleteMappingAction.bind(null, m.id)}
                          confirm="Remove this mapping?"
                        >
                          Remove
                        </ActionButton>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Add / update mapping</CardTitle>
              <CardDescription>
                Saving for an existing provider updates its mapping.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={saveMappingAction.bind(null, service.id)} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="providerId">Provider</Label>
                    <Select id="providerId" name="providerId">
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="externalServiceId">Provider service ID</Label>
                    <Input id="externalServiceId" name="externalServiceId" required />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="costPer1000">Cost per 1000</Label>
                    <Input
                      id="costPer1000"
                      name="costPer1000"
                      type="number"
                      step="0.0001"
                      min="0"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="priority">Priority (tie-break, lower first)</Label>
                    <Input id="priority" name="priority" type="number" defaultValue={0} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="minQuantity">Provider min</Label>
                    <Input
                      id="minQuantity"
                      name="minQuantity"
                      type="number"
                      min={1}
                      defaultValue={service.minQuantity}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="maxQuantity">Provider max (orders above are split)</Label>
                    <Input
                      id="maxQuantity"
                      name="maxQuantity"
                      type="number"
                      min={1}
                      defaultValue={service.maxQuantity}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="isActive" defaultChecked /> Active
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="refillSupported" /> Supports refill
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="cancelSupported" /> Supports cancel
                  </label>
                </div>
                <SubmitButton>Save mapping</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
