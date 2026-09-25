import Link from "next/link";
import type { Order, Service } from "@prisma/client";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatDate, formatNumber, formatUsd } from "@/lib/format";

type Row = Order & { service: Pick<Service, "name" | "publicId">; user?: { email: string } };

export function OrdersTable({
  orders,
  hrefBase = "/orders",
  showUser = false,
}: {
  orders: Row[];
  hrefBase?: string;
  showUser?: boolean;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>ID</TableHead>
          {showUser && <TableHead>User</TableHead>}
          <TableHead>Service</TableHead>
          <TableHead className="hidden md:table-cell">Link</TableHead>
          <TableHead className="text-right">Qty</TableHead>
          <TableHead className="text-right">Charge</TableHead>
          <TableHead className="hidden text-right lg:table-cell">Remains</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="hidden lg:table-cell">Date</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.map((o) => (
          <TableRow key={o.id}>
            <TableCell>
              <Link
                href={`${hrefBase}/${o.id}`}
                className="font-medium text-primary hover:underline"
              >
                #{o.publicId}
              </Link>
            </TableCell>
            {showUser && <TableCell className="max-w-[160px] truncate">{o.user?.email}</TableCell>}
            <TableCell className="max-w-[220px] truncate" title={o.service.name}>
              {o.service.name}
            </TableCell>
            <TableCell className="hidden max-w-[220px] truncate md:table-cell" title={o.link}>
              {o.link}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatNumber(o.quantity)}</TableCell>
            <TableCell className="text-right tabular-nums">
              {formatUsd(o.charge.toString())}
            </TableCell>
            <TableCell className="hidden text-right tabular-nums lg:table-cell">
              {formatNumber(o.remains)}
            </TableCell>
            <TableCell>
              <StatusBadge status={o.status} />
            </TableCell>
            <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
              {formatDate(o.createdAt)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
