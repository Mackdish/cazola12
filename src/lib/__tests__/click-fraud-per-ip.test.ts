import { describe, expect, it } from "vitest";

import { evaluateClickFraud, IP_CLICK_BLOCK, IP_CLICK_SUSPICIOUS } from "../fraud-detection.server";

type Filters = Record<string, unknown>;

/**
 * Minimal PostgREST-shaped fake: every chain resolves to a count/data chosen by
 * the table and filters, so the rule thresholds can be tested without a DB.
 */
function fakeClient(opts: { siteClicks: number; ipClicks: number; impressions: number }) {
  return {
    from(table: string) {
      const filters: Filters = {};
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- minimal fake query builder
      const chain: any = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return chain;
        },
        gte: () => chain,
        then: (resolve: (v: unknown) => void) => {
          if (table === "clicks") {
            resolve({ count: "ip_address" in filters ? opts.ipClicks : opts.siteClicks });
          } else if (table === "impressions") {
            resolve({ count: opts.impressions });
          } else {
            resolve({ data: [] });
          }
        },
      };
      return chain;
    },
  } as never;
}

const input = {
  ipAddress: "203.0.113.7",
  userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile",
  campaignId: "c",
  publisherId: "p",
  websiteId: "w",
  adZoneId: "z",
  requestId: "r",
};

describe("click fraud", () => {
  it("lets a normal single click through", async () => {
    const r = await evaluateClickFraud(
      fakeClient({ siteClicks: 1, ipClicks: 1, impressions: 100 }),
      input,
    );
    expect(r.status).toBe("normal");
  });

  it("blocks one IP repeatedly clicking the same campaign", async () => {
    const r = await evaluateClickFraud(
      fakeClient({
        siteClicks: IP_CLICK_BLOCK + 1,
        ipClicks: IP_CLICK_BLOCK + 1,
        impressions: 1000,
      }),
      input,
    );
    expect(r.status).toBe("blocked");
    expect(r.signals.map((s) => s.type)).toContain("ip_rapid_clicks");
  });

  it("flags but does not block a moderately repeating IP", async () => {
    const r = await evaluateClickFraud(
      fakeClient({
        siteClicks: IP_CLICK_SUSPICIOUS + 1,
        ipClicks: IP_CLICK_SUSPICIOUS + 1,
        impressions: 1000,
      }),
      input,
    );
    expect(r.status).toBe("suspicious");
  });

  it("does not block billing for every visitor on a busy site", async () => {
    // 40 clicks/min from many different visitors used to return "blocked".
    const r = await evaluateClickFraud(
      fakeClient({ siteClicks: 40, ipClicks: 1, impressions: 5000 }),
      input,
    );
    expect(r.status).not.toBe("blocked");
  });
});
