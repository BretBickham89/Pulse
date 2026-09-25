import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "@/server/security/crypto";
import { resetEnvCache } from "@/server/env";
import { ipAllowed } from "@/server/security/ip";
import {
  signProviderPayload,
  verifyProviderSignature,
  parseProviderUpdates,
} from "@/server/providers/webhooks";
import { csvCell } from "@/lib/csv";

describe("encryption at rest", () => {
  it("round-trips and uses a random IV", () => {
    const a = encrypt("provider-secret");
    const b = encrypt("provider-secret");
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe("provider-secret");
  });

  it("detects tampering (GCM auth tag)", () => {
    const [v, iv, tag, data] = encrypt("secret").split(":");
    const flipped = Buffer.from(data!, "base64");
    flipped[0]! ^= 1;
    expect(() => decrypt([v, iv, tag, flipped.toString("base64")].join(":"))).toThrow();
  });

  it("decrypts with the previous key during rotation", () => {
    const old = encrypt("rotating");
    const oldKey = process.env.ENCRYPTION_KEY!;
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
    process.env.ENCRYPTION_KEY_PREVIOUS = oldKey;
    resetEnvCache();
    try {
      expect(decrypt(old)).toBe("rotating");
    } finally {
      process.env.ENCRYPTION_KEY = oldKey;
      delete process.env.ENCRYPTION_KEY_PREVIOUS;
      resetEnvCache();
    }
  });
});

describe("provider webhook signatures", () => {
  const body = JSON.stringify({ order: "123", status: "Completed", remains: 0 });

  it("accepts a valid signature", () => {
    expect(() =>
      verifyProviderSignature("s3cret", body, signProviderPayload("s3cret", body)),
    ).not.toThrow();
  });
  it("rejects a tampered body", () => {
    expect(() =>
      verifyProviderSignature("s3cret", body + " ", signProviderPayload("s3cret", body)),
    ).toThrow();
  });
  it("rejects a wrong secret", () => {
    expect(() =>
      verifyProviderSignature("other", body, signProviderPayload("s3cret", body)),
    ).toThrow();
  });
  it("rejects replays outside the tolerance window", () => {
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect(() =>
      verifyProviderSignature("s3cret", body, signProviderPayload("s3cret", body, old)),
    ).toThrow(/expired/);
  });
  it("parses single, array, and wrapped payloads", () => {
    expect(parseProviderUpdates({ order: 1, status: "Partial", remains: "40" })[0]).toMatchObject({
      externalOrderId: "1",
      status: { status: "PARTIAL", remains: 40 },
    });
    expect(parseProviderUpdates([{ order_id: "a", status: "done" }])[0]!.status.status).toBe(
      "COMPLETED",
    );
    expect(
      parseProviderUpdates({ orders: [{ order: 2, status: "Canceled" }] })[0]!.status.status,
    ).toBe("CANCELLED");
  });
});

describe("ip allow-list", () => {
  it("allows everything when empty", () => expect(ipAllowed("1.2.3.4", [])).toBe(true));
  it("matches exact and CIDR", () => {
    expect(ipAllowed("10.0.0.7", ["10.0.0.0/24"])).toBe(true);
    expect(ipAllowed("10.0.1.7", ["10.0.0.0/24"])).toBe(false);
    expect(ipAllowed("5.5.5.5", ["5.5.5.5"])).toBe(true);
  });
});

describe("csv export", () => {
  it("neutralizes spreadsheet formulas", () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+1")).toBe("'+1");
  });
});
