import { Badge, type BadgeProps } from "@/components/ui/badge";

const VARIANTS: Record<string, BadgeProps["variant"]> = {
  PENDING: "secondary",
  SCHEDULED: "secondary",
  QUEUED: "secondary",
  PROCESSING: "default",
  COMPLETED: "success",
  PARTIAL: "warning",
  CANCELLED: "destructive",
  FAILED: "destructive",
  REVIEW: "warning",
  EXPIRED: "secondary",
  ACTIVE: "success",
  PAUSED: "warning",
  OPEN: "default",
  ANSWERED: "success",
  CUSTOMER_REPLY: "warning",
  CLOSED: "secondary",
  HEALTHY: "success",
  DEGRADED: "warning",
  DOWN: "destructive",
  UNKNOWN: "secondary",
  REJECTED: "destructive",
};

export function StatusBadge({ status }: { status: string }) {
  const label = status.replace(/_/g, " ").toLowerCase();
  return (
    <Badge variant={VARIANTS[status] ?? "secondary"} className="capitalize">
      {label}
    </Badge>
  );
}
