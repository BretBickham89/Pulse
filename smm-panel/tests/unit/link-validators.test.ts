import { describe, expect, it } from "vitest";
import { validateLink } from "@/lib/link-validators";

describe("validateLink", () => {
  it.each([
    ["instagram", "https://www.instagram.com/p/Cxyz123/"],
    ["instagram", "instagram.com/someuser"],
    ["instagram", "@someuser"],
    ["tiktok", "https://vm.tiktok.com/ZMabc/"],
    ["youtube", "https://youtu.be/dQw4w9WgXcQ"],
    ["twitter", "https://x.com/user/status/1"],
    ["spotify", "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC"],
    ["generic", "https://example.com/page"],
  ])("accepts %s link %s", (platform, link) => {
    expect(validateLink(link, platform).ok).toBe(true);
  });

  it.each([
    ["youtube", "https://tiktok.com/@x"],
    ["instagram", "https://instagram.com.evil.com/p/1"],
    ["spotify", "https://open.spotify.com/random/abc"],
    ["generic", "javascript:alert(1)"],
    ["generic", "https://user:pass@example.com"],
    ["generic", ""],
  ])("rejects %s link %s", (platform, link) => {
    expect(validateLink(link, platform).ok).toBe(false);
  });

  it("normalizes to https and strips fragments", () => {
    const r = validateLink("http://www.youtube.com/watch?v=abc#t=10", "youtube");
    expect(r).toEqual({ ok: true, normalized: "https://www.youtube.com/watch?v=abc" });
  });
});
