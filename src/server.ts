import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { captureRuntimeEnv } from "./lib/runtime-env.server";
import { captureRuntimeBindings } from "./lib/runtime-bindings.server";
import {
  ACTIVE_SUPABASE_URL,
  ACTIVE_SUPABASE_PUBLISHABLE_KEY,
  ACTIVE_SUPABASE_PROJECT_ID,
} from "./lib/supabase-target";

// Point every server-side Supabase client at the external project, overriding
// the managed env vars injected for the built-in project. Cloudflare injects env
// per request, so this also runs on every fetch (see applyExternalSupabaseEnv).
function applyExternalSupabaseEnv() {
  try {
    process.env["SUPABASE_URL"] = ACTIVE_SUPABASE_URL;
    process.env["SUPABASE_PUBLISHABLE_KEY"] = ACTIVE_SUPABASE_PUBLISHABLE_KEY;
    process.env["SUPABASE_ANON_KEY"] = ACTIVE_SUPABASE_PUBLISHABLE_KEY;
    process.env["SUPABASE_PROJECT_ID"] = ACTIVE_SUPABASE_PROJECT_ID;
    // Privileged key for the external project (managed SUPABASE_* secrets cannot
    // be overwritten, so it is supplied under one of these names).
    const externalServiceKey =
      process.env["EXTERNAL_SUPABASE_SERVICE_ROLE_KEY"] || process.env["SERVICE_ROLE_KEY"];
    if (externalServiceKey) {
      process.env["SUPABASE_SERVICE_ROLE_KEY"] = externalServiceKey;
    }
  } catch {
    // process.env may be read-only in some runtimes; client env still applies.
  }
}

applyExternalSupabaseEnv();



type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      // Cloudflare passes secrets on `env`, not process.env — cache them and
      // mirror into process.env where the runtime allows writes.
      captureRuntimeEnv(env);
      captureRuntimeBindings(env);
      if (env && typeof env === "object") {
        for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
          try {
            if (typeof value === "string" && !process.env[key]) process.env[key] = value;
          } catch {
            // process.env may be read-only; the runtime-env cache still has it.
          }
        }
      }
      applyExternalSupabaseEnv();
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);

    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },

  async scheduled(controller: ScheduledController, env: unknown, ctx: unknown) {
    try {
      captureRuntimeEnv(env);
      captureRuntimeBindings(env);
      if (env && typeof env === "object") {
        for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
          try {
            if (typeof value === "string" && !process.env[key]) process.env[key] = value;
          } catch {
            // process.env may be read-only
          }
        }
      }
      applyExternalSupabaseEnv();

      const { flushImpressionBatch, getStreamBacklog } = await import("@/lib/impression-buffer.server");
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
        if (emailResult.claimed > 0)
          console.info("[email] scheduled delivery complete", emailResult);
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
          supabaseAdmin as unknown as { rpc: (name: string) => Promise<{ data: unknown; error: unknown }> }
        ).rpc("process_referrals");
        if (error) throw error;
        console.info("[referrals] scheduled processing complete", data);
      }
    } catch (error) {
      console.error("[referrals] scheduled processing failed", error);
    }
  },
};
