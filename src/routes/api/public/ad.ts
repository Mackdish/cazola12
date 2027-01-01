/**
 * GET /api/public/ad?zone=<zone_key>
 *
 * The whole ad request path. Public by design (any publisher page calls it),
 * so it returns only render-critical fields and never touches campaign,
 * bid, budget or advertiser data.
 */
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { normalizeCountry } from "@/lib/ad-serving-domain";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { resolveAdServerOrigin } from "@/lib/publisher-service.server";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
} as const;

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  ...CORS,
} as const;

const zoneKeySchema = z
  .string()
  .trim()
  .min(4)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);
const geoSchema = z.string().trim().min(1).max(80).optional();

export const Route = createFileRoute("/api/public/ad")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),

      GET: async ({ request }) => {
        const url = new URL(request.url);
        const parsedZone = zoneKeySchema.safeParse(url.searchParams.get("zone") ?? "");
        if (!parsedZone.success) {
          return new Response(JSON.stringify({ ok: false, reason: "invalid_zone" }), {
            status: 400,
            headers: JSON_HEADERS,
          });
        }

        // Publisher embeds are cross-origin browser requests. Requiring Origin
        // prevents requests that omit the publisher context from silently
        // bypassing the registered-domain comparison in serveAdInner().
        if (!request.headers.get("origin")) {
          return new Response(JSON.stringify({ ok: false, reason: "publisher_origin_required" }), {
            status: 403,
            headers: JSON_HEADERS,
          });
        }

        const {
          checkRateLimit,
          getRateLimitConfig,
          extractIpAddress,
          RateLimitUnavailableError,
        } = await import("@/lib/rate-limit.server");
        const ipAddress = extractIpAddress(request);
        const rateLimitConfig = getRateLimitConfig("ad_request");

        try {
          await checkRateLimit(
            supabaseAdmin as unknown as Parameters<typeof checkRateLimit>[0],
            rateLimitConfig,
            ipAddress,
          );
        } catch (error) {
          // A broken limiter (missing RPC, database error) must not switch off
          // all ad delivery: the SDK treats a 429 as "no ad" and hides the
          // slot. Only a genuine over-limit result is rejected; an unavailable
          // limiter fails open here (fraud checks still run at billing time).
          if (error instanceof RateLimitUnavailableError) {
            console.warn("[ad] rate_limit_unavailable_failing_open", { ip: ipAddress });
          } else {
            return new Response(JSON.stringify({ ok: false, reason: "rate_limited" }), {
              status: 429,
              headers: { ...JSON_HEADERS, "Retry-After": "60" },
            });
          }
        }

        const { serveAd } = await import("@/lib/ad-serving.server");

        // Prefer Cloudflare's trusted request.cf geolocation metadata, with
        // visitor-location headers as a fallback for deployments where the
        // Managed Transform is enabled. Never accept geo values from query
        // parameters or publisher JavaScript.
        const cf = (request as Request & {
          cf?: {
            country?: string | null;
            region?: string | null;
            regionCode?: string | null;
            city?: string | null;
          };
        }).cf;

        const country = normalizeCountry(
          request.headers.get("cf-ipcountry") ?? cf?.country ?? null,
        );
        const county =
          geoSchema.safeParse(
            request.headers.get("cf-region") ??
              request.headers.get("cf-region-code") ??
              cf?.region ??
              cf?.regionCode ??
              undefined,
          ).data ?? null;
        const city =
          geoSchema.safeParse(
            request.headers.get("cf-ipcity") ?? cf?.city ?? undefined,
          ).data ?? null;

        const requestId = crypto.randomUUID();
        const result = await serveAd({
          zoneKey: parsedZone.data,
          userAgent: request.headers.get("user-agent"),
          country,
          county,
          city,
          requestId,
          ipAddress,
          origin: request.headers.get("origin"),
        });

        if (!result.ok) {
          return new Response(JSON.stringify({ ok: false, reason: result.reason }), {
            status: 200,
            headers: JSON_HEADERS,
          });
        }

        // Tracking URLs must use the canonical TradeMall ad origin, not the host
        // used to reach this route (which may be a custom domain or alias).
        const origin = resolveAdServerOrigin(url.href);
        const isHouseAd = result.fillType === "house_ad";
        const { deliverableCreativeUrl } = await import("@/lib/creative-url");
        const { houseAdFallback } = await import("@/lib/ad-serving.server");
        const fallbackAd = isHouseAd
          ? null
          : await houseAdFallback(result.ad.display?.width, result.ad.display?.height).catch(
              () => null,
            );
        // The fallback is a house ad too: give it its own token so, if it's
        // shown, its impression and click are recorded for the publisher.
        const { verifyServedToken, issueHouseToken } = await import("@/lib/ad-token.server");
        const served = fallbackAd ? verifyServedToken(result.token) : null;
        let fallbackToken: string | undefined;
        if (fallbackAd && served) {
          try {
            fallbackToken = issueHouseToken({
              rid: `${served.rid}:fallback`,
              houseAdId: fallbackAd.houseAdId,
              publisherId: served.publisherId,
              websiteId: served.websiteId,
              zoneId: served.zoneId,
              device: served.device,
              country: served.country,
            });
          } catch {
            fallbackToken = undefined;
          }
        }
        const fallback = fallbackAd
          ? {
              imageUrl: fallbackAd.imageUrl,
              alt: fallbackAd.alt,
              clickUrl: fallbackToken
                ? `${origin}/api/public/click?t=${encodeURIComponent(fallbackToken)}`
                : fallbackAd.clickUrl,
              ...(fallbackToken ? { token: fallbackToken } : {}),
            }
          : null;
        const body = {
          ok: true as const,
          requestId: result.requestId,
          ...(result.fillType ? { fillType: result.fillType } : {}),
          ad: {
            ...result.ad,
            // Paid creatives load from TradeMall itself, not the rate-limited r2.dev address.
            imageUrl: deliverableCreativeUrl(result.ad.imageUrl, origin),
            ...(result.ad.native
              ? {
                  native: {
                    ...result.ad.native,
                    logoUrl: result.ad.native.logoUrl
                      ? deliverableCreativeUrl(result.ad.native.logoUrl, origin)
                      : null,
                  },
                }
              : {}),
            // Paid ads and tracked house ads click through TradeMall so the click
            // is counted; an untracked house ad links straight to its page.
            clickUrl:
              isHouseAd && !result.token
                ? result.ad.clickUrl
                : `${origin}/api/public/click?t=${encodeURIComponent(result.token ?? "")}`,
          },
          ...(isHouseAd
            ? result.token
              ? { impressionUrl: `${origin}/api/public/impression`, token: result.token }
              : {}
            : {
                impressionUrl: `${origin}/api/public/impression`,
                token: result.token,
                ...(fallback ? { fallback } : {}),
              }),
        };

        return new Response(JSON.stringify(body), { status: 200, headers: JSON_HEADERS });
      },
    },
  },
});
