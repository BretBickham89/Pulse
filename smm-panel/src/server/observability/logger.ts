import pino, { type Logger } from "pino";

/**
 * Structured JSON logging (pino). Secrets are redacted at the serializer level so
 * accidental `logger.info({ provider })` calls never leak credentials.
 */
export const logger: Logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: process.env.PULSE_PROCESS ?? "web" },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      "*.password",
      "*.passwordHash",
      "*.apiKey",
      "*.apiKeyEncrypted",
      "*.key",
      "*.secret",
      "*.token",
      "*.authorization",
      "headers.authorization",
      "headers.cookie",
      'headers["x-api-key"]',
    ],
    censor: "[REDACTED]",
  },
});

export function childLogger(bindings: Record<string, unknown>): Logger {
  return logger.child(bindings);
}
