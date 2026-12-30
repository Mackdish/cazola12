/**
 * POST /api/worker/tick   Authorization: Bearer <CRON_SECRET>
 *
 * Runs the once-a-minute background jobs (see scheduled-tasks.server.ts).
 * On Cloudflare Workers the cron trigger does this; on the VPS a systemd timer
 * calls this endpoint every minute (deploy/trademall-tick.timer).
 *
 * One run at a time per process: a tick that arrives while the previous one is
 * still running is skipped, so slow jobs can never pile up.
 */
import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";

import { readEnv } from "@/lib/runtime-env.server";

const HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" } as const;

let running: Promise<void> | null = null;

function authorized(request: Request): boolean {
  const secret = readEnv("CRON_SECRET") ?? "";
  if (secret.length < 32) return false;
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const Route = createFileRoute("/api/worker/tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!authorized(request)) {
          return new Response(JSON.stringify({ ok: false }), { status: 401, headers: HEADERS });
        }
        if (running) {
          return new Response(
            JSON.stringify({ ok: true, skipped: "previous tick still running" }),
            {
              status: 202,
              headers: HEADERS,
            },
          );
        }
        const started = Date.now();
        const { runScheduledTasks } = await import("@/lib/scheduled-tasks.server");
        running = runScheduledTasks().finally(() => {
          running = null;
        });
        await running;
        return new Response(JSON.stringify({ ok: true, ms: Date.now() - started }), {
          status: 200,
          headers: HEADERS,
        });
      },
    },
  },
});
