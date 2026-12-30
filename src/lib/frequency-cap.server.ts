/**
 * Per-visitor frequency caps ("show this campaign at most N times per X hours").
 *
 * Counters live in the in-process memory store (Redis was removed until
 * traffic needs it). On the single-process VPS this is exact; on Cloudflare
 * Workers each isolate counts separately, so a visitor may see a capped ad a
 * little more often than the cap. Caps are advisory and never block billing.
 */
import { memoryGet, memoryIncr } from "@/lib/memory-store.server";

export type FrequencyCap = { impressions: number; periodHours: number } | null;

function keyFor(sessionId: string, campaignId: string): string {
  return `fcap:${sessionId}:${campaignId}`;
}

/**
 * Read the current cap without mutating it.
 * A serving request must not consume an impression just because the campaign
 * was considered during the auction.
 */
export async function checkFrequencyCap(
  sessionId: string,
  campaignId: string,
  cap: FrequencyCap,
): Promise<{ capped: boolean; count: number }> {
  if (!cap || !sessionId) return { capped: false, count: 0 };
  const count = Number(memoryGet<number>(keyFor(sessionId, campaignId)) ?? 0);
  return { capped: count >= cap.impressions, count };
}

/**
 * Consume one frequency-cap impression after a campaign has actually won.
 * This keeps candidate evaluation side-effect free.
 */
export async function recordFrequencyCap(
  sessionId: string,
  campaignId: string,
  cap: FrequencyCap,
): Promise<number> {
  if (!cap || !sessionId) return 0;
  return memoryIncr(keyFor(sessionId, campaignId), Math.max(1, Math.ceil(cap.periodHours * 3600)));
}
