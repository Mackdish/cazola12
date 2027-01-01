import { describe, expect, it, vi } from "vitest";

process.env["AD_TOKEN_SECRET"] = "s".repeat(48);
let tracks = true;
vi.mock("@/lib/conversion-tracking.server", () => ({
  organizationTracksConversions: async () => tracks,
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const { taggedDestination } = await import("@/lib/ad-serving.server");
const { verifyClickId } = await import("@/lib/ad-token.server");

const payload = {
  rid: "req-9",
  adId: "ad-9",
  campaignId: "camp-9",
  publisherId: "p",
  websiteId: "w",
  zoneId: "z",
  device: "mobile",
  browser: "chrome",
  os: "android",
  country: "KE",
  exp: 0,
};

describe("landing-page click ids", () => {
  it("adds a verifiable tmclid for advertisers who track conversions", async () => {
    tracks = true;
    const url = new URL(
      await taggedDestination(
        { destination_url: "https://shop.co.ke/p?utm_source=trademall", organization_id: "org-a" },
        payload,
      ),
    );
    expect(url.searchParams.get("utm_source")).toBe("trademall");
    expect(verifyClickId(url.searchParams.get("tmclid"))).toMatchObject({
      r: "req-9",
      a: "ad-9",
      c: "camp-9",
      o: "org-a",
    });
  });

  it("leaves everyone else's links untouched", async () => {
    tracks = false;
    expect(
      await taggedDestination(
        { destination_url: "https://shop.co.ke/p", organization_id: "org-a" },
        payload,
      ),
    ).toBe("https://shop.co.ke/p");
    tracks = true;
    expect(
      await taggedDestination(
        { destination_url: "https://shop.co.ke/p", organization_id: null },
        payload,
      ),
    ).toBe("https://shop.co.ke/p");
  });
});
