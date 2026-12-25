/**
 * GET /api/public/creative/<org>/<advertiser>/<asset>.<ext> — serves an ad
 * image straight from the R2 bucket binding, so publisher pages never depend
 * on the bucket's rate-limited r2.dev address. Only creative-shaped keys are
 * served. Asset ids are never reused, so responses are cached for a year.
 */
import { createFileRoute } from "@tanstack/react-router";

import { creativeMimeType, isCreativeKey } from "@/lib/creative-url";
import { getR2Bucket } from "@/lib/runtime-bindings.server";

const NOT_FOUND = () =>
  new Response("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=60" },
  });

export const Route = createFileRoute("/api/public/creative/$")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const key = String((params as { _splat?: string })._splat ?? "");
        if (!isCreativeKey(key)) return NOT_FOUND();

        const bucket = await getR2Bucket();
        const object = bucket ? await bucket.get(key) : null;
        if (!object) {
          console.warn("[creative] not_found", { key, bucket: Boolean(bucket) });
          return NOT_FOUND();
        }

        return new Response(object.body, {
          status: 200,
          headers: {
            "Content-Type": object.httpMetadata?.contentType || creativeMimeType(key),
            "Cache-Control": "public, max-age=31536000, immutable",
            "Access-Control-Allow-Origin": "*",
            "Cross-Origin-Resource-Policy": "cross-origin",
            "X-Content-Type-Options": "nosniff",
            ...(object.httpEtag ? { ETag: object.httpEtag } : {}),
          },
        });
      },
    },
  },
});
