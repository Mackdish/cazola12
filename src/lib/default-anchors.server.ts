/**
 * Default anchor ads: every approved website gets a mobile anchor (320x50) and a
 * desktop anchor (728x90), even if the publisher never created an ad zone.
 *
 * Called from /api/public/placements, so a site is provisioned the first time a
 * page with the TradeMall loader is viewed (including sites approved later).
 * A publisher who switches an anchor off keeps a placement row with
 * enabled=false; that row is respected and never re-enabled here.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { missingDefaultAnchors, DEFAULT_ANCHORS } from "@/lib/default-anchors-domain";

export type AnchorWebsite = {
  id: string;
  organization_id: string;
  publisher_id: string;
};

type PlacementRow = { placement_key: string };

// Columns and RPCs used here are newer than (or absent from) the generated types.
type LooseDb = {
  from: (table: string) => {
    insert: (row: Record<string, unknown>) => {
      select: (cols: string) => {
        single: () => PromiseLike<{ data: Record<string, unknown> | null; error: unknown }>;
      };
    };
    upsert: (
      row: Record<string, unknown>,
      opts: { onConflict: string; ignoreDuplicates: boolean },
    ) => { select: (cols: string) => PromiseLike<{ data: unknown[] | null; error: unknown }> };
    delete: () => { eq: (col: string, v: string) => PromiseLike<{ error: unknown }> };
  };
  rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * Creates any missing default anchor placements for `website`.
 * Returns the placements it created, as `{ key, zone }` for the SDK.
 * Never throws: a failure here must not stop the site's other ads.
 */
export async function ensureDefaultAnchors(
  website: AnchorWebsite,
  existing: PlacementRow[],
): Promise<Array<{ key: string; zone: string }>> {
  const missing = missingDefaultAnchors(existing.map((row) => row.placement_key));
  if (missing.length === 0) return [];

  const db = supabaseAdmin as unknown as LooseDb;
  const created: Array<{ key: string; zone: string }> = [];

  for (const key of missing) {
    const def = DEFAULT_ANCHORS[key];
    try {
      const { data: zoneKey, error: keyError } = await db.rpc("generate_zone_key");
      if (keyError || typeof zoneKey !== "string") throw keyError ?? new Error("no zone key");

      const { data: zone, error: zoneError } = await db
        .from("ad_zones")
        .insert({
          website_id: website.id,
          publisher_id: website.publisher_id,
          organization_id: website.organization_id,
          name: def.label,
          zone_key: zoneKey,
          format: def.format,
          width: def.width,
          height: def.height,
          responsive: false,
          status: "active",
        })
        .select("id, zone_key")
        .single();
      if (zoneError || !zone) throw zoneError ?? new Error("zone insert failed");

      // A concurrent request may have created the placement first; then keep
      // theirs and drop the zone we just made.
      const { data: inserted, error: placementError } = await db
        .from("website_placements")
        .upsert(
          {
            website_id: website.id,
            organization_id: website.organization_id,
            zone_id: zone["id"],
            placement_key: key,
            label: def.label,
            enabled: true,
          },
          { onConflict: "website_id,placement_key", ignoreDuplicates: true },
        )
        .select("id");
      if (placementError || !inserted?.length) {
        await db.from("ad_zones").delete().eq("id", String(zone["id"]));
        if (placementError) throw placementError;
        continue;
      }
      created.push({ key, zone: String(zone["zone_key"]) });
      console.info("[placements] default_anchor_created", { websiteId: website.id, key });
    } catch (error) {
      console.error("[placements] default_anchor_failed", {
        websiteId: website.id,
        key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return created;
}
