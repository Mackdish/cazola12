import { describe, expect, it } from "vitest";

import {
  creativeKeyFromUrl,
  creativeMimeType,
  deliverableCreativeUrl,
  isCreativeKey,
} from "../creative-url";

const KEY =
  "8b9a95f3-1bb2-487e-97f0-3b4430536623/5123b76a-d8ec-4b8c-98bb-000c1c01232f/b3bd22a6-58e7-4ec4-b88d-ab9207118e33.jpg";
const R2 = `https://pub-af1dd31544db4b12a899e7e5a284dba8.r2.dev/${KEY}`;

describe("creative delivery URLs", () => {
  it("moves r2.dev creatives onto TradeMall's own image route", () => {
    expect(deliverableCreativeUrl(R2, "https://trademall.co.ke")).toBe(
      `https://trademall.co.ke/api/public/creative/${KEY}`,
    );
  });

  it("leaves every other URL alone (house ads, Supabase signed URLs)", () => {
    const house = "https://trademall.co.ke/house-ads/trademall-advertise-300x250.png";
    expect(deliverableCreativeUrl(house, "https://trademall.co.ke")).toBe(house);
    const signed = "https://x.supabase.co/storage/v1/object/sign/creatives/a.png?token=t";
    expect(deliverableCreativeUrl(signed, "https://trademall.co.ke")).toBe(signed);
  });

  it("only accepts creative-shaped keys, so nothing else in the bucket is reachable", () => {
    expect(isCreativeKey(KEY)).toBe(true);
    expect(isCreativeKey("../secrets.json")).toBe(false);
    expect(isCreativeKey("backups/db.sql")).toBe(false);
    expect(isCreativeKey(KEY.replace(".jpg", ".svg"))).toBe(false);
    expect(creativeKeyFromUrl("https://pub-abc.r2.dev/backups/db.sql")).toBeNull();
  });

  it("knows the image type from the extension", () => {
    expect(creativeMimeType(KEY)).toBe("image/jpeg");
    expect(creativeMimeType(KEY.replace(".jpg", ".webp"))).toBe("image/webp");
  });
});
