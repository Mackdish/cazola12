/**
 * Native responsive ads, Google-style: instead of one fixed banner, TradeMall
 * draws the advertiser's image, logo, headline, description and button to fit
 * whatever ad space it lands in. The publisher SDK (ad-sdk-source.ts) draws
 * them; the advertiser wizard and the admin review show the same layouts via
 * NativeAdPreview. Pure: unit-tested.
 */
import { FORMAT_SIZES } from "@/lib/ad-serving-domain";
import type { AdFormat } from "@/lib/publisher-domain";

export const NATIVE_AD_TYPE = "responsive_display";

export type NativeAssets = {
  headlines: string[];
  descriptions: string[];
  brand: string | null;
  cta: string | null;
  logoAssetId: string | null;
};

/** What the browser receives for one impression. Plain text only: the SDK sets it with textContent. */
export type NativeText = {
  headline: string;
  description: string | null;
  brand: string | null;
  cta: string;
};

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function list(value: unknown, max: number, size: number): string[] {
  return Array.isArray(value)
    ? value
        .map((v) => clean(v, size))
        .filter(Boolean)
        .slice(0, max)
    : [];
}

/** Native assets of an ad row, or null when the ad is an image-only banner. */
export function nativeAssetsFromRow(row: {
  ad_type?: string | null;
  headlines?: unknown;
  descriptions?: unknown;
  brand_name?: string | null;
  cta?: string | null;
  logo_media_asset_id?: string | null;
}): NativeAssets | null {
  if (row.ad_type !== NATIVE_AD_TYPE) return null;
  const headlines = list(row.headlines, 5, 90);
  if (headlines.length === 0) return null;
  return {
    headlines,
    descriptions: list(row.descriptions, 5, 150),
    brand: clean(row.brand_name, 60) || null,
    cta: clean(row.cta, 24) || null,
    logoAssetId: row.logo_media_asset_id || null,
  };
}

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}

/**
 * The headline and description to show for one impression. Each request
 * (seed) gets a different combination, so every text variant gets shown.
 */
export function pickNativeText(assets: NativeAssets, seed: string): NativeText {
  const h = assets.headlines[hash(seed + ":h") % assets.headlines.length]!;
  const d = assets.descriptions.length
    ? assets.descriptions[hash(seed + ":d") % assets.descriptions.length]!
    : null;
  return { headline: h, description: d, brand: assets.brand, cta: assets.cta || "Learn More" };
}

export type NativeLayout = "strip" | "tall" | "card";

/**
 * Layout for a box: thin banners (≤120px high, e.g. 728×90, 320×50) get a
 * single row; narrow columns (≤200px wide, e.g. 160×600) stack; everything
 * else, including responsive spaces, is a card with the image on top.
 * The SDK uses the same thresholds.
 */
export function nativeLayout(width: number | null, height: number | null): NativeLayout {
  if (height && height <= 120) return "strip";
  if (width && width <= 200) return "tall";
  return "card";
}

/** The exact box of a fixed-size ad space, or null for a responsive one (the card fills the width). */
export function nativeBox(zoneFormat: AdFormat): { width: number; height: number } | null {
  const size = FORMAT_SIZES[zoneFormat];
  return size && size.width && size.height ? { width: size.width, height: size.height } : null;
}
