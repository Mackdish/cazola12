/**
 * Blocked-IP lookup shared by every ad and tracking endpoint.
 *
 * Reads the active blocklist (blocked_ips: is_active and not expired) from the
 * database and keeps it in memory for 30 seconds, so a request costs one Set
 * lookup. Blocking or unblocking in the Fraud Center refreshes it straight away
 * (invalidateBlocklist), and expired blocks drop off on the next refresh.
 *
 * The blocklist is an optimisation layered on top of fraud detection, not a
 * dependency of serving: if the database read fails, the lookup fails open
 * and logs, rather than turning every ad request into an error.
 */
const TTL_MS = 30_000;

let cached: { ips: Set<string>; loadedAt: number } | null = null;
let loading: Promise<Set<string>> | null = null;

async function loadBlocklist(): Promise<Set<string>> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const nowIso = new Date().toISOString();
  const { data, error } = await (
    supabaseAdmin as unknown as {
      from: (t: string) => {
        select: (c: string) => {
          eq: (
            c: string,
            v: boolean,
          ) => {
            or: (
              f: string,
            ) => PromiseLike<{ data: Array<{ ip_address: string | null }> | null; error: unknown }>;
          };
        };
      };
    }
  )
    .from("blocked_ips")
    .select("ip_address")
    .eq("is_active", true)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`);
  if (error) throw error;
  return new Set(
    (data ?? []).map((row) => row.ip_address).filter((ip): ip is string => Boolean(ip)),
  );
}

async function blocklist(): Promise<Set<string>> {
  if (cached && Date.now() - cached.loadedAt < TTL_MS) return cached.ips;
  loading ??= loadBlocklist()
    .then((ips) => {
      cached = { ips, loadedAt: Date.now() };
      return ips;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** Drop the cached list so the next lookup reloads it (after a block or unblock). */
export function invalidateBlocklist(): void {
  cached = null;
}

export async function isIpBlocked(ipAddress: string | null | undefined): Promise<boolean> {
  if (!ipAddress) return false;
  try {
    return (await blocklist()).has(ipAddress);
  } catch (error) {
    console.error("[ad] blocklist_lookup_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    // Keep using the last good list if there is one.
    return cached?.ips.has(ipAddress) ?? false;
  }
}
