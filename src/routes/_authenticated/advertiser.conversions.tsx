import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Loader2, Plus, Target } from "lucide-react";
import { toast } from "sonner";

import { CodeBlock } from "@/components/publisher/copy-button";
import { DataTable, type DataTableColumn } from "@/components/patterns/data-table";
import { PageHeader } from "@/components/patterns/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/patterns/states";
import { StatusBadge } from "@/components/patterns/status-badge";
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
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAdvertiserOrg } from "@/hooks/use-advertiser";
import {
  useConversionReport,
  useCreateConversionAction,
  useSaveConversionAction,
} from "@/hooks/use-conversions";
import { formatCurrency } from "@/lib/advertiser-domain";
import {
  CONVERSION_CATEGORIES,
  conversionMetrics,
  defaultCounting,
  tagSnippets,
  tagStatus,
  type CampaignConversionRow,
  type ConversionCategory,
  type Counting,
} from "@/lib/conversion-domain";
import { toFriendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/advertiser/conversions")({
  head: () => ({
    meta: [
      { title: "Conversions — Advertiser — TradeMall" },
      {
        name: "description",
        content: "Track sales, sign-ups and enquiries from your TradeMall ads.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ConversionsPage,
});

type ActionRow = NonNullable<ReturnType<typeof useConversionReport>["data"]>["actions"][number];

function origin(): string {
  return typeof window === "undefined" ? "https://trademall.co.ke" : window.location.origin;
}

function ConversionsPage() {
  const { organizationId } = useAdvertiserOrg();
  const report = useConversionReport(organizationId, 30);
  const save = useSaveConversionAction();
  const [openTag, setOpenTag] = useState<string | null>(null);

  const actions = report.data?.actions ?? [];
  const campaigns = report.data?.campaigns ?? [];

  const actionColumns: DataTableColumn<ActionRow>[] = [
    {
      id: "name",
      header: "Conversion action",
      cell: (row) => (
        <div className="min-w-0">
          <p className="font-medium">{row.name}</p>
          <p className="text-xs text-muted-foreground">
            {CONVERSION_CATEGORIES.find((c) => c.value === row.category)?.label} ·{" "}
            {row.counting === "every" ? "Every conversion" : "One per click"} · {row.windowDays}-day
            window
          </p>
        </div>
      ),
    },
    {
      id: "status",
      header: "Tag",
      cell: (row) => {
        if (row.status === "paused") return <StatusBadge tone="info">Paused</StatusBadge>;
        const status = tagStatus(row.lastSeenAt);
        return status === "active" ? (
          <StatusBadge tone="active">Tag active</StatusBadge>
        ) : status === "inactive" ? (
          <StatusBadge tone="suspended">No recent activity</StatusBadge>
        ) : (
          <StatusBadge tone="pending">Waiting for tag</StatusBadge>
        );
      },
    },
    {
      id: "conversions",
      header: "Conversions (30d)",
      align: "right",
      cell: (row) => <span className="text-numeric">{row.conversions.toLocaleString()}</span>,
    },
    {
      id: "value",
      header: "Value (30d)",
      align: "right",
      cell: (row) => <span className="text-numeric">{formatCurrency(row.value, "KES")}</span>,
    },
    {
      id: "actions",
      header: "",
      align: "right",
      cell: (row) => (
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setOpenTag(openTag === row.id ? null : row.id)}
          >
            {openTag === row.id ? "Hide tag" : "Get tag"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={save.isPending}
            onClick={async () => {
              try {
                await save.mutateAsync({
                  actionId: row.id,
                  status: row.status === "active" ? "paused" : "active",
                });
              } catch (error) {
                toast.error(toFriendlyError(error).message);
              }
            }}
          >
            {row.status === "active" ? "Pause" : "Resume"}
          </Button>
        </div>
      ),
    },
  ];

  const campaignColumns: DataTableColumn<CampaignConversionRow>[] = [
    {
      id: "name",
      header: "Campaign",
      cell: (row) => <span className="font-medium">{row.name}</span>,
    },
    {
      id: "clicks",
      header: "Clicks",
      align: "right",
      cell: (row) => <Num>{row.clicks.toLocaleString()}</Num>,
    },
    {
      id: "conversions",
      header: "Conversions",
      align: "right",
      cell: (row) => <Num>{row.conversions.toLocaleString()}</Num>,
    },
    {
      id: "rate",
      header: "Conv. rate",
      align: "right",
      cell: (row) => {
        const m = conversionMetrics(row);
        return (
          <Num>{m.conversionRate === null ? "—" : `${(m.conversionRate * 100).toFixed(1)}%`}</Num>
        );
      },
    },
    {
      id: "cpa",
      header: "Cost / conv.",
      align: "right",
      cell: (row) => {
        const m = conversionMetrics(row);
        return (
          <Num>
            {m.costPerConversion === null ? "—" : formatCurrency(m.costPerConversion, "KES")}
          </Num>
        );
      },
    },
    {
      id: "value",
      header: "Value",
      align: "right",
      cell: (row) => <Num>{formatCurrency(row.value, "KES")}</Num>,
    },
    {
      id: "roas",
      header: "Value / cost",
      align: "right",
      cell: (row) => {
        const m = conversionMetrics(row);
        return <Num>{m.valuePerCost === null ? "—" : `${m.valuePerCost.toFixed(2)}×`}</Num>;
      },
    },
  ];

  const snippets = tagSnippets(
    origin(),
    actions.find((a) => a.id === openTag)?.key ?? "ca_xxxxxxxxxxxx",
  );

  return (
    <WorkspaceGuard workspace="advertiser">
      <PageHeader
        eyebrow="Advertiser"
        title="Conversions"
        description="See which ads bring sales, sign-ups and enquiries, not just clicks."
        actions={organizationId ? <NewActionDialog organizationId={organizationId} /> : null}
      />

      {report.isLoading ? (
        <LoadingState rows={3} label="Loading conversions" />
      ) : report.error ? (
        <ErrorState
          title="Couldn't load conversions"
          message={report.error.message}
          onRetry={() => void report.refetch()}
        />
      ) : actions.length === 0 ? (
        <div className="space-y-4">
          <EmptyState
            icon={<Target className="size-5" />}
            title="Track what happens after the click"
            description="Create a conversion action, such as a purchase or an enquiry, then add the TradeMall tag to your website. You'll see which campaigns bring results and what each one costs."
            action={organizationId ? <NewActionDialog organizationId={organizationId} /> : null}
          />
          <HowItWorks />
        </div>
      ) : (
        <div className="space-y-6">
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base">1. Add the TradeMall tag to every page</CardTitle>
              <CardDescription>
                Paste this once, before &lt;/head&gt;, on every page of your website (in WordPress,
                use a header-scripts plugin). It remembers which TradeMall ad a visitor came from.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CodeBlock value={snippets.site} />
            </CardContent>
          </Card>

          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base">2. Mark your conversion pages</CardTitle>
              <CardDescription>
                Click "Get tag" on an action and put its snippet on the page people see after they
                convert, e.g. your "Thank you" or "Order received" page.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <DataTable columns={actionColumns} rows={actions} rowKey={(row) => row.id} />
              {openTag ? (
                <div className="space-y-4 rounded-lg border p-4">
                  <CodeBlock label="On the conversion page" value={snippets.onPage} />
                  <CodeBlock
                    label="With an order value and id (optional, for shops)"
                    value={snippets.withValue}
                  />
                  <p className="text-xs text-muted-foreground">
                    Replace 2500 and ORDER-123 with the real amount (KES) and order number from your
                    checkout. The order number stops the same order being counted twice.
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base">Results by campaign (last 30 days)</CardTitle>
              <CardDescription>
                Conversions are credited to the ad clicked, up to each action's window after the
                click. New conversions appear within a minute.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {campaigns.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No clicks or conversions in the last 30 days yet.
                </p>
              ) : (
                <DataTable
                  columns={campaignColumns}
                  rows={campaigns}
                  rowKey={(row) => row.campaignId}
                />
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </WorkspaceGuard>
  );
}

function Num({ children }: { children: React.ReactNode }) {
  return <span className="text-numeric">{children}</span>;
}

function HowItWorks() {
  const steps = [
    ["Someone clicks your ad", "TradeMall adds a private click code to your link."],
    ["They land on your website", "The TradeMall tag remembers the code on your site."],
    ["They buy, sign up or contact you", "The tag on your thank-you page reports the conversion."],
    ["You see what works", "Conversions, cost per conversion and value, per campaign."],
  ];
  return (
    <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {steps.map(([title, body], i) => (
        <li key={title} className="rounded-lg border p-4">
          <span className="mb-2 flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
            {i + 1}
          </span>
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{body}</p>
        </li>
      ))}
    </ol>
  );
}

function NewActionDialog({ organizationId }: { organizationId: string }) {
  const create = useCreateConversionAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<ConversionCategory>("purchase");
  const [value, setValue] = useState("");
  const [counting, setCounting] = useState<Counting | null>(null);
  const [windowDays, setWindowDays] = useState(30);
  const effectiveCounting = counting ?? defaultCounting(category);

  async function submit() {
    if (name.trim().length < 2)
      return void toast.error('Give the action a name, e.g. "Order placed".');
    const amount = value.trim() ? Number(value) : null;
    if (amount !== null && (!Number.isFinite(amount) || amount < 0))
      return void toast.error("Enter a valid value, or leave it empty.");
    try {
      await create.mutateAsync({
        organizationId,
        name: name.trim(),
        category,
        defaultValue: amount,
        counting: effectiveCounting,
        windowDays,
      });
      toast.success("Conversion action created. Now add the tag to your website.");
      setOpen(false);
      setName("");
      setValue("");
      setCounting(null);
    } catch (error) {
      toast.error(toFriendlyError(error, "We couldn't create that action").message);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="size-4" /> New conversion action
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New conversion action</DialogTitle>
          <DialogDescription>What counts as a result for your business?</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2">
            {CONVERSION_CATEGORIES.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-pressed={category === c.value}
                onClick={() => {
                  setCategory(c.value);
                  setCounting(null);
                }}
                className={cn(
                  "rounded-lg border p-2.5 text-left transition-colors",
                  category === c.value ? "border-primary bg-primary/10" : "hover:bg-muted/50",
                )}
              >
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  {category === c.value ? <CheckCircle2 className="size-3.5 text-primary" /> : null}
                  {c.label}
                </p>
                <p className="text-xs text-muted-foreground">{c.hint}</p>
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ca-name">Name</Label>
            <Input
              id="ca-name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                category === "purchase"
                  ? "Order placed"
                  : category === "lead"
                    ? "Quote requested"
                    : "Sign-up"
              }
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ca-value">Value per conversion (KES, optional)</Label>
              <Input
                id="ca-value"
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Used when the page doesn't send an amount.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ca-window">Count conversions up to</Label>
              <select
                id="ca-window"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={windowDays}
                onChange={(e) => setWindowDays(Number(e.target.value))}
              >
                {[7, 14, 30, 60, 90].map((d) => (
                  <option key={d} value={d}>
                    {d} days after the click
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Count</Label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ["every", "Every conversion", "Best for purchases"],
                  ["one", "One per click", "Best for leads and sign-ups"],
                ] as const
              ).map(([v, title, hint]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={effectiveCounting === v}
                  onClick={() => setCounting(v)}
                  className={cn(
                    "rounded-lg border p-2.5 text-left",
                    effectiveCounting === v ? "border-primary bg-primary/10" : "hover:bg-muted/50",
                  )}
                >
                  <p className="text-sm font-medium">{title}</p>
                  <p className="text-xs text-muted-foreground">{hint}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={create.isPending}>
            {create.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
