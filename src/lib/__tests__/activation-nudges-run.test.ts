/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

// A small stand-in for the Supabase client: from(table).select().eq().in() and upsert().
const tables: any = {};
const upserts: any[] = [];
let users: any[] = [];

function query(table: string) {
  let rows = [...(tables[table] ?? [])];
  const q: any = {
    select: () => q,
    eq: (col: string, val: unknown) => ((rows = rows.filter((r) => r[col] === val)), q),
    in: (col: string, vals: unknown[]) => ((rows = rows.filter((r) => vals.includes(r[col]))), q),
    upsert: (newRows: any[]) => {
      upserts.push(...newRows);
      return Promise.resolve({ error: null });
    },
    then: (resolve: (v: any) => void) => resolve({ data: rows, error: null }),
  };
  return q;
}
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (t: string) => query(t),
    auth: { admin: { listUsers: async () => ({ data: { users }, error: null }) } },
  },
}));
vi.mock("@/lib/runtime-env.server", () => ({ readEnv: () => undefined }));

import { runActivationNudges } from "@/lib/activation-nudges.server";

const NOW = new Date("2027-01-10T09:17:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

beforeEach(() => {
  upserts.length = 0;
  users = [
    {
      id: "u-new",
      email: "New@x.co",
      created_at: ago(2),
      user_metadata: { full_name: "Ann Wanjiru" },
    },
    { id: "u-adv", email: "adv@x.co", created_at: ago(4), user_metadata: { first_name: "Ben" } },
    { id: "u-done", email: "done@x.co", created_at: ago(4), user_metadata: {} },
    { id: "u-pub", email: "pub@x.co", created_at: ago(8), user_metadata: {} },
    { id: "u-unsub", email: "unsub@x.co", created_at: ago(2), user_metadata: {} },
    { id: "u-sup", email: "sup@x.co", created_at: ago(2), user_metadata: {} },
    { id: "u-old", email: "old@x.co", created_at: ago(60), user_metadata: {} },
  ];
  tables.email_templates = [
    "finish-setup",
    "advertiser-topup",
    "advertiser-campaign",
    "publisher-website",
    "publisher-adcode",
  ].map((s) => ({ id: "t-" + s, slug: "nudge-" + s, is_active: true }));
  tables.email_suppressions = [{ email: "sup@x.co" }];
  tables.email_preferences = [{ user_id: "u-unsub", unsubscribed_at: ago(1) }];
  tables.organization_members = [
    {
      user_id: "u-adv",
      status: "active",
      created_at: ago(4),
      organization_id: "o-adv",
      organizations: { id: "o-adv", type: "advertiser", name: "Ben Shop" },
    },
    {
      user_id: "u-done",
      status: "active",
      created_at: ago(4),
      organization_id: "o-done",
      organizations: { id: "o-done", type: "advertiser", name: "Done Ltd" },
    },
    {
      user_id: "u-pub",
      status: "active",
      created_at: ago(8),
      organization_id: "o-pub",
      organizations: { id: "o-pub", type: "publisher", name: "Blog" },
    },
  ];
  tables.wallets = [
    { organization_id: "o-adv", balance_amount: 0, lifetime_deposited: 0 },
    { organization_id: "o-done", balance_amount: 500, lifetime_deposited: 1000 },
  ];
  tables.payments = [{ organization_id: "o-done", status: "completed", completed_at: ago(3) }];
  tables.campaigns = [{ organization_id: "o-done" }];
  tables.websites = [
    {
      organization_id: "o-pub",
      name: "Kenya Blog",
      domain: "kb.co.ke",
      approval_status: "approved",
      verified_at: ago(3),
      updated_at: ago(3),
    },
  ];
  tables.ad_zones = [];
  tables.email_queue = [];
});

describe("runActivationNudges", () => {
  it("queues one fitting reminder per stuck person and skips everyone else", async () => {
    const result = await runActivationNudges(NOW);
    const byUser = Object.fromEntries(upserts.map((r) => [r.user_id, r]));
    expect(Object.keys(byUser).sort()).toEqual(["u-adv", "u-new", "u-pub"]);
    expect(byUser["u-new"]).toMatchObject({
      template_id: "t-finish-setup",
      recipient_email: "new@x.co",
      category: "transactional",
      idempotency_key: "nudge:finish-setup:u-new",
      payload: { firstName: "Ann" },
    });
    expect(byUser["u-adv"]).toMatchObject({
      template_id: "t-advertiser-topup",
      payload: { firstName: "Ben", businessName: "Ben Shop" },
    });
    expect(byUser["u-pub"]).toMatchObject({
      template_id: "t-publisher-adcode",
      payload: { websiteName: "Kenya Blog" },
    });
    expect(result).toMatchObject({
      queued: 3,
      byStage: { "finish-setup": 1, "advertiser-topup": 1, "publisher-adcode": 1 },
    });
  });

  it("does not queue a reminder twice", async () => {
    tables.email_queue = [{ idempotency_key: "nudge:finish-setup:u-new" }];
    await runActivationNudges(NOW);
    expect(upserts.map((r) => r.user_id).sort()).toEqual(["u-adv", "u-pub"]);
  });

  it("skips a reminder whose template was switched off", async () => {
    tables.email_templates = tables.email_templates!.filter(
      (t: any) => t.slug !== "nudge-advertiser-topup",
    );
    await runActivationNudges(NOW);
    expect(upserts.map((r) => r.user_id).sort()).toEqual(["u-new", "u-pub"]);
  });
});
