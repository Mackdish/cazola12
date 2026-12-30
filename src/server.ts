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
    // Server-side calls may use a private address for the same Supabase (on the
    // VPS: http://127.0.0.1:8100) instead of going out through Cloudflare and
    // back. Browsers always use the public URL baked in at build time.
    process.env["SUPABASE_URL"] = process.env["SUPABASE_INTERNAL_URL"] || ACTIVE_SUPABASE_URL;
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
    } catch (error) {
      console.error("[scheduled] environment setup failed", error);
    }
    const { runScheduledTasks } = await import("./lib/scheduled-tasks.server");
    await runScheduledTasks();
  },
};
