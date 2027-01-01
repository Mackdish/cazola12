import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AD_SDK_SOURCE } from "../ad-sdk-source";

/** Runs the real publisher SDK in jsdom and inspects the native ad it draws. */
const API = "https://trademall.co.ke";
const ZONE = "zn_5e48e41d60a192bf046d";
let roots: ShadowRoot[] = [];
const realAttachShadow = Element.prototype.attachShadow;

function payload(ad: Record<string, unknown>) {
  return {
    ok: true,
    requestId: "r1",
    ad: {
      format: "responsive",
      width: 1200,
      height: 628,
      imageUrl: "https://cdn.example.com/photo.jpg",
      alt: "Salon ad",
      clickUrl: `${API}/api/public/click?t=x`,
      native: {
        headline: "Fresh styles, fair prices",
        description: "Walk-ins welcome in Westlands.",
        brand: "Mama Njeri Salon",
        cta: "Book Now",
        logoUrl: "https://cdn.example.com/logo.png",
      },
      ...ad,
    },
  };
}

async function run(body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => body })),
  );
  document.body.innerHTML = `<div data-trademall-zone="${ZONE}"></div>`;
  new Function(AD_SDK_SOURCE.replaceAll("__ORIGIN__", API).replaceAll("__API_ORIGIN__", API))();
  await new Promise((r) => setTimeout(r, 30));
  const root = roots[roots.length - 1]!;
  const card = root.querySelector("a.n") as HTMLAnchorElement | null;
  const text = (sel: string) => root.querySelector(sel)?.textContent ?? null;
  return { root, card, text };
}

describe("publisher SDK: native responsive ads", () => {
  beforeEach(() => {
    roots = [];
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      const root = realAttachShadow.call(this, { ...init, mode: "open" });
      roots.push(root);
      return root;
    };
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
    Element.prototype.attachShadow = realAttachShadow;
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("draws image, logo, brand, Ad label, headline, description and button as one link", async () => {
    const { card, text, root } = await run(payload({}));
    expect(card).not.toBeNull();
    expect(card!.href).toBe(`${API}/api/public/click?t=x`);
    expect(card!.rel).toContain("sponsored");
    expect(card!.className).toBe("n nk"); // responsive space → full-width card
    expect(text(".h")).toBe("Fresh styles, fair prices");
    expect(text(".d")).toBe("Walk-ins welcome in Westlands.");
    expect(text(".a")).toBe("Ad");
    expect(text(".b")).toContain("Mama Njeri Salon");
    expect(text(".c")).toBe("Book Now");
    expect((root.querySelector("img.i") as HTMLImageElement).src).toBe(
      "https://cdn.example.com/photo.jpg",
    );
    expect((root.querySelector("img.l") as HTMLImageElement).src).toBe(
      "https://cdn.example.com/logo.png",
    );
  });

  it("uses a one-row strip for thin banners, and drops the description under 90px", async () => {
    const wide = await run(payload({ display: { width: 728, height: 90, fit: "cover" } }));
    expect(wide.card!.className).toBe("n ns f");
    expect(wide.card!.style.width).toBe("728px");
    expect(wide.card!.style.height).toBe("90px");
    expect(wide.text(".d")).toBe("Walk-ins welcome in Westlands.");
    const thin = await run(payload({ display: { width: 320, height: 50, fit: "cover" } }));
    expect(thin.card!.className).toBe("n ns f");
    expect(thin.text(".d")).toBeNull();
  });

  it("stacks in narrow columns and fills fixed rectangles", async () => {
    expect(
      (await run(payload({ display: { width: 160, height: 600, fit: "cover" } }))).card!.className,
    ).toBe("n nt f");
    expect(
      (await run(payload({ display: { width: 300, height: 250, fit: "cover" } }))).card!.className,
    ).toBe("n nk f");
  });

  it("treats advertiser text as text, never as HTML", async () => {
    const { root, text } = await run(
      payload({
        native: { headline: '<img src=x onerror="alert(1)">Hi', brand: "<b>X</b>", cta: "Go" },
      }),
    );
    expect(text(".h")).toBe('<img src=x onerror="alert(1)">Hi');
    expect(root.querySelectorAll("img").length).toBe(1); // just the ad image: no logo, nothing injected
    expect(root.querySelector("b")).toBeNull();
  });

  it("still draws a plain banner when there is no native text", async () => {
    const { root } = await run(
      payload({ native: undefined, display: { width: 300, height: 250, fit: "cover" } }),
    );
    expect(root.querySelector("a.n")).toBeNull();
    expect(root.querySelector(".tm a img")).not.toBeNull();
  });
});
