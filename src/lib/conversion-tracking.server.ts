/**
 * Conversion tracking, server side.
 *
 * - Ad clicks: advertisers with an active conversion action get a signed
 *   click id (tmclid) added to their landing-page link (see recordClick).
 * - /api/public/convert: the TradeMall tag reports a conversion; it is
 *   credited only for a genuine, recent click on the same advertiser's ad,
 *   counted once per the action's rules, and added to campaign daily stats.
 * - Advertiser pages: manage conversion actions and see conversions per
 *   action and per campaign.
 */
import { randomBytes } from "node:crypto";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { verifyClickId } from "@/lib/ad-token.server";
import { cacheDelete, cachedGet } from "@/lib/cache.server";
import {
  dedupeKey,
  defaultCounting,
  isActionKey,
  newActionKey,
  parseOrderId,
  parseValue,
  withinWindow,
  type CampaignConversionRow,
  type ConversionAction,
  type ConversionCategory,
  type Counting,
} from "@/lib/conversion-domain";

// The generated types don't know the new tables yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;

export class ConversionError extends Error {}
function fail(message: string): never {
  throw new ConversionError(message);
}

type Ctx = { userId: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toAction(row: any): ConversionAction {
  return {
    id: row.id,
    organizationId: row.organization_id,
    key: row.key,
    name: row.name,
    category: row.category,
    defaultValue: row.default_value === null ? null : Number(row.default_value),
    counting: row.counting,
    windowDays: Number(row.window_days),
    status: row.status,
    lastSeenAt: row.last_seen_at ?? null,
  };
}

// ------------------------------------------------------------ click side

/** Does this advertiser track conversions? (Only then are links tagged.) Cached 60s. */
export async function organizationTracksConversions(organizationId: string): Promise<boolean> {
  return cachedGet(`conv:org-tracks:${organizationId}`, 60, async () => {
    const { count, error } = await db
      .from("conversion_actions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "active");
    if (error) return false; // never break a click redirect over this
    return (count ?? 0) > 0;
  });
}

// ------------------------------------------------------------ tag side

export type ConversionOutcome =
  | "recorded"
  | "duplicate"
  | "unknown_action"
  | "paused"
  | "no_click"
  | "invalid_click"
  | "wrong_advertiser"
  | "expired";

async function actionByKey(key: string): Promise<ConversionAction | null> {
  const row = await cachedGet(`conv:action:${key}`, 60, async () => {
    const { data } = await db.from("conversion_actions").select("*").eq("key", key).maybeSingle();
    return data ?? null;
  });
  return row ? toAction(row) : null;
}

/** Tag health: note that the tag reported, at most every 10 minutes per action. */
async function touch(action: ConversionAction): Promise<void> {
  const last = action.lastSeenAt ? new Date(action.lastSeenAt).getTime() : 0;
  if (Date.now() - last < 10 * 60_000) return;
  await db
    .from("conversion_actions")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", action.id);
  await cacheDelete(`conv:action:${action.key}`);
}

export async function recordConversionHit(input: {
  actionKey: unknown;
  clickId: unknown;
  value: unknown;
  orderId: unknown;
  now?: number;
}): Promise<ConversionOutcome> {
  if (!isActionKey(input.actionKey)) return "unknown_action";
  const action = await actionByKey(input.actionKey);
  if (!action) return "unknown_action";
  await touch(action).catch(() => {});
  if (action.status !== "active") return "paused";

  const click = verifyClickId(typeof input.clickId === "string" ? input.clickId : null, input.now);
  if (!click) return input.clickId ? "invalid_click" : "no_click";
  // A click on one advertiser's ad never earns another advertiser a conversion.
  if (click.o !== action.organizationId) return "wrong_advertiser";
  if (!withinWindow(click.t, action.windowDays, input.now)) return "expired";

  // The click must really have been recorded and not flagged as a bot since.
  const { data: clickRow } = await db
    .from("clicks")
    .select("id, is_likely_bot")
    .eq("request_id", click.r)
    .maybeSingle();
  if (!clickRow || clickRow.is_likely_bot === true) return "invalid_click";

  const orderId = parseOrderId(input.orderId);
  const value = parseValue(input.value) ?? action.defaultValue;
  const { data, error } = await db.rpc("record_conversion", {
    _organization_id: action.organizationId,
    _conversion_action_id: action.id,
    _campaign_id: click.c,
    _ad_id: click.a,
    _click_request_id: click.r,
    _clicked_at: new Date(click.t * 1000).toISOString(),
    _value: value,
    _order_id: orderId,
    _dedupe_key: dedupeKey({
      actionId: action.id,
      counting: action.counting,
      clickRequestId: click.r,
      orderId,
    }),
  });
  if (error) {
    console.error("[conversions] record failed", error.message);
    throw error;
  }
  return data === "duplicate" ? "duplicate" : "recorded";
}

// -------------------------------------------------------- advertiser side

async function assertMember(ctx: Ctx, organizationId: string) {
  const { data, error } = await db
    .from("organization_members")
    .select("status")
    .eq("organization_id", organizationId)
    .eq("user_id", ctx.userId)
    .maybeSingle();
  if (error) fail("We couldn't verify your organization access.");
  if (!data || data.status !== "active") fail("You don't have access to this advertiser account.");
}

export async function listConversionActions(ctx: Ctx, organizationId: string) {
  await assertMember(ctx, organizationId);
  const { data, error } = await db
    .from("conversion_actions")
    .select("*")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: true });
  if (error) fail("We couldn't load your conversion actions.");
  return ((data ?? []) as unknown[]).map(toAction);
}

