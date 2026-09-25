import { env } from "../env";

/**
 * Resolve the client IP from X-Forwarded-For, trusting exactly TRUSTED_PROXY_COUNT hops.
 * Taking the left-most entry blindly lets clients spoof their IP and bypass per-IP limits.
 */
export function clientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const trusted = env().TRUSTED_PROXY_COUNT;
    const idx = Math.max(0, hops.length - trusted);
    const ip = hops[idx] ?? hops[hops.length - 1];
    if (ip) return ip;
  }
  return headers.get("x-real-ip") ?? "unknown";
}

/** Exact-match or IPv4 CIDR allow-list check. Empty list = allow all. */
export function ipAllowed(ip: string, allowList: string[]): boolean {
  if (allowList.length === 0) return true;
  return allowList.some((entry) => (entry.includes("/") ? inCidr(ip, entry) : entry === ip));
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isInteger(v) || v < 0 || v > 255) return null;
    n = (n << 8) + v;
  }
  return n >>> 0;
}

function inCidr(ip: string, cidr: string): boolean {
  const [range, bitsStr] = cidr.split("/");
  const bits = Number(bitsStr);
  const ipInt = ipv4ToInt(ip);
  const rangeInt = range ? ipv4ToInt(range) : null;
  if (ipInt === null || rangeInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32)
    return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipInt & mask) === (rangeInt & mask);
}
