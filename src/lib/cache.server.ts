/**
 * Read-through caches for the serving path and publisher settings.
 *
 * Backed by the in-process memory store (see memory-store.server.ts); Redis
 * was removed until traffic needs a shared cache again. Every function keeps
 * its old signature, so callers are unchanged, and a miss always falls back
 * to the supplier (the database).
 */
import { memoryDelete, memoryGet, memoryIncr, memorySet } from "@/lib/memory-store.server";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** Accepts raw JSON text or an already-decoded value (kept for callers and tests). */
export function decodeCached<T>(raw: unknown): T {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return raw as T;
    }
  }
  return raw as T;
}

/**
 * Values are stored as JSON text and decoded on read, so a caller can never
 * mutate the cached copy by editing the object it got back.
 */
function read<T>(key: string): T | undefined {
  const raw = memoryGet<string>(key);
  return raw === undefined ? undefined : decodeCached<T>(raw);
}

function write(key: string, value: unknown, ttlSeconds: number, maxBytes = 800_000): void {
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length <= maxBytes) memorySet(key, serialized, ttlSeconds);
    else console.warn("[cache] value too large to cache", { key, bytes: serialized.length });
  } catch (err) {
    console.error("[cache] set failed", err);
  }
}

export async function cachedGet<T extends JsonValue>(
  key: string,
  ttlSeconds: number,
  supplier: () => Promise<T>,
  /** Skip caching values whose JSON is larger than this. */
  maxBytes = 800_000,
): Promise<T> {
  const cached = read<T>(key);
  if (cached !== undefined) return cached;
  const value = await supplier();
  write(key, value, ttlSeconds, maxBytes);
  return value;
}

export async function cacheDelete(key: string): Promise<void> {
  memoryDelete(key);
}

function versionOf(versionKey: string): number {
  const v = memoryGet<number>(versionKey);
  return typeof v === "number" && Number.isInteger(v) ? v : 1;
}

export async function cachedGetVersioned<T extends JsonValue>(opts: {
  prefix: string;
  id: string;
  ttlSeconds: number;
  supplier: () => Promise<T>;
  legacyKey?: string;
}): Promise<T> {
  const version = versionOf(`${opts.prefix}:${opts.id}:version`);
  const versionedKey = `${opts.prefix}:${opts.id}:v${version}`;

  const cached = read<T>(versionedKey);
  if (cached !== undefined) return cached;

  const value = await opts.supplier();
  write(versionedKey, value, opts.ttlSeconds);
  return value;
}

export async function cacheBumpVersion(prefix: string, id: string): Promise<void> {
  const versionKey = `${prefix}:${id}:version`;
  // First bump goes 1 → 2, so entries cached at the default version 1 are skipped.
  if (memoryGet<number>(versionKey) === undefined) memorySet(versionKey, 1, 86_400);
  memoryIncr(versionKey, 86_400);
}

export async function cachedServePathGet<T extends JsonValue>(
  key: string,
  ttlSeconds: number,
  supplier: () => Promise<T>,
): Promise<T> {
  const cacheKey = `zone_context:v2:${key}`;
  const cached = read<T>(cacheKey);
  if (cached !== undefined) {
    console.debug("[ad] zone_context cache_hit=true", key);
    return cached;
  }
  console.debug("[ad] zone_context cache_hit=false", key);
  const value = await supplier();
  write(cacheKey, value, ttlSeconds);
  return value;
}

export async function invalidateZoneContextCache(zoneKeys: string[]): Promise<void> {
  for (const key of zoneKeys) memoryDelete(`zone_context:v2:${key}`);
}
