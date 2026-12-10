import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Globe,
  Globe2,
  MapPin,
  Megaphone,
  Monitor,
  Rocket,
  Settings,
  ShieldCheck,
  Smartphone,
  Target,
  TrendingUp,
  Wallet,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { PublicLayout } from "@/components/layout/public-layout";
import { pageMetadata } from "@/lib/seo";
import { Reveal } from "@/components/landing/reveal";
import { AdFormatExplorer } from "@/components/landing/ad-format-explorer";
import { EarningsCalculator } from "@/components/landing/earnings-calculator";
import { TrustTabs } from "@/components/landing/trust-tabs";
import {
  AdvertiserDashboardMock,
  PublisherDashboardMock,
  AnalyticsChartMock,
} from "@/components/landing/product-mockups";

export const Route = createFileRoute("/")({
  head: () =>
    pageMetadata({
      title: "TradeMall — Global Digital Advertising Network",
      description:
        "Launch targeted digital ad campaigns across supported markets worldwide. Choose CPC or CPM pricing, track campaign performance live, and help publishers monetize their websites.",
      path: "/",
      image: "/trademall-logo.png",
    }),
  component: Landing,
});

const ADVERTISER_STEPS = [
  {
    icon: Rocket,
    title: "Create your campaign",
    description: "Set your budget, upload creatives, and define your goals in minutes.",
  },
  {
    icon: Target,
    title: "Choose audience & budget",
    description: "Target by country, city, device, browser, and website category.",
  },
  {
    icon: TrendingUp,
    title: "Reach your customers",
    description: "Once approved, your ads go live across our verified publisher network.",
  },
];

const PUBLISHER_STEPS = [
  {
    icon: Globe,
    title: "Add your website",
    description: "Submit your domain, verify ownership, and get reviewed.",
  },
  {
    icon: Settings,
    title: "Install an ad zone",
    description: "Copy one line of embed code and paste it into your site.",
  },
  {
    icon: Wallet,
    title: "Earn from your traffic",
    description: "Earn revenue for every impression and click in real time.",
  },
];

const TARGETING_OPTIONS = [
  { icon: Globe2, label: "Country" },
  { icon: MapPin, label: "Region / County" },
  { icon: MapPin, label: "City" },
  { icon: Smartphone, label: "Device" },
  { icon: Monitor, label: "Browser" },
  { icon: Monitor, label: "OS" },
  { icon: Globe, label: "Category" },
  { icon: Calendar, label: "Schedule" },
];

