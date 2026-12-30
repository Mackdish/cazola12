import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkFrequencyCap, recordFrequencyCap } from "@/lib/frequency-cap.server";
import { memoryClear } from "@/lib/memory-store.server";

const cap = { impressions: 3, periodHours: 24 };

describe("frequency cap (in-memory)", () => {
  beforeEach(() => {
    memoryClear();
    vi.useRealTimers();
  });

  it("does not consume a cap while checking eligibility", async () => {
    expect(await checkFrequencyCap("sess-1", "camp-1", cap)).toEqual({ capped: false, count: 0 });
    expect(await checkFrequencyCap("sess-1", "camp-1", cap)).toEqual({ capped: false, count: 0 });
  });

  it("caps once the visitor has seen the campaign enough times", async () => {
    await recordFrequencyCap("sess-1", "camp-1", cap);
    await recordFrequencyCap("sess-1", "camp-1", cap);
    expect(await checkFrequencyCap("sess-1", "camp-1", cap)).toEqual({ capped: false, count: 2 });
    expect(await recordFrequencyCap("sess-1", "camp-1", cap)).toBe(3);
    expect(await checkFrequencyCap("sess-1", "camp-1", cap)).toEqual({ capped: true, count: 3 });
  });

  it("counts each visitor and campaign separately", async () => {
    await recordFrequencyCap("sess-1", "camp-1", cap);
    expect((await checkFrequencyCap("sess-2", "camp-1", cap)).count).toBe(0);
    expect((await checkFrequencyCap("sess-1", "camp-2", cap)).count).toBe(0);
  });

  it("resets after the cap period", async () => {
    vi.useFakeTimers();
    await recordFrequencyCap("sess-1", "camp-1", { impressions: 1, periodHours: 1 });
    expect((await checkFrequencyCap("sess-1", "camp-1", cap)).count).toBe(1);
    vi.advanceTimersByTime(3_600_001);
    expect((await checkFrequencyCap("sess-1", "camp-1", cap)).count).toBe(0);
  });

  it("does nothing when no cap is configured", async () => {
    expect(await checkFrequencyCap("sess-1", "camp-1", null)).toEqual({ capped: false, count: 0 });
    expect(await recordFrequencyCap("sess-1", "camp-1", null)).toBe(0);
  });
});
