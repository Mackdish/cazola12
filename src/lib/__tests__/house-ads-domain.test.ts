import { describe, expect, it } from "vitest";

import { houseAdFormat, pickHouseAd, type HouseAdRow } from "../house-ads-domain";

const ad = (id: string, width: number, height: number, weight = 1): HouseAdRow => ({
  id,
  name: id,
  creativeUrl: `https://trademall.co.ke/house-ads/${id}.png`,
  clickUrl: "https://trademall.co.ke/advertisers",
  width,
  height,
  altText: null,
  weight,
});

const ads = [
  ad("adv-300", 300, 250),
  ad("pub-300", 300, 250),
  ad("adv-728", 728, 90),
  ad("adv-320", 320, 50),
  ad("adv-336", 336, 280),
];

describe("pickHouseAd", () => {
  it("serves an exact-size ad in a fixed zone", () => {
    expect(pickHouseAd(ads, "728x90")?.id).toBe("adv-728");
    expect(pickHouseAd(ads, "320x50")?.id).toBe("adv-320");
    expect(pickHouseAd(ads, "336x280")?.id).toBe("adv-336");
  });

  it("never stretches a different size into a fixed zone", () => {
    expect(pickHouseAd(ads, "970x250")).toBeNull();
  });

  it("prefers 300x250 for responsive zones and after serving errors", () => {
    expect(pickHouseAd(ads, "responsive")?.width).toBe(300);
    expect(pickHouseAd(ads, null)?.width).toBe(300);
  });

  it("rotates between same-size ads by weight", () => {
    expect(pickHouseAd(ads, "300x250", () => 0.1)?.id).toBe("adv-300");
    expect(pickHouseAd(ads, "300x250", () => 0.9)?.id).toBe("pub-300");
    const weighted = [ad("a", 300, 250, 9), ad("b", 300, 250, 1)];
    expect(pickHouseAd(weighted, "300x250", () => 0.85)?.id).toBe("a");
  });

  it("skips ads that are switched to weight 0", () => {
    expect(pickHouseAd([ad("off", 728, 90, 0)], "728x90")).toBeNull();
  });

  it("maps sizes to formats", () => {
    expect(houseAdFormat(ad("x", 728, 90))).toBe("728x90");
    expect(houseAdFormat(ad("y", 123, 45))).toBe("responsive");
  });

  it("covers every zone format with the full TradeMall set", () => {
    const sizes = [
      "300x250",
      "336x280",
      "728x90",
      "320x50",
      "320x100",
      "970x250",
      "160x600",
      "300x600",
    ];
    const full = sizes.map((size) => {
      const [w, h] = size.split("x").map(Number);
      return ad(`adv-${size}`, w!, h!);
    });
    for (const format of [...sizes, "responsive"]) {
      expect(pickHouseAd(full, format), format).not.toBeNull();
    }
    expect(pickHouseAd(full, "970x250")?.width).toBe(970);
    expect(pickHouseAd(full, "320x100")?.height).toBe(100);
    expect(pickHouseAd(full, "300x600")?.height).toBe(600);
    // A responsive zone never gets a tall skyscraper.
    expect(pickHouseAd(full, "responsive")?.height).not.toBe(600);
  });
});
