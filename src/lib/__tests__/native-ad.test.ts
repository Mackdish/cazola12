import { describe, expect, it } from "vitest";
import { nativeAssetsFromRow, nativeBox, nativeLayout, pickNativeText } from "@/lib/native-ad";

const row = {
  ad_type: "responsive_display",
  headlines: ["Fresh styles, fair prices", "  Book your braids today ", ""],
  descriptions: ["Walk-ins welcome in Westlands."],
  brand_name: "Mama Njeri Salon",
  cta: "Book Now",
  logo_media_asset_id: "logo-1",
};

describe("native ads", () => {
  it("reads native assets from an ad, ignoring image-only ads and empty text", () => {
    expect(nativeAssetsFromRow(row)).toEqual({
      headlines: ["Fresh styles, fair prices", "Book your braids today"],
      descriptions: ["Walk-ins welcome in Westlands."],
      brand: "Mama Njeri Salon",
      cta: "Book Now",
      logoAssetId: "logo-1",
    });
    expect(nativeAssetsFromRow({ ...row, ad_type: "static_image" })).toBeNull();
    expect(nativeAssetsFromRow({ ...row, headlines: ["  "] })).toBeNull();
  });

  it("shows every headline across requests, and the same one for the same request", () => {
    const assets = nativeAssetsFromRow(row)!;
    const seen = new Set(
      Array.from({ length: 200 }, (_, i) => pickNativeText(assets, `req-${i}`).headline),
    );
    expect([...seen].sort()).toEqual(["Book your braids today", "Fresh styles, fair prices"]);
    expect(pickNativeText(assets, "req-7")).toEqual(pickNativeText(assets, "req-7"));
  });

  it("defaults the button text and allows no description", () => {
    const t = pickNativeText(
      { headlines: ["Hi"], descriptions: [], brand: null, cta: null, logoAssetId: null },
      "x",
    );
    expect(t).toEqual({ headline: "Hi", description: null, brand: null, cta: "Learn More" });
  });

  it("picks a layout for each kind of space", () => {
    expect(nativeLayout(728, 90)).toBe("strip");
    expect(nativeLayout(320, 50)).toBe("strip");
    expect(nativeLayout(160, 600)).toBe("tall");
    expect(nativeLayout(300, 250)).toBe("card");
    expect(nativeLayout(null, null)).toBe("card");
    expect(nativeBox("300x250")).toEqual({ width: 300, height: 250 });
    expect(nativeBox("responsive")).toBeNull();
  });
});
