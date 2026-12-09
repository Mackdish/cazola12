/**
 * GET /api/_internal/config-check
 *
 * Lightweight health/config probe. Returns booleans for required server-side
 * environment variables (never echoes actual secret values).
 *
 * Requires `Authorization: Bearer $CONFIG_CHECK_SECRET`. Fails closed: if the
 * secret is not configured the endpoint returns 404, so it never discloses
 * which secrets are missing to anonymous callers.
 */

import { createFileRoute } from "@tanstack/react-router";

import { tokenSecretStatus } from "@/lib/ad-token.server";
import { hasValidBearer } from "@/lib/bearer-auth.server";
import { readEnv } from "@/lib/runtime-env.server";

export const Route = createFileRoute("/api/_internal/config-check")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!hasValidBearer(request, readEnv("CONFIG_CHECK_SECRET"))) {
          return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        // AD_TOKEN_SECRET must be present AND at least 32 chars, otherwise ad
        // serving fails after the winning ad is picked. Report that exact state.
        const adTokenStatus = tokenSecretStatus();
        const checks = {
          API_KEY_PEPPER: Boolean(readEnv("API_KEY_PEPPER")),
          AD_TOKEN_SECRET: adTokenStatus === "ok",
          PAYZA_SECRET_KEY: Boolean(readEnv("PAYZA_SECRET_KEY")),
          SUPABASE_SERVICE_ROLE_KEY: Boolean(
            readEnv("SUPABASE_SERVICE_ROLE_KEY", "EXTERNAL_SUPABASE_SERVICE_ROLE_KEY", "SERVICE_ROLE_KEY"),
          ),
        };

        const missing = Object.entries(checks)
          .filter(([, present]) => !present)
          .map(([name]) => name);

        return new Response(
          JSON.stringify({
            ok: missing.length === 0,
            checks,
            missing,
            details: { AD_TOKEN_SECRET: adTokenStatus },
          }),
          {
            status: missing.length === 0 ? 200 : 503,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
            },
          },
        );
      },
    },
  },
});
