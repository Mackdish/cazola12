/**
 * Signed serving tokens.
 *
 * The ad response carries an opaque token describing what was served. Tracking
 * endpoints trust nothing from the browser: they verify the HMAC and read the
 * ids back out of the token, so a caller cannot forge impressions, attribute
 * clicks to another campaign, or redirect anywhere it likes.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { readEnv } from "@/lib/runtime-env.server";

export type ServedTokenPayload = {
  rid: string;
  adId: string;
  campaignId: string;
  publisherId: string;
  websiteId: string;
  zoneId: string;
  device: string;
  browser: string;
  os: string;
  country: string | null;
  /** Expiry, epoch seconds. */
  exp: number;
};

const TOKEN_TTL_SECONDS = 60 * 60 * 6;

export type TokenSecretStatus = "ok" | "missing" | "too_short";

/**
 * Non-throwing health check for the signing secret (used by /api/_internal/config-check).
 *
 * The secret MUST be read through readEnv(), never process.env directly. On
 * Cloudflare Workers, secrets arrive on the per-request `env` object and the
 * process.env mirror can be rejected (see SECURITY.md). Reading process.env
 * here made every ad request fail at the very last step — after the winning ad
 * had been selected — and fall back to the placeholder house ad.
 */
export function tokenSecretStatus(): TokenSecretStatus {
  const value = readEnv("AD_TOKEN_SECRET") || "";
  if (!value) return "missing";
  if (value.length < 32) return "too_short";
  return "ok";
}

function secret(): string {
  const status = tokenSecretStatus();
  if (status === "missing") throw new Error("Ad serving secret is not configured");
  if (status === "too_short") throw new Error("Ad serving secret is too short");
  return readEnv("AD_TOKEN_SECRET") as string;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(body: string): string {
  return createHmac("sha256", secret()).update(body).digest("base64url");
}

export function issueServedToken(payload: Omit<ServedTokenPayload, "exp">): string {
  const full: ServedTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  };
  const body = b64url(JSON.stringify(full));
  return `${body}.${sign(body)}`;
}

export function verifyServedToken(token: string | null | undefined): ServedTokenPayload | null {
  if (!token || token.length > 2048) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;

  const expected = sign(body);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as ServedTokenPayload;
    if (!payload?.rid || !payload.adId || !payload.exp) return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- house ads

/**
 * House ads (TradeMall's own adverts filling empty slots) carry their own
 * token so their impressions and clicks can be recorded for the publisher's
 * dashboard. It is a different shape, prefixed "h." and signed under a
 * separate label, so it can never pass verifyServedToken() and so can never
 * reach billing, campaign spend or publisher earnings.
 */
export type HouseTokenPayload = {
  kind: "house";
  rid: string;
  houseAdId: string;
  publisherId: string;
  websiteId: string;
  zoneId: string;
  device: string;
  country: string | null;
  /** Expiry, epoch seconds. */
  exp: number;
};

const HOUSE_PREFIX = "h.";

function signHouse(body: string): string {
  return createHmac("sha256", secret()).update(`house.${body}`).digest("base64url");
}

export function isHouseToken(token: string | null | undefined): boolean {
  return typeof token === "string" && token.startsWith(HOUSE_PREFIX);
}

export function issueHouseToken(payload: Omit<HouseTokenPayload, "exp" | "kind">): string {
  const full: HouseTokenPayload = {
    kind: "house",
    ...payload,
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  };
  const body = b64url(JSON.stringify(full));
  return `${HOUSE_PREFIX}${body}.${signHouse(body)}`;
}

export function verifyHouseToken(token: string | null | undefined): HouseTokenPayload | null {
  if (!isHouseToken(token) || token!.length > 2048) return null;
  const [body, signature] = token!.slice(HOUSE_PREFIX.length).split(".");
  if (!body || !signature) return null;

  const expected = signHouse(body);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as HouseTokenPayload;
    if (payload?.kind !== "house" || !payload.rid || !payload.houseAdId || !payload.exp)
      return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// -------------------------------------------------------------- click ids

/**
 * Click id ("tmclid"), TradeMall's version of Google's gclid. Added to the
 * advertiser's landing-page link on a genuine (recorded, non-bot) ad click,
 * stored by the TradeMall tag on the advertiser's site, and sent back with a
 * conversion so it can be credited to the right campaign and ad. Signed under
 * its own label, so it can never pass as a serving or house token. Short keys
 * keep the URL compact.
 */
export type ClickIdPayload = {
  /** The click's request id (clicks.request_id). */
  r: string;
  /** Ad and campaign clicked. */
  a: string;
  c: string;
  /** Advertiser organization: a conversion only counts for the same advertiser. */
  o: string;
  /** Click time, epoch seconds. */
  t: number;
};

const CLICK_PREFIX = "k.";
/** The longest conversion window (90 days); each action can be shorter. */
export const CLICK_ID_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

function signClick(body: string): string {
  return createHmac("sha256", secret()).update(`click.${body}`).digest("base64url");
}

export function issueClickId(payload: Omit<ClickIdPayload, "t">, now = Date.now()): string {
  const full: ClickIdPayload = { ...payload, t: Math.floor(now / 1000) };
  const body = b64url(JSON.stringify(full));
  return `${CLICK_PREFIX}${body}.${signClick(body)}`;
}

export function verifyClickId(
  value: string | null | undefined,
  now = Date.now(),
): ClickIdPayload | null {
  if (!value || value.length > 1024 || !value.startsWith(CLICK_PREFIX)) return null;
  const [body, signature] = value.slice(CLICK_PREFIX.length).split(".");
  if (!body || !signature) return null;
  const expected = signClick(body);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ClickIdPayload;
    if (!payload?.r || !payload.a || !payload.c || !payload.o || !Number.isFinite(payload.t))
      return null;
    const age = Math.floor(now / 1000) - payload.t;
    if (age < -300 || age > CLICK_ID_MAX_AGE_SECONDS) return null;
    return payload;
  } catch {
    return null;
  }
}