function StepRow({
  step,
  icon: Icon,
  title,
  description,
  last = false,
}: {
  step: number;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  last?: boolean;
}) {
  return (
    <div className="flex gap-4 text-left">
      <div className="flex flex-col items-center">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-accent/40 bg-accent/10 text-accent">
          <Icon className="size-5" />
        </div>
        {!last && <div className="mt-2 w-px flex-1 bg-gradient-to-b from-accent/40 to-border" />}
      </div>
      <div className={last ? "pb-0" : "pb-8"}>
        <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{`Step ${step}`}</div>
        <h3 className="mt-1 text-base font-semibold text-foreground">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

function FeatureList({ items }: { items: string[] }) {
  return (
    <ul className="mt-8 grid gap-3 sm:grid-cols-2">
      {items.map((feature) => (
        <li key={feature} className="flex items-center gap-2 text-sm text-foreground">
          <CheckCircle2 className="size-4 shrink-0 text-success" />
          <span>{feature}</span>
        </li>
      ))}
    </ul>
  );
}

function SectionHeading({
  eyebrow,
  title,
  children,
  center = false,
}: {
  eyebrow: string;
  title: string;
  children?: React.ReactNode;
  center?: boolean;
}) {
  return (
    <div className={center ? "mx-auto max-w-2xl text-center" : "max-w-xl"}>
      <p className="text-eyebrow">{eyebrow}</p>
      <h2 className="mt-3 text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
        {title}
      </h2>
      {children && (
        <p className="mt-4 text-pretty text-base leading-relaxed text-muted-foreground">
          {children}
        </p>
      )}
    </div>
  );
}

/** Alternating section backgrounds give the long page a readable rhythm. */
const SECTION = "mx-auto max-w-7xl px-5 py-16 sm:px-6 lg:py-24";
const SURFACE = "border-y border-border bg-card/40";

function Landing() {
  return (
    <PublicLayout>
      {/* 1. Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-primary/10 via-mkt-blue/5 to-transparent" />
        <div
          className="absolute inset-0 -z-10 bg-mkt-grid opacity-40 [mask-image:radial-gradient(ellipse_at_top,black_20%,transparent_70%)]"
          aria-hidden
        />
        <div
          className="absolute -top-24 right-0 -z-10 size-[32rem] rounded-full bg-gradient-to-br from-mkt-blue/20 to-mkt-indigo/10 blur-3xl animate-mkt-float-slow"
          aria-hidden
        />
        <div className="mx-auto max-w-7xl px-5 pb-16 pt-14 sm:px-6 sm:pb-24 sm:pt-24 lg:pb-28">
          <div className="grid items-center gap-12 lg:grid-cols-[1.1fr_1fr] lg:gap-10">
            <div className="min-w-0 max-w-2xl">
              <p className="inline-flex items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
                <span
                  className="size-1.5 rounded-full bg-accent animate-mkt-pulse-dot"
                  aria-hidden
                />
                A digital advertising network without borders
              </p>
              <h1 className="mt-6 text-balance text-[2.5rem] font-semibold leading-[1.05] tracking-tight sm:text-6xl lg:text-[4.25rem]">
                Reach the audiences that matter{" "}
                <span className="text-accent">wherever they are.</span>
              </h1>
              <p className="mt-6 max-w-xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg">
                Launch campaigns across the markets you want to reach. Choose audiences by country,
                city, device and website category, set a budget you control, and track impressions
                and clicks from one live dashboard. Publishers can also join the network and
                monetize eligible website traffic.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button asChild size="lg" variant="brand">
                  <Link to="/auth">
                    Launch your first campaign
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outline">
                  <Link to="/auth">
                    Earn as a publisher
                    <ChevronRight className="size-4" />
                  </Link>
                </Button>
              </div>
              <ul className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
                {[
                  "Pay per click or per 1,000 views",
                  "No monthly fees",
                  "No long-term contracts",
                ].map((item) => (
                  <li key={item} className="flex items-center gap-1.5">
                    <CheckCircle2 className="size-4 text-success" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="relative min-w-0 lg:pl-6">
              <div
                className="absolute -inset-4 rounded-3xl bg-gradient-to-r from-primary/20 to-mkt-blue/20 blur-2xl"
                aria-hidden
              />
              <div className="relative rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-raise)] sm:p-8">
                <p className="text-eyebrow">The TradeMall ecosystem</p>
                <div className="mt-5 flex items-center justify-between gap-1.5 sm:gap-2">
                  {[
                    { icon: Megaphone, label: "Advertisers" },
                    { icon: ChevronRight, label: "" },
                    { icon: Globe2, label: "Publishers" },
                    { icon: ChevronRight, label: "" },
                    { icon: TrendingUp, label: "Audiences" },
                  ].map((item, i) =>
                    item.label ? (
                      <div
                        key={item.label}
                        className="flex min-w-0 flex-1 flex-col items-center gap-2 rounded-xl border border-border bg-background px-1.5 py-3 text-center animate-mkt-float sm:p-3"
                        style={{ animationDelay: `${i * 0.4}s` }}
                      >
                        <item.icon className="size-5 text-accent" />
                        <span className="truncate text-[11px] font-medium text-muted-foreground sm:text-xs">
                          {item.label}
                        </span>
                      </div>
                    ) : (
                      <ChevronRight key={i} className="size-4 shrink-0 text-muted-foreground/50" />
                    ),
                  )}
                </div>
                <p className="mt-4 text-center text-xs text-muted-foreground">
                  TradeMall connects the two sides of the marketplace
                </p>
                <div className="mt-6 grid grid-cols-3 gap-2 sm:gap-3">
                  {[
                    { icon: BarChart3, label: "Analytics" },
                    { icon: Target, label: "Targeting" },
                    { icon: ShieldCheck, label: "Brand Safety" },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex min-w-0 flex-col items-center gap-1.5 rounded-lg border border-border bg-muted/40 p-3 text-center"
                    >
                      <item.icon className="size-4 text-foreground/80" />
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. How it works */}
      <section className={SURFACE}>
        <div className={SECTION}>
          <Reveal className="mb-12">
            <SectionHeading eyebrow="How TradeMall works" title="Start in minutes" center />
          </Reveal>
          <div className="grid gap-6 lg:grid-cols-2">
            {[
              { label: "For advertisers", steps: ADVERTISER_STEPS },
              { label: "For publishers", steps: PUBLISHER_STEPS },
            ].map((group, g) => (
              <Reveal key={group.label} delay={g * 120}>
                <div className="h-full rounded-2xl border border-border bg-background p-6 sm:p-8">
                  <p className="text-eyebrow mb-6">{group.label}</p>
                  {group.steps.map((step, i) => (
                    <StepRow
                      key={step.title}
                      step={i + 1}
                      last={i === group.steps.length - 1}
                      {...step}
                    />
                  ))}
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* 3. For advertisers */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-gradient-to-br from-primary/5 via-mkt-blue/5 to-transparent" />
        <div className={SECTION}>
          <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <Reveal className="min-w-0">
              <SectionHeading
                eyebrow="For advertisers"
                title="Pay only for the audience you choose."
              >
                Build a campaign in minutes: pick your ad formats, target by country, city, device
                and browser, and set a budget you control. Pay per click (CPC) or per thousand
                impressions (CPM), then watch spend, clicks and CTR on one dashboard.
              </SectionHeading>
              <FeatureList
                items={[
                  "Targeted campaigns",
                  "Multiple ad formats",
                  "Country & city targeting",
                  "Campaign analytics",
                  "Flexible budgets",
                  "CPC & CPM campaigns",
                ]}
              />
              <div className="mt-8">
                <Button asChild size="lg" variant="brand">
                  <Link to="/auth">
                    Create a campaign
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
              </div>
            </Reveal>
            <Reveal delay={120} className="min-w-0">
              <AdvertiserDashboardMock />
            </Reveal>
          </div>
        </div>
      </section>

      {/* 4. Targeting + analytics (merged) */}
      <section className={SURFACE}>
        <div className={SECTION}>
          <Reveal className="mb-12">
            <SectionHeading
              eyebrow="Targeting & analytics"
              title="Reach the right people. See what's working."
              center
            >
              Target by country, county, city, device, browser, operating system, website category
              and schedule — then follow every impression and click in real time.
            </SectionHeading>
          </Reveal>
          <div className="grid gap-6 lg:grid-cols-2">
            <Reveal className="min-w-0">
              <div className="h-full rounded-2xl border border-border bg-background p-6 shadow-[var(--shadow-panel)]">
                <div className="flex items-center justify-between border-b border-border pb-4">
                  <div className="text-sm font-medium text-foreground">Audience targeting</div>
                  <div className="flex items-center gap-1.5 text-xs text-success">
                    <CheckCircle2 className="size-3.5" />8 dimensions
                  </div>
                </div>
                <div className="mt-5 grid grid-cols-2 gap-2.5">
                  {TARGETING_OPTIONS.map((option) => (
                    <div
                      key={option.label}
                      className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
                    >
                      <option.icon className="size-4 shrink-0 text-accent" />
                      <span className="truncate font-medium text-foreground">{option.label}</span>
                    </div>
                  ))}
                </div>
                <dl className="mt-5 space-y-2.5 border-t border-border pt-5 text-sm">
                  {[
                    { label: "Device", value: "Mobile, Desktop, Tablet" },
                    { label: "OS", value: "Android, iOS, Windows, macOS" },
                    { label: "Category", value: "News, Sports, Entertainment" },
                  ].map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-4">
                      <dt className="text-muted-foreground">{item.label}</dt>
                      <dd className="truncate text-right font-medium text-foreground">
                        {item.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </Reveal>
            <Reveal delay={120} className="min-w-0">
              <AnalyticsChartMock />
            </Reveal>
          </div>
        </div>
      </section>

      {/* 5. Ad formats */}
      <section>
        <div className={SECTION}>
          <Reveal className="mb-12">
            <SectionHeading eyebrow="Ad formats" title="Formats that fit every screen" center>
              From classic banners to responsive ads that adapt to any container, explore the
              formats your audience expects.
            </SectionHeading>
          </Reveal>
          <Reveal delay={100}>
            <AdFormatExplorer />
          </Reveal>
        </div>
      </section>

      {/* 6. For publishers */}
      <section className={SURFACE}>
        <div className={SECTION}>
          <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <Reveal className="order-2 min-w-0 lg:order-1">
              <PublisherDashboardMock />
            </Reveal>
            <Reveal delay={120} className="order-1 min-w-0 lg:order-2">
              <SectionHeading
                eyebrow="For publishers"
                title="Turn your website traffic into revenue."
              >
                Add your website, verify it, and paste one line of code to place an ad zone. Earn
                from every impression and click, follow your earnings in real time, and manage your
                zones and payouts from one dashboard.
              </SectionHeading>
              <FeatureList
                items={[
                  "Easy integration",
                  "Multiple ad formats",
                  "Real-time statistics",
                  "Reliable earnings",
                  "Flexible ad zones",
                  "Payout management",
                ]}
              />
              <div className="mt-8">
                <Button asChild size="lg" variant="brand">
                  <Link to="/auth">
                    Become a publisher
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* 7. Earnings estimator (follows the publisher pitch) */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-gradient-to-br from-success/5 via-transparent to-mkt-emerald/5" />
        <div className={SECTION}>
          <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <Reveal className="min-w-0">
              <SectionHeading
                eyebrow="For publishers"
                title="Estimate what your traffic could earn."
              >
                Drag the slider to match your monthly pageviews and see an estimate based on
                TradeMall's current, real rate card — the same numbers shown on our{" "}
                <Link
                  to="/pricing"
                  className="font-medium text-foreground underline underline-offset-4 hover:text-accent"
                >
                  pricing page
                </Link>
                .
              </SectionHeading>
            </Reveal>
            <Reveal delay={120} className="min-w-0">
              <EarningsCalculator />
            </Reveal>
          </div>
        </div>
      </section>

      {/* 8. Trust, with payment partner strip */}
      <section className={SURFACE}>
        <div className={SECTION}>
          <Reveal className="mb-12">
            <SectionHeading eyebrow="Trust & transparency" title="Transparent by design" center>
              Clear pricing, verified publishers and tracked delivery, for advertisers and
              publishers alike.
            </SectionHeading>
          </Reveal>
          <Reveal delay={100}>
            <TrustTabs />
          </Reveal>
          <Reveal delay={150} className="mt-10">
            <a
              href="https://payzaapi.co.ke"
              target="_blank"
              rel="noreferrer noopener"
              aria-label="Visit PayzaAPI website"
              className="group mx-auto flex max-w-2xl items-center gap-4 rounded-xl border border-border bg-background p-4 transition-colors hover:border-foreground/20"
            >
              <div className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-border bg-black p-1.5">
                <PartnerLogo src="/payzaapi-logo.webp" name="PayzaAPI" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">
                  Local payments through our partner PayzaAPI
                </p>
                <p className="text-xs text-muted-foreground">
                  Convenient local payment options in the markets it serves
                </p>
              </div>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-1 group-hover:text-foreground" />
            </a>
          </Reveal>
        </div>
      </section>

      {/* 9. Final CTA */}
      <section className="relative overflow-hidden bg-mkt-navy py-20 sm:py-28">
        <div className="absolute inset-0 -z-10 bg-mkt-grid opacity-30" aria-hidden />
        <div
          className="absolute -bottom-24 left-1/2 -z-10 h-72 w-[42rem] -translate-x-1/2 rounded-full bg-gradient-to-r from-mkt-blue/25 via-mkt-indigo/20 to-mkt-emerald/20 blur-3xl"
          aria-hidden
        />
        <div className="mx-auto max-w-3xl px-5 text-center sm:px-6">
          <Reveal>
            <p className="text-eyebrow text-slate-400">Advertising without borders</p>
            <h2 className="mt-3 text-balance text-3xl font-semibold tracking-tight text-white sm:text-5xl">
              Take your campaigns beyond borders.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-pretty text-base leading-relaxed text-slate-400">
              Reach audiences in the markets that matter to your business. Launch a campaign or
              start monetizing your website with TradeMall.
            </p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <Button asChild size="lg" variant="brand">
                <Link to="/auth">
                  Start advertising
                  <ArrowRight className="size-4" />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white"
              >
                <Link to="/auth">
                  Monetize your website
                  <ChevronRight className="size-4" />
                </Link>
              </Button>
            </div>
          </Reveal>
        </div>
      </section>
    </PublicLayout>
  );
}

/**
 * Partner logo with a graceful fallback. If the file is missing or fails to load
 * (React can miss an img "error" that fires before hydration, so we also check
 * the element after mount) we show the partner's name instead of a broken image.
 */
function PartnerLogo({ src, name }: { src: string; name: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, []);

  if (failed) {
    return (
      <span className="px-1 text-center text-sm font-semibold leading-tight text-white">
        {name}
      </span>
    );
  }
  return (
    <img
      ref={ref}
      src={src}
      alt={`${name} logo`}
      className="size-full object-contain"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}
