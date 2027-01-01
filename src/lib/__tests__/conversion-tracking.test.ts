/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env["AD_TOKEN_SECRET"] = "s".repeat(48);

// Stand-in database for the conversion module.
const db: any = { actions: [], clicks: [], rpcCalls: [], rpcResult: "recorded", updates: [] };
function query(table: string) {
  const filters: Array<[string, unknown]> = [];
  let patch: any = null;
  const rows = () =>
    (table === "conversion_actions" ? db.actions : table === "clicks" ? db.clicks : []).filter(
      (r: any) => filters.every(([k, v]) => r[k] === v),
    );
  const q: any = {
    select: () => q,
    eq: (k: string, v: unknown) => (filters.push([k, v]), q),
    update: (p: any) => ((patch = p), q),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: any) => {
      if (patch) db.updates.push({ table, patch });
      return resolve({ data: rows(), error: null, count: rows().length });
    },
  };
  return q;
}
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (t: string) => query(t),
    rpc: async (_name: string, args: any) => {
      db.rpcCalls.push(args);
      return { data: db.rpcResult, error: null };
    },
  },
}));

const { issueClickId, verifyClickId, issueServedToken } = await import("@/lib/ad-token.server");
const { recordConversionHit } = await import("@/lib/conversion-tracking.server");
const { memoryClear } = await import("@/lib/memory-store.server");

const NOW = Date.UTC(2027, 0, 20, 12);
const action = {
  id: "act-1",
  organization_id: "org-a",
  key: "ca_abcdefghijkl",
  name: "Order placed",
  category: "purchase",
  default_value: 1500,
  counting: "every",
  window_days: 30,
  status: "active",
  last_seen_at: null,
};
const click = (over: Partial<{ o: string; t: number }> = {}) =>
  issueClickId(
    { r: "req-1", a: "ad-1", c: "camp-1", o: over.o ?? "org-a" },
    over.t ?? NOW - 2 * 86_400_000,
  );

beforeEach(() => {
  memoryClear();
  db.actions = [{ ...action }];
  db.clicks = [{ request_id: "req-1", id: "c1", is_likely_bot: false }];
  db.rpcCalls = [];
  db.rpcResult = "recorded";
  db.updates = [];
});

describe("click ids", () => {
  it("verify, and can't be forged or confused with serving tokens", () => {
    const id = click();
    expect(verifyClickId(id, NOW)).toMatchObject({
      r: "req-1",
      a: "ad-1",
      c: "camp-1",
      o: "org-a",
    });
    const [body, sig] = id.slice(2).split(".");
    const forged =
      "k." +
      Buffer.from(JSON.stringify({ r: "x", a: "y", c: "z", o: "org-a", t: NOW / 1000 })).toString(
        "base64url",
      ) +
      "." +
      sig;
    expect(verifyClickId(forged, NOW)).toBeNull();
    expect(verifyClickId("k." + body + ".AAAA", NOW)).toBeNull();
    const served = issueServedToken({
      rid: "r",
      adId: "a",
      campaignId: "c",
      publisherId: "p",
      websiteId: "w",
      zoneId: "z",
      device: "d",
      browser: "b",
      os: "o",
      country: null,
    });
    expect(verifyClickId(served, NOW)).toBeNull();
    expect(verifyClickId(click({ t: NOW - 100 * 86_400_000 }), NOW)).toBeNull(); // beyond 90 days
  });
});

describe("recordConversionHit", () => {
  const hit = (over: Record<string, unknown> = {}) =>
    recordConversionHit({
      actionKey: action.key,
      clickId: click(),
      value: "2,500",
      orderId: "A-1",
      now: NOW,
      ...over,
    });

  it("records a conversion for a genuine recent click, with the page's value", async () => {
    expect(await hit()).toBe("recorded");
    expect(db.rpcCalls[0]).toMatchObject({
      _organization_id: "org-a",
      _conversion_action_id: "act-1",
      _campaign_id: "camp-1",
      _ad_id: "ad-1",
      _click_request_id: "req-1",
      _value: 2500,
      _order_id: "A-1",
      _dedupe_key: "act-1:order:A-1",
    });
  });

  it("uses the action's default value when the page sends none", async () => {
    await hit({ value: null, orderId: null });
    expect(db.rpcCalls[0]).toMatchObject({ _value: 1500, _dedupe_key: null });
  });

  it("reports duplicates from the database", async () => {
    db.rpcResult = "duplicate";
    expect(await hit()).toBe("duplicate");
  });

  it("never credits another advertiser's click", async () => {
    expect(await hit({ clickId: click({ o: "org-b" }) })).toBe("wrong_advertiser");
    expect(db.rpcCalls).toEqual([]);
  });

  it("respects the conversion window", async () => {
    expect(await hit({ clickId: click({ t: NOW - 45 * 86_400_000 }) })).toBe("expired");
  });

  it("ignores unknown or paused actions, missing or fake clicks, and bot clicks", async () => {
    expect(await hit({ actionKey: "ca_zzzzzzzzzzzz" })).toBe("unknown_action");
    expect(await hit({ actionKey: "nope" })).toBe("unknown_action");
    expect(await hit({ clickId: null })).toBe("no_click");
    expect(await hit({ clickId: "k.fake.sig" })).toBe("invalid_click");
    db.clicks[0].is_likely_bot = true;
    expect(await hit()).toBe("invalid_click");
    db.clicks = [];
    expect(await hit()).toBe("invalid_click");
    expect(db.rpcCalls).toEqual([]);
  });

  it("records tag activity for the action", async () => {
    await hit({ clickId: null });
    expect(
      db.updates.some((u: any) => u.table === "conversion_actions" && u.patch.last_seen_at),
    ).toBe(true);
  });
});

describe("paused actions", () => {
  it("are not counted", async () => {
    db.actions[0].status = "paused";
    db.actions[0].key = "ca_pausedpaused";
    expect(
      await recordConversionHit({
        actionKey: "ca_pausedpaused",
        clickId: click(),
        value: null,
        orderId: null,
        now: NOW,
      }),
    ).toBe("paused");
  });
});
