/**
 * What an advertiser may change on a campaign in each status, Google Ads style:
 * budgets, bids, dates and targeting can change any time without a new review;
 * new or edited ads go (back) into review on their own while approved ads keep
 * serving; only a completed campaign is read-only. Shared by the server (which
 * enforces it) and the campaign page (which shows it). Pure: unit-tested.
 */
import type { Database } from "@/integrations/supabase/types";

type CampaignStatus = Database["public"]["Enums"]["campaign_status"];

export type CampaignEditRules = {
  /** Add ads / ad groups, or edit existing ads (edited ads are re-reviewed). */
  canEditAds: boolean;
  /** Budgets, bid, dates, name. */
  canEditBudget: boolean;
  canEditTargeting: boolean;
  /** The campaign's default link (ads carry their own link once created). */
  canEditLink: boolean;
  /** Changes to ads need a review before they show. */
  adsNeedReview: boolean;
  /** One line for the campaign page explaining the current rules. */
  note: string | null;
};

export function campaignEditRules(status: CampaignStatus): CampaignEditRules {
  switch (status) {
    case "draft":
    case "rejected":
      return {
        canEditAds: true,
        canEditBudget: true,
        canEditTargeting: true,
        canEditLink: true,
        adsNeedReview: false,
        note: null,
      };
    case "pending_review":
      return {
        canEditAds: true,
        canEditBudget: true,
        canEditTargeting: true,
        canEditLink: false,
        adsNeedReview: true,
        note: "In review. You can still add or change ads, budget and targeting. New ads are reviewed with the campaign.",
      };
    case "approved":
    case "active":
    case "paused":
      return {
        canEditAds: true,
        canEditBudget: true,
        canEditTargeting: true,
        canEditLink: false,
        adsNeedReview: true,
        note: "New or edited ads are reviewed before they show. Your approved ads keep running meanwhile. Budget and targeting changes apply straight away.",
      };
    case "completed":
    default:
      return {
        canEditAds: false,
        canEditBudget: false,
        canEditTargeting: false,
        canEditLink: false,
        adsNeedReview: false,
        note: "This campaign has ended. Create a new campaign to advertise again.",
      };
  }
}

/** Which campaign fields a change touches, for checking against the rules. */
export type CampaignChange = {
  name?: unknown;
  objective?: unknown;
  bidType?: unknown;
  bidAmount?: unknown;
  totalBudget?: unknown;
  dailyBudget?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  landingPageUrl?: unknown;
};

/** null when allowed, otherwise the message to show. */
export function campaignChangeError(status: CampaignStatus, change: CampaignChange): string | null {
  const rules = campaignEditRules(status);
  const touchesLink = change.landingPageUrl !== undefined;
  const touchesOther = Object.entries(change).some(
    ([key, value]) => key !== "landingPageUrl" && value !== undefined,
  );
  if ((touchesOther && !rules.canEditBudget) || (touchesLink && !rules.canEditBudget))
    return "This campaign has ended and can't be changed.";
  if (touchesLink && !rules.canEditLink)
    return "The campaign link can't change after submitting. Edit the link on each ad instead: edited ads are reviewed again.";
  return null;
}
