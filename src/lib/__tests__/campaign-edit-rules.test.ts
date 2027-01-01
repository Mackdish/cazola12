import { describe, expect, it } from "vitest";
import { campaignChangeError, campaignEditRules } from "@/lib/campaign-edit-rules";

describe("campaignEditRules", () => {
  it("lets drafts change everything without review", () => {
    expect(campaignEditRules("draft")).toMatchObject({
      canEditAds: true,
      canEditLink: true,
      adsNeedReview: false,
    });
  });

  it.each(["pending_review", "approved", "active", "paused"] as const)(
    "lets %s campaigns change ads, budget and targeting, with ads re-reviewed",
    (status) => {
      expect(campaignEditRules(status)).toMatchObject({
        canEditAds: true,
        canEditBudget: true,
        canEditTargeting: true,
        canEditLink: false,
        adsNeedReview: true,
      });
    },
  );

  it("keeps completed campaigns read-only", () => {
    expect(campaignEditRules("completed")).toMatchObject({
      canEditAds: false,
      canEditBudget: false,
      canEditTargeting: false,
    });
  });
});

describe("campaignChangeError", () => {
  it("allows budget, bid and date changes on a live campaign", () => {
    expect(
      campaignChangeError("active", { dailyBudget: 800, bidAmount: 7, endDate: "2027-03-01" }),
    ).toBeNull();
  });
  it("points to per-ad links when the campaign link changes after submitting", () => {
    expect(campaignChangeError("approved", { landingPageUrl: "https://x.co" })).toMatch(
      /Edit the link on each ad/,
    );
    expect(campaignChangeError("draft", { landingPageUrl: "https://x.co" })).toBeNull();
  });
  it("refuses any change to a completed campaign", () => {
    expect(campaignChangeError("completed", { name: "New" })).toMatch(/ended/);
  });
});
