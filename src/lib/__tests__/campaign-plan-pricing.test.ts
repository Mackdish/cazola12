import { describe, expect, it } from "vitest";
import { fitPlanToPricing, type PlanPricing } from "@/lib/campaign-plan-pricing";

const pricing: PlanPricing = {
  minBid: 5,
  maxBid: 10_000,
  defaultBid: 5,
  minDailyBudget: 100,
  maxDailyBudget: 100_000_000,
};
const plan = (over: Partial<Parameters<typeof fitPlanToPricing>[0]> = {}) => ({
  bidType: "cpc" as const,
  bidAmount: 8,
  totalBudget: 5000,
  dailyBudget: 500,
  durationDays: 10,
  ...over,
});

describe("fitPlanToPricing", () => {
  it("replaces an impossible AI bid (the reported 'must be <= 10000' error)", () => {
    const r = fitPlanToPricing(plan({ bidAmount: 15_000, totalBudget: 50_000 }), pricing);
    expect(r.bidAmount).toBe(5);
    expect(r.bidAmount).toBeLessThanOrEqual(10_000);
    expect(r.notes[0]).toMatch(/recommended bid/);
  });

  it("keeps a sensible bid as it is, with no note", () => {
    const r = fitPlanToPricing(plan({ bidAmount: 12 }), pricing);
    expect(r).toEqual({ bidAmount: 12, dailyBudget: 500, notes: [] });
  });

  it("keeps CPC bids small enough for at least 10 clicks", () => {
    expect(fitPlanToPricing(plan({ bidAmount: 900, totalBudget: 5000 }), pricing).bidAmount).toBe(
      5,
    );
    expect(fitPlanToPricing(plan({ bidAmount: 400, totalBudget: 5000 }), pricing).bidAmount).toBe(
      400,
    );
  });

  it("raises bids below the platform minimum, and fixes missing ones", () => {
    expect(fitPlanToPricing(plan({ bidAmount: 1 }), pricing).bidAmount).toBe(5);
    expect(fitPlanToPricing(plan({ bidAmount: Number.NaN }), pricing).bidAmount).toBe(5);
  });

  it("respects a lower platform maximum bid", () => {
    const r = fitPlanToPricing(plan({ bidType: "cpm", bidAmount: 300 }), {
      ...pricing,
      maxBid: 200,
      defaultBid: 50,
    });
    expect(r.bidAmount).toBe(50);
  });

  it("keeps the daily budget between the minimum and the total", () => {
    expect(fitPlanToPricing(plan({ dailyBudget: 20 }), pricing).dailyBudget).toBe(100);
    expect(fitPlanToPricing(plan({ dailyBudget: 9000 }), pricing).dailyBudget).toBe(5000);
    expect(
      fitPlanToPricing(plan({ dailyBudget: null, totalBudget: 3000, durationDays: 10 }), pricing)
        .dailyBudget,
    ).toBe(300);
  });

  it("drops the daily cap when the whole budget is below the daily minimum", () => {
    expect(
      fitPlanToPricing(plan({ totalBudget: 80, dailyBudget: 40 }), pricing).dailyBudget,
    ).toBeNull();
  });
});
