/**
 * GET|POST /api/public/convert?a=<action key>&k=<tmclid>&v=<value>&oid=<order id>
 *
 * Called by the TradeMall conversion tag (/ct.js) on advertisers' sites.
 * Always answers the same way (a 1×1 GIF, or 204 for beacons), so the
 * endpoint reveals nothing about whether a conversion counted. Rate limited
 * per IP. See conversion-tracking.server.ts for the rules.
 */
import { createFileRoute } from "@tanstack/react-router";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  checkRateLimit,
  extractGeoAndBotScore,
  getRateLimitConfig,
  RateLimitUnavailableError,
} from "@/lib/rate-limit.server";

const PIXEL = Uint8Array.from(
  atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
  (c) => c.charCodeAt(0),
);
const HEADERS = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } as const;

async function handle(request: Request, asPixel: boolean): Promise<Response> {
  const reply = () =>
    asPixel
      ? new Response(PIXEL, { status: 200, headers: { ...HEADERS, "Content-Type": "image/gif" } })
      : new Response(null, { status: 204, headers: HEADERS });
  const params = new URL(request.url).searchParams;
  const geo = extractGeoAndBotScore(request);
  if (geo.isLikelyBot) return reply();
  try {
    await checkRateLimit(
      supabaseAdmin as unknown as Parameters<typeof checkRateLimit>[0],
      getRateLimitConfig("conversion"),
      geo.ipAddress,
    );
  } catch (error) {
    if (!(error instanceof RateLimitUnavailableError)) return reply();
  }
  try {
    const { recordConversionHit } = await import("@/lib/conversion-tracking.server");
    const outcome = await recordConversionHit({
      actionKey: params.get("a"),
      clickId: params.get("k"),
      value: params.get("v"),
      orderId: params.get("oid"),
    });
    if (outcome !== "recorded" && outcome !== "duplicate" && outcome !== "no_click") {
      console.info("[conversions] not counted", { outcome, action: params.get("a") });
    }
  } catch (error) {
    console.error("[conversions] hit failed", error);
  }
  return reply();
}

export const Route = createFileRoute("/api/public/convert")({
  server: {
    handlers: {
      GET: async ({ request }) => handle(request, true),
      POST: async ({ request }) => handle(request, false),
      OPTIONS: async () =>
        new Response(null, {
          status: 204,
          headers: {
            ...HEADERS,
            "Access-Control-Allow-Methods": "GET, POST",
            "Access-Control-Max-Age": "86400",
          },
        }),
    },
  },
});
