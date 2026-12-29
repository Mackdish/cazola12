import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AD_SDK_SOURCE } from "../ad-sdk-source";

/**
 * Anchor ads (mobile_sticky / desktop_anchor): a bar fixed to the bottom of the
 * screen with an "Ad" label and a close button. Runs the real SDK in jsdom.
 */
const API = "https://trademall.co.ke";
const ZONE = "zn_anchor_test_1234";

const adBody = {
  ok: true,
  requestId: "r1",
  fillType: "house_ad",
  ad: {
    format: "728x90",
    width: 728,
    height: 90,
    imageUrl: `${API}/house-ads/trademall-advertise-728x90.png`,
    alt: "Advertise with TradeMall",
    clickUrl: `${API}/advertisers`,
  },
};

function stubFetch(adResponse: unknown, key = "desktop_anchor") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        String(url).includes("/placements")
          ? { ok: true, placements: [{ key, zone: ZONE }], excluded: [] }
          : adResponse,
    })),
  );
}

async function runSdk() {
  const source = AD_SDK_SOURCE.replaceAll("__ORIGIN__", API).replaceAll("__API_ORIGIN__", API);
  new Function(source)();
  await new Promise((r) => setTimeout(r, 40));
  return document.querySelector<HTMLElement>("[data-trademall-anchor]");
}

// Bars live on <html>, outside <body>, so resetting body doesn't clear them.
function resetPage(html: string) {
  document.querySelectorAll("[data-trademall-anchor]").forEach((el) => el.remove());
  document.body.innerHTML = html;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { value: w, configurable: true });
}

describe("publisher SDK — anchor ads", () => {
  beforeEach(() => {
    resetPage("<main><p>Article</p></main>");
    sessionStorage.clear();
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
    resetPage("");
  });

  it("shows a bottom bar with an Ad label and close button once the ad loads", async () => {
    setWidth(1280);
    stubFetch(adBody);
    const bar = await runSdk();
    expect(bar).not.toBeNull();
    expect(bar!.style.position).toBe("fixed");
    expect(bar!.style.bottom).toBe("0px");
    expect(bar!.style.display).toBe("flex");
    // In front of everything: browser top layer (popover) + max z-index, and
    // attached to <html> so a transformed <body> can't trap it.
    expect(bar!.getAttribute("popover")).toBe("manual");
    expect(bar!.style.zIndex).toBe("2147483647");
    expect(bar!.parentElement).toBe(document.documentElement);
    expect(bar!.textContent).toContain("Ad");
    expect(bar!.querySelector('button[aria-label="Close ad"]')).not.toBeNull();
    expect(bar!.querySelector(`[data-trademall-zone="${ZONE}"]`)).not.toBeNull();
  });

  it("closing removes the bar and keeps it closed for the rest of the visit", async () => {
    setWidth(1280);
    stubFetch(adBody);
    const bar = await runSdk();
    bar!.querySelector<HTMLButtonElement>('button[aria-label="Close ad"]')!.click();
    expect(bar!.style.display).toBe("none");
    // Still in the page (hidden), so the page watcher doesn't recreate it.
    await new Promise((r) => setTimeout(r, 600));
    expect(document.querySelectorAll("[data-trademall-anchor]")).toHaveLength(1);
    expect(sessionStorage.getItem("tm-closed-desktop_anchor")).toBe("1");

    resetPage("<main><p>Next page</p></main>");
    expect(await runSdk()).toBeNull();
  });

  it("never leaves an empty bar when no ad is available", async () => {
    setWidth(1280);
    stubFetch({ ok: false, reason: "no_ad" });
    const bar = await runSdk();
    expect(bar?.style.display).toBe("none");
    // No retry loop: the hidden slot stays, so it isn't recreated and refetched.
    const adCalls = () =>
      (fetch as unknown as { mock: { calls: [string][] } }).mock.calls.filter(([u]) =>
        String(u).includes("/api/public/ad?"),
      ).length;
    const calls = adCalls();
    document.body.appendChild(document.createElement("div"));
    await new Promise((r) => setTimeout(r, 600));
    expect(document.querySelectorAll("[data-trademall-anchor]")).toHaveLength(1);
    expect(adCalls()).toBe(calls);
  });

  it("only shows the desktop anchor on wide screens and the mobile anchor on phones", async () => {
    setWidth(390);
    stubFetch(adBody, "desktop_anchor");
    expect(await runSdk()).toBeNull();

    resetPage("<main></main>");
    stubFetch(
      { ...adBody, ad: { ...adBody.ad, format: "320x50", width: 320, height: 50 } },
      "mobile_sticky",
    );
    const bar = await runSdk();
    expect(bar?.getAttribute("data-trademall-anchor")).toBe("mobile_sticky");
  });
});
