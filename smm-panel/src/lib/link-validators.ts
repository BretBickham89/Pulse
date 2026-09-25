/**
 * Per-platform link validation. Shared by the order form (instant feedback) and the
 * server (authoritative check). Patterns are intentionally strict on host and loose on
 * path so that legitimate new URL shapes don't get rejected.
 */
export type Platform =
  | "instagram"
  | "tiktok"
  | "youtube"
  | "twitter"
  | "facebook"
  | "twitch"
  | "spotify"
  | "telegram"
  | "linkedin"
  | "threads"
  | "generic";

interface PlatformRule {
  label: string;
  hosts: RegExp;
  /** Optional path requirement */
  path?: RegExp;
  example: string;
  /** Some services accept a bare username instead of a URL */
  allowUsername?: boolean;
}

export const PLATFORM_RULES: Record<Platform, PlatformRule> = {
  instagram: {
    label: "Instagram",
    hosts: /^(www\.)?(instagram\.com|instagr\.am)$/i,
    example: "https://instagram.com/p/Cxyz123/",
    allowUsername: true,
  },
  tiktok: {
    label: "TikTok",
    hosts: /^((www|vm|vt|m)\.)?tiktok\.com$/i,
    example: "https://www.tiktok.com/@user/video/7234567890123456789",
    allowUsername: true,
  },
  youtube: {
    label: "YouTube",
    hosts: /^((www|m|music)\.)?(youtube\.com|youtu\.be)$/i,
    example: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  },
  twitter: {
    label: "X / Twitter",
    hosts: /^((www|mobile)\.)?(twitter\.com|x\.com)$/i,
    example: "https://x.com/user/status/1234567890",
    allowUsername: true,
  },
  facebook: {
    label: "Facebook",
    hosts: /^((www|m|web)\.)?(facebook\.com|fb\.com|fb\.watch)$/i,
    example: "https://www.facebook.com/page/posts/123",
  },
  twitch: {
    label: "Twitch",
    hosts: /^((www|m)\.)?twitch\.tv$/i,
    example: "https://www.twitch.tv/channel",
    allowUsername: true,
  },
  spotify: {
    label: "Spotify",
    hosts: /^open\.spotify\.com$/i,
    path: /^\/(intl-[a-z]{2}\/)?(track|album|artist|playlist|show|episode|user)\//i,
    example: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
  },
  telegram: {
    label: "Telegram",
    hosts: /^(t\.me|telegram\.me)$/i,
    example: "https://t.me/channel/123",
  },
  linkedin: {
    label: "LinkedIn",
    hosts: /^((www|[a-z]{2})\.)?linkedin\.com$/i,
    example: "https://www.linkedin.com/posts/...",
  },
  threads: {
    label: "Threads",
    hosts: /^(www\.)?threads\.(net|com)$/i,
    example: "https://www.threads.net/@user/post/abc",
    allowUsername: true,
  },
  generic: {
    label: "Link",
    hosts: /^[a-z0-9.-]+\.[a-z]{2,}$/i,
    example: "https://example.com/...",
  },
};

export const PLATFORMS = Object.keys(PLATFORM_RULES) as Platform[];

const USERNAME_RE = /^@?[A-Za-z0-9._]{1,64}$/;

export type LinkValidationResult = { ok: true; normalized: string } | { ok: false; error: string };

export function validateLink(raw: string, platform: string = "generic"): LinkValidationResult {
  const value = raw.trim();
  const rule = PLATFORM_RULES[(platform in PLATFORM_RULES ? platform : "generic") as Platform];

  if (!value) return { ok: false, error: "Link is required" };
  if (value.length > 2048) return { ok: false, error: "Link is too long" };

  if (rule.allowUsername && USERNAME_RE.test(value)) {
    return { ok: true, normalized: value.replace(/^@/, "") };
  }

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return { ok: false, error: `Enter a valid ${rule.label} link, e.g. ${rule.example}` };
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "Only http(s) links are supported" };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Links must not contain credentials" };
  }
  if (!rule.hosts.test(url.hostname)) {
    return { ok: false, error: `This service requires a ${rule.label} link, e.g. ${rule.example}` };
  }
  if (rule.path && !rule.path.test(url.pathname)) {
    return { ok: false, error: `Unsupported ${rule.label} link type, e.g. ${rule.example}` };
  }

  url.protocol = "https:";
  url.hash = "";
  return { ok: true, normalized: url.toString() };
}
