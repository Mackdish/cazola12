/**
 * Activation reminders: one helpful email to people who signed up but got stuck
 * before the step that makes TradeMall useful to them.
 *
 *   finish-setup         signed up 1+ day ago, never picked advertiser/publisher
 *   advertiser-topup     advertiser 2+ days, wallet never topped up
 *   advertiser-campaign  topped up 1+ day ago, no campaign yet
 *   publisher-website    publisher 2+ days, no website added
 *   publisher-adcode     website approved 1+ day ago, no ad zone yet
 *
 * Each reminder goes to a person at most once (idempotency key
 * "nudge:<stage>:<user>"), only while the stuck step is recent (within 14 days),
 * never to anyone who unsubscribed or is suppressed, and only in Kenyan daytime.
 *
 * The wording lives in email_templates (slugs "nudge-<stage>"), so it can be
 * edited in Admin → Email; deactivating a template switches that reminder off.
 * ACTIVATION_NUDGES=off switches them all off.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { readEnv } from "@/lib/runtime-env.server";

export type NudgeStage =
  | "finish-setup"
  | "advertiser-topup"
  | "advertiser-campaign"
  | "publisher-website"
  | "publisher-adcode";

export const NUDGE_STAGES: NudgeStage[] = [
  "finish-setup",
  "advertiser-topup",
  "advertiser-campaign",
  "publisher-website",
  "publisher-adcode",
];

export type UserFacts = {
  userId: string;
  email: string;
  firstName: string;
  signedUpAt: Date;
  unsubscribed: boolean;
  org?: { id: string; type: "advertiser" | "publisher" | string; name: string; joinedAt: Date };
  walletDeposited: number;
  walletBalance: number;
  firstDepositAt?: Date | undefined;
  campaigns: number;
  websites: number;
  approvedWebsite?: { name: string; approvedAt: Date } | undefined;
  adZones: number;
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Reminders are about a recent, still-stuck step: stop after this long. */
export const NUDGE_WINDOW_MS = 14 * DAY;

function within(since: Date | undefined, now: Date, minMs: number): boolean {
  if (!since) return false;
  const age = now.getTime() - since.getTime();
  return age >= minMs && age <= NUDGE_WINDOW_MS;
}

function kes(amount: number): string {
  return "KES " + Math.round(amount).toLocaleString("en-KE");
}

/** Pure: which reminder (if any) fits this person right now. */
export function pickNudge(
  f: UserFacts,
  now: Date,
): { stage: NudgeStage; payload: Record<string, string> } | null {
  if (f.unsubscribed || !f.email) return null;
  const base = { firstName: f.firstName || "there" };

  if (!f.org) {
    return within(f.signedUpAt, now, DAY) ? { stage: "finish-setup", payload: base } : null;
  }
  const withOrg = { ...base, businessName: f.org.name || "your business" };

  if (f.org.type === "advertiser") {
    if (f.walletDeposited <= 0) {
      return within(f.org.joinedAt, now, 2 * DAY)
        ? { stage: "advertiser-topup", payload: withOrg }
        : null;
    }
    if (f.campaigns === 0) {
      return within(f.firstDepositAt, now, DAY)
        ? { stage: "advertiser-campaign", payload: { ...withOrg, balance: kes(f.walletBalance) } }
        : null;
    }
    return null;
  }

  if (f.org.type === "publisher") {
    if (f.websites === 0) {
      return within(f.org.joinedAt, now, 2 * DAY)
        ? { stage: "publisher-website", payload: withOrg }
        : null;
    }
    if (f.approvedWebsite && f.adZones === 0) {
      return within(f.approvedWebsite.approvedAt, now, DAY)
        ? {
            stage: "publisher-adcode",
            payload: { ...withOrg, websiteName: f.approvedWebsite.name },
          }
        : null;
    }
  }
  return null;
}

/** Send only in Kenyan daytime (09:00–19:59 Nairobi, UTC+3). */
export function isNudgeHour(now: Date): boolean {
  const nairobiHour = (now.getUTCHours() + 3) % 24;
  return nairobiHour >= 9 && nairobiHour < 20;
}

