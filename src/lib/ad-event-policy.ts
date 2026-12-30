export type ImpressionFraudStatus = "normal" | "suspicious" | "blocked" | "review_required";

/** Blocked fraud verdicts and explicit bot signals must never be billed. */
export function shouldBillImpression(
  fraudStatus: ImpressionFraudStatus,
  isLikelyBot: boolean | null | undefined,
): boolean {
  return fraudStatus !== "blocked" && isLikelyBot !== true;
}
