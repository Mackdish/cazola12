import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Smartphone } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useInitiatePayment,
  usePaymentMethods,
  usePaymentStatus,
  useSupportedCurrencies,
} from "@/hooks/use-billing";
import { normalizeKenyanPhone } from "@/lib/create-ad-wizard";
import { toFriendlyError } from "@/lib/errors";

/**
 * Inline KES top-up by M-Pesa STK push: the same payment flow as the Wallet
 * page, without leaving what you're doing. Calls onPaid once the payment
 * completes.
 */
export function MpesaTopUp({
  organizationId,
  suggestedAmount,
  onPaid,
}: {
  organizationId: string;
  suggestedAmount: number;
  onPaid?: () => void;
}) {
  const currencies = useSupportedCurrencies();
  const kes = (currencies.data ?? []).find((c) => c.currencyCode === "KES");
  const methods = usePaymentMethods(kes?.countryCode ?? "KE", "KES");
  const initiate = useInitiatePayment(organizationId);
  const [amount, setAmount] = useState(String(Math.max(0, Math.ceil(suggestedAmount)) || ""));
  const [phone, setPhone] = useState("");
  const [reference, setReference] = useState<string | null>(null);
  const status = usePaymentStatus(reference);
  const state = status.data?.status as string | undefined;
  const minimum = Number(kes?.minimumDeposit ?? 0);

  useEffect(() => {
    if (state === "completed") {
      toast.success("Payment received. Your wallet is topped up.");
      onPaid?.();
    } else if (state === "failed") {
      toast.error("The M-Pesa payment didn't go through. Please try again.");
      setReference(null);
    }
    // onPaid is intentionally left out: it only needs to run once per status change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  async function pay(): Promise<void> {
    const value = Math.round(Number(amount));
    if (!Number.isFinite(value) || value <= 0) return void toast.error("Enter an amount.");
    if (minimum && value < minimum)
      return void toast.error(`The minimum top-up is KES ${minimum.toLocaleString("en-KE")}.`);
    const msisdn = normalizeKenyanPhone(phone);
    if (!msisdn) return void toast.error("Enter your M-Pesa number, e.g. 0712345678.");
    try {
      const methodId = methods.data?.[0]?.id;
      const result = (await initiate.mutateAsync({
        amount: value,
        countryCode: kes?.countryCode ?? "KE",
        currencyCode: "KES",
        phoneNumber: msisdn,
        ...(methodId ? { paymentMethodId: methodId } : {}),
      })) as { reference?: string; paymentUrl?: string };
      if (result.paymentUrl) {
        window.location.href = result.paymentUrl;
        return;
      }
      if (result.reference) setReference(result.reference);
      toast.info("Check your phone and enter your M-Pesa PIN.");
    } catch (error) {
      toast.error(toFriendlyError(error, "We couldn't start the M-Pesa payment").message);
    }
  }

  if (state === "completed") {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
        <CheckCircle2 className="size-4 text-primary" /> Payment received. Your wallet is topped up.
      </p>
    );
  }

  const waiting = Boolean(reference) && state !== "failed";
  return (
    <div className="space-y-3 rounded-lg border p-3 sm:p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="topup-amount">Amount (KES)</Label>
          <Input
            id="topup-amount"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
            disabled={waiting}
          />
          {minimum ? (
            <p className="text-xs text-muted-foreground">
              Minimum KES {minimum.toLocaleString("en-KE")}
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="topup-phone">M-Pesa number</Label>
          <Input
            id="topup-phone"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0712 345 678"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            disabled={waiting}
          />
        </div>
      </div>
      {waiting ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" /> Waiting for you to enter your PIN on your
          phone…
        </p>
      ) : (
        <Button
          type="button"
          onClick={() => void pay()}
          disabled={initiate.isPending}
          className="w-full sm:w-auto"
        >
          {initiate.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Smartphone className="size-4" />
          )}
          Send M-Pesa prompt
        </Button>
      )}
    </div>
  );
}