// Rows from the admin client are untyped here (no generated types for these selects).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;

function byOrg<T>(rows: Row[] | null | undefined, pick: (row: Row) => T): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows ?? []) {
    const key = String(row.organization_id);
    const list = map.get(key) ?? [];
    list.push(pick(row));
    map.set(key, list);
  }
  return map;
}

function date(value: unknown): Date | undefined {
  if (!value) return undefined;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Gather the facts for everyone who signed up recently enough to be eligible. */
export async function loadRecentUserFacts(now: Date): Promise<UserFacts[]> {
  // Later steps can start up to 14 days after sign-up and stay eligible 14 days more.
  const since = now.getTime() - 2 * NUDGE_WINDOW_MS;
  const users: Row[] = [];
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const batch: Row[] = data?.users ?? [];
    users.push(...batch.filter((u) => u.email && new Date(u.created_at).getTime() >= since));
    if (batch.length < 1000) break;
  }
  if (users.length === 0) return [];
  const userIds = users.map((u) => u.id);

  const [members, prefs] = await Promise.all([
    db
      .from("organization_members")
      .select("user_id,created_at,organization_id,organizations!inner(id,type,name)")
      .eq("status", "active")
      .in("user_id", userIds),
    db.from("email_preferences").select("user_id,unsubscribed_at").in("user_id", userIds),
  ]);
  if (members.error) throw members.error;
  if (prefs.error) throw prefs.error;

  const membership = new Map<string, Row>();
  for (const m of (members.data ?? []) as Row[]) {
    const current = membership.get(m.user_id);
    if (!current || new Date(m.created_at) < new Date(current.created_at))
      membership.set(m.user_id, m);
  }
  const unsubscribed = new Set(
    ((prefs.data ?? []) as Row[]).filter((p) => p.unsubscribed_at).map((p) => p.user_id),
  );

  const orgIds = [...new Set([...membership.values()].map((m) => String(m.organization_id)))];
  let wallets = new Map<string, Row[]>();
  let deposits = new Map<string, (Date | undefined)[]>();
  let campaigns = new Map<string, true[]>();
  let websites = new Map<string, Row[]>();
  let zones = new Map<string, true[]>();
  if (orgIds.length) {
    const [w, p, c, s, z] = await Promise.all([
      db
        .from("wallets")
        .select("organization_id,balance_amount,lifetime_deposited")
        .in("organization_id", orgIds),
      db
        .from("payments")
        .select("organization_id,completed_at")
        .eq("status", "completed")
        .in("organization_id", orgIds),
      db.from("campaigns").select("organization_id").in("organization_id", orgIds),
      db
        .from("websites")
        .select("organization_id,name,domain,approval_status,verified_at,updated_at")
        .in("organization_id", orgIds),
      db.from("ad_zones").select("organization_id").in("organization_id", orgIds),
    ]);
    for (const r of [w, p, c, s, z]) if (r.error) throw r.error;
    wallets = byOrg(w.data, (r) => r);
    deposits = byOrg(p.data, (r) => date(r.completed_at));
    campaigns = byOrg(c.data, () => true as const);
    websites = byOrg(s.data, (r) => r);
    zones = byOrg(z.data, () => true as const);
  }

  return users.map((u): UserFacts => {
    const m = membership.get(u.id);
    const orgId = m ? String(m.organization_id) : "";
    const wallet = (wallets.get(orgId) ?? [])[0];
    const depositDates = (deposits.get(orgId) ?? [])
      .filter((d): d is Date => d instanceof Date)
      .sort((a, b) => a.getTime() - b.getTime());
    const approved = (websites.get(orgId) ?? [])
      .filter((site) => site.approval_status === "approved")
      .map((site) => ({
        name: String(site.name || site.domain || "your website"),
        approvedAt: date(site.verified_at) ?? date(site.updated_at) ?? new Date(0),
      }))
      .sort((a, b) => a.approvedAt.getTime() - b.approvedAt.getTime())[0];
    const meta = (u.user_metadata ?? {}) as Row;
    const firstName = String(
      meta.first_name || String(meta.full_name || meta.name || "").split(" ")[0] || "",
    );
    return {
      userId: u.id,
      email: String(u.email).toLowerCase(),
      firstName,
      signedUpAt: new Date(u.created_at),
      unsubscribed: unsubscribed.has(u.id),
      ...(m
        ? {
            org: {
              id: orgId,
              type: m.organizations?.type,
              name: String(m.organizations?.name ?? ""),
              joinedAt: new Date(m.created_at),
            },
          }
        : {}),
      walletDeposited: Number(wallet?.lifetime_deposited ?? 0) || depositDates.length,
      walletBalance: Number(wallet?.balance_amount ?? 0),
      firstDepositAt: depositDates[0],
      campaigns: (campaigns.get(orgId) ?? []).length,
      websites: (websites.get(orgId) ?? []).length,
      approvedWebsite: approved,
      adZones: (zones.get(orgId) ?? []).length,
    };
  });
}

