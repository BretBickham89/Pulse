import type { OrderLog } from "@prisma/client";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const ACTOR_COLOR: Record<string, string> = {
  USER: "bg-primary",
  ADMIN: "bg-warning",
  PROVIDER: "bg-success",
  SYSTEM: "bg-muted-foreground",
};

export function OrderTimeline({
  logs,
  showMeta = false,
}: {
  logs: OrderLog[];
  showMeta?: boolean;
}) {
  return (
    <ol className="relative space-y-4 border-l pl-5">
      {logs.map((log) => (
        <li key={log.id} className="relative">
          <span
            className={cn(
              "absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-background",
              ACTOR_COLOR[log.actor],
            )}
          />
          <p className="text-sm">{log.message}</p>
          <p className="text-xs text-muted-foreground">
            {formatDate(log.createdAt)} · {log.actor.toLowerCase()}
          </p>
          {showMeta && log.meta && (
            <pre className="mt-1 overflow-x-auto rounded bg-muted p-2 text-[11px] text-muted-foreground">
              {JSON.stringify(log.meta, null, 2)}
            </pre>
          )}
        </li>
      ))}
    </ol>
  );
}
