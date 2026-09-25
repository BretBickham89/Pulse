import {
  OpenAPIRegistry,
  OpenApiGeneratorV3,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

extendZodWithOpenApi(z);

/**
 * OpenAPI 3 document generated from Zod schemas, served at /api/v1/openapi.json and
 * rendered with Swagger UI at /docs. Request schemas mirror src/server/orders/schemas.ts.
 */
const registry = new OpenAPIRegistry();

const apiKey = registry.registerComponent("securitySchemes", "ApiKey", {
  type: "apiKey",
  in: "header",
  name: "X-Api-Key",
});

const ErrorSchema = registry.register(
  "Error",
  z.object({
    error: z.object({
      code: z.string().openapi({ example: "insufficient_funds" }),
      message: z.string(),
      details: z.any().optional(),
    }),
  }),
);

const ServiceSchema = registry.register(
  "Service",
  z.object({
    id: z.number().int().openapi({ example: 101 }),
    name: z.string().openapi({ example: "Instagram Followers — High Quality" }),
    type: z.enum(["Default", "Custom Comments"]),
    category: z.string().openapi({ example: "Instagram" }),
    rate: z.string().openapi({ example: "1.2500", description: "Price per 1000 in USD" }),
    min: z.number().int(),
    max: z.number().int(),
    description: z.string().nullable(),
    dripfeed: z.boolean(),
    refill: z.boolean(),
    refill_days: z.number().int().nullable(),
    cancel: z.boolean(),
  }),
);

const OrderSchema = registry.register(
  "Order",
  z.object({
    id: z.number().int().openapi({ example: 10234 }),
    service: z.number().int(),
    link: z.string(),
    quantity: z.number().int(),
    charge: z.string().openapi({ example: "1.2500" }),
    refunded: z.string(),
    status: z.enum(["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "CANCELLED"]),
    start_count: z.number().int().nullable(),
    remains: z.number().int().nullable(),
    runs: z.number().int().nullable(),
    interval: z.number().int().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  }),
);

const CreateOrderBody = registry.register(
  "CreateOrder",
  z.object({
    service: z.number().int().openapi({ example: 101 }),
    link: z.string().openapi({ example: "https://instagram.com/p/Cxyz123/" }),
    quantity: z
      .number()
      .int()
      .optional()
      .openapi({ description: "Per run when drip-feeding. Omit for comment services." }),
    comments: z.string().optional().openapi({ description: "Newline-separated custom comments" }),
    runs: z.number().int().min(2).optional(),
    interval: z
      .number()
      .int()
      .min(1)
      .optional()
      .openapi({ description: "Minutes between drip-feed runs" }),
  }),
);

const errorResponses = {
  401: {
    description: "Missing or invalid API key",
    content: { "application/json": { schema: ErrorSchema } },
  },
  429: {
    description: "Rate limited (see Retry-After)",
    content: { "application/json": { schema: ErrorSchema } },
  },
};

registry.registerPath({
  method: "get",
  path: "/api/v1/account",
  summary: "Account balance",
  security: [{ [apiKey.name]: [] }],
  responses: {
    200: {
      description: "Balance",
      content: {
        "application/json": {
          schema: z.object({ balance: z.string(), currency: z.literal("USD"), email: z.string() }),
        },
      },
    },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/services",
  summary: "List services",
  security: [{ [apiKey.name]: [] }],
  responses: {
    200: {
      description: "Services",
      content: { "application/json": { schema: z.object({ data: z.array(ServiceSchema) }) } },
    },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/orders",
  summary: "Create an order",
  description:
    "Send an `Idempotency-Key` header to make retries safe: the same key always returns the same order.",
  security: [{ [apiKey.name]: [] }],
  request: {
    headers: z.object({ "Idempotency-Key": z.string().max(100).optional() }),
    body: { content: { "application/json": { schema: CreateOrderBody } } },
  },
  responses: {
    201: {
      description: "Order created",
      content: { "application/json": { schema: z.object({ data: OrderSchema }) } },
    },
    402: {
      description: "Insufficient balance",
      content: { "application/json": { schema: ErrorSchema } },
    },
    422: {
      description: "Validation error",
      content: { "application/json": { schema: ErrorSchema } },
    },
    503: {
      description: "Temporarily unavailable (queue congestion)",
      content: { "application/json": { schema: ErrorSchema } },
    },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/orders/{id}",
  summary: "Order status",
  security: [{ [apiKey.name]: [] }],
  request: { params: z.object({ id: z.string().openapi({ example: "10234" }) }) },
  responses: {
    200: {
      description: "Order",
      content: { "application/json": { schema: z.object({ data: OrderSchema }) } },
    },
    404: { description: "Not found", content: { "application/json": { schema: ErrorSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/orders/{id}/refill",
  summary: "Request a refill",
  security: [{ [apiKey.name]: [] }],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    202: {
      description: "Refill requested",
      content: {
        "application/json": { schema: z.object({ data: z.object({ refills: z.number().int() }) }) },
      },
    },
    409: {
      description: "Not eligible for refill",
      content: { "application/json": { schema: ErrorSchema } },
    },
    ...errorResponses,
  },
});

let cached: ReturnType<OpenApiGeneratorV3["generateDocument"]> | undefined;

export function openApiDocument(serverUrl: string) {
  cached ??= new OpenApiGeneratorV3(registry.definitions).generateDocument({
    openapi: "3.0.3",
    info: {
      title: "Pulse SMM API",
      version: "1.0.0",
      description:
        "REST API for placing and tracking orders. Authenticate with `X-Api-Key`. " +
        "An SMM-panel-compatible endpoint is also available at `POST /api/v2` (key, action=services|add|status|refill|cancel|balance).",
    },
    servers: [{ url: serverUrl }],
  });
  return cached;
}
