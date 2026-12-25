/**
 * Ad images are stored in the "trademall" R2 bucket under
 * <organizationId>/<advertiserId>/<assetId>.<ext>. Historically their public
 * URL was the bucket's r2.dev development address, which Cloudflare
 * rate-limits and does not support for production traffic. Publisher pages
 * now load them from TradeMall itself (/api/public/creative/<key>), which reads
 * the object straight from the bucket binding.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_RE = new RegExp(`^${UUID}/${UUID}/${UUID}\\.(png|jpe?g|webp|gif)$`);
const R2_DEV_RE = /^https:\/\/pub-[0-9a-f]+\.r2\.dev\/(.+)$/;

export const CREATIVE_ROUTE = "/api/public/creative/";

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** True only for keys shaped like a creative upload, so nothing else in the bucket is reachable. */
export function isCreativeKey(key: string): boolean {
  return KEY_RE.test(key);
}

export function creativeMimeType(key: string): string {
  const ext = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/** The bucket key behind an r2.dev creative URL, or null for anything else. */
export function creativeKeyFromUrl(storageUrl: string): string | null {
  const match = R2_DEV_RE.exec(storageUrl);
  if (!match) return null;
  const key = decodeURIComponent(match[1]!);
  return isCreativeKey(key) ? key : null;
}

/** Rewrites an r2.dev creative URL to TradeMall's own image route; other URLs are returned unchanged. */
export function deliverableCreativeUrl(storageUrl: string, origin: string): string {
  const key = creativeKeyFromUrl(storageUrl);
  return key ? `${origin.replace(/\/$/, "")}${CREATIVE_ROUTE}${key}` : storageUrl;
}
