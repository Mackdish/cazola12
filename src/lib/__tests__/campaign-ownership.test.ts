/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

// Stand-in service-role client: from(table).select().eq().order().maybeSingle()/update().
const tables: any = {};
const updates: any[] = [];
function query(table: string) {
  let rows = [...(tables[table] ?? [])];
  let patch: any = null;
  const q: any = {
    select: () => q,
    order: () => q,
    eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), q),
    update: (p: any) => ((patch = p), q),
    maybeSingle: async () => {
      if (patch) updates.push({ table, patch });
      return { data: rows[0] ? { ...rows[0], ...(patch ?? {}) } : null, error: null };
    },
    then: (resolve: any) => resolve({ data: rows, error: null }),
  };
  return q;
}
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: (t: string) => query(t) },
}));

import {
  attachCreativeToAd,
  getCampaignDetail,
  setCampaignStatus,
  updateCampaign,
} from "@/lib/advertiser-service.server";

const ctxFor = (userId: string) => ({ userId, supabase: { from: (t: string) => query(t) } }) as any;
const owner = ctxFor("u-owner");
const stranger = ctxFor("u-stranger");

beforeEach(() => {
  updates.length = 0;
  tables.campaigns = [
    {
      id: "c1",
      organization_id: "org-a",
      status: "draft",
      total_budget: 1000,
      daily_budget: 200,
      bid_amount: 5,
      name: "Mine",
    },
  ];
  tables.organization_members = [
    { organization_id: "org-a", user_id: "u-owner", status: "active" },
  ];
  tables.platform_settings = [{}];
  tables.ads = [{ id: "ad1", organization_id: "org-a", format: "300x250", campaign_id: "c1" }];
  tables.ad_groups = [];
  tables.campaign_targeting = [];
  tables.media_assets = [];
});

describe("campaign ownership", () => {
  it("lets a member of the organization edit its campaign", async () => {
    await expect(
      updateCampaign(owner, { campaignId: "c1", name: "Renamed" }),
    ).resolves.toMatchObject({ name: "Renamed" });
  });

  it("refuses everyone else, with the same message as a missing campaign", async () => {
    const msg = /doesn't exist, or you don't have access/;
    await expect(updateCampaign(stranger, { campaignId: "c1", bidAmount: 9 })).rejects.toThrow(msg);
    await expect(
      setCampaignStatus(stranger, { campaignId: "c1", status: "pending_review" }),
    ).rejects.toThrow(msg);
    await expect(getCampaignDetail(stranger, "c1")).rejects.toThrow(msg);
    await expect(attachCreativeToAd(stranger, { adId: "ad1", mediaAssetId: "m1" })).rejects.toThrow(
      msg,
    );
    expect(updates).toEqual([]);
  });

  it("refuses a removed (inactive) member", async () => {
    tables.organization_members = [
      { organization_id: "org-a", user_id: "u-owner", status: "removed" },
    ];
    await expect(updateCampaign(owner, { campaignId: "c1", name: "X" })).rejects.toThrow(
      /don't have access/,
    );
  });
});

describe("editing at every stage (Google Ads style)", () => {
  it("changes the budget and bid of a live campaign without a new review", async () => {
    tables.campaigns[0].status = "active";
    tables.campaigns[0].spent_amount = 100;
    await expect(
      updateCampaign(owner, {
        campaignId: "c1",
        dailyBudget: 300,
        totalBudget: 2000,
        bidAmount: 6,
      }),
    ).resolves.toMatchObject({ daily_budget: 300, total_budget: 2000 });
    expect(updates[0]?.patch).not.toHaveProperty("approval_status");
  });

  it("keeps the campaign link fixed after submitting", async () => {
    tables.campaigns[0].status = "pending_review";
    await expect(
      updateCampaign(owner, { campaignId: "c1", landingPageUrl: "https://other.co.ke" }),
    ).rejects.toThrow(/Edit the link on each ad/);
  });

  it("won't lower the total budget below what's already spent", async () => {
    tables.campaigns[0].status = "active";
    tables.campaigns[0].spent_amount = 900;
    await expect(updateCampaign(owner, { campaignId: "c1", totalBudget: 500 })).rejects.toThrow(
      /already spent/,
    );
  });

  it("keeps a completed campaign read-only", async () => {
    tables.campaigns[0].status = "completed";
    await expect(updateCampaign(owner, { campaignId: "c1", name: "Again" })).rejects.toThrow(
      /ended/,
    );
  });
});
