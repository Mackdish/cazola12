import { FORMAT_SIZES, type AdFormat } from "@/lib/ad-serving-domain";

/**
 * House ads are TradeMall's own adverts (e.g. "Advertise your business here").
 * They fill a zone when no paid advert is eligible, so publisher slots are never
 * empty. They cost nobody anything: no advertiser is charged and no publisher
 * earnings are recorded, because no impression/click token is issued for them.
 */
export type HouseAdRow = {
  id: string;
  name: string | null;
  creativeUrl: string;
  clickUrl: string;
  width: number | null;
  height: number | null;
  altText: string | null;
  weight: number;
};

/** Sizes the admin can create house ads in (the formats publisher zones use). */
export const HOUSE_AD_SIZES = [
  "300x250",
  "336x280",
  "728x90",
  "320x50",
  "320x100",
  "970x250",
  "160x600",
  "300x600",
] as const;

/** Preferred sizes for a responsive zone, best first (rectangles fit most layouts). */
const RESPONSIVE_PREFERENCE = ["300x250", "336x280", "320x100", "728x90", "320x50", "970x250"];

const sizeKey = (ad: Pick<HouseAdRow, "width" | "height">) =>
  ad.width && ad.height ? `${ad.width}x${ad.height}` : null;

function weightedPick<T extends { weight: number }>(items: T[], random: () => number): T | null {
  const total = items.reduce((sum, i) => sum + Math.max(0, i.weight), 0);
  if (!items.length || total <= 0) return null;
  let r = random() * total;
  for (const item of items) {
    r -= Math.max(0, item.weight);
    if (r < 0) return item;
  }
  return items[items.length - 1] ?? null;
}

/**
 * Choose a house ad for a zone.
 * - Fixed-size zone: only an ad of exactly that size (never a distorted one).
 * - Responsive zone (or unknown, e.g. after a serving error): the best-fitting
 *   size available, rotating between the ads of that size by weight.
 */
export function pickHouseAd(
  ads: HouseAdRow[],
  zoneFormat: AdFormat | null | undefined,
  random: () => number = Math.random,
): HouseAdRow | null {
  const usable = ads.filter((a) => a.creativeUrl && a.clickUrl && a.weight > 0 && sizeKey(a));
  if (!usable.length) return null;

  const fixed = zoneFormat ? FORMAT_SIZES[zoneFormat] : undefined;
  if (fixed?.width && fixed.height) {
    const key = `${fixed.width}x${fixed.height}`;
    return weightedPick(
      usable.filter((a) => sizeKey(a) === key),
      random,
    );
  }

  for (const key of RESPONSIVE_PREFERENCE) {
    const pool = usable.filter((a) => sizeKey(a) === key);
    if (pool.length) return weightedPick(pool, random);
  }
  return null;
}

/** The AdFormat matching a house ad's size, falling back to responsive. */
export function houseAdFormat(ad: Pick<HouseAdRow, "width" | "height">): AdFormat {
  const key = sizeKey(ad);
  return key && key in FORMAT_SIZES ? (key as AdFormat) : "responsive";
}
