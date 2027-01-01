import { describe, expect, it } from "vitest";
import { advertiserSetup, publisherSetup } from "@/lib/setup-checklist";

const newAdvertiser = {
  hasProfile: false,
  lifetimeDeposited: 0,
  balance: 0,
  campaigns: 0,
  ads: 0,
  liveOrApprovedCampaigns: 0,
  campaignsInReview: 0,
};

describe("advertiserSetup", () => {
  it("starts with the business details step", () => {
    const p = advertiserSetup(newAdvertiser);
    expect(p.doneCount).toBe(0);
    expect(p.next?.id).toBe("profile");
    expect(p.complete).toBe(false);
  });

  it("points to the M-Pesa top-up once the profile exists", () => {
    const p = advertiserSetup({ ...newAdvertiser, hasProfile: true });
    expect(p.next).toMatchObject({ id: "topup", action: { to: "/advertiser/wallet" } });
  });

  it("counts a topped-up wallet even after the balance is spent", () => {
    const p = advertiserSetup({ ...newAdvertiser, hasProfile: true, lifetimeDeposited: 1000 });
    expect(p.steps.find((s) => s.id === "topup")?.done).toBe(true);
  });

  it("says the campaign is in review while waiting", () => {
    const p = advertiserSetup({
      ...newAdvertiser,
      hasProfile: true,
      lifetimeDeposited: 1000,
      campaigns: 1,
      ads: 1,
      campaignsInReview: 1,
    });
    expect(p.next?.id).toBe("live");
    expect(p.next?.description).toMatch(/in review/);
  });

  it("is complete (and hidden) once a campaign is approved or live", () => {
    const p = advertiserSetup({
      ...newAdvertiser,
      hasProfile: true,
      lifetimeDeposited: 1000,
      campaigns: 1,
      ads: 1,
      liveOrApprovedCampaigns: 1,
    });
    expect(p.complete).toBe(true);
    expect(p.next).toBeNull();
  });
});

describe("publisherSetup", () => {
  const fresh = {
    websites: 0,
    approvedWebsites: 0,
    websitesInReview: 0,
    adZones: 0,
    impressions: 0,
  };

  it("walks website → approval → ad code → earning", () => {
    expect(publisherSetup(fresh).next?.id).toBe("website");
    expect(
      publisherSetup({ ...fresh, websites: 1, websitesInReview: 1 }).next?.description,
    ).toMatch(/in review/);
    expect(publisherSetup({ ...fresh, websites: 1, approvedWebsites: 1 }).next?.id).toBe("adcode");
    expect(
      publisherSetup({ ...fresh, websites: 1, approvedWebsites: 1, adZones: 1 }).next?.id,
    ).toBe("earning");
  });

  it("is complete after the first ad view", () => {
    const p = publisherSetup({
      websites: 1,
      approvedWebsites: 1,
      websitesInReview: 0,
      adZones: 2,
      impressions: 5,
    });
    expect(p.complete).toBe(true);
    expect(p.doneCount).toBe(4);
  });
});
