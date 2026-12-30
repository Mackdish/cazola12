// Single source of truth for the active Supabase project.
//
// Defaults to the Supabase Cloud project. A build can point the whole app
// (browser and server) at another Supabase, e.g. the self-hosted one on the
// VPS, by setting these when running `vite build`:
//
//   SUPABASE_TARGET_URL               e.g. https://api.trademall.co.ke
//   SUPABASE_TARGET_PUBLISHABLE_KEY   that instance's public (anon) key
//   SUPABASE_TARGET_PROJECT_ID        a short label, e.g. trademall
//
// vite.config.ts reads them once at build time and bakes the chosen values
// into the bundles (as __TM_SUPABASE_*__), so the browser and the server
// always agree. The service-role key is never baked in: it stays a server
// secret (EXTERNAL_SUPABASE_SERVICE_ROLE_KEY).

declare const __TM_SUPABASE_URL__: string | undefined;
declare const __TM_SUPABASE_PUBLISHABLE_KEY__: string | undefined;
declare const __TM_SUPABASE_PROJECT_ID__: string | undefined;

const CLOUD_URL = "https://yluzbglqjlvcdpodabuz.supabase.co";
const CLOUD_PUBLISHABLE_KEY = "sb_publishable_H89LlG8L1f1kUWymtZ36kg_yaHffySb";
const CLOUD_PROJECT_ID = "yluzbglqjlvcdpodabuz";

function buildEnv(name: string): string | undefined {
  try {
    const value = typeof process !== "undefined" ? process.env?.[name] : undefined;
    return value && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

function pick(baked: string | undefined, envName: string, fallback: string): string {
  return (typeof baked === "string" && baked) || buildEnv(envName) || fallback;
}

export const ACTIVE_SUPABASE_URL = pick(
  typeof __TM_SUPABASE_URL__ !== "undefined" ? __TM_SUPABASE_URL__ : undefined,
  "SUPABASE_TARGET_URL",
  CLOUD_URL,
).replace(/\/+$/, "");
export const ACTIVE_SUPABASE_PUBLISHABLE_KEY = pick(
  typeof __TM_SUPABASE_PUBLISHABLE_KEY__ !== "undefined"
    ? __TM_SUPABASE_PUBLISHABLE_KEY__
    : undefined,
  "SUPABASE_TARGET_PUBLISHABLE_KEY",
  CLOUD_PUBLISHABLE_KEY,
);
export const ACTIVE_SUPABASE_PROJECT_ID = pick(
  typeof __TM_SUPABASE_PROJECT_ID__ !== "undefined" ? __TM_SUPABASE_PROJECT_ID__ : undefined,
  "SUPABASE_TARGET_PROJECT_ID",
  CLOUD_PROJECT_ID,
);
