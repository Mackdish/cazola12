import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AD_SDK_SOURCE } from "../ad-sdk-source";

/** Sidebar skyscraper placement: end of <aside>, sticky, desktop >= 1024px only. */
const API = "https://trademall.co.ke";
const ZONE = "zn_sky_test_1234";

function stub() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        String(url).includes("/placements")
          ? { ok: true, placements: [{ key: "sidebar_skyscraper", zone: ZONE }], excluded: [] }
          : {
              ok: true,
              requestId: "r",
              fillType: "house_ad",
              ad: {
                format: "300x600",
                width: 300,
                height: 600,
                display: { width: 300, height: 600, fit: "cover" },
                imageUrl: `${API}/house-ads/trademall-advertise-300x600.png`,
                alt: "TradeMall",
                clickUrl: `${API}/advertisers`,
              },
            },
    })),
  );
}

async function run(width: number) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  stub();
  new Function(AD_SDK_SOURCE.replaceAll("__ORIGIN__", API).replaceAll("__API_ORIGIN__", API))();
  await new Promise((r) => setTimeout(r, 40));
  return document.querySelector<HTMLElement>(`[data-trademall-placement="sidebar_skyscraper"]`);
}

describe("publisher SDK — sidebar skyscraper", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    Object.defineProperty(navigator, "sendBeacon", { value: () => true, configurable: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("goes at the end of the sidebar and stays in view while scrolling", async () => {
    document.body.innerHTML = "<main><p>Story</p></main><aside><p>Links</p></aside>";
    const slot = await run(1280);
    expect(slot).not.toBeNull();
    expect(slot!.parentElement?.tagName).toBe("ASIDE");
    expect(slot!.parentElement?.lastElementChild).toBe(slot);
    expect(slot!.style.position).toBe("sticky");
    expect(slot!.style.top).toBe("16px");
  });

  it("is skipped on pages without a sidebar", async () => {
    document.body.innerHTML = "<main><p>Story</p></main>";
    expect(await run(1280)).toBeNull();
  });

  it("is skipped on screens narrower than 1024px", async () => {
    document.body.innerHTML = "<main><p>Story</p></main><aside></aside>";
    expect(await run(900)).toBeNull();
  });
});
