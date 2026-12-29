import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { HOUSE_AD_SIZES } from "@/lib/house-ads-domain";

// house_ads columns are newer than the generated database types, so use a small
// structural type for the query builder instead of the generated one.
type QueryResult = { data: unknown; error: unknown };
interface Query extends PromiseLike<QueryResult> {
  select(cols: string): Query;
  eq(col: string, value: unknown): Query;
  in(col: string, values: unknown[]): Query;
  order(col: string, opts: { ascending: boolean }): Query;
  limit(n: number): Query;
  single(): PromiseLike<{ data: Record<string, unknown> | null; error: unknown }>;
}
type Db = {
  from: (table: string) => {
    select: (cols: string) => Query;
    insert: (row: Record<string, unknown>) => Query;
    update: (patch: Record<string, unknown>) => Query;
    delete: () => Query;
  };
};

async function adminDb(userId: string): Promise<Db> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as Db;
  const { data: roles, error } = await db
    .from("platform_roles")
    .select("role")
    .eq("user_id", userId)
    .in("role", ["admin", "super_admin"])
    .limit(1);
  if (error || !Array.isArray(roles) || roles.length === 0) {
    throw new Error("Forbidden: administrator access is required.");
  }
  return db;
}

export type HouseAdView = {
  id: string;
  name: string;
  creativeUrl: string;
  clickUrl: string;
  width: number | null;
  height: number | null;
  altText: string;
  weight: number;
  active: boolean;
  createdAt: string;
};

const httpsUrl = z
  .string()
  .trim()
  .url()
  .max(2000)
  .refine((u) => u.startsWith("https://"), "Use an https:// link.");

const houseAdInput = z.object({
  name: z.string().trim().min(2).max(120),
  size: z.enum(HOUSE_AD_SIZES),
  creativeUrl: httpsUrl,
  clickUrl: httpsUrl,
  altText: z.string().trim().max(200).default(""),
  weight: z.number().int().min(1).max(100).default(1),
});
export type HouseAdInput = z.input<typeof houseAdInput>;

function mapRow(r: Record<string, unknown>): HouseAdView {
  return {
    id: String(r["id"]),
    name: String(r["name"] ?? "Untitled house ad"),
    creativeUrl: String(r["creative_url"] ?? ""),
    clickUrl: String(r["click_url"] ?? ""),
    width: r["width"] == null ? null : Number(r["width"]),
    height: r["height"] == null ? null : Number(r["height"]),
    altText: String(r["alt_text"] ?? ""),
    weight: r["weight"] == null ? 1 : Number(r["weight"]),
    active: Boolean(r["active"]),
    createdAt: String(r["created_at"]),
  };
}

export const adminListHouseAds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<HouseAdView[]> => {
    const db = await adminDb(context.userId);
    const { data, error } = await db
      .from("house_ads")
      .select(
        "id, name, creative_url, click_url, width, height, alt_text, weight, active, created_at",
      )
      .order("created_at", { ascending: false });
    if (error) throw new Error("We couldn't load house ads.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapRow);
  });

export const adminCreateHouseAd = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => houseAdInput.parse(data))
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    const db = await adminDb(context.userId);
    const [width, height] = data.size.split("x").map(Number);
    const { data: row, error } = await db
      .from("house_ads")
      .insert({
        name: data.name,
        creative_url: data.creativeUrl,
        click_url: data.clickUrl,
        width,
        height,
        alt_text: data.altText || data.name,
        weight: data.weight,
        active: true,
      })
      .select("id")
      .single();
    if (error || !row) throw new Error("We couldn't create the house ad.");
    return { id: String(row["id"]) };
  });

export const adminUpdateHouseAd = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        active: z.boolean().optional(),
        weight: z.number().int().min(0).max(100).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const db = await adminDb(context.userId);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (data.active !== undefined) patch["active"] = data.active;
    if (data.weight !== undefined) patch["weight"] = data.weight;
    const { error } = await db.from("house_ads").update(patch).eq("id", data.id);
    if (error) throw new Error("We couldn't update the house ad.");
    return { ok: true };
  });

export const adminDeleteHouseAd = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const db = await adminDb(context.userId);
    const { error } = await db.from("house_ads").delete().eq("id", data.id);
    if (error) throw new Error("We couldn't delete the house ad.");
    return { ok: true };
  });
