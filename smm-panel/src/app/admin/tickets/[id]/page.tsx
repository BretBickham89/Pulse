import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import { staffReplyAction } from "@/app/actions/admin";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { PageHeader } from "@/components/shared/page";
import { StatusBadge } from "@/components/shared/status-badge";
import { SubmitButton } from "@/components/shared/form-controls";
import { ActionForm } from "@/components/admin/action-controls";
import { TicketThread } from "@/components/shared/ticket-thread";

export const metadata = { title: "Ticket" };

export default async function AdminTicketPage({ params }: { params: { id: string } }) {
  const ticket = await prisma.ticket.findUnique({
    where: { id: params.id },
    include: {
      user: true,
      messages: { orderBy: { createdAt: "asc" }, include: { author: { select: { email: true } } } },
    },
  });
  if (!ticket) notFound();
  return (
    <>
      <PageHeader
        title={ticket.subject}
        description={ticket.user.email}
        actions={
          <div className="flex items-center gap-3">
            {ticket.orderId && (
              <Link
                href={`/admin/orders/${ticket.orderId}`}
                className="text-sm text-primary hover:underline"
              >
                Related order
              </Link>
            )}
            <StatusBadge status={ticket.status} />
          </div>
        }
      />
      <Card className="max-w-3xl">
        <CardContent className="space-y-6 pt-5">
          <TicketThread messages={ticket.messages} />
          <ActionForm
            action={staffReplyAction.bind(null, ticket.id)}
            className="space-y-3"
            resetOnSuccess
          >
            <Textarea name="message" rows={4} placeholder="Reply as support…" required />
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="close" /> Close ticket after replying
              </label>
              <SubmitButton>Send</SubmitButton>
            </div>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
