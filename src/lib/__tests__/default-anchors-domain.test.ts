import { describe, expect, it } from "vitest";

import { missingDefaultAnchors } from "../default-anchors-domain";

describe("missingDefaultAnchors", () => {
  it("gives a site with no placements both anchors", () => {
    expect(missingDefaultAnchors([])).toEqual(["mobile_sticky", "desktop_anchor"]);
  });

  it("only adds what is missing", () => {
    expect(missingDefaultAnchors(["top_page", "mobile_sticky"])).toEqual(["desktop_anchor"]);
    expect(missingDefaultAnchors(["mobile_sticky", "desktop_anchor"])).toEqual([]);
  });

  it("treats any existing row as the publisher's choice (even if switched off)", () => {
    // The caller passes every row, enabled or not.
    expect(missingDefaultAnchors(["desktop_anchor"])).toEqual(["mobile_sticky"]);
  });
});
