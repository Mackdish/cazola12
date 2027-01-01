/**
 * GET /ct.js — the TradeMall conversion tag (see conversion-tag-source.ts).
 * Plain text from a string constant; cached at the edge for five minutes.
 */
import { createFileRoute } from "@tanstack/react-router";

import { CONVERSION_TAG_SOURCE } from "@/lib/conversion-tag-source";
import { resolveAdServerOrigin } from "@/lib/publisher-service.server";

export const Route = createFileRoute("/ct.js")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const origin = resolveAdServerOrigin(new URL(request.url).href);
        return new Response(CONVERSION_TAG_SOURCE.replace("__API_ORIGIN__", origin), {
          status: 200,
          headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "public, max-age=300",
            "Access-Control-Allow-Origin": "*",
            "X-Content-Type-Options": "nosniff",
          },
        });
      },
    },
  },
});
