import { afterEach, describe, expect, it, vi } from "vitest";

// Minimal fake Supabase admin client: records the RPCs and updates the sender makes.
const calls: string[] = [];
function builder(table: string) {
  const api: Record<string, unknown> = {};
  const chain = () => api;
  Object.assign(api, {
    update: () => (calls.push(`update:${table}`), api),
    select: chain,
    eq: chain,
    lt: chain,
    lte: chain,
    gte: chain,
    in: chain,
    order: chain,
    limit: chain,
    upsert: () => (calls.push(`upsert:${table}`), api),
    insert: () => (calls.push(`insert:${table}`), api),
    maybeSingle: async () => ({
      data: table === "email_templates" ? { id: "t1", category: "transactional" } : null,
      error: null,
    }),
    then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }),
  });
  return api;
}
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (t: string) => builder(t),
    rpc: async (name: string) => (calls.push(`rpc:${name}`), { data: [], error: null }),
  },
}));

const env: Record<string, string | undefined> = {};
vi.mock("@/lib/runtime-env.server", () => ({
  readEnv: (...names: string[]) => names.map((n) => env[n]).find(Boolean),
}));

import { enqueueEmail } from "../email-delivery.server";

const input = {
  to: "pub@example.com",
  templateSlug: "publisher-website-approved",
  category: "transactional" as const,
  idempotencyKey: "k1",
  payload: {},
};

afterEach(() => {
  calls.length = 0;
  delete env["RESEND_API_KEY"];
});

describe("immediate email delivery", () => {
  it("tries to send right after queueing when Resend is configured", async () => {
    env["RESEND_API_KEY"] = "re_test";
    await enqueueEmail(input);
    expect(calls).toContain("upsert:email_queue");
    expect(calls).toContain("rpc:claim_email_queue");
  });

  it("only queues (and warns) when the Resend key is missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await enqueueEmail(input);
    expect(calls).toContain("upsert:email_queue");
    expect(calls).not.toContain("rpc:claim_email_queue");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does not send early when the email is scheduled for later", async () => {
    env["RESEND_API_KEY"] = "re_test";
    await enqueueEmail({ ...input, scheduledAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(calls).not.toContain("rpc:claim_email_queue");
  });
});
