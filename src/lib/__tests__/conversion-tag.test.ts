/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONVERSION_TAG_SOURCE } from "../conversion-tag-source";

const API = "https://trademall.co.ke";
let beacons: string[] = [];
const run = () => new Function(CONVERSION_TAG_SOURCE.replace("__API_ORIGIN__", API))();
const params = (u: string) => Object.fromEntries(new URL(u).searchParams);

beforeEach(() => {
  beacons = [];
  Object.defineProperty(navigator, "sendBeacon", {
    value: (u: string) => (beacons.push(u), true),
    configurable: true,
  });
  localStorage.clear();
  document.cookie = "tmclid=; max-age=0; path=/";
  document.head.innerHTML = "";
  delete (window as any).tmq;
});
afterEach(() => {
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

describe("TradeMall conversion tag (/ct.js)", () => {
  it("keeps the click id from an ad click, and reports a conversion later with it", () => {
    history.replaceState(null, "", "/shop?tmclid=k.abc_-.sig-_1");
    run();
    expect(beacons).toEqual([]); // landing page: nothing to report
    history.replaceState(null, "", "/thank-you");
    document.head.innerHTML =
      '<script data-conversion="ca_abcdefghijkl" data-value="2500" data-order-id="A-1"></script>';
    run();
    expect(beacons).toHaveLength(1);
    expect(beacons[0]!.startsWith(`${API}/api/public/convert?`)).toBe(true);
    expect(params(beacons[0]!)).toEqual({
      a: "ca_abcdefghijkl",
      k: "k.abc_-.sig-_1",
      v: "2500",
      oid: "A-1",
    });
  });

  it("supports queued calls with a value and order id, and reports each order once", () => {
    (window as any).tmq = [["convert", "ca_abcdefghijkl", { value: 990, order_id: "B-7" }]];
    run();
    (window as any).tmq.push(["convert", "ca_abcdefghijkl", { value: 990, order_id: "B-7" }]);
    (window as any).tmq.push(["convert", "ca_abcdefghijkl", { value: 50, order_id: "B-8" }]);
    expect(beacons.map((b) => params(b)["oid"])).toEqual(["B-7", "B-8"]);
    expect(params(beacons[0]!)).not.toHaveProperty("k"); // no ad click: reported without a click id
  });

  it("ignores malformed click ids and action keys", () => {
    history.replaceState(null, "", "/?tmclid=<script>");
    (window as any).tmq = [
      ["convert", "not-a-key"],
      ["convert", "ca_SHOUTING000"],
    ];
    run();
    expect(localStorage.getItem("tmclid")).toBeNull();
    expect(beacons).toEqual([]);
  });
});
