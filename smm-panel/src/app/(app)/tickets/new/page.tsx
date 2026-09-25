import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page";
import { NewTicketForm } from "../ticket-forms";

export const metadata = { title: "New ticket" };

export default function NewTicketPage({ searchParams }: { searchParams: { order?: string } }) {
  return (
    <>
      <PageHeader title="New ticket" />
      <Card className="max-w-2xl">
        <CardContent className="pt-5">
          <NewTicketForm defaultOrder={searchParams.order} />
        </CardContent>
      </Card>
    </>
  );
}
