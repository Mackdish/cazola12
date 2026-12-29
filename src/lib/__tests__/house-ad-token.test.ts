import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env["AD_TOKEN_SECRET"] ??= "test-secret-0123456789-0123456789-abcdef";
});

const base = {
  rid: "req-1",
  houseAdId: "11111111-1111-4111-8111-111111111111",
  publisherId: "pub-1",
  websiteId: "web-1",
  zoneId: "zone-1",
  device: "desktop",
  country: "KE",
};

describe("house-ad tokens", () => {
  it("round-trips and identifies the publisher, website and zone", async () => {
    const { issueHouseToken, verifyHouseToken, isHouseToken } = await import("../ad-token.server");
    const token = issueHouseToken(base);
    expect(isHouseToken(token)).toBe(true);
    const payload = verifyHouseToken(token);
    expect(payload).toMatchObject({ kind: "house", ...base });
  });

  it("can never be used as a paid (billable) token", async () => {
    const { issueHouseToken, verifyServedToken } = await import("../ad-token.server");
    const token = issueHouseToken(base);
    expect(verifyServedToken(token)).toBeNull();
    expect(verifyServedToken(token.slice(2))).toBeNull();
  });

  it("rejects a paid token or a tampered house token", async () => {
    const { issueHouseToken, issueServedToken, verifyHouseToken } =
      await import("../ad-token.server");
    const paid = issueServedToken({
      rid: "r",
      adId: "a",
      campaignId: "c",
      publisherId: "p",
      websiteId: "w",
      zoneId: "z",
      device: "desktop",
      browser: "chrome",
      os: "windows",
      country: null,
    });
    expect(verifyHouseToken(paid)).toBeNull();
    expect(verifyHouseToken(`h.${paid}`)).toBeNull();

    const token = issueHouseToken(base);
    const [prefix, body, sig] = [token.slice(0, 2), ...token.slice(2).split(".")];
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(body!, "base64url").toString()),
        publisherId: "other",
      }),
    ).toString("base64url");
    expect(verifyHouseToken(`${prefix}${forged}.${sig}`)).toBeNull();
  });
});
