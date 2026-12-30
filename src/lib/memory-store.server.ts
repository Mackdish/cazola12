/**
 * Small in-process key/value store with expiry, used where the app once used
 * Redis (shared caches, frequency-cap counters).
 *
 * On the VPS the app runs as one Node process, so this behaves like a shared
 * cache. On Cloudflare Workers each isolate has its own copy: still a valid
 * cache (every caller falls back to the database on a miss), just with lower
 * hit rates. Bounded: when full, the oldest entries are evicted first.
 *
 * To scale out across several processes later, put Redis back behind this
 * same interface.
 */

type Entry = { value: unknown; expiresAt: number };

const MAX_ENTRIES = 20_000;
const store = new Map<string, Entry>();

function now(): number {
  return Date.now();
}

function live(key: string): Entry | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= now()) {
    store.delete(key);
    return undefined;
  }
  return entry;
}

function evictIfFull(): void {
  if (store.size < MAX_ENTRIES) return;
  // First drop anything expired, then the oldest insertions.
  const t = now();
  for (const [key, entry] of store) {
    if (entry.expiresAt <= t) store.delete(key);
  }
  while (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export function memoryGet<T>(key: string): T | undefined {
  return live(key)?.value as T | undefined;
}

export function memorySet(key: string, value: unknown, ttlSeconds: number): void {
  evictIfFull();
  store.delete(key); // re-insert so it counts as the newest
  store.set(key, { value, expiresAt: now() + Math.max(1, ttlSeconds) * 1000 });
}

/** Adds 1 and returns the new count. The expiry is set when the counter is created. */
export function memoryIncr(key: string, ttlSeconds: number): number {
  const entry = live(key);
  if (!entry) {
    memorySet(key, 1, ttlSeconds);
    return 1;
  }
  const next = Number(entry.value ?? 0) + 1;
  entry.value = next;
  return next;
}

export function memoryDelete(key: string): void {
  store.delete(key);
}

/** Test hook. */
export function memoryClear(): void {
  store.clear();
}
