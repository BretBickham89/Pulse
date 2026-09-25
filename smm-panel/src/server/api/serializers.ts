import type { Category, Order, Service } from "@prisma/client";

/** Public API shapes. Internal ids, costs and provider details are never exposed. */
export interface PublicService {
  id: number;
  name: string;
  type: "Default" | "Custom Comments";
  category: string;
  rate: string;
  min: number;
  max: number;
  description: string | null;
  dripfeed: boolean;
  refill: boolean;
  refill_days: number | null;
  cancel: boolean;
}

export function serializeService(s: Service & { category: Pick<Category, "name"> }): PublicService {
  return {
    id: s.publicId,
    name: s.name,
    type: s.type === "CUSTOM_COMMENTS" ? "Custom Comments" : "Default",
    category: s.category.name,
    rate: s.ratePer1000.toFixed(4),
    min: s.minQuantity,
    max: s.maxQuantity,
    description: s.description,
    dripfeed: s.dripfeedEnabled,
    refill: s.refillEnabled,
    refill_days: s.refillDays,
    cancel: s.cancelEnabled,
  };
}

export interface PublicOrder {
  id: number;
  service: number;
  link: string;
  quantity: number;
  charge: string;
  refunded: string;
  status: string;
  start_count: number | null;
  remains: number | null;
  runs: number | null;
  interval: number | null;
  created_at: string;
  updated_at: string;
}

export function serializeOrder(o: Order & { service: Pick<Service, "publicId"> }): PublicOrder {
  return {
    id: o.publicId,
    service: o.service.publicId,
    link: o.link,
    quantity: o.quantity,
    charge: o.charge.toFixed(4),
    refunded: o.refundedAmount.toFixed(4),
    status: o.status,
    start_count: o.startCount,
    remains: o.remains,
    runs: o.runs,
    interval: o.intervalMinutes,
    created_at: o.createdAt.toISOString(),
    updated_at: o.updatedAt.toISOString(),
  };
}

/** Status strings used by the SMM v2 compatibility endpoint */
export const SMM_V2_STATUS: Record<string, string> = {
  PENDING: "Pending",
  PROCESSING: "In progress",
  COMPLETED: "Completed",
  PARTIAL: "Partial",
  CANCELLED: "Canceled",
};
