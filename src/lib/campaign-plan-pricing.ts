/**
 * Fit an AI-suggested campaign plan to TradeMall's pricing rules, so a draft
 * made from it always saves. The AI doesn't know the platform's bid limits and
 * has suggested bids like KES 15,000 per click, which campaign creation
 * (rightly) rejects.
 *
 * Pure: also unit-tested.
 */
export type PlanPricing = {
  /** Lowest bid allowed (platform "starting CPC"). */
  minBid: number;
  /** Highest bid allowed (platform maximum; campaign creation also caps at 10,000). */
  maxBid: number;
  /** The platform's recommended bid, used when the AI's bid is unusable. */
  defaultBid: number;
  minDailyBudget: number;
  maxDailyBudget: number;
};

/** Campaign creation's own hard cap on bids (advertiser.functions.ts). */
export const CREATE_CAMPAIGN_MAX_BID = 10_000;
/** A CPC bid should leave room for at least this many clicks in the total budget. */
export const MIN_CLICKS_IN_BUDGET = 10;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function fitPlanToPricing(
  plan: {
    bidType: "cpc" | "cpm";
    bidAmount: number;
    totalBudget: number;
    dailyBudget: number | null;
    durationDays: number;
  },
  pricing: PlanPricing,
): { bidAmount: number; dailyBudget: number | null; notes: string[] } {
  const notes: string[] = [];
  const minBid = Math.max(0, pricing.minBid);
  let ceiling = Math.min(pricing.maxBid, CREATE_CAMPAIGN_MAX_BID, plan.totalBudget);
  if (plan.bidType === "cpc") ceiling = Math.min(ceiling, plan.totalBudget / MIN_CLICKS_IN_BUDGET);
  ceiling = Math.max(ceiling, minBid);
  const fallback = Math.min(Math.max(pricing.defaultBid, minBid), ceiling);

  let bidAmount = plan.bidAmount;
  if (!Number.isFinite(bidAmount) || bidAmount < minBid || bidAmount > ceiling) {
    bidAmount = fallback;
    notes.push(
      plan.bidType === "cpc"
        ? `Bid set to ${round2(bidAmount)} per click, TradeMall's recommended bid. You can raise it later to win more placements.`
        : `Bid set to ${round2(bidAmount)} per 1,000 impressions, TradeMall's recommended bid. You can raise it later to win more placements.`,
    );
  }

  let dailyBudget: number | null =
    plan.dailyBudget ?? (plan.durationDays > 0 ? plan.totalBudget / plan.durationDays : null);
  if (dailyBudget !== null && Number.isFinite(dailyBudget)) {
    dailyBudget = Math.min(dailyBudget, plan.totalBudget, pricing.maxDailyBudget);
    if (dailyBudget < pricing.minDailyBudget) {
      // Raise it to the minimum if the budget allows; otherwise run without a daily cap.
      dailyBudget = plan.totalBudget >= pricing.minDailyBudget ? pricing.minDailyBudget : null;
    }
  } else {
    dailyBudget = null;
  }

  return {
    bidAmount: round2(bidAmount),
    dailyBudget: dailyBudget === null ? null : round2(dailyBudget),
    notes,
  };
}
