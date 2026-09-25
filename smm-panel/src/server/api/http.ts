import { NextResponse } from "next/server";
import { ZodError, type ZodSchema } from "zod";
import { AppError, RateLimitError, ValidationError } from "../errors";
import { captureException } from "../observability/sentry";

export interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

/** Map any thrown value to a safe JSON error response. Internal errors are never leaked. */
export function errorResponse(err: unknown): NextResponse<ErrorBody> {
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "validation_error",
          message: err.issues[0]?.message ?? "Invalid input",
          details: err.flatten(),
        },
      },
      { status: 422 },
    );
  }
  if (err instanceof AppError && err.expose) {
    const headers: Record<string, string> = {};
    if (err instanceof RateLimitError) headers["Retry-After"] = String(err.retryAfterSeconds);
    return NextResponse.json(
      { error: { code: err.code, message: err.message, details: err.details } },
      { status: err.status, headers },
    );
  }
  captureException(err, { where: "route" });
  return NextResponse.json(
    { error: { code: "internal_error", message: "Something went wrong" } },
    { status: 500 },
  );
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** Wrap a route handler with uniform error handling. */
export function route<C = unknown>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Read a request body as text with a hard size cap (defends against memory exhaustion). */
export async function readBodyText(req: Request, maxBytes = 256 * 1024): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > maxBytes)
    throw new AppError("Request body too large", { status: 413, code: "payload_too_large" });
  const reader = req.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new AppError("Request body too large", { status: 413, code: "payload_too_large" });
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Parse JSON *or* form-encoded bodies (SMM v2 clients send forms) against a schema. */
export async function parseBody<T>(
  req: Request,
  schema: ZodSchema<T>,
  maxBytes?: number,
): Promise<T> {
  const text = await readBodyText(req, maxBytes);
  const type = req.headers.get("content-type") ?? "";
  let data: unknown;
  if (type.includes("application/x-www-form-urlencoded")) {
    data = Object.fromEntries(new URLSearchParams(text));
  } else {
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new ValidationError("Body must be valid JSON");
    }
  }
  return schema.parse(data);
}
