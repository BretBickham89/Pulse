import Link from "next/link";
import { Plus } from "lucide-react";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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

export const metadata = { title: "Support" };

export default async function TicketsPage() {
  const user = await requireUser();
  const tickets = await prisma.ticket.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
  });
  return (
    <>
      <PageHeader
        title="Support"
        description="We usually reply within a few hours."
        actions={
          <Button asChild>
            <Link href="/tickets/new">
              <Plus className="h-4 w-4" /> New ticket
            </Link>
          </Button>
        }
      />
      <Card>
        <CardContent className="pt-5">
          {tickets.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Subject</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tickets.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>
                      <Link
                        href={`/tickets/${t.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {t.subject}
                      </Link>
                    </TableCell>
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
            <EmptyState
              title="No tickets"
              description="Have a question about an order? Open a ticket."
            />
          )}
        </CardContent>
      </Card>
    </>
  );
}
