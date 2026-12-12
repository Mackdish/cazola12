/**
 * POST /api/public/ad-report
 *
 * Public endpoint for submitting ad reports from publisher websites.
 */
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
} as const;

const JSON_HEADERS = {
  "Content-Type": "application/json",
  ...CORS,
} as const;

// Reports from the publisher SDK identify the ad by its signed serving token.
// The browser never sees ad, campaign or advertiser ids, so the ids are read
// back out of the verified token rather than trusted from the request body.
// (The previous schema required UUIDs the SDK never had, so every report
// from a publisher page failed validation with a 400.)
const reportSchema = z.object({
  token: z.string().min(1).max(2048),
  reason: z.enum(["inappropriate", "misleading", "malicious", "repetitive", "other"]),
  description: z.string().max(1000).optional(),
});

export const Route = createFileRoute("/api/public/ad-report")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),

      POST: async ({ request }) => {
        let input: z.infer<typeof reportSchema>;
        try {
          input = reportSchema.parse(await request.json());
        } catch {
          return Response.json(
            { success: false, error: "Invalid request" },
            { status: 400, headers: JSON_HEADERS },
          );
        }

        const { verifyServedToken } = await import("@/lib/ad-token.server");
        const payload = verifyServedToken(input.token);
        if (!payload) {
          return Response.json(
            { success: false, error: "Invalid ad" },
            { status: 401, headers: JSON_HEADERS },
          );
        }

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const {
            checkRateLimit,
            extractIpAddress,
            getRateLimitConfig,
            RateLimitUnavailableError,
          } = await import("@/lib/rate-limit.server");
          const ipAddress = extractIpAddress(request);
          try {
            await checkRateLimit(
              supabaseAdmin as unknown as Parameters<typeof checkRateLimit>[0],
              getRateLimitConfig("ad_report"),
              ipAddress,
            );
          } catch (error) {
            if (!(error instanceof RateLimitUnavailableError)) {
              return Response.json(
                { success: false, error: "rate_limited" },
                { status: 429, headers: JSON_HEADERS },
              );
            }
          }

          const { data: campaign } = await supabaseAdmin
            .from("campaigns")
            .select("organization_id")
            .eq("id", payload.campaignId)
            .maybeSingle();
          if (!campaign) {
            return Response.json(
              { success: false, error: "Invalid ad" },
              { status: 404, headers: JSON_HEADERS },
            );
          }

          const { createAdReport } = await import("@/lib/ad-reports.service.server");
          const report = await createAdReport(campaign.organization_id, {
            adId: payload.adId,
            campaignId: payload.campaignId,
            websiteId: payload.websiteId,
            adZoneId: payload.zoneId,
            reason: input.reason,
            description: input.description ?? "",
            reporterIp: ipAddress,
            userAgent: (request.headers.get("user-agent") ?? "").slice(0, 512),
          });
          return Response.json({ success: true, reportId: report.id }, { headers: JSON_HEADERS });
        } catch (error) {
          console.error("Ad report error:", error);
          return Response.json(
            { success: false, error: "Report failed" },
            { status: 500, headers: JSON_HEADERS },
          );
        }
      },
    },
  },
});
