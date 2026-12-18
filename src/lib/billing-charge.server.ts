/**
 * Serving-path billing. Server-only, deliberately tiny.
 *
 * One RPC per billable event. The database function does the whole charge in a
 * single transaction with the wallet row locked, so duplicate beacons, spent
 * budgets, paused campaigns and empty wallets are all rejected there rather
 * than being guessed at here.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { redis } from "@/lib/redis.server";

import type { Database } from "@/integrations/supabase/types";
import {
  amount,
  type BillingEventType,
  type ChargeReason,
  type ChargeResult,
} from "@/lib/billing-domain";

export type ChargeInput = {
  eventType: BillingEventType;
  requestId: string;
  campaignId: string;
  adId: string;
  publisherId: string;
  websiteId: string;
  adZoneId: string;
};

export async function chargeAdEvent(input: ChargeInput): Promise<ChargeResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const client = supabaseAdmin as unknown as SupabaseClient<Database>;

  const { data, error } = await client.rpc("charge_campaign_event", {
    _event_type: input.eventType,
    _request_id: input.requestId,
    _campaign_id: input.campaignId,
    _ad_id: input.adId,
    _publisher_id: input.publisherId,
    _website_id: input.websiteId,
    _ad_zone_id: input.adZoneId,
  });

  if (error) {
    console.error("charge_campaign_event failed", error.message);
    return { ok: false, reason: "error", amount: 0, publisherAmount: 0, platformAmount: 0 };
  }

  const result = (data ?? {}) as {
    ok?: boolean;
    reason?: string;
    amount?: number | string;
    publisher_amount?: number | string;
    platform_amount?: number | string;
  };

  const chargeResult: ChargeResult = {
    ok: result.ok === true,
    reason: (result.reason ?? "error") as ChargeReason,
    amount: amount(result.amount),
    publisherAmount: amount(result.publisher_amount),
    platformAmount: amount(result.platform_amount),
  };

  if (!chargeResult.ok && (chargeResult.reason === "insufficient_funds" || chargeResult.reason === "budget_exhausted")) {
    await client
      .from("campaigns")
      .update({ status: "paused", pause_reason: chargeResult.reason })
      .eq("id", input.campaignId)
      // Approved-but-not-yet-"active" campaigns serve too (see loadCandidates),
      // so they must be paused as well or they keep winning unbillable auctions.
      .in("status", ["active", "approved"]);
  }

  return chargeResult;
}

/**
 * Organizations whose wallet can still fund a charge. Used to drop unfundable
 * campaigns before selection so we don't serve an impression we can't bill.
 */
const FUNDED_ORG_CACHE_TTL_MS = 2_000;
const FUNDED_REDIS_TTL_SECONDS = 5;
const FUNDED_ORG_CACHE_MAX_ENTRIES = 2_000;
const FUNDED_ORG_CACHE = new Map<string, { funded: boolean; expiresAt: number }>();

function pruneFundedOrgCache(now: number) {
  for (const [organizationId, entry] of FUNDED_ORG_CACHE) {
    if (entry.expiresAt <= now) FUNDED_ORG_CACHE.delete(organizationId);
  }
  while (FUNDED_ORG_CACHE.size > FUNDED_ORG_CACHE_MAX_ENTRIES) {
    const oldest = FUNDED_ORG_CACHE.keys().next().value;
    if (oldest === undefined) break;
    FUNDED_ORG_CACHE.delete(oldest);
  }
}

/**
 * Organizations whose wallet can still fund a charge. Used to drop unfundable
 * campaigns before selection so we don't serve an impression we can't bill.
 *
 * The result is cached for only 2 seconds. This removes a repeated wallet query
 * from the hot path while keeping payment/refund changes visible quickly.
 * The billing RPC remains authoritative and can still reject a stale result.
 */
export async function fundedOrganizationIds(organizationIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(organizationIds.filter(Boolean))];
  if (ids.length === 0) return new Set();

  const now = Date.now();
  pruneFundedOrgCache(now);

  const funded = new Set<string>();
  const missing: string[] = [];

  for (const organizationId of ids) {
    const cached = FUNDED_ORG_CACHE.get(organizationId);
    if (cached && cached.expiresAt > now) {
      if (cached.funded) funded.add(organizationId);
    } else {
      missing.push(organizationId);
    }
  }

  // Shared tier: Redis flags per organization, so isolates don't each re-query
  // wallets every 2s. Short TTL: a top-up is visible within seconds and the
  // billing RPC stays authoritative against a stale "funded".
  const stillMissing: string[] = [];
  const sharedKeys = missing.map((id) => `serve:funded:v1:${id}`);
  let shared: unknown[] | null = null;
  if (redis && missing.length > 0) {
    try {
      shared = (await redis.mget<unknown[]>(...sharedKeys)) as unknown[];
    } catch (error) {
      console.warn("[billing] funded cache read failed", error instanceof Error ? error.message : error);
    }
  }
  missing.forEach((organizationId, i) => {
    const flag = shared?.[i];
    if (flag === 1 || flag === "1" || flag === 0 || flag === "0") {
      const isFunded = flag === 1 || flag === "1";
      FUNDED_ORG_CACHE.set(organizationId, { funded: isFunded, expiresAt: now + FUNDED_ORG_CACHE_TTL_MS });
      if (isFunded) funded.add(organizationId);
    } else {
      stillMissing.push(organizationId);
    }
  });
  missing.length = 0;
  missing.push(...stillMissing);

  if (missing.length === 0) return funded;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const client = supabaseAdmin as unknown as SupabaseClient<Database>;

  const { data, error } = await client
    .from("wallets")
    .select("organization_id")
    .in("organization_id", missing)
    .eq("currency", "KES")
    // Bonus credit funds ads too (promo_balance_amount is newer than the generated types).
    .or("balance_amount.gt.0,promo_balance_amount.gt.0");

  if (error) {
    // A wallet-read failure must never turn into an eligible advertiser.
    // Failing open here can select an unfundable campaign and produce an
    // impression that the billing RPC later rejects. That creates silent
    // delivery gaps and misleading campaign metrics. Fail closed instead;
    // serveAd() will use the normal house-ad/error fallback.
    console.error("[billing] funded-wallet lookup failed", error.message);
    throw new Error("funded_wallet_lookup_failed");
  }

  const fundedIds = new Set((data ?? []).map((row) => row.organization_id));
  const expiresAt = now + FUNDED_ORG_CACHE_TTL_MS;
  for (const organizationId of missing) {
    const isFunded = fundedIds.has(organizationId);
    FUNDED_ORG_CACHE.set(organizationId, { funded: isFunded, expiresAt });
    if (isFunded) funded.add(organizationId);
    if (redis) {
      try {
        await redis.setex(`serve:funded:v1:${organizationId}`, FUNDED_REDIS_TTL_SECONDS, isFunded ? "1" : "0");
      } catch {
        // cache write is best effort
      }
    }
  }

  return funded;
}
