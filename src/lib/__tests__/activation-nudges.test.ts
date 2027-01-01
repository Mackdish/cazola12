import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/runtime-env.server", () => ({ readEnv: () => undefined }));

import { isNudgeHour, pickNudge, type UserFacts } from "@/lib/activation-nudges.server";

const NOW = new Date("2027-01-10T09:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

function facts(over: Partial<UserFacts> = {}): UserFacts {
  return {
    userId: "u1",
    email: "a@b.co",
    firstName: "Jane",
    signedUpAt: daysAgo(5),
    unsubscribed: false,
    walletDeposited: 0,
    walletBalance: 0,
    campaigns: 0,
    websites: 0,
    adZones: 0,
    ...over,
  };
}
const adv = (joined: number) => ({
  id: "o1",
  type: "advertiser",
  name: "Shop",
  joinedAt: daysAgo(joined),
});
const pub = (joined: number) => ({
  id: "o2",
  type: "publisher",
  name: "Blog",
  joinedAt: daysAgo(joined),
});

describe("pickNudge", () => {
  it("asks people who never picked a role to finish setup, after a day", () => {
    expect(pickNudge(facts({ signedUpAt: daysAgo(0.5) }), NOW)).toBeNull();
    expect(pickNudge(facts({ signedUpAt: daysAgo(2) }), NOW)?.stage).toBe("finish-setup");
  });

  it("stops once the stuck step is older than 14 days", () => {
    expect(pickNudge(facts({ signedUpAt: daysAgo(20) }), NOW)).toBeNull();
    expect(pickNudge(facts({ org: adv(15) }), NOW)).toBeNull();
  });

  it("reminds advertisers to top up after 2 days, not before", () => {
    expect(pickNudge(facts({ org: adv(1) }), NOW)).toBeNull();
    const n = pickNudge(facts({ org: adv(3) }), NOW);
    expect(n?.stage).toBe("advertiser-topup");
    expect(n?.payload).toMatchObject({ firstName: "Jane", businessName: "Shop" });
  });

  it("reminds topped-up advertisers with no campaign, with their balance", () => {
    const n = pickNudge(
      facts({
        org: adv(5),
        walletDeposited: 2000,
        walletBalance: 1500,
        firstDepositAt: daysAgo(2),
      }),
      NOW,
    );
    expect(n?.stage).toBe("advertiser-campaign");
    expect(n?.payload["balance"]).toBe("KES 1,500");
    expect(
      pickNudge(facts({ org: adv(5), walletDeposited: 2000, firstDepositAt: daysAgo(0.5) }), NOW),
    ).toBeNull();
  });

  it("leaves advertisers with a campaign alone", () => {
    expect(
      pickNudge(
        facts({ org: adv(5), walletDeposited: 2000, firstDepositAt: daysAgo(3), campaigns: 1 }),
        NOW,
      ),
    ).toBeNull();
  });

  it("reminds publishers to add a website, then to place ad code once approved", () => {
    expect(pickNudge(facts({ org: pub(3) }), NOW)?.stage).toBe("publisher-website");
    expect(pickNudge(facts({ org: pub(3), websites: 1 }), NOW)).toBeNull(); // still in review
    const n = pickNudge(
      facts({
        org: pub(6),
        websites: 1,
        approvedWebsite: { name: "myblog.co.ke", approvedAt: daysAgo(2) },
      }),
      NOW,
    );
    expect(n?.stage).toBe("publisher-adcode");
    expect(n?.payload["websiteName"]).toBe("myblog.co.ke");
    expect(
      pickNudge(
        facts({
          org: pub(6),
          websites: 1,
          adZones: 1,
          approvedWebsite: { name: "x", approvedAt: daysAgo(2) },
        }),
        NOW,
      ),
    ).toBeNull();
  });

  it("never emails someone who unsubscribed", () => {
    expect(pickNudge(facts({ org: adv(3), unsubscribed: true }), NOW)).toBeNull();
  });

  it("falls back to a friendly greeting without a first name", () => {
    expect(pickNudge(facts({ org: adv(3), firstName: "" }), NOW)?.payload["firstName"]).toBe(
      "there",
    );
  });
});

describe("isNudgeHour", () => {
  it("sends only 09:00-19:59 Nairobi time", () => {
    expect(isNudgeHour(new Date("2027-01-10T05:30:00Z"))).toBe(false); // 08:30 EAT
    expect(isNudgeHour(new Date("2027-01-10T06:00:00Z"))).toBe(true); // 09:00 EAT
    expect(isNudgeHour(new Date("2027-01-10T16:59:00Z"))).toBe(true); // 19:59 EAT
    expect(isNudgeHour(new Date("2027-01-10T17:00:00Z"))).toBe(false); // 20:00 EAT
  });
});
