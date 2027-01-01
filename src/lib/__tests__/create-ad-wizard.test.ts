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

import {
  appendUrlParams,
  buildSchedule,
  reviewIssues,
  scheduledHoursPerWeek,
} from "@/lib/create-ad-wizard";

describe("Expert settings", () => {
  it("builds an ad schedule in Nairobi time, or none for 'any time'", () => {
    expect(buildSchedule(["mon", "tue"], 9, 18)).toEqual({
      schedule: {
        timezone: "Africa/Nairobi",
        mon: [{ start: 9, end: 18 }],
        tue: [{ start: 9, end: 18 }],
      },
    });
    expect(buildSchedule(["mon", "tue", "wed", "thu", "fri", "sat", "sun"], 0, 24)).toEqual({
      schedule: {},
    });
    expect(buildSchedule(["mon"], 18, 9)).toHaveProperty("error");
    expect(buildSchedule([], 9, 18)).toHaveProperty("error");
    expect(scheduledHoursPerWeek(["mon", "tue"], 9, 18)).toBe(18);
  });

  it("adds URL parameters to the link", () => {
    expect(
      appendUrlParams("https://shop.co.ke/offer", "utm_source=trademall&utm_campaign=jan"),
    ).toBe("https://shop.co.ke/offer?utm_source=trademall&utm_campaign=jan");
    expect(appendUrlParams("https://shop.co.ke/?a=1", "?b=2")).toBe("https://shop.co.ke/?a=1&b=2");
    expect(appendUrlParams("https://shop.co.ke/", "")).toBe("https://shop.co.ke/");
    expect(appendUrlParams("http://shop.co.ke/", "x=1")).toBeNull();
  });

  it("lists review problems, errors first-class and linked to their step", () => {
    const base = {
      goalChosen: true,
      linkValid: true,
      groups: [{ name: "Main", images: 2, headlines: 3, imageShapes: 2 }],
      dailyBudget: 500,
      bidAmount: 5,
      bidType: "cpc" as const,
      location: "kenya" as const,
      counties: 0,
      hoursPerWeek: 0,
      frequencyCap: null,
      walletBalance: 1000,
    };
    expect(reviewIssues(base)).toEqual([]);
    const issues = reviewIssues({
      ...base,
      groups: [
        { name: "Main", images: 1, headlines: 1, imageShapes: 1 },
        { name: "Promo", images: 0, headlines: 0, imageShapes: 0 },
      ],
      dailyBudget: 20,
      hoursPerWeek: 10,
      walletBalance: 0,
    });
    expect(issues.filter((i) => i.level === "error").map((i) => i.message)).toEqual([
      "Add at least one image in “Promo”.",
      "Add at least one headline in “Promo”.",
    ]);
    expect(issues.find((i) => i.message.includes("clicks"))?.step).toBe(4);
    expect(issues.some((i) => i.message.includes("hours a week"))).toBe(true);
    expect(issues.some((i) => i.message.includes("wallet is empty"))).toBe(true);
  });
});

describe("native ad style", () => {
  it("creates native responsive ads that fit any space", () => {
    const ads = responsiveAdInputs({
      images: [{ assetId: "a", format: "300x250", width: 300, height: 250 }],
      headlines: ["Fresh bread daily"],
      descriptions: [],
      cta: "Shop Now",
      brand: "B",
      destination: "https://b.co.ke/",
      native: true,
      logoAssetId: "logo",
    });
    expect(ads[0]).toMatchObject({
      adType: "responsive_display",
      format: "responsive",
      logoMediaAssetId: "logo",
    });
    const plain = responsiveAdInputs({
      images: [{ assetId: "a", format: "300x250", width: 300, height: 250 }],
      headlines: ["x"],
      descriptions: [],
      cta: "",
      brand: "",
      destination: "https://b.co.ke/",
    });
    expect(plain[0]).toMatchObject({ adType: "static_image", format: "300x250" });
  });

  it("warns about native headlines too long for small spaces", () => {
    const issues = reviewIssues({
      goalChosen: true,
      linkValid: true,
      groups: [{ name: "M", images: 2, headlines: 2, imageShapes: 2 }],
      dailyBudget: 500,
      bidAmount: 5,
      bidType: "cpc",
      location: "kenya",
      counties: 0,
      hoursPerWeek: 0,
      frequencyCap: null,
      walletBalance: 100,
      longNativeHeadlines: 2,
    });
    expect(issues.map((i) => i.message)).toEqual([
      "2 headlines are over 40 characters and will be cut short in small ad spaces.",
    ]);
  });
});
