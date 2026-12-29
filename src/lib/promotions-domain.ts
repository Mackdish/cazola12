/**
 * Pure helpers for promotions / bonus ad credit. No network and no React, so they are
 * easy to test. The database is the source of truth for every award; the preview here
 * only mirrors its maths so the wallet can say "you'll get KES X bonus" before paying.
 */

export type FirstTopupOffer = {
  name: string;
  percent: number;
  minTopup: number;
  maxBonus: number | null;
  expiryDays: number;
  endsAt: string | null;
};

export type PromoCreditStatus = "active" | "depleted" | "expired" | "revoked";
export type PromoCreditKind = "first_topup_match" | "manual";
export type PromotionStatus = "active" | "paused" | "ended";

/**
 * The bonus a top-up of `amount` would earn under `offer` (same rounding as
 * award_topup_bonus: 2 decimals, then the per-advertiser cap). Returns 0 when the
 * amount is below the minimum or there is no offer. The remaining campaign budget
 * can still lower the real award; the preview says "up to" for that reason.
 */
export function previewTopupBonus(
  amount: number,
  offer: FirstTopupOffer | null | undefined,
): number {
  if (!offer || !Number.isFinite(amount) || amount <= 0) return 0;
  if (amount < offer.minTopup) return 0;
  const raw = Math.round(amount * offer.percent) / 100;
  const capped = offer.maxBonus != null ? Math.min(raw, offer.maxBonus) : raw;
  return Math.max(0, Math.round(capped * 100) / 100);
}

/** The top-up that earns the full capped bonus (e.g. 30% capped at 1,500 → 5,000). */
export function topupForMaxBonus(offer: FirstTopupOffer): number | null {
  if (offer.maxBonus == null || offer.percent <= 0) return null;
  return Math.max(offer.minTopup, Math.ceil((offer.maxBonus * 100) / offer.percent));
}

/** One-line description of an offer, used on the wallet banner and in admin. */
export function describeOffer(
  offer: Pick<FirstTopupOffer, "percent" | "minTopup" | "maxBonus" | "expiryDays">,
): string {
  const pct = `${trimNumber(offer.percent)}%`;
  const min = offer.minTopup > 0 ? ` of KES ${offer.minTopup.toLocaleString("en-KE")} or more` : "";
  const cap = offer.maxBonus != null ? `, up to KES ${offer.maxBonus.toLocaleString("en-KE")}` : "";
  return `${pct} bonus ad credit on your first top-up${min}${cap}. Bonus credit is used before your cash and expires ${offer.expiryDays} days after it's added.`;
}

export const PROMO_CREDIT_STATUS_LABEL: Record<PromoCreditStatus, string> = {
  active: "Available",
  depleted: "Used",
  expired: "Expired",
  revoked: "Removed",
};

export const PROMO_CREDIT_KIND_LABEL: Record<PromoCreditKind, string> = {
  first_topup_match: "First top-up bonus",
  manual: "Bonus from TradeMall",
};

export const PROMOTION_STATUS_LABEL: Record<PromotionStatus, string> = {
  active: "Live",
  paused: "Paused",
  ended: "Ended",
};

/** Days until `iso`, floored at 0. */
export function daysUntil(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.ceil((t - now.getTime()) / 86_400_000));
}

/** Maps database error codes from the promotion functions to plain messages. */
export function promoErrorMessage(message: string | null | undefined, fallback: string): string {
  const m = message ?? "";
  if (m.includes("forbidden")) return "This area requires administrator access.";
  if (m.includes("invalid_amount")) return "Enter an amount between KES 1 and KES 100,000.";
  if (m.includes("invalid_expiry")) return "Expiry must be between 1 and 365 days.";
  if (m.includes("note_required"))
    return "Add a short note so you know later why this credit was given.";
  if (m.includes("no_wallet")) return "That advertiser doesn't have a KES wallet yet.";
  if (m.includes("promotion_not_found")) return "That offer no longer exists.";
  if (m.includes("credit_not_found")) return "That credit no longer exists.";
  if (m.includes("promotions_one_active_first_topup"))
    return "Only one first top-up offer can be live at a time.";
  if (m.includes("check constraint"))
    return "One of the values is out of range. Check the percent, amounts and dates.";
  return fallback;
}

function trimNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
