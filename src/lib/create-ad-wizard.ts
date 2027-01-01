/**
 * Pure rules behind the "Create an ad" wizard: budget suggestions, the
 * automatic bid, picking an ad format from the banner's size, and Kenyan
 * phone numbers for the M-Pesa prompt. Unit-tested.
 */
import { AD_FORMATS, type AdFormat } from "@/lib/publisher-domain";

export type WizardPricing = {
  minimumDailyBudget: number;
  campaignMinimumBudget: number;
  startingCpc: number;
  defaultBidAmount: number;
  maximumBidAmount: number;
};

export const DURATION_OPTIONS = [7, 14, 30] as const;

/** Three daily budget choices, each at least the platform minimum. */
export function dailyBudgetOptions(pricing: WizardPricing): number[] {
  const min = Math.max(1, Math.ceil(pricing.minimumDailyBudget));
  const picks = [Math.max(min, 200), Math.max(min, 500), Math.max(min, 1000)];
  // Keep them distinct and increasing even when the minimum is high.
  return picks.map((value, index) => Math.max(value, min * (index + 1)));
}

/**
 * The bid the wizard uses: the platform's recommended cost per click, never
 * below the minimum, above the maximum, or more than the daily budget.
 */
export function automaticBid(pricing: WizardPricing, dailyBudget: number): number {
  const recommended = Math.max(pricing.defaultBidAmount, pricing.startingCpc);
  const capped = Math.min(
    recommended,
    pricing.maximumBidAmount,
    Math.max(dailyBudget, pricing.startingCpc),
  );
  return Math.round(capped * 100) / 100;
}

export type BudgetPlan = {
  dailyBudget: number;
  days: number;
  totalBudget: number;
  bidAmount: number;
  /** Rough clicks per day at the automatic bid (budget ÷ cost per click). */
  estimatedClicksPerDay: number;
  error: string | null;
};

export function planBudget(pricing: WizardPricing, dailyBudget: number, days: number): BudgetPlan {
  const totalBudget = Math.round(dailyBudget * days * 100) / 100;
  const bidAmount = automaticBid(pricing, dailyBudget);
  let error: string | null = null;
  if (!Number.isFinite(dailyBudget) || dailyBudget <= 0) error = "Enter a daily budget.";
  else if (dailyBudget < pricing.minimumDailyBudget)
    error = `The daily budget must be at least KES ${pricing.minimumDailyBudget.toLocaleString("en-KE")}.`;
  else if (totalBudget < pricing.campaignMinimumBudget)
    error = `The total budget must be at least KES ${pricing.campaignMinimumBudget.toLocaleString("en-KE")}. Choose more days or a higher daily budget.`;
  return {
    dailyBudget,
    days,
    totalBudget,
    bidAmount,
    estimatedClicksPerDay: bidAmount > 0 ? Math.floor(dailyBudget / bidAmount) : 0,
    error,
  };
}

/**
 * The ad format for a banner: an exact standard size if it matches one,
 * otherwise "responsive" (any size from 50×50 to 2000×2000).
 */
export function formatForImage(
  width: number,
  height: number,
): { format: AdFormat } | { error: string } {
  const exact = AD_FORMATS.find((f) => f.width === width && f.height === height);
  if (exact) return { format: exact.format };
  if (width < 50 || height < 50)
    return { error: "That image is too small. Use one at least 50×50 pixels." };
  if (width > 2000 || height > 2000)
    return { error: "That image is too large. Use one up to 2000×2000 pixels." };
  return { format: "responsive" as AdFormat };
}

/** 07XX…, 7XX…, +2547… or 2547… → 2547XXXXXXXX; anything else → null. */
export function normalizeKenyanPhone(raw: string): string | null {
  let msisdn = raw.replace(/\D/g, "");
  if (msisdn.startsWith("0")) msisdn = `254${msisdn.slice(1)}`;
  else if (msisdn.startsWith("7") || msisdn.startsWith("1")) msisdn = `254${msisdn}`;
  else if (msisdn.startsWith("2540")) msisdn = `254${msisdn.slice(4)}`;
  return /^254(7|1)\d{8}$/.test(msisdn) ? msisdn : null;
}

/** "Mama Njeri Salon · Jan 2027" */
export function defaultCampaignName(brand: string, now = new Date()): string {
  const month = now.toLocaleString("en-KE", { month: "short", year: "numeric" });
  const base = brand.trim() || "My ad";
  return `${base.slice(0, 100)} · ${month}`;
}

/** How much to suggest topping up so the campaign can run: the first week's spend. */
export function suggestedTopUp(
  plan: Pick<BudgetPlan, "dailyBudget" | "days" | "totalBudget">,
  balance: number,
  minimumDeposit: number,
): number {
  const need = Math.min(plan.totalBudget, plan.dailyBudget * Math.min(plan.days, 7));
  const shortfall = Math.max(0, need - balance);
  if (shortfall <= 0) return 0;
  return Math.max(Math.ceil(shortfall), Math.ceil(minimumDeposit || 0));
}
