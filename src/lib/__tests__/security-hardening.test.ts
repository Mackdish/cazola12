import { describe, expect, it } from "vitest";
import { hasValidBearer } from "@/lib/bearer-auth.server";
import { completePaymentByReference } from "@/lib/payment-service.server";
import { registerProvider, verifyAndCompletePayment } from "@/lib/payment-orchestrator.server";

const req = (auth?: string) =>
  new Request("https://x.test/", { headers: auth ? { authorization: auth } : {} });

describe("hasValidBearer", () => {
  it("fails closed when the secret is unset or empty", () => {
    expect(hasValidBearer(req("Bearer "), undefined)).toBe(false);
    expect(hasValidBearer(req("Bearer "), "")).toBe(false);
    expect(hasValidBearer(req(), undefined)).toBe(false);
  });
  it("accepts only the exact token", () => {
    expect(hasValidBearer(req("Bearer s3cret"), "s3cret")).toBe(true);
    expect(hasValidBearer(req("Bearer s3creT"), "s3cret")).toBe(false);
    expect(hasValidBearer(req("s3cret"), "s3cret")).toBe(false);
    expect(hasValidBearer(req(), "s3cret")).toBe(false);
  });
});

function ctxWithPayment(row: Record<string, unknown>) {
  const rpcCalls: string[] = [];
  const supabase = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
    }),
    rpc: async (name: string) => {
      rpcCalls.push(name);
      return { data: [{ payment_id: "p1" }], error: null };
    },
  };
  return { ctx: { supabase, userId: "system" } as never, rpcCalls };
}

describe("completePaymentByReference fails closed", () => {
  const row = { id: "p1", status: "pending", amount: 500, currency: "KES", wallet_id: "w", organization_id: "o", provider: "payzaapi" };

  it.each([
    ["missing amount", undefined, "KES"],
    ["NaN amount", Number.NaN, "KES"],
    ["wrong amount", 1, "KES"],
    ["missing currency", 500, undefined],
    ["wrong currency", 500, "USD"],
  ])("rejects %s without crediting", async (_n, amount, currency) => {
    const { ctx, rpcCalls } = ctxWithPayment(row);
    await expect(
      (completePaymentByReference as any)(ctx, "ref", "pref", "tx", "rcpt", amount, currency),
    ).rejects.toThrow(/mismatch/);
    expect(rpcCalls).toEqual([]);
  });

  it("proceeds to the credit RPC when amount and currency match", async () => {
    const { ctx, rpcCalls } = ctxWithPayment(row);
    await (completePaymentByReference as any)(ctx, "ref", "pref", "tx", "rcpt", 500, "kes");
    expect(rpcCalls.length).toBeGreaterThan(0);
  });
});

describe("verifyAndCompletePayment fails closed", () => {
  const row = { id: "p1", status: "pending", amount: 500, currency: "KES", wallet_id: "w", organization_id: "o" };

  function withProvider(amount: unknown, currency: unknown) {
    registerProvider({
      name: "test-verify",
      verifyPayment: async () => ({ status: "completed", amount, currency }),
    } as never);
  }

  it.each([
    ["missing amount", undefined, "KES"],
    ["NaN amount", Number.NaN, "KES"],
    ["wrong amount", 1, "KES"],
    ["missing currency", 500, undefined],
    ["wrong currency", 500, "USD"],
  ])("rejects %s without crediting", async (_n, amount, currency) => {
    withProvider(amount, currency);
    const { ctx, rpcCalls } = ctxWithPayment(row);
    await expect(verifyAndCompletePayment(ctx, "ref", "test-verify")).rejects.toThrow(/mismatch/);
    expect(rpcCalls).toEqual([]);
  });

  it("proceeds to the credit RPC when amount and currency match", async () => {
    withProvider(500, "kes");
    const { ctx, rpcCalls } = ctxWithPayment(row);
    await verifyAndCompletePayment(ctx, "ref", "test-verify");
    expect(rpcCalls.length).toBeGreaterThan(0);
  });
});
