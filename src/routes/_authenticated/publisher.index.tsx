import { useMemo } from "react";
import { SetupChecklist } from "@/components/patterns/setup-checklist";
import { publisherSetup } from "@/lib/setup-checklist";
import { createFileRoute, Link } from "@tanstack/react-router";
import { format } from "date-fns";
import {
  Coins,
  Globe,
  Image,
  TrendingUp,
  Eye,
  MousePointerClick,
  Wallet,
  Activity,
  Megaphone,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MetricCard } from "@/components/patterns/metric-card";
import { PageHeader } from "@/components/patterns/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/patterns/states";
import { WorkspaceGuard } from "@/components/shell/workspace-guard";
import { useAdZones, usePublisherOrg, useWebsites } from "@/hooks/use-publisher";
import { usePublisherAnalytics } from "@/hooks/use-analytics";
import { useBillingSettings, useWallet } from "@/hooks/use-billing";
import { categoryLabel } from "@/lib/publisher-domain";
import { formatCurrency } from "@/lib/advertiser-domain";

export const Route = createFileRoute("/_authenticated/publisher/")({
  head: () => ({
    meta: [
      { title: "Publisher overview — TradeMall" },
      {
        name: "description",
        content: "Monitor website verification, ad zone performance and accrued revenue.",
      },
      { property: "og:title", content: "Publisher overview — TradeMall" },
      {
        property: "og:description",
        content: "Monitor website verification, ad zone performance and accrued revenue.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PublisherOverview,
});

const DEFAULT_DATE_RANGE = {
  from: format(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000), "yyyy-MM-dd"),
  to: format(new Date(), "yyyy-MM-dd"),
};

function PublisherOverview() {
  const { organizationId } = usePublisherOrg();
  const {
    data: websites,
    isLoading: loadingWebsites,
    error: websitesError,
  } = useWebsites(organizationId);
  const { data: zones, isLoading: loadingZones, error: zonesError } = useAdZones(organizationId);
  const wallet = useWallet(organizationId);
  const billing = useBillingSettings();
  const analytics = usePublisherAnalytics({
    organizationId: organizationId!,
    dateRange: DEFAULT_DATE_RANGE,
  });
  const currency = billing.data?.currency ?? "KES";
  const isLoading = loadingWebsites || loadingZones;
  const error = websitesError || zonesError;
  const verifiedWebsites = useMemo(
    () => (websites ?? []).filter((website) => website.verification_status === "verified"),
    [websites],
  );
  const activeZones = useMemo(
    () => (zones ?? []).filter((zone) => zone.status === "active"),
    [zones],
  );
  const summary = analytics.data?.summary;
  const houseAds = analytics.data?.houseAds;
  const balance = wallet.data?.balance ?? 0;
  const paidViews = Number(summary?.impressions ?? 0);
  const houseViews = Number(houseAds?.impressions ?? 0);
  // Share of the ad views on your sites that were paid ads (the rest were free
  // TradeMall house ads filling empty slots). A real fill measure, unlike the
  // old "fill rate" card, which showed the click rate.
  const paidShare = paidViews + houseViews > 0 ? paidViews / (paidViews + houseViews) : null;
  const setup = publisherSetup({
    websites: websites?.length ?? 0,
    approvedWebsites: (websites ?? []).filter(
      (w) => (w as { approval_status?: string }).approval_status === "approved",
    ).length,
    websitesInReview: (websites ?? []).filter(
      (w) => (w as { approval_status?: string }).approval_status === "pending",
    ).length,
    adZones: zones?.length ?? 0,
    impressions: paidViews + houseViews,
  });
  // New publishers see the setup steps instead of ten empty number cards.
  const hasActivity = (zones?.length ?? 0) > 0 || paidViews + houseViews > 0;

  if (isLoading)
    return (
      <WorkspaceGuard workspace="publisher">
        <LoadingState rows={4} label="Loading overview" />
      </WorkspaceGuard>
    );
  if (error)
    return (
      <WorkspaceGuard workspace="publisher">
        <ErrorState
          title="Couldn't load overview"
          message={error.message}
          onRetry={() => window.location.reload()}
        />
      </WorkspaceGuard>
    );

  return (
    <WorkspaceGuard workspace="publisher">
      <PageHeader
        eyebrow="Publisher"
        title="Dashboard"
        description="Monitor your website performance, ad zone revenue, and earnings."
        actions={
          <div className="flex gap-2">
            <Button asChild size="sm" variant="outline">
              <Link to="/publisher/placements">Manage placements</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/publisher/websites">Manage websites</Link>
            </Button>
          </div>
        }
      />
      <SetupChecklist title="Start earning from your website" progress={setup} />
      {hasActivity ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <MetricCard
              label="Paid ad views (30d)"
              value={summary?.impressions?.toLocaleString() ?? "—"}
              hint={`Times readers saw paid ads · ${summary?.clicks?.toLocaleString() ?? 0} clicks`}
              icon={<Eye className="size-4" />}
            />
            <MetricCard
              label="Click rate (CTR)"
              value={summary?.ctr ? `${(summary.ctr * 100).toFixed(2)}%` : "—"}
              hint="Out of 100 views, how many clicked"
              icon={<MousePointerClick className="size-4" />}
            />
            <MetricCard
              label="Earnings (30d)"
              value={summary?.earnings ? formatCurrency(summary.earnings, currency) : "—"}
              hint={
                summary?.rpm
                  ? `${formatCurrency(summary.rpm, currency)} per 1,000 views`
                  : "What you earned from paid ads"
              }
              icon={<Coins className="size-4" />}
            />
            <MetricCard
              label="Ready to withdraw"
              value={formatCurrency(balance, currency)}
              hint="Paid to your M-Pesa on payout"
              icon={<Wallet className="size-4" />}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <MetricCard
              label="Websites"
              value={String(websites?.length ?? 0)}
              hint={`${verifiedWebsites.length} verified`}
              icon={<Globe className="size-4" />}
            />
            <MetricCard
              label="Ad zones"
              value={String(zones?.length ?? 0)}
              hint={`${activeZones.length} active`}
              icon={<Image className="size-4" />}
            />
            <MetricCard
              label="Earnings per 1,000 views (RPM)"
              value={summary?.rpm ? formatCurrency(summary.rpm, currency) : "—"}
              hint="Higher means each reader earns you more"
              icon={<TrendingUp className="size-4" />}
            />
            <MetricCard
              label="Paid ad share"
              value={paidShare === null ? "—" : `${(paidShare * 100).toFixed(0)}%`}
              hint="Of all ad views on your sites, how many were paid ads"
              icon={<Activity className="size-4" />}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <MetricCard
              label="Free TradeMall ad views (30d)"
              value={houseAds ? houseAds.impressions.toLocaleString() : "—"}
              hint="Shown in empty slots when no paid ad is available · unpaid"
              icon={<Megaphone className="size-4" />}
            />
            <MetricCard
              label="Free TradeMall ad clicks (30d)"
              value={houseAds ? houseAds.clicks.toLocaleString() : "—"}
              hint={
                houseAds?.impressions
                  ? `CTR ${(houseAds.ctr * 100).toFixed(2)}%`
                  : "Not included in earnings"
              }
              icon={<MousePointerClick className="size-4" />}
            />
          </div>
        </>
      ) : null}
      {websites?.length === 0 ? (
        <EmptyState
          icon={<Globe className="size-5" />}
          title="No websites added yet"
          description="Add a website to start the verification process and create ad zones."
          action={
            <Button asChild size="sm">
              <Link to="/publisher/websites">Add your first website</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">Your websites</p>
            <Button asChild size="sm" variant="ghost">
              <Link to="/publisher/websites">View all</Link>
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(websites ?? []).slice(0, 6).map((website) => (
              <Link
                key={website.id}
                to="/publisher/websites/$websiteId"
                params={{ websiteId: website.id }}
                className="rounded-lg border border-border p-4 transition-colors hover:bg-muted/40"
              >
                <p className="font-medium">{website.name}</p>
                <p className="text-xs text-muted-foreground">{website.domain}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {categoryLabel(website.category)}
                </p>
              </Link>
            ))}
          </div>
        </div>
      )}
    </WorkspaceGuard>
  );
}
