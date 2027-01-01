import { describe, expect, it } from "vitest";
import {
  automaticBid,
  dailyBudgetOptions,
  defaultCampaignName,
  formatForImage,
  normalizeKenyanPhone,
  planBudget,
  suggestedTopUp,
  type WizardPricing,
} from "@/lib/create-ad-wizard";

const pricing: WizardPricing = {
  minimumDailyBudget: 100,
  campaignMinimumBudget: 300,
  startingCpc: 5,
  defaultBidAmount: 5,
  maximumBidAmount: 10_000,
};

describe("budget", () => {
  it("offers three increasing daily budgets, all at or above the minimum", () => {
    expect(dailyBudgetOptions(pricing)).toEqual([200, 500, 1000]);
    const high = dailyBudgetOptions({ ...pricing, minimumDailyBudget: 800 });
    expect(high[0]).toBeGreaterThanOrEqual(800);
    expect(high[0]! < high[1]! && high[1]! < high[2]!).toBe(true);
  });

  it("uses the recommended bid, within the platform limits", () => {
    expect(automaticBid(pricing, 500)).toBe(5);
    expect(automaticBid({ ...pricing, defaultBidAmount: 2 }, 500)).toBe(5); // never below the minimum
    expect(automaticBid({ ...pricing, defaultBidAmount: 50, maximumBidAmount: 20 }, 500)).toBe(20);
  });

  it("works out the total and estimated clicks", () => {
    expect(planBudget(pricing, 500, 14)).toMatchObject({
      totalBudget: 7000,
      bidAmount: 5,
      estimatedClicksPerDay: 100,
      error: null,
    });
  });

  it("explains budgets below the platform minimums", () => {
    expect(planBudget(pricing, 50, 30).error).toMatch(/daily budget must be at least KES 100/);
    expect(planBudget({ ...pricing, campaignMinimumBudget: 5000 }, 200, 7).error).toMatch(
      /total budget/,
    );
  });
});

describe("formatForImage", () => {
  it("matches standard sizes exactly", () => {
    expect(formatForImage(300, 250)).toEqual({ format: "300x250" });
    expect(formatForImage(728, 90)).toEqual({ format: "728x90" });
  });
  it("uses responsive for other sizes, and rejects extremes", () => {
    expect(formatForImage(1024, 1024)).toEqual({ format: "responsive" });
    expect(formatForImage(40, 300)).toHaveProperty("error");
    expect(formatForImage(3000, 1000)).toHaveProperty("error");
  });
});

describe("normalizeKenyanPhone", () => {
  it.each([
    ["0712345678", "254712345678"],
    ["712 345 678", "254712345678"],
    ["+254 712 345 678", "254712345678"],
    ["0112345678", "254112345678"],
    ["25407123456789", null],
    ["12345", null],
  ])("%s → %s", (input, expected) => {
    expect(normalizeKenyanPhone(input)).toBe(expected);
  });
});

describe("other helpers", () => {
  it("names the campaign after the business and month", () => {
    expect(defaultCampaignName("Mama Njeri Salon", new Date("2027-01-15"))).toMatch(
      /^Mama Njeri Salon · Jan/,
    );
    expect(defaultCampaignName("  ")).toMatch(/^My ad · /);
  });

  it("suggests topping up the first week's spend, at least the minimum deposit", () => {
    const plan = { dailyBudget: 500, days: 14, totalBudget: 7000 };
    expect(suggestedTopUp(plan, 0, 100)).toBe(3500);
    expect(suggestedTopUp(plan, 3000, 1000)).toBe(1000);
    expect(suggestedTopUp(plan, 5000, 100)).toBe(0);
  });
});

import { buildTargeting, goalById, responsiveAdInputs } from "@/lib/create-ad-wizard";
import { targetingMatches, EMPTY_TARGETING } from "@/lib/advertiser-domain";

describe("Google-style helpers", () => {
  it("maps each goal to an objective and payment type", () => {
    expect(goalById("visits")).toMatchObject({ objective: "traffic", bidType: "cpc" });
    expect(goalById("awareness")).toMatchObject({ objective: "awareness", bidType: "cpm" });
    expect(goalById("calls").linkHint).toMatch(/wa\.me/);
  });

  it("turns location and device choices into targeting", () => {
    expect(buildTargeting({ location: "kenya", counties: ["Nairobi"], devices: [] })).toMatchObject(
      {
        countries: ["KE"],
        counties: [],
        devices: [],
      },
    );
    expect(
      buildTargeting({
        location: "counties",
        counties: ["Nairobi", "Nairobi", "Kiambu"],
        devices: ["mobile"],
      }),
    ).toMatchObject({ countries: ["KE"], counties: ["Nairobi", "Kiambu"], devices: ["mobile"] });
    expect(
      buildTargeting({
        location: "anywhere",
        counties: ["X"],
        devices: ["mobile", "desktop", "tablet"],
      }),
    ).toMatchObject({ countries: [], counties: [], devices: [] });
  });

  it("makes one ad per image, sharing the text and link", () => {
    const ads = responsiveAdInputs({
      images: [
        { assetId: "a", format: "300x250", width: 300, height: 250 },
        { assetId: "b", format: "responsive", width: 1200, height: 628 },
        { assetId: "a", format: "300x250", width: 300, height: 250 },
      ],
      headlines: ["Fresh bread daily", "  ", "Order now"],
      descriptions: ["Baked every morning in Nairobi"],
      cta: "Shop Now",
      brand: "Mama's Bakery",
      destination: "https://mamas.co.ke/",
    });
    expect(ads).toHaveLength(2);
    expect(ads.map((a) => a.format)).toEqual(["300x250", "responsive"]);
    expect(ads[1]!.name).toBe("Fresh bread daily · 1200×628");
    expect(ads[0]).toMatchObject({
      headlines: ["Fresh bread daily", "Order now"],
      cta: "Shop Now",
      destinationUrl: "https://mamas.co.ke/",
    });
  });
});

describe("county matching", () => {
  const rules = (counties: string[]) => ({ ...EMPTY_TARGETING, counties });
  it("matches Cloudflare's region names loosely", () => {
    expect(targetingMatches(rules(["Nairobi"]), { county: "Nairobi County" })).toBe(true);
    expect(targetingMatches(rules(["Murang'a"]), { county: "Muranga" })).toBe(true);
    expect(targetingMatches(rules(["Taita-Taveta"]), { county: "Taita Taveta County" })).toBe(true);
    expect(targetingMatches(rules(["Nairobi"]), { county: "Mombasa County" })).toBe(false);
    expect(targetingMatches(rules(["Nairobi"]), {})).toBe(false);
    expect(targetingMatches(rules([]), {})).toBe(true);
  });
});
