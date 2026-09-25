import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { env } from "../env";

/**
 * AES-256-GCM envelope for secrets at rest (provider API keys, proxy credentials,
 * webhook secrets). Format: `v1:<iv b64>:<tag b64>:<ciphertext b64>`.
 *
 * Key rotation: set ENCRYPTION_KEY to the new key and ENCRYPTION_KEY_PREVIOUS to the old
 * one; decrypt() falls back to the previous key, and re-saving a record re-encrypts it.
 */
const VERSION = "v1";

function loadKey(b64: string): Buffer {
  const key = Buffer.from(b64, "base64");
  if (key.length !== 32) throw new Error("Encryption key must be 32 bytes (base64-encoded)");
  return key;
}

function keys(): Buffer[] {
  const { ENCRYPTION_KEY, ENCRYPTION_KEY_PREVIOUS } = env();
  const list = [loadKey(ENCRYPTION_KEY)];
  if (ENCRYPTION_KEY_PREVIOUS) list.push(loadKey(ENCRYPTION_KEY_PREVIOUS));
  return list;
}

export function encrypt(plaintext: string): string {
  const [key] = keys();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key!, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString("base64"),
    tag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

export function decrypt(payload: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(":");
  if (version !== VERSION || !ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed encrypted payload");
  }
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");

  let lastError: unknown;
  for (const key of keys()) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error("Unable to decrypt payload with any configured key", { cause: lastError });
}

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function hmacSha256Hex(secret: string, payload: string | Buffer): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/** Constant-time string comparison (avoids timing side channels on signatures). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Show only the tail of a secret, for admin UIs. */
export function maskSecret(secret: string, visible = 4): string {
  if (secret.length <= visible) return "•".repeat(secret.length);
  return `${"•".repeat(8)}${secret.slice(-visible)}`;
}
