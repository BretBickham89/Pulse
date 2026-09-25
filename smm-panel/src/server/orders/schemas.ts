import { z } from "zod";

/** Shared Zod schemas for order inputs (web forms, bulk upload, public API). */
export const createOrderSchema = z
  .object({
    serviceId: z.union([z.string().min(1), z.coerce.number().int().positive()]),
    link: z.string().trim().min(1, "Link is required").max(2048),
    quantity: z.coerce.number().int().positive().max(100_000_000).optional(),
    comments: z.string().max(50_000).optional(),
    dripfeed: z
      .object({
        runs: z.coerce.number().int().min(2),
        intervalMinutes: z.coerce
          .number()
          .int()
          .min(1)
          .max(60 * 24 * 30),
      })
      .optional(),
  })
  .refine((v) => v.quantity !== undefined || (v.comments && v.comments.trim().length > 0), {
    message: "Quantity is required",
    path: ["quantity"],
  });

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const orderFiltersSchema = z.object({
  status: z.enum(["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "CANCELLED"]).optional(),
  serviceId: z.string().optional(),
  q: z.string().max(200).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type OrderFilters = z.infer<typeof orderFiltersSchema>;
