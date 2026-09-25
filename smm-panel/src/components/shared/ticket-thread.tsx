import type { TicketMessage } from "@prisma/client";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export function TicketThread({
  messages,
}: {
  messages: (TicketMessage & { author: { email: string } })[];
}) {
  return (
    <div className="space-y-3">
      {messages.map((m) => (
        <div
          key={m.id}
          className={cn(
            "max-w-[85%] rounded-lg border p-3",
            m.isStaff ? "bg-primary/5" : "ml-auto bg-card",
          )}
        >
          <p className="mb-1 text-xs text-muted-foreground">
            {m.isStaff ? "Support" : m.author.email} · {formatDate(m.createdAt)}
          </p>
          <p className="whitespace-pre-wrap text-sm">{m.body}</p>
        </div>
      ))}
    </div>
  );
}
