import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  promoErrorMessage,
  type FirstTopupOffer,
  type PromoCreditKind,
  type PromoCreditStatus,
  type PromotionStatus,
} from "@/lib/promotions-domain";

// The promotion tables/functions are newer than the generated database types, so these
// calls go through a loosely-typed client. All access control lives in the database
// functions (each checks org membership or platform-admin itself), not in this file.
type Db = {
  rpc: (
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string } | null }>;
};

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);
const numOrNull = (v: unknown) => (v == null ? null : Number(v));
const strOrNull = (v: unknown) => (v == null ? null : String(v));

function fail(error: { message?: string } | null | undefined, fallback: string): never {
  throw new Error(promoErrorMessage(error?.message, fallback));
}

function mapOffer(o: Row | null | undefined): FirstTopupOffer | null {
  if (!o) return null;
  return {
    name: String(o["name"] ?? ""),
    percent: num(o["percent"]),
    minTopup: num(o["min_topup"]),
    maxBonus: numOrNull(o["max_bonus"]),
    expiryDays: num(o["expiry_days"]),
    endsAt: strOrNull(o["ends_at"]),
  };
}

export type PromoCreditView = {
  id: string;
  kind: PromoCreditKind;
  amount: number;
  remaining: number;
  status: PromoCreditStatus;
  expiresAt: string;
  createdAt: string;
  note: string | null;
};

export type PromoOverview = {
  bonusBalance: number;
  nextExpiry: string | null;
  offer: FirstTopupOffer | null;
  credits: PromoCreditView[];
};

function mapCredit(row: Row): PromoCreditView {
  return {
    id: String(row["id"]),
    kind: row["kind"] as PromoCreditKind,
    amount: num(row["amount"]),
    remaining: num(row["remaining"]),
    status: row["status"] as PromoCreditStatus,
    expiresAt: String(row["expires_at"]),
    createdAt: String(row["created_at"]),
    note: strOrNull(row["note"]),
  };
}

/** Bonus balance, credit history and the first top-up offer (if this advertiser still qualifies). */
export const fetchPromoOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ organizationId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }): Promise<PromoOverview> => {
    const db = context.supabase as unknown as Db;
    const { data: result, error } = await db.rpc("get_promo_overview", {
      _organization_id: data.organizationId,
    });
    if (error) fail(error, "We couldn't load your bonus credit.");
    const o = (result ?? {}) as Row;
    return {
      bonusBalance: num(o["bonus_balance"]),
      nextExpiry: strOrNull(o["next_expiry"]),
      offer: mapOffer(o["offer"] as Row | null),
      credits: ((o["credits"] as Row[] | undefined) ?? []).map(mapCredit),
    };
  });

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
export type AdminPromotion = {
  id: string;
  name: string;
  percent: number;
  minTopup: number;
  maxBonus: number | null;
  expiryDays: number;
  newCustomersOnly: boolean;
  budgetAmount: number | null;
  issuedAmount: number;
  redemptions: number;
  spentAmount: number;
  expiredAmount: number;
  cashAfter: number;
  startsAt: string | null;
  endsAt: string | null;
  status: PromotionStatus;
  createdAt: string;
};

export type AdminPromoCredit = PromoCreditView & {
  organizationId: string;
  organizationName: string;
};

export type AdminPromotionsOverview = {
  promotions: AdminPromotion[];
  totals: { outstanding: number; spent: number; issued: number; expired: number };
  credits: AdminPromoCredit[];
  advertisers: { id: string; name: string; cash: number; bonus: number }[];
};

