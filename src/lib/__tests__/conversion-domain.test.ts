import { describe, expect, it } from "vitest";
import {
  conversionMetrics,
  dedupeKey,
  defaultCounting,
  isActionKey,
  newActionKey,
  parseOrderId,
  parseValue,
  tagSnippets,
  tagStatus,
  withClickId,
  withinWindow,
} from "@/lib/conversion-domain";

describe("conversion rules", () => {
  it("makes valid public action keys", () => {
    const key = newActionKey((n) => Uint8Array.from({ length: n }, (_, i) => i * 7));
    expect(isActionKey(key)).toBe(true);
    expect(isActionKey("ca_BAD")).toBe(false);
  });

  it("counts purchases every time and the rest once per click", () => {
    expect(defaultCounting("purchase")).toBe("every");
    expect(defaultCounting("lead")).toBe("one");
  });

  it("reads values and order ids safely", () => {
    expect(parseValue("2,500.50")).toBe(2500.5);
    expect(parseValue("-3")).toBeNull();
    expect(parseValue("abc")).toBeNull();
    expect(parseValue("")).toBeNull();
    expect(parseOrderId("  A-1 ")).toBe("A-1");
    expect(parseOrderId("x".repeat(300))?.length).toBe(100);
  });

  it("stops double counting", () => {
    const base = { actionId: "act", clickRequestId: "clk" };
    expect(dedupeKey({ ...base, counting: "one", orderId: null })).toBe("act:click:clk");
    expect(dedupeKey({ ...base, counting: "every", orderId: null })).toBeNull();
    expect(dedupeKey({ ...base, counting: "every", orderId: "O1" })).toBe("act:order:O1");
    expect(dedupeKey({ ...base, counting: "one", orderId: "O1" })).toBe("act:order:O1");
  });

  it("applies the conversion window", () => {
    const now = Date.UTC(2027, 0, 31);
    const clicked = (days: number) => Math.floor(now / 1000) - days * 86_400;
    expect(withinWindow(clicked(29), 30, now)).toBe(true);
    expect(withinWindow(clicked(31), 30, now)).toBe(false);
  });

  it("adds the click id to the landing page, keeping its parameters", () => {
    expect(withClickId("https://shop.co.ke/p?utm_source=trademall", "k.abc")).toBe(
      "https://shop.co.ke/p?utm_source=trademall&tmclid=k.abc",
    );
  });

  it("reports tag health and Google's metrics", () => {
    const now = Date.UTC(2027, 0, 10);
    expect(tagStatus(null, now)).toBe("never");
    expect(tagStatus(new Date(now - 86_400_000).toISOString(), now)).toBe("active");
    expect(tagStatus(new Date(now - 30 * 86_400_000).toISOString(), now)).toBe("inactive");
    expect(
      conversionMetrics({
        campaignId: "c",
        name: "n",
        clicks: 200,
        spend: 1000,
        conversions: 10,
        value: 25000,
      }),
    ).toEqual({ conversionRate: 0.05, costPerConversion: 100, valuePerCost: 25 });
    expect(
      conversionMetrics({
        campaignId: "c",
        name: "n",
        clicks: 0,
        spend: 0,
        conversions: 0,
        value: 0,
      }),
    ).toEqual({ conversionRate: null, costPerConversion: null, valuePerCost: null });
  });

  it("builds copy-paste snippets", () => {
    const s = tagSnippets("https://trademall.co.ke", "ca_abcdefghijkl");
    expect(s.site).toBe('<script async src="https://trademall.co.ke/ct.js"></script>');
    expect(s.onPage).toContain('data-conversion="ca_abcdefghijkl"');
    expect(s.withValue).toContain('["convert", "ca_abcdefghijkl"');
  });
});
