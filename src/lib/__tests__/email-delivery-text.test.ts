import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

import { withTextUnsubscribe } from "../email-delivery.server";

describe("withTextUnsubscribe", () => {
  it("puts the unsubscribe link on its own line, not after a literal \\n", () => {
    const out = withTextUnsubscribe("Hello", "https://trademall.co.ke/u?t=1");
    expect(out).toBe("Hello\n\nUnsubscribe: https://trademall.co.ke/u?t=1");
    expect(out).not.toContain("\\n");
  });

  it("leaves transactional text alone", () => {
    expect(withTextUnsubscribe("Hello")).toBe("Hello");
  });
});
