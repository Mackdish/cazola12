/**
 * Background jobs that run once a minute: impression flush, email delivery,
 * billing retry and reconciliation, fraud blocklist sync and data retention,
 * promotions expiry, referrals, and the synthetic serve check.
 *
 * Shared by both runtimes so they can never drift apart:
 * - Cloudflare Workers: the `scheduled()` cron handler in src/server.ts.
 * - Node (the VPS): a systemd timer POSTs /api/worker/tick every minute.
 *
 * Every job is idempotent and guarded by its own try/catch, so one failure
 * never stops the others. Jobs that run less often key off the clock.
 */
export async function runScheduledTasks(): Promise<void> {
  try {
    const { flushImpressionBatch, getStreamBacklog } =
      await import("@/lib/impression-buffer.server");
    const backlog = await getStreamBacklog();
    console.info("[impression-buffer] scheduled flush start", { backlog });

    const result = await flushImpressionBatch();
    console.info("[impression-buffer] scheduled flush complete", result);
  } catch (error) {
    console.error("[impression-buffer] scheduled flush failed", error);
  }

  // Email delivery: drain scheduled lifecycle messages and campaign broadcasts every minute.
  // (Immediate emails are also sent by the request that queues them; this is the retry path.)
  try {
    const { isEmailDeliveryConfigured, processEmailQueue } =
      await import("@/lib/email-delivery.server");
    if (isEmailDeliveryConfigured()) {
      const emailResult = await processEmailQueue(25);
      if (emailResult.claimed > 0) console.info("[email] scheduled delivery complete", emailResult);
    } else if (new Date().getUTCMinutes() === 0) {
      // Used to be skipped silently, which hid the problem completely.
      console.warn(
        "[email] RESEND_API_KEY is not set on this Worker; queued emails are not being sent.",
      );
    }
  } catch (error) {
    console.error("[email] scheduled delivery failed", error);
  }

  try {
    const now = new Date();
    if (now.getUTCHours() === 3) {
      const { purgeExpiredIpAddresses } = await import("@/lib/fraud-retention.server");
      const purgeResult = await purgeExpiredIpAddresses();
      console.info("[fraud-retention] scheduled purge complete", purgeResult);
    }
  } catch (error) {
    console.error("[fraud-retention] scheduled purge failed", error);
  }

  // Money safety net: bill events that were recorded but never charged.
  try {
    const { retryUnbilledEvents } = await import("@/lib/billing-retry.server");
    await retryUnbilledEvents(50);
  } catch (error) {
    console.error("[billing-retry] scheduled retry failed", error);
  }

  // Hourly: do the billing ledgers agree?
  try {
    const now = new Date();
    if (now.getUTCMinutes() === 0) {
      const { reconcileBilling } = await import("@/lib/billing-retry.server");
      await reconcileBilling(3);
    }
  } catch (error) {
    console.error("[billing-reconcile] scheduled run failed", error);
  }

  // Every 5 minutes: can the platform actually serve an ad right now?
  try {
    if (new Date().getUTCMinutes() % 5 === 0) {
      const { runSyntheticServeCheck } = await import("@/lib/serve-health.server");
      await runSyntheticServeCheck();
    }
  } catch (error) {
    console.error("[synthetic] scheduled check failed", error);
  }

  try {
    const { syncBlockedIpsToRedis } = await import("@/lib/fraud-center.server");
    const syncResult = await syncBlockedIpsToRedis();
    console.info("[blocklist] scheduled sync complete", syncResult);
  } catch (error) {
    console.error("[blocklist] scheduled sync failed", error);
  }

  try {
    // Promotions: remove bonus credit that has passed its expiry date. Safe to repeat.
    if (new Date().getUTCMinutes() % 5 === 0) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data, error } = await (
        supabaseAdmin as unknown as {
          rpc: (name: string) => Promise<{ data: unknown; error: unknown }>;
        }
      ).rpc("expire_promo_credits");
      if (error) throw error;
      console.info("[promotions] expiry run complete", data);
    }
  } catch (error) {
    console.error("[promotions] expiry run failed", error);
  }

  try {
    // Referral program: accrue commissions, recognise milestones, release matured rewards and
    // credit advertiser wallets. Incremental and safe to repeat, so every 5 minutes is plenty.
    if (new Date().getUTCMinutes() % 5 === 0) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data, error } = await (
        supabaseAdmin as unknown as {
          rpc: (name: string) => Promise<{ data: unknown; error: unknown }>;
        }
      ).rpc("process_referrals");
      if (error) throw error;
      console.info("[referrals] scheduled processing complete", data);
    }
  } catch (error) {
    console.error("[referrals] scheduled processing failed", error);
  }
}
