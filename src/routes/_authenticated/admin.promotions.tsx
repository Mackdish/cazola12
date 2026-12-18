import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { DataTable, type DataTableColumn } from "@/components/patterns/data-table";
import { MetricCard } from "@/components/patterns/metric-card";
import { PageHeader } from "@/components/patterns/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/patterns/states";
import { StatusBadge, type StatusTone } from "@/components/patterns/status-badge";
import { WorkspaceGuard } from "@/components/shell/workspace-guard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  useAdminGrantPromoCredit,
  useAdminPromotions,
  useAdminRevokePromoCredit,
  useAdminSavePromotion,
  useAdminSetPromotionStatus,
} from "@/hooks/use-promotions";
import { formatKes } from "@/lib/referral-domain";
import {
  PROMO_CREDIT_KIND_LABEL,
  PROMO_CREDIT_STATUS_LABEL,
  PROMOTION_STATUS_LABEL,
  describeOffer,
  type PromoCreditStatus,
  type PromotionStatus,
} from "@/lib/promotions-domain";
import type { AdminPromoCredit, AdminPromotion } from "@/lib/promotions.functions";

export const Route = createFileRoute("/_authenticated/admin/promotions")({
  head: () => ({
    meta: [
      { title: "Promotions — Platform Admin — TradeMall" },
      { name: "description", content: "Bonus credit offers for advertisers." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminPromotions,
});

const OFFER_TONE: Record<PromotionStatus, StatusTone> = {
  active: "active",
  paused: "pending",
  ended: "neutral",
};
const CREDIT_TONE: Record<PromoCreditStatus, StatusTone> = {
  active: "active",
  depleted: "neutral",
  expired: "suspended",
  revoked: "suspended",
};

type OfferForm = {
  id: string | null;
  name: string;
  percent: string;
  minTopup: string;
  maxBonus: string;
  expiryDays: string;
  budgetAmount: string;
  newCustomersOnly: boolean;
  endsAt: string;
};

const EMPTY_OFFER: OfferForm = {
  id: null,
  name: "",
  percent: "30",
  minTopup: "1000",
  maxBonus: "1500",
  expiryDays: "30",
  budgetAmount: "50000",
  newCustomersOnly: true,
  endsAt: "",
};

function toForm(p: AdminPromotion): OfferForm {
  return {
    id: p.id,
    name: p.name,
    percent: String(p.percent),
    minTopup: String(p.minTopup),
    maxBonus: p.maxBonus == null ? "" : String(p.maxBonus),
    expiryDays: String(p.expiryDays),
    budgetAmount: p.budgetAmount == null ? "" : String(p.budgetAmount),
    newCustomersOnly: p.newCustomersOnly,
    endsAt: p.endsAt ? p.endsAt.slice(0, 10) : "",
  };
}

function AdminPromotions() {
  const overview = useAdminPromotions();
  const save = useAdminSavePromotion();
  const setStatus = useAdminSetPromotionStatus();
  const grant = useAdminGrantPromoCredit();
  const revoke = useAdminRevokePromoCredit();

  const [offerForm, setOfferForm] = useState<OfferForm | null>(null);
  const [grantForm, setGrantForm] = useState({
    organizationId: "",
    amount: "",
    expiryDays: "30",
    note: "",
  });
  const [revokeTarget, setRevokeTarget] = useState<AdminPromoCredit | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  async function submitOffer() {
    if (!offerForm) return;
    const percent = Number(offerForm.percent);
    const minTopup = Number(offerForm.minTopup || 0);
    const maxBonus = offerForm.maxBonus.trim() ? Number(offerForm.maxBonus) : null;
    const expiryDays = Number(offerForm.expiryDays);
    const budgetAmount = offerForm.budgetAmount.trim() ? Number(offerForm.budgetAmount) : null;
    if (offerForm.name.trim().length < 2)
      return void toast.error("Give the offer a name advertisers will see.");
    if (!(percent > 0 && percent <= 100))
      return void toast.error("Bonus % must be between 1 and 100.");
    if (!(minTopup >= 0)) return void toast.error("Minimum top-up can't be negative.");
    if (maxBonus != null && !(maxBonus > 0))
      return void toast.error("Maximum bonus must be more than 0, or blank for no cap.");
    if (!Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > 365)
      return void toast.error("Expiry must be a whole number of days (1–365).");
    if (budgetAmount != null && !(budgetAmount > 0))
      return void toast.error("Budget must be more than 0, or blank for no limit.");
    const endsAt = offerForm.endsAt
      ? new Date(`${offerForm.endsAt}T23:59:59+03:00`).toISOString()
      : null;
    try {
      await save.mutateAsync({
        id: offerForm.id,
        name: offerForm.name.trim(),
        percent,
        minTopup,
        maxBonus,
        expiryDays,
        budgetAmount,
        newCustomersOnly: offerForm.newCustomersOnly,
        startsAt: null,
        endsAt,
      });
      toast.success(
        offerForm.id ? "Offer updated." : "Offer created. It's paused until you turn it on.",
      );
      setOfferForm(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save the offer.");
    }
  }

  async function changeStatus(p: AdminPromotion, status: PromotionStatus) {
    try {
      await setStatus.mutateAsync({ id: p.id, status });
      toast.success(
        status === "active"
          ? "Offer is live. Any other first top-up offer was paused."
          : status === "paused"
            ? "Offer paused. Credit already given stays valid."
            : "Offer ended. Credit already given stays valid.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't change the offer.");
    }
  }

  async function submitGrant() {
    const amount = Number(grantForm.amount);
    const expiryDays = Number(grantForm.expiryDays);
    if (!grantForm.organizationId) return void toast.error("Choose an advertiser.");
    if (!(amount > 0 && amount <= 100000))
      return void toast.error("Enter an amount between KES 1 and KES 100,000.");
    if (!Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > 365)
      return void toast.error("Expiry must be a whole number of days (1–365).");
    if (grantForm.note.trim().length < 3)
      return void toast.error("Add a short note, e.g. 'Win-back: checkout problem'.");
    try {
      await grant.mutateAsync({
        organizationId: grantForm.organizationId,
        amount,
        expiryDays,
        note: grantForm.note.trim(),
      });
      toast.success(`${formatKes(amount)} bonus credit added.`);
      setGrantForm({ organizationId: "", amount: "", expiryDays: "30", note: "" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't add the bonus credit.");
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget) return;
    if (revokeReason.trim().length < 3)
      return void toast.error("Add a reason (kept in the audit log).");
    try {
      const result = await revoke.mutateAsync({
        creditId: revokeTarget.id,
        reason: revokeReason.trim(),
      });
      toast.success(`Removed ${formatKes(result.removed)} of unused bonus credit.`);
      setRevokeTarget(null);
      setRevokeReason("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't remove that credit.");
    }
  }

  if (overview.isLoading)
    return (
      <WorkspaceGuard workspace="admin">
        <LoadingState rows={5} label="Loading promotions" />
      </WorkspaceGuard>
    );
  if (overview.error || !overview.data)
    return (
      <WorkspaceGuard workspace="admin">
        <ErrorState
          title="Couldn't load promotions"
          message={overview.error?.message ?? "Unknown error"}
          onRetry={() => void overview.refetch()}
        />
      </WorkspaceGuard>
    );

  const { promotions, totals, credits, advertisers } = overview.data;

  const creditColumns: DataTableColumn<AdminPromoCredit>[] = [
    {
      id: "who",
      header: "Advertiser",
      cell: (row) => (
        <div>
          <div className="font-medium">{row.organizationName}</div>
          <div className="text-xs text-muted-foreground">
            {PROMO_CREDIT_KIND_LABEL[row.kind]}
            {row.note && row.kind === "manual" ? ` · ${row.note}` : ""}
          </div>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={CREDIT_TONE[row.status]}>
          {PROMO_CREDIT_STATUS_LABEL[row.status]}
        </StatusBadge>
      ),
    },
    {
      id: "added",
      header: "Added",
      cell: (row) => new Date(row.createdAt).toLocaleDateString("en-KE"),
    },
    {
      id: "expires",
      header: "Expires",
      cell: (row) => new Date(row.expiresAt).toLocaleDateString("en-KE"),
    },
    { id: "amount", header: "Given", align: "right", cell: (row) => formatKes(row.amount) },
    { id: "left", header: "Unused", align: "right", cell: (row) => formatKes(row.remaining) },
    {
      id: "actions",
      header: "",
      align: "right",
      cell: (row) =>
        row.status === "active" && row.remaining > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            onClick={() => setRevokeTarget(row)}
          >
            Remove
          </Button>
        ) : null,
    },
  ];

  const field = (
    key: keyof Omit<OfferForm, "id" | "newCustomersOnly">,
    label: string,
    hint: string,
    type = "text",
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={`offer-${key}`}>{label}</Label>
      <Input
        id={`offer-${key}`}
        type={type}
        inputMode={type === "text" && key !== "name" ? "decimal" : undefined}
        value={offerForm ? String(offerForm[key]) : ""}
        onChange={(e) => setOfferForm((f) => (f ? { ...f, [key]: e.target.value } : f))}
      />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );

  return (
    <WorkspaceGuard workspace="admin">
      <PageHeader
        eyebrow="Platform Admin"
        title="Promotions"
        description="Bonus ad credit for advertisers. Bonus is spent before cash, can't be withdrawn, and expires. Publishers are still paid their full share, so bonus that gets spent is a real cost."
        actions={<Button onClick={() => setOfferForm({ ...EMPTY_OFFER })}>New offer</Button>}
      />

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Bonus given"
          value={formatKes(totals.issued)}
          hint="All offers and manual grants"
        />
        <MetricCard
          label="Bonus spent"
          value={formatKes(totals.spent)}
          hint="The real cost so far"
        />
        <MetricCard
          label="Unused, still valid"
          value={formatKes(totals.outstanding)}
          hint="Could still be spent"
        />
        <MetricCard
          label="Expired unused"
          value={formatKes(totals.expired)}
          hint="Never cost anything"
        />
      </div>

      <section className="mt-8 space-y-3">
        <h2 className="text-lg font-semibold tracking-tight">First top-up offers</h2>
        {promotions.length === 0 ? (
          <EmptyState
            title="No offers yet"
            description="Create one to reward advertisers on their first top-up."
          />
        ) : (
          promotions.map((p) => {
            const budgetPct = p.budgetAmount
              ? Math.min(100, (p.issuedAmount / p.budgetAmount) * 100)
              : null;
            return (
              <Card key={p.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <CardTitle className="flex items-center gap-2 text-base">
                        {p.name}
                        <StatusBadge tone={OFFER_TONE[p.status]}>
                          {PROMOTION_STATUS_LABEL[p.status]}
                        </StatusBadge>
                      </CardTitle>
                      <CardDescription>
                        {describeOffer(p)}
                        {p.newCustomersOnly ? " New advertisers only." : ""}
                        {p.endsAt ? ` Ends ${new Date(p.endsAt).toLocaleDateString("en-KE")}.` : ""}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={() => setOfferForm(toForm(p))}>
                        Edit
                      </Button>
                      {p.status !== "active" ? (
                        <Button
                          size="sm"
                          onClick={() => void changeStatus(p, "active")}
                          disabled={setStatus.isPending}
                        >
                          Turn on
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void changeStatus(p, "paused")}
                          disabled={setStatus.isPending}
                        >
                          Pause
                        </Button>
                      )}
                      {p.status !== "ended" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void changeStatus(p, "ended")}
                          disabled={setStatus.isPending}
                        >
                          End
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {budgetPct != null ? (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Budget used</span>
                        <span>
                          {formatKes(p.issuedAmount)} of {formatKes(p.budgetAmount)}
                        </span>
                      </div>
                      <Progress value={budgetPct} />
                    </div>
                  ) : null}
                  <dl className="grid gap-3 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-muted-foreground">Advertisers rewarded</dt>
                      <dd className="font-medium">{p.redemptions}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Bonus spent (cost)</dt>
                      <dd className="font-medium">{formatKes(p.spentAmount)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Expired unused</dt>
                      <dd className="font-medium">{formatKes(p.expiredAmount)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Repeat top-ups since</dt>
                      <dd className="font-medium">{formatKes(p.cashAfter)}</dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>
            );
          })
        )}
      </section>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">Give bonus credit</CardTitle>
          <CardDescription>
            For win-backs, apologies or closing a deal. It goes into the advertiser's bonus balance
            straight away and every grant is recorded in the audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5 lg:col-span-2">
              <Label htmlFor="grant-org">Advertiser</Label>
              <Select
                value={grantForm.organizationId}
                onValueChange={(v) => setGrantForm((f) => ({ ...f, organizationId: v }))}
              >
                <SelectTrigger id="grant-org">
                  <SelectValue
                    placeholder={advertisers.length ? "Choose an advertiser" : "No advertisers yet"}
                  />
                </SelectTrigger>
                <SelectContent>
                  {advertisers.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name} · cash {formatKes(a.cash)} · bonus {formatKes(a.bonus)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="grant-amount">Amount (KES)</Label>
              <Input
                id="grant-amount"
                inputMode="decimal"
                value={grantForm.amount}
                onChange={(e) => setGrantForm((f) => ({ ...f, amount: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="grant-expiry">Expires after (days)</Label>
              <Input
                id="grant-expiry"
                inputMode="numeric"
                value={grantForm.expiryDays}
                onChange={(e) => setGrantForm((f) => ({ ...f, expiryDays: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
              <Label htmlFor="grant-note">Note (the advertiser sees this)</Label>
              <Input
                id="grant-note"
                placeholder="e.g. Sorry about the checkout problem, here's some credit on us"
                value={grantForm.note}
                onChange={(e) => setGrantForm((f) => ({ ...f, note: e.target.value }))}
              />
            </div>
          </div>
          <Button className="mt-4" onClick={() => void submitGrant()} disabled={grant.isPending}>
            {grant.isPending ? "Adding…" : "Add bonus credit"}
          </Button>
        </CardContent>
      </Card>

      <section className="mt-8 space-y-3">
        <h2 className="text-lg font-semibold tracking-tight">Recent bonus credit</h2>
        {credits.length ? (
          <DataTable
            columns={creditColumns}
            rows={credits}
            rowKey={(row) => row.id}
            caption="Recent bonus credit"
          />
        ) : (
          <EmptyState
            title="No bonus credit yet"
            description="Credit from offers and manual grants appears here."
          />
        )}
      </section>

      <Dialog open={Boolean(offerForm)} onOpenChange={(open) => !open && setOfferForm(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{offerForm?.id ? "Edit offer" : "New first top-up offer"}</DialogTitle>
            <DialogDescription>
              Changes apply to future top-ups only. Bonus already given keeps the terms it was given
              with.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              {field("name", "Name", "Advertisers see this on their wallet.")}
            </div>
            {field("percent", "Bonus (%)", "Share of the top-up given as bonus.")}
            {field("minTopup", "Minimum top-up (KES)", "Smaller top-ups get no bonus.")}
            {field("maxBonus", "Maximum bonus (KES)", "Per advertiser. Blank = no cap.")}
            {field(
              "expiryDays",
              "Bonus expires after (days)",
              "Unused bonus is removed after this.",
            )}
            {field(
              "budgetAmount",
              "Total budget (KES)",
              "Offer stops when this much bonus is given. Blank = no limit.",
            )}
            {field("endsAt", "End date (optional)", "Offer stops at the end of this day.", "date")}
            <div className="flex items-center gap-3 rounded-lg border p-3 sm:col-span-2">
              <Switch
                id="offer-new-only"
                checked={offerForm?.newCustomersOnly ?? true}
                onCheckedChange={(v) =>
                  setOfferForm((f) => (f ? { ...f, newCustomersOnly: v } : f))
                }
              />
              <Label htmlFor="offer-new-only" className="cursor-pointer">
                Only advertisers who have never topped up before
              </Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOfferForm(null)}>
              Cancel
            </Button>
            <Button onClick={() => void submitOffer()} disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save offer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(revokeTarget)} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove this bonus credit?</DialogTitle>
            <DialogDescription>
              {revokeTarget
                ? `${revokeTarget.organizationName} loses the ${formatKes(revokeTarget.remaining)} they haven't used yet. Anything already spent stays spent.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="revoke-reason">Reason (kept in the audit log)</Label>
            <Input
              id="revoke-reason"
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="e.g. duplicate account"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmRevoke()}
              disabled={revoke.isPending}
            >
              Remove credit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </WorkspaceGuard>
  );
}
