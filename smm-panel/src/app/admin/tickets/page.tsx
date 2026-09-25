import Link from "next/link";
import { prisma } from "@/server/db";
import { Card, CardContent } from "@/components/ui/card";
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
import { formatRelative } from "@/lib/format";

export const metadata = { title: "Tickets" };

export default async function AdminTicketsPage({
  searchParams,
}: {
  searchParams: { all?: string };
}) {
  const tickets = await prisma.ticket.findMany({
    where: searchParams.all ? {} : { status: { in: ["OPEN", "CUSTOMER_REPLY"] } },
    include: { user: { select: { email: true } } },
    orderBy: { updatedAt: "asc" }, // oldest waiting first
    take: 200,
  });
  return (
    <>
      <PageHeader
        title="Tickets"
        description={searchParams.all ? "All tickets" : "Awaiting a staff reply (oldest first)"}
        actions={
          <Link
            className="text-sm text-primary hover:underline"
            href={searchParams.all ? "/admin/tickets" : "/admin/tickets?all=1"}
          >
            {searchParams.all ? "Show waiting only" : "Show all"}
          </Link>
        }
      />
      <Card>
        <CardContent className="pt-5">
          {tickets.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Subject</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Waiting</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tickets.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>
                      <Link
                        href={`/admin/tickets/${t.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {t.subject}
                      </Link>
                    </TableCell>
                    <TableCell>{t.user.email}</TableCell>
                    <TableCell>
                      <StatusBadge status={t.status} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatRelative(t.updatedAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <EmptyState title="Inbox zero" />
          )}
        </CardContent>
      </Card>
    </>
  );
}
