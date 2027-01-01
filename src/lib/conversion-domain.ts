/**
 * Conversion tracking rules, shared by the server and the advertiser pages.
 * Pure: unit-tested.
 */
export const CONVERSION_CATEGORIES = [
  { value: "purchase", label: "Purchase", hint: "Someone buys something" },
  { value: "sign_up", label: "Sign-up", hint: "Someone creates an account or registers" },
  { value: "lead", label: "Lead", hint: "Someone sends an enquiry or requests a quote" },
  { value: "contact", label: "Contact", hint: "Someone calls, or messages you on WhatsApp" },
  { value: "other", label: "Other", hint: "Any other important action" },
] as const;

export type ConversionCategory = (typeof CONVERSION_CATEGORIES)[number]["value"];
export type Counting = "one" | "every";

export type ConversionAction = {
  id: string;
  organizationId: string;
  key: string;
  name: string;
  category: ConversionCategory;
  defaultValue: number | null;
  counting: Counting;
  windowDays: number;
  status: "active" | "paused";
  lastSeenAt: string | null;
};

const KEY_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A new public action id for the tag, e.g. ca_3f9k2m7q1x8d. */
export function newActionKey(random: (n: number) => Uint8Array): string {
  const bytes = random(12);
  let out = "ca_";
  for (let i = 0; i < 12; i++) out += KEY_ALPHABET[bytes[i]! % KEY_ALPHABET.length];
  return out;
}

export function isActionKey(value: unknown): value is string {
  return typeof value === "string" && /^ca_[a-z0-9]{12}$/.test(value);
}

/** Purchases count every time; everything else once per ad click (Google's defaults). */
export function defaultCounting(category: ConversionCategory): Counting {
  return category === "purchase" ? "every" : "one";
}

/** A conversion value from the tag: a positive amount in KES, else null. */
export function parseValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(String(raw).replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return null;
  return Math.round(n * 100) / 100;
}

export function parseOrderId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().slice(0, 100);
  return v ? v : null;
}

/**
 * What stops double counting:
 * - an order id counts once per action, whatever the counting setting;
 * - 'one': one conversion per ad click per action;
 * - 'every' without an order id: no key, so each one counts.
 */
export function dedupeKey(input: {
  actionId: string;
  counting: Counting;
  clickRequestId: string;
  orderId: string | null;
}): string | null {
  if (input.orderId) return `${input.actionId}:order:${input.orderId}`;
  if (input.counting === "one") return `${input.actionId}:click:${input.clickRequestId}`;
  return null;
}

/** Is a click still inside this action's conversion window? */
export function withinWindow(
  clickedAtSeconds: number,
  windowDays: number,
  now = Date.now(),
): boolean {
  const ageSeconds = Math.floor(now / 1000) - clickedAtSeconds;
  return ageSeconds >= -300 && ageSeconds <= windowDays * 86_400;
}

/** Adds the click id to a landing-page link, keeping the link's own parameters. */
export function withClickId(destination: string, clickId: string): string {
  try {
    const url = new URL(destination);
    url.searchParams.set("tmclid", clickId);
    return url.toString();
  } catch {
    return destination;
  }
}

/** "Tag active" when the tag reported within 7 days. */
export function tagStatus(
  lastSeenAt: string | null,
  now = Date.now(),
): "active" | "inactive" | "never" {
  if (!lastSeenAt) return "never";
  return now - new Date(lastSeenAt).getTime() <= 7 * 86_400_000 ? "active" : "inactive";
}

/** The two snippets an advertiser copies: the site-wide tag, and the conversion event. */
export function tagSnippets(origin: string, actionKey: string) {
  const site = `<script async src="${origin}/ct.js"></script>`;
  const onPage = `<script async src="${origin}/ct.js" data-conversion="${actionKey}"></script>`;
  const withValue = `<script>
  window.tmq = window.tmq || [];
  window.tmq.push(["convert", "${actionKey}", { value: 2500, order_id: "ORDER-123" }]);
</script>
<script async src="${origin}/ct.js"></script>`;
  return { site, onPage, withValue };
}

export type CampaignConversionRow = {
  campaignId: string;
  name: string;
  clicks: number;
  spend: number;
  conversions: number;
  value: number;
};

/** Google's standard columns: conversion rate, cost per conversion, value per cost. */
export function conversionMetrics(row: CampaignConversionRow) {
  return {
    conversionRate: row.clicks > 0 ? row.conversions / row.clicks : null,
    costPerConversion: row.conversions > 0 ? row.spend / row.conversions : null,
    valuePerCost: row.spend > 0 ? row.value / row.spend : null,
  };
}
