import { logger } from "./logger";

/**
 * Sentry integration point. Kept dependency-free so the app runs without Sentry; to
 * enable, `npm i @sentry/nextjs`, run its wizard, and replace the body of
 * `captureException` with `Sentry.captureException(err, { extra: context })`.
 * All error paths in the app already funnel through this function.
 */
type Reporter = (err: unknown, context?: Record<string, unknown>) => void;

let reporter: Reporter | undefined;

export function registerErrorReporter(fn: Reporter): void {
  reporter = fn;
}

export function captureException(err: unknown, context?: Record<string, unknown>): void {
  if (reporter) {
    try {
      reporter(err, context);
      return;
    } catch (reportErr) {
      logger.error({ err: reportErr }, "error reporter failed");
    }
  }
  logger.error({ err, ...context }, "unhandled exception");
}