export async function createConversionAction(
  ctx: Ctx,
  input: {
    organizationId: string;
    name: string;
    category: ConversionCategory;
    defaultValue?: number | null;
    counting?: Counting;
    windowDays?: number;
  },
) {
  await assertMember(ctx, input.organizationId);
  const { count } = await db
    .from("conversion_actions")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", input.organizationId);
  if ((count ?? 0) >= 20) fail("You can have up to 20 conversion actions.");
  const { data, error } = await db
    .from("conversion_actions")
    .insert({
      organization_id: input.organizationId,
      key: newActionKey((n) => randomBytes(n)),
      name: input.name.trim(),
      category: input.category,
      default_value: input.defaultValue ?? null,
      counting: input.counting ?? defaultCounting(input.category),
      window_days: input.windowDays ?? 30,
      created_by: ctx.userId,
    })
    .select("*")
    .single();
  if (error || !data) fail("We couldn't create that conversion action.");
  await cacheDelete(`conv:org-tracks:${input.organizationId}`);
  return toAction(data);
}

export async function updateConversionAction(
  ctx: Ctx,
  input: {
    actionId: string;
    name?: string;
    defaultValue?: number | null;
    counting?: Counting;
    windowDays?: number;
    status?: "active" | "paused";
  },
) {
  const { data: current } = await db
    .from("conversion_actions")
    .select("*")
    .eq("id", input.actionId)
    .maybeSingle();
  if (!current) fail("That conversion action doesn't exist.");
  await assertMember(ctx, current.organization_id);
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) patch["name"] = input.name.trim();
  if (input.defaultValue !== undefined) patch["default_value"] = input.defaultValue;
  if (input.counting !== undefined) patch["counting"] = input.counting;
  if (input.windowDays !== undefined) patch["window_days"] = input.windowDays;
  if (input.status !== undefined) patch["status"] = input.status;
  const { data, error } = await db
    .from("conversion_actions")
    .update(patch)
    .eq("id", input.actionId)
    .select("*")
    .single();
  if (error || !data) fail("We couldn't save that conversion action.");
  await cacheDelete(`conv:action:${current.key}`);
  await cacheDelete(`conv:org-tracks:${current.organization_id}`);
  return toAction(data);
}

/** Last N days: conversions and value per action, and Google's columns per campaign. */
export async function conversionReport(ctx: Ctx, organizationId: string, days = 30) {
  await assertMember(ctx, organizationId);
  const since = new Date(Date.now() - days * 86_400_000);
  const sinceDate = since.toISOString().slice(0, 10);
  const [actions, conversions, stats, campaigns] = await Promise.all([
    db.from("conversion_actions").select("*").eq("organization_id", organizationId),
    db
      .from("conversions")
      .select("conversion_action_id, campaign_id, value")
      .eq("organization_id", organizationId)
      .gte("created_at", since.toISOString()),
    db
      .from("campaign_daily_stats")
      .select("campaign_id, clicks, spend")
      .eq("organization_id", organizationId)
      .gte("date", sinceDate),
    db.from("campaigns").select("id, name").eq("organization_id", organizationId),
  ]);
  for (const r of [actions, conversions, stats, campaigns]) {
    if (r.error) fail("We couldn't load your conversion report.");
  }

  const perAction = new Map<string, { conversions: number; value: number }>();
  const perCampaign = new Map<string, CampaignConversionRow>();
  const names = new Map<string, string>(
    ((campaigns.data ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name]),
  );
  const row = (campaignId: string) => {
    let r = perCampaign.get(campaignId);
    if (!r) {
      r = {
        campaignId,
        name: names.get(campaignId) ?? "Campaign",
        clicks: 0,
        spend: 0,
        conversions: 0,
        value: 0,
      };
      perCampaign.set(campaignId, r);
    }
    return r;
  };
  for (const c of (conversions.data ?? []) as Array<{
    conversion_action_id: string;
    campaign_id: string;
    value: number | null;
  }>) {
    const a = perAction.get(c.conversion_action_id) ?? { conversions: 0, value: 0 };
    a.conversions += 1;
    a.value += Number(c.value ?? 0);
    perAction.set(c.conversion_action_id, a);
    const r = row(c.campaign_id);
    r.conversions += 1;
    r.value += Number(c.value ?? 0);
  }
  for (const s of (stats.data ?? []) as Array<{
    campaign_id: string;
    clicks: number;
    spend: number;
  }>) {
    const r = row(s.campaign_id);
    r.clicks += Number(s.clicks ?? 0);
    r.spend += Number(s.spend ?? 0);
  }

  return {
    days,
    actions: ((actions.data ?? []) as unknown[]).map((raw) => {
      const action = toAction(raw);
      const totals = perAction.get(action.id) ?? { conversions: 0, value: 0 };
      return { ...action, ...totals };
    }),
    campaigns: [...perCampaign.values()]
      .filter((r) => r.clicks > 0 || r.conversions > 0)
      .sort((a, b) => b.conversions - a.conversions || b.clicks - a.clicks),
  };
}
