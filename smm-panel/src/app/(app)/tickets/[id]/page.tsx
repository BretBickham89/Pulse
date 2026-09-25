import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page";
import { StatusBadge } from "@/components/shared/status-badge";
import { TicketThread } from "@/components/shared/ticket-thread";
import { ReplyForm } from "../ticket-forms";
import { replyTicketAction } from "@/app/actions/account";

export const metadata = { title: "Ticket" };

export default async function TicketPage({ params }: { params: { id: string } }) {
  const user = await requireUser();
  const ticket = await prisma.ticket.findFirst({
    where: { id: params.id, userId: user.id },
    include: {
      messages: { orderBy: { createdAt: "asc" }, include: { author: { select: { email: true } } } },
    },
  });
  if (!ticket) notFound();

  return (
    <>
      <PageHeader title={ticket.subject} actions={<StatusBadge status={ticket.status} />} />
      <Card className="max-w-3xl">
        <CardContent className="space-y-6 pt-5">
          <TicketThread messages={ticket.messages} />
          {ticket.status !== "CLOSED" ? (
            <ReplyForm action={replyTicketAction.bind(null, ticket.id)} />
          ) : (
            <p className="text-sm text-muted-foreground">
              This ticket is closed. Open a new ticket if you need more help.
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