/** Queue due reminders. Safe to run repeatedly: each person gets each reminder once. */
export async function runActivationNudges(
  now = new Date(),
  maxPerRun = 100,
): Promise<{ eligible: number; queued: number; byStage: Record<string, number> }> {
  const result = { eligible: 0, queued: 0, byStage: {} as Record<string, number> };
  if ((readEnv("ACTIVATION_NUDGES") ?? "").toLowerCase() === "off") return result;

  const { data: templates, error: templateError } = await db
    .from("email_templates")
    .select("id,slug")
    .in(
      "slug",
      NUDGE_STAGES.map((s) => "nudge-" + s),
    )
    .eq("is_active", true);
  if (templateError) throw templateError;
  const templateFor = new Map<string, string>(
    ((templates ?? []) as Row[]).map((t) => [String(t.slug).replace(/^nudge-/, ""), String(t.id)]),
  );
  if (templateFor.size === 0) return result;

  const { data: suppressed, error: suppressedError } = await db
    .from("email_suppressions")
    .select("email");
  if (suppressedError) throw suppressedError;
  const suppressedEmails = new Set(
    ((suppressed ?? []) as Row[]).map((r) => String(r.email).toLowerCase()),
  );

  const facts = await loadRecentUserFacts(now);
  const due = facts
    .filter((f) => !suppressedEmails.has(f.email))
    .map((f) => ({ f, nudge: pickNudge(f, now) }))
    .filter((x): x is { f: UserFacts; nudge: NonNullable<ReturnType<typeof pickNudge>> } =>
      Boolean(x.nudge && templateFor.has(x.nudge.stage)),
    );
  result.eligible = due.length;
  if (due.length === 0) return result;

  // Skip anyone who already got this reminder, so each run only queues new ones.
  const keys = due.map(({ f, nudge }) => `nudge:${nudge.stage}:${f.userId}`);
  const { data: existing, error: existingError } = await db
    .from("email_queue")
    .select("idempotency_key")
    .in("idempotency_key", keys);
  if (existingError) throw existingError;
  const sent = new Set(((existing ?? []) as Row[]).map((r) => r.idempotency_key));

  const rows = due
    .filter(({ f, nudge }) => !sent.has(`nudge:${nudge.stage}:${f.userId}`))
    .slice(0, maxPerRun)
    .map(({ f, nudge }) => ({
      user_id: f.userId,
      recipient_email: f.email,
      template_id: templateFor.get(nudge.stage),
      category: "transactional",
      payload: nudge.payload,
      idempotency_key: `nudge:${nudge.stage}:${f.userId}`,
      status: "queued",
    }));
  if (rows.length) {
    const { error } = await db
      .from("email_queue")
      .upsert(rows, { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (error) throw error;
  }
  for (const row of rows) {
    const stage = row.idempotency_key.split(":")[1]!;
    result.byStage[stage] = (result.byStage[stage] ?? 0) + 1;
  }
  result.queued = rows.length;
  return result;
}
