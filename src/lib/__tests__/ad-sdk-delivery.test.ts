import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AD_SDK_SOURCE } from "../ad-sdk-source";

/**
 * Paid-ad delivery safety nets:
 * - the impression (what advertisers pay for and publishers earn on) is sent
 *   only once the creative image has actually loaded;
 * - if the image fails, a TradeMall house ad is swapped in and no impression
 *   is sent for the paid ad.
 */
const API = "https://trademall.co.ke";
const ZONE = "zn_delivery_test_1234";

let roots: ShadowRoot[] = [];
let beacons: string[] = [];
const realAttachShadow = Element.prototype.attachShadow;

const paid = {
  ok: true,
  requestId: "r1",
  token: "signed-token",
  impressionUrl: `${API}/api/public/impression`,
  fallback: {
    imageUrl: `${API}/house-ads/trademall-advertise-728x90.png`,
    clickUrl: `${API}/advertisers`,
    alt: "TradeMall",
  },
  ad: {
    format: "responsive",
    width: 1024,
    height: 1024,
    imageUrl: `${API}/api/public/creative/a.jpg`,
    alt: "Paid ad",
    clickUrl: `${API}/api/public/click?t=x`,
    display: { width: 728, height: 90, fit: "contain" },
  },
};

async function runSdk() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => paid })),
  );
  document.body.innerHTML = `<div data-trademall-zone="${ZONE}"></div>`;
  new Function(AD_SDK_SOURCE.replaceAll("__ORIGIN__", API).replaceAll("__API_ORIGIN__", API))();
  await new Promise((r) => setTimeout(r, 30));
  const root = roots[roots.length - 1]!;
  const img = root.querySelector(".tm img.c") as HTMLImageElement;
  return { root, img, link: root.querySelector(".tm a") as HTMLAnchorElement };
}

describe("publisher SDK — paid ad delivery", () => {
  beforeEach(() => {
    roots = [];
    beacons = [];
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      const root = realAttachShadow.call(this, { ...init, mode: "open" });
      roots.push(root);
      return root;
    };
    // The slot is "visible" as soon as it is observed.
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {}
        observe() {
          this.cb([{ isIntersecting: true }]);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    Object.defineProperty(navigator, "sendBeacon", {
      value: (url: string) => {
        beacons.push(url);
        return true;
      },
      configurable: true,
    });
  });

  afterEach(() => {
    Element.prototype.attachShadow = realAttachShadow;
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("waits for the image to load before counting the impression", async () => {
    const { img } = await runSdk();
    expect(beacons).toHaveLength(0);
    img.dispatchEvent(new Event("load"));
    expect(beacons).toEqual([`${API}/api/public/impression`]);
  });

  it("swaps in a house ad when the image fails, and never counts the paid impression", async () => {
    const { root, img, link } = await runSdk();
    img.dispatchEvent(new Event("error"));
    expect(img.src).toBe(paid.fallback.imageUrl);
    expect(link.href).toBe(paid.fallback.clickUrl);
    // The blurred backdrop of the broken image is removed.
    expect(root.querySelectorAll(".tm img.b")).toHaveLength(0);
    img.dispatchEvent(new Event("load"));
    expect(beacons).toHaveLength(0);
  });

  it("counts the fallback house ad's own impression when it has a token", async () => {
    const withToken = { ...paid, fallback: { ...paid.fallback, token: "h.fallback-token" } };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => withToken })),
    );
    document.body.innerHTML = `<div data-trademall-zone="${ZONE}"></div>`;
    const sent: string[] = [];
    Object.defineProperty(navigator, "sendBeacon", {
      value: (_url: string, body: Blob | string) => {
        sent.push(typeof body === "string" ? body : "blob");
        return true;
      },
      configurable: true,
    });
    new Function(AD_SDK_SOURCE.replaceAll("__ORIGIN__", API).replaceAll("__API_ORIGIN__", API))();
    await new Promise((r) => setTimeout(r, 30));
    const img = roots[roots.length - 1]!.querySelector(".tm img.c") as HTMLImageElement;
    img.dispatchEvent(new Event("error"));
    img.dispatchEvent(new Event("load"));
    expect(sent).toHaveLength(1);
  });

  it("hides the slot if the house ad also fails", async () => {
    const { img } = await runSdk();
    img.dispatchEvent(new Event("error"));
    img.dispatchEvent(new Event("error"));
    const slot = document.querySelector<HTMLElement>("[data-trademall-zone]")!;
    expect(slot.style.display).toBe("none");
  });
});
