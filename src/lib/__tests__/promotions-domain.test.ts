import { describe, expect, it } from "vitest";

import {
  daysUntil,
  describeOffer,
  previewTopupBonus,
  promoErrorMessage,
  topupForMaxBonus,
  type FirstTopupOffer,
} from "../promotions-domain";

// The launch offer agreed for TradeMall.
const launch: FirstTopupOffer = {
  name: "Launch offer",
  percent: 30,
  minTopup: 1000,
  maxBonus: 1500,
  expiryDays: 30,
  endsAt: null,
};

describe("previewTopupBonus (mirrors award_topup_bonus)", () => {
  it("gives nothing below the KES 1,000 minimum", () => {
    expect(previewTopupBonus(999, launch)).toBe(0);
    expect(previewTopupBonus(800, launch)).toBe(0);
  });

  it("gives 30% at and above the minimum", () => {
    expect(previewTopupBonus(1000, launch)).toBe(300);
    expect(previewTopupBonus(4000, launch)).toBe(1200);
  });

  it("caps the bonus at KES 1,500", () => {
    expect(previewTopupBonus(5000, launch)).toBe(1500);
    expect(previewTopupBonus(10000, launch)).toBe(1500);
  });

  it("rounds to cents like the database", () => {
    expect(previewTopupBonus(1001.01, launch)).toBe(300.3);
  });

  it("returns 0 with no offer or a bad amount", () => {
    expect(previewTopupBonus(5000, null)).toBe(0);
    expect(previewTopupBonus(Number.NaN, launch)).toBe(0);
    expect(previewTopupBonus(-10, launch)).toBe(0);
  });

  it("handles an uncapped offer", () => {
    expect(previewTopupBonus(10000, { ...launch, maxBonus: null })).toBe(3000);
  });
});

describe("topupForMaxBonus", () => {
  it("tells advertisers the top-up that earns the full bonus", () => {
    expect(topupForMaxBonus(launch)).toBe(5000);
  });
  it("is null when there is no cap", () => {
    expect(topupForMaxBonus({ ...launch, maxBonus: null })).toBeNull();
  });
});

describe("describeOffer", () => {
  it("states the terms in plain words", () => {
    const text = describeOffer(launch);
    expect(text).toContain("30%");
    expect(text).toContain("KES 1,000 or more");
    expect(text).toContain("up to KES 1,500");
    expect(text).toContain("30 days");
  });
});

describe("daysUntil", () => {
  it("counts whole days and never goes negative", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    expect(daysUntil("2027-01-14T00:00:00Z", now)).toBe(30);
    expect(daysUntil("2026-12-01T00:00:00Z", now)).toBe(0);
    expect(daysUntil(null, now)).toBeNull();
  });
});

describe("promoErrorMessage", () => {
  it("maps database codes to plain messages", () => {
    expect(promoErrorMessage("forbidden", "x")).toMatch(/administrator/);
    expect(promoErrorMessage("no_wallet", "x")).toMatch(/KES wallet/);
    expect(promoErrorMessage("something else", "fallback")).toBe("fallback");
  });
});
