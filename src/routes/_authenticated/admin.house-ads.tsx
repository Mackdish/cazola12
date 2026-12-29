import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/patterns/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/patterns/states";
import { StatusBadge } from "@/components/patterns/status-badge";
import { WorkspaceGuard } from "@/components/shell/workspace-guard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { HOUSE_AD_SIZES } from "@/lib/house-ads-domain";
import {
  adminCreateHouseAd,
  adminDeleteHouseAd,
  adminListHouseAds,
  adminUpdateHouseAd,
  type HouseAdView,
} from "@/lib/house-ads.functions";

export const Route = createFileRoute("/_authenticated/admin/house-ads")({
  head: () => ({
    meta: [
      { title: "House ads — Platform Admin — TradeMall" },
      { name: "description", content: "TradeMall's own adverts that fill empty publisher zones." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminHouseAds,
});

const EMPTY_FORM = {
  name: "",
  size: "300x250" as (typeof HOUSE_AD_SIZES)[number],
  creativeUrl: "",
  clickUrl: "",
  altText: "",
  weight: "1",
};

function AdminHouseAds() {
  const qc = useQueryClient();
  const list = useServerFn(adminListHouseAds);
  const create = useServerFn(adminCreateHouseAd);
  const update = useServerFn(adminUpdateHouseAd);
  const remove = useServerFn(adminDeleteHouseAd);
  const ads = useQuery({ queryKey: ["admin", "house-ads"], queryFn: () => list() });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["admin", "house-ads"] });

  const [form, setForm] = useState(EMPTY_FORM);
  const createMutation = useMutation({
    mutationFn: () =>
      create({
        data: {
          name: form.name.trim(),
          size: form.size,
          creativeUrl: form.creativeUrl.trim(),
          clickUrl: form.clickUrl.trim(),
          altText: form.altText.trim(),
          weight: Math.max(1, Math.min(100, Number(form.weight) || 1)),
        },
      }),
    onSuccess: () => {
      toast.success("House ad created. It can appear in matching zones within a minute.");
      setForm(EMPTY_FORM);
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't create the house ad."),
  });
  const updateMutation = useMutation({
    mutationFn: (v: { id: string; active?: boolean; weight?: number }) => update({ data: v }),
    onSuccess: refresh,
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't update the house ad."),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => remove({ data: { id } }),
    onSuccess: () => {
      toast.success("House ad deleted.");
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't delete the house ad."),
  });

  const rows = ads.data ?? [];
  const activeSizes = new Set(
    rows.filter((r) => r.active && r.width && r.height).map((r) => `${r.width}x${r.height}`),
  );

  return (
    <WorkspaceGuard workspace="admin">
      <PageHeader
        eyebrow="Platform Admin"
        title="House ads"
        description="TradeMall's own adverts. They fill a publisher's zone whenever no paid advert is eligible, so slots are never empty. Nobody is charged and no publisher earnings are recorded for them."
      />

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="text-base">Create a house ad</CardTitle>
          <CardDescription>
            Upload the image somewhere public first (or use a file in the site's /house-ads folder),
            then paste its https link. Make one ad per size you want covered; zones only get an ad
            of their exact size, and responsive zones prefer 300×250.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ha-name">Name (admin only)</Label>
              <Input
                id="ha-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ha-size">Size</Label>
              <Select
                value={form.size}
                onValueChange={(v) => setForm({ ...form, size: v as typeof form.size })}
              >
                <SelectTrigger id="ha-size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {HOUSE_AD_SIZES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s.replace("x", " × ")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="ha-image">Image URL (https)</Label>
              <Input
                id="ha-image"
                placeholder="https://trademall.co.ke/house-ads/your-banner.png"
                value={form.creativeUrl}
                onChange={(e) => setForm({ ...form, creativeUrl: e.target.value })}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="ha-click">Link when clicked (https)</Label>
              <Input
                id="ha-click"
                placeholder="https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad"
                value={form.clickUrl}
                onChange={(e) => setForm({ ...form, clickUrl: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ha-alt">Alt text (read by screen readers)</Label>
              <Input
                id="ha-alt"
                value={form.altText}
                onChange={(e) => setForm({ ...form, altText: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ha-weight">Rotation weight (1–100)</Label>
              <Input
                id="ha-weight"
                inputMode="numeric"
                value={form.weight}
                onChange={(e) => setForm({ ...form, weight: e.target.value })}
              />
            </div>
          </div>
          {form.creativeUrl.startsWith("https://") ? (
            <div className="mt-4">
              <p className="mb-2 text-xs text-muted-foreground">Preview</p>
              <img src={form.creativeUrl} alt="" className="max-h-40 rounded border" />
            </div>
          ) : null}
          <Button
            className="mt-4"
            onClick={() => createMutation.mutate()}
            disabled={createMutation.isPending}
          >
            {createMutation.isPending ? "Creating…" : "Create house ad"}
          </Button>
        </CardContent>
      </Card>

      <section className="mt-8 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold tracking-tight">Your house ads</h2>
          <p className="text-xs text-muted-foreground">
            Sizes covered: {activeSizes.size ? [...activeSizes].join(", ") : "none"}
          </p>
        </div>
        {ads.isLoading ? (
          <LoadingState rows={4} label="Loading house ads" />
        ) : ads.error ? (
          <ErrorState
            title="Couldn't load house ads"
            message={ads.error.message}
            onRetry={() => void ads.refetch()}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No house ads yet"
            description="Create one above to fill empty zones."
          />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((ad) => (
              <HouseAdCard
                key={ad.id}
                ad={ad}
                busy={updateMutation.isPending || deleteMutation.isPending}
                onToggle={(active) => updateMutation.mutate({ id: ad.id, active })}
                onWeight={(weight) => updateMutation.mutate({ id: ad.id, weight })}
                onDelete={() => {
                  if (window.confirm(`Delete "${ad.name}"? This can't be undone.`))
                    deleteMutation.mutate(ad.id);
                }}
              />
            ))}
          </div>
        )}
      </section>
    </WorkspaceGuard>
  );
}

function HouseAdCard({
  ad,
  busy,
  onToggle,
  onWeight,
  onDelete,
}: {
  ad: HouseAdView;
  busy: boolean;
  onToggle: (active: boolean) => void;
  onWeight: (weight: number) => void;
  onDelete: () => void;
}) {
  const [weight, setWeight] = useState(String(ad.weight));
  const size = ad.width && ad.height ? `${ad.width} × ${ad.height}` : "No size";
  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-medium">{ad.name}</p>
            <p className="text-xs text-muted-foreground">{size}</p>
          </div>
          <StatusBadge tone={ad.active ? "active" : "neutral"}>
            {ad.active ? "Showing" : "Off"}
          </StatusBadge>
        </div>
        <div className="overflow-x-auto rounded border bg-muted/40 p-2">
          <img
            src={ad.creativeUrl}
            alt={ad.altText}
            className="max-h-44 max-w-full"
            loading="lazy"
          />
        </div>
        <p className="truncate text-xs text-muted-foreground" title={ad.clickUrl}>
          Links to {ad.clickUrl}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={ad.active} onCheckedChange={onToggle} disabled={busy} /> Show in empty
            zones
          </label>
          <div className="flex items-center gap-2">
            <Label htmlFor={`w-${ad.id}`} className="text-xs">
              Weight
            </Label>
            <Input
              id={`w-${ad.id}`}
              className="h-8 w-16"
              inputMode="numeric"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              onBlur={() => {
                const n = Math.max(0, Math.min(100, Math.round(Number(weight))));
                if (Number.isFinite(n) && n !== ad.weight) onWeight(n);
              }}
            />
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto text-destructive"
            onClick={onDelete}
            disabled={busy}
          >
            Delete
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
