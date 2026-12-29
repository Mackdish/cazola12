/**
 * GET /api/public/click?t=<token>
 *
 * Controlled redirect. The destination is looked up from the ad row named by
 * the signed token and must still be approved, active and http(s) — there is
 * no way to pass an arbitrary URL through this endpoint.
 */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  checkRateLimit,
  getRateLimitConfig,
  extractGeoAndBotScore,
  RateLimitUnavailableError,
} from "@/lib/rate-limit.server";

const HEADERS = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
} as const;

export const Route = createFileRoute("/api/public/click")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const { verifyServedToken, isHouseToken, verifyHouseToken } =
          await import("@/lib/ad-token.server");
        const rawToken = url.searchParams.get("t");

        // House ads: count the click for the publisher's dashboard (never
        // billed), then send the visitor to the house ad's own page.
        if (isHouseToken(rawToken)) {
          const house = verifyHouseToken(rawToken);
          const { houseAdDestination, recordHouseAdEvent } =
            await import("@/lib/ad-serving.server");
          if (house) {
            const geo = extractGeoAndBotScore(request);
            let limited = false;
            try {
              await checkRateLimit(
                supabaseAdmin as unknown as Parameters<typeof checkRateLimit>[0],
                getRateLimitConfig("click"),
                geo.ipAddress,
              );
            } catch (error) {
              limited = !(error instanceof RateLimitUnavailableError);
            }
            // A rate-limited click still reaches the page; it just isn't counted.
            if (!limited) {
              await recordHouseAdEvent(house, "click", {
                isLikelyBot: geo.isLikelyBot,
                country: geo.country,
              });
            }
          }
          const destination = house
            ? await houseAdDestination(house.houseAdId)
            : "https://trademall.co.ke";
          return new Response(null, {
            status: 302,
            headers: { ...HEADERS, Location: destination, "Referrer-Policy": "no-referrer" },
          });
        }

        const payload = verifyServedToken(rawToken);
        if (!payload) {
          return new Response("Invalid click", { status: 400, headers: HEADERS });
        }

        const geo = extractGeoAndBotScore(request);
        const ipAddress = geo.ipAddress;
        const rateLimitConfig = getRateLimitConfig("click");

        try {
          await checkRateLimit(
            supabaseAdmin as unknown as Parameters<typeof checkRateLimit>[0],
            rateLimitConfig,
            ipAddress,
          );
        } catch (error) {
          // A broken limiter must not strand a visitor on a dead link.
          if (!(error instanceof RateLimitUnavailableError)) {
            return new Response("Too many clicks. Please wait.", { status: 429, headers: HEADERS });
          }
        }

        const { recordClick } = await import("@/lib/ad-serving.server");

        const { isIpBlocked } = await import("@/lib/blocked-ip.server");
        {
          if (await isIpBlocked(geo.ipAddress)) {
            console.warn("[ad] blocklist_event_hit", { ip: geo.ipAddress, event: "click" });
            const { recordBlockedIpHit } = await import("@/lib/fraud-center.server");
            const zoneId = (payload as any).zoneId;
            void recordBlockedIpHit(geo.ipAddress, zoneId, "click");
            return new Response("This IP is blocked.", { status: 403, headers: HEADERS });
          }
        }

        const result = await recordClick(
          payload,
          geo.ipAddress,
          request.headers.get("user-agent") ?? undefined,
          geo.botScore,
          geo.isLikelyBot,
          geo.country,
          geo.region,
        );
        if (!result) {
          return new Response("This advertisement is no longer available.", {
            status: 410,
            headers: HEADERS,
          });
        }

        return new Response(null, {
          status: 302,
          headers: { ...HEADERS, Location: result.destination, "Referrer-Policy": "no-referrer" },
        });
      },
    },
  },
});