export const adminFetchPromotions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminPromotionsOverview> => {
    const db = context.supabase as unknown as Db;
    const { data, error } = await db.rpc("admin_promotions_overview");
    if (error) fail(error, "We couldn't load promotions.");
    const o = (data ?? {}) as Row;
    const totals = (o["totals"] ?? {}) as Row;
    return {
      promotions: ((o["promotions"] as Row[] | undefined) ?? []).map((p) => ({
        id: String(p["id"]),
        name: String(p["name"] ?? ""),
        percent: num(p["percent"]),
        minTopup: num(p["min_topup"]),
        maxBonus: numOrNull(p["max_bonus"]),
        expiryDays: num(p["expiry_days"]),
        newCustomersOnly: Boolean(p["new_customers_only"]),
        budgetAmount: numOrNull(p["budget_amount"]),
        issuedAmount: num(p["issued_amount"]),
        redemptions: num(p["redemptions"]),
        spentAmount: num(p["spent_amount"]),
        expiredAmount: num(p["expired_amount"]),
        cashAfter: num(p["cash_after"]),
        startsAt: strOrNull(p["starts_at"]),
        endsAt: strOrNull(p["ends_at"]),
        status: p["status"] as PromotionStatus,
        createdAt: String(p["created_at"]),
      })),
      totals: {
        outstanding: num(totals["outstanding"]),
        spent: num(totals["spent"]),
        issued: num(totals["issued"]),
        expired: num(totals["expired"]),
      },
      credits: ((o["credits"] as Row[] | undefined) ?? []).map((c) => ({
        ...mapCredit(c),
        organizationId: String(c["organization_id"]),
        organizationName: String(c["organization_name"] ?? "—"),
      })),
      advertisers: ((o["advertisers"] as Row[] | undefined) ?? []).map((a) => ({
        id: String(a["id"]),
        name: String(a["name"] ?? "—"),
        cash: num(a["cash"]),
        bonus: num(a["bonus"]),
      })),
    };
  });

const promotionInput = z
  .object({
    id: z.string().uuid().nullable(),
    name: z.string().trim().min(2).max(120),
    percent: z.number().gt(0).max(100),
    minTopup: z.number().min(0).max(10_000_000),
    maxBonus: z.number().gt(0).max(10_000_000).nullable(),
    expiryDays: z.number().int().min(1).max(365),
    budgetAmount: z.number().gt(0).max(100_000_000).nullable(),
    newCustomersOnly: z.boolean(),
    startsAt: z.string().datetime({ offset: true }).nullable(),
    endsAt: z.string().datetime({ offset: true }).nullable(),
  })
  .refine((v) => !v.startsAt || !v.endsAt || new Date(v.endsAt) > new Date(v.startsAt), {
    message: "The end date must be after the start date.",
  });
export type PromotionInput = z.infer<typeof promotionInput>;

export const adminSavePromotion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => promotionInput.parse(data))
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    const db = context.supabase as unknown as Db;
    const { data: id, error } = await db.rpc("admin_save_promotion", {
      _id: data.id,
      _name: data.name,
      _percent: data.percent,
      _min_topup: data.minTopup,
      _max_bonus: data.maxBonus,
      _expiry_days: data.expiryDays,
      _budget_amount: data.budgetAmount,
      _new_customers_only: data.newCustomersOnly,
      _starts_at: data.startsAt,
      _ends_at: data.endsAt,
    });
    if (error) fail(error, "We couldn't save the offer.");
    return { id: String(id) };
  });

export const adminSetPromotionStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z.object({ id: z.string().uuid(), status: z.enum(["active", "paused", "ended"]) }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const db = context.supabase as unknown as Db;
    const { error } = await db.rpc("admin_set_promotion_status", {
      _id: data.id,
      _status: data.status,
    });
    if (error) fail(error, "We couldn't change the offer.");
    return { ok: true };
  });

export const adminGrantPromoCredit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        organizationId: z.string().uuid(),
        amount: z.number().gt(0).max(100_000),
        expiryDays: z.number().int().min(1).max(365),
        note: z.string().trim().min(3).max(200),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    const db = context.supabase as unknown as Db;
    const { data: id, error } = await db.rpc("admin_grant_promo_credit", {
      _organization_id: data.organizationId,
      _amount: data.amount,
      _expiry_days: data.expiryDays,
      _note: data.note,
    });
    if (error) fail(error, "We couldn't add the bonus credit.");
    return { id: String(id) };
  });

export const adminRevokePromoCredit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({ creditId: z.string().uuid(), reason: z.string().trim().min(3).max(200) })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ removed: number }> => {
    const db = context.supabase as unknown as Db;
    const { data: taken, error } = await db.rpc("admin_revoke_promo_credit", {
      _credit_id: data.creditId,
      _reason: data.reason,
    });
    if (error) fail(error, "We couldn't remove that credit.");
    return { removed: Number(taken ?? 0) };
  });
