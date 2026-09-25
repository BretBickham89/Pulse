import { ZodError } from "zod";
import { AppError } from "../errors";
import { captureException } from "../observability/sentry";
import type { ActionResult } from "@/lib/action-result";

/**
 * Execute server-action logic and convert failures into a serializable ActionResult.
 * Domain errors surface their (safe) message; unexpected errors are reported and hidden.
 * Note: Next's redirect()/notFound() throw special errors that must propagate.
 */
export async function runAction<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    if (err instanceof ZodError) {
      const flat = err.flatten();
      return {
        ok: false,
        error: err.issues[0]?.message ?? "Invalid input",
        fieldErrors: flat.fieldErrors,
      };
    }
    if (err instanceof AppError && err.expose) return { ok: false, error: err.message };
    captureException(err, { where: "server-action" });
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

function isNextControlFlow(err: unknown): boolean {
  const digest = (err as { digest?: string })?.digest;
  return (
    typeof digest === "string" &&
    (digest.startsWith("NEXT_REDIRECT") || digest === "NEXT_NOT_FOUND")
  );
}

/** FormData → plain object (last value wins; empty strings dropped). */
export function formToObject(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  form.forEach((value, key) => {
    if (typeof value === "string" && value !== "" && !key.startsWith("$ACTION")) out[key] = value;
  });
  return out;
}
