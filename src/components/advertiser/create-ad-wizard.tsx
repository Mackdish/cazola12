import { useEffect, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Rocket,
  Smartphone,
  Sparkles,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import { CreativePreview } from "@/components/advertiser/creative-preview";
import { MpesaTopUp } from "@/components/advertiser/mpesa-topup";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  useAdvertiserProfile,
  useCreateAd,
  useCreateCampaign,
  useSaveAdvertiserProfile,
  useSaveCampaign,
  useSetCampaignStatus,
  useUploadCreative,
} from "@/hooks/use-advertiser";
import { useAiGenerateAdCreative } from "@/hooks/use-ai-ad-creative";
import { useAiGenerateAdImage } from "@/hooks/use-ai-image";
import { useBillingSettings, useSupportedCurrencies, useWallet } from "@/hooks/use-billing";
import { useAuth } from "@/lib/auth-context";
import { formatCurrency, normalizeDestinationUrl, type AdFormat } from "@/lib/advertiser-domain";
import {
  DURATION_OPTIONS,
  dailyBudgetOptions,
  defaultCampaignName,
  formatForImage,
  planBudget,
  suggestedTopUp,
  type WizardPricing,
} from "@/lib/create-ad-wizard";
import { fetchCampaignDetail } from "@/lib/advertiser.functions";
import { toFriendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";

const STEPS = ["Your business", "Budget", "Banner", "Review"] as const;

type Banner = { assetId: string; format: AdFormat };
type AiCopy = { headlines: string[]; descriptions: string[]; cta: string; longHeadline: string };

/**
 * "Create an ad": one guided flow from nothing to a campaign in review.
 * 1. business + link  2. daily budget (bid set automatically)
 * 3. banner (upload or AI)  4. review, optional M-Pesa top-up, submit.
 * Uses the same server calls as the individual Campaigns / Ads / Creatives
 * pages, which stay available for advanced use.
 */
export function CreateAdWizard({
  organizationId,
  open,
  onOpenChange,
}: {
  organizationId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user } = useAuth();
  const profile = useAdvertiserProfile(organizationId);
  const settings = useBillingSettings();
  const wallet = useWallet(organizationId);
  const currencies = useSupportedCurrencies();
  const saveProfile = useSaveAdvertiserProfile();
  const createCampaign = useCreateCampaign();
  const saveCampaign = useSaveCampaign();
  const uploadCreative = useUploadCreative();
  const aiCopy = useAiGenerateAdCreative();
  const aiImage = useAiGenerateAdImage();
  const createAd = useCreateAd();
  const setStatus = useSetCampaignStatus();
  const loadCampaign = useServerFn(fetchCampaignDetail);

  const [step, setStep] = useState(0);
  const [businessName, setBusinessName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [link, setLink] = useState("");
  const [daily, setDaily] = useState<number | null>(null);
  const [customDaily, setCustomDaily] = useState("");
  const [days, setDays] = useState<number>(14);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [copy, setCopy] = useState<AiCopy | null>(null);
  const [headline, setHeadline] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [adId, setAdId] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const hasProfile = Boolean(profile.data);
  const pricing: WizardPricing = {
    minimumDailyBudget: Number(settings.data?.minimumDailyBudget ?? 100),
    campaignMinimumBudget: Number(settings.data?.campaignMinimumBudget ?? 300),
    startingCpc: Number(settings.data?.startingCpc ?? 5),
    defaultBidAmount: Number(settings.data?.defaultBidAmount ?? 5),
    maximumBidAmount: Number(settings.data?.maximumBidAmount ?? 10_000),
  };
  const options = dailyBudgetOptions(pricing);
  const dailyBudget = customDaily ? Number(customDaily) : (daily ?? options[1] ?? 500);
  const plan = planBudget(pricing, dailyBudget, days);
  const balance = Number(wallet.data?.balance ?? 0);
  const minimumDeposit = Number(
    (currencies.data ?? []).find((c) => c.currencyCode === "KES")?.minimumDeposit ?? 0,
  );
  const topUp = suggestedTopUp(plan, balance, minimumDeposit);
  const brand = (profile.data?.business_name as string | undefined) || businessName;
  const destination = normalizeDestinationUrl(link);

  // Prefill from what we already know.
  useEffect(() => {
    if (!open) return;
    setBusinessName((v) => v || String(profile.data?.business_name ?? ""));
    setContactEmail((v) => v || String(profile.data?.contact_email ?? user?.email ?? ""));
  }, [open, profile.data, user?.email]);

  function reset() {
    setStep(0);
    setLink("");
    setDaily(null);
    setCustomDaily("");
    setDays(14);
    setCampaignId(null);
    setBanner(null);
    setCopy(null);
    setHeadline("");
    setAdId(null);
    setSubmitted(false);
    setShowTopUp(false);
  }

  function close(next: boolean) {
    if (!next && submitted) reset();
    onOpenChange(next);
  }

  async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(label);
    try {
      return await fn();
    } catch (error) {
      toast.error(toFriendlyError(error, "Something went wrong").message);
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  // Step 1 → 2
  async function nextFromBusiness(): Promise<void> {
    if (!organizationId) return void toast.error("Your advertiser account isn't ready yet.");
    if (!hasProfile && businessName.trim().length < 2)
      return void toast.error("Enter your business name.");
    if (!hasProfile && !/^\S+@\S+\.\S+$/.test(contactEmail.trim()))
      return void toast.error("Enter a contact email.");
    if (!destination)
      return void toast.error(
        "Enter the web page people should visit, like https://yourshop.co.ke.",
      );
    if (!hasProfile) {
      const ok = await run("Saving your business", () =>
        saveProfile.mutateAsync({
          organizationId,
          businessName: businessName.trim(),
          contactEmail: contactEmail.trim(),
        }),
      );
      if (ok === undefined) return;
    }
    setStep(1);
  }

  // Step 2 → 3: create (or update) the draft campaign.
  async function nextFromBudget(): Promise<void> {
    if (!organizationId) return;
    if (plan.error) return void toast.error(plan.error);
    const fields = {
      bidType: "cpc" as const,
      bidAmount: plan.bidAmount,
      totalBudget: plan.totalBudget,
      dailyBudget: plan.dailyBudget,
      landingPageUrl: destination!,
    };
    const result = await run("Setting up your campaign", async () => {
      if (campaignId) {
        await saveCampaign.mutateAsync({ campaignId, ...fields });
        return campaignId;
      }
      const created = await createCampaign.mutateAsync({
        organizationId,
        name: defaultCampaignName(brand),
        objective: "traffic",
        startDate: null,
        endDate: null,
        ...fields,
      });
      return (created as { id: string }).id;
    });
    if (!result) return;
    setCampaignId(result);
    setStep(2);
  }

  async function onFile(file: File): Promise<void> {
    if (!organizationId || !campaignId) return;
    if (!profile.data?.id) {
      void profile.refetch();
      return void toast.error("Still saving your business details. Please try again in a moment.");
    }
    const asset = await run("Uploading your banner", () =>
      uploadCreative.mutateAsync({
        organizationId,
        advertiserId: String(profile.data!.id),
        campaignId,
        file,
      }),
    );
    if (!asset) return;
    const a = asset as { id: string; width: number | null; height: number | null };
    const fit = formatForImage(Number(a.width ?? 0), Number(a.height ?? 0));
    if ("error" in fit) return void toast.error(fit.error);
    setBanner({ assetId: a.id, format: fit.format });
  }

  async function makeWithAi() {
    if (!organizationId || !campaignId || !destination) return;
    const copyResult = await run("Reading your website", () =>
      aiCopy.mutateAsync({
        organizationId,
        websiteUrl: destination,
        format: "responsive",
        brandName: brand,
        goal: "Get more customers to visit and buy",
      }),
    );
    if (!copyResult) return;
    const c = copyResult as {
      productFocus: string;
      productHighlights: string[];
      headlines: string[];
      descriptions: string[];
      longHeadline?: string;
      ctaRecommendations: string[];
      creativeConcepts: string[];
    };
    setCopy({
      headlines: c.headlines ?? [],
      descriptions: c.descriptions ?? [],
      cta: c.ctaRecommendations?.[0] ?? "Learn More",
      longHeadline: c.longHeadline ?? "",
    });
    setHeadline((h) => h || c.headlines?.[0] || "");
    const image = await run("Designing your banner", () =>
      aiImage.mutateAsync({
        organizationId,
        campaignId,
        productFocus: c.productFocus,
        productHighlights: c.productHighlights ?? [],
        concept: c.creativeConcepts?.[0] ?? c.productFocus,
        brandName: brand,
        headline: c.headlines?.[0] ?? "",
        cta: c.ctaRecommendations?.[0] ?? "",
        format: "responsive",
      }),
    );
    if (!image) return;
    setBanner({
      assetId: (image as { assetId: string }).assetId,
      format: "responsive" as AdFormat,
    });
  }

  async function submit() {
    if (!campaignId || !banner || !destination) return;
    const ok = await run("Submitting for review", async () => {
      // Create the ad once: if submitting fails, a retry mustn't add a second ad.
      let id = adId;
      if (!id) {
        const ad = await createAd.mutateAsync({
          campaignId,
          adGroupId: await defaultAdGroupId(campaignId, loadCampaign),
          name: `${brand || "Ad"} banner`.slice(0, 120),
          format: banner.format,
          adType: "static_image",
          destinationUrl: destination,
          mediaAssetId: banner.assetId,
          brandName: brand || null,
          headlines: [headline.trim() || brand || "Visit us"]
            .slice(0, 1)
            .concat((copy?.headlines ?? []).filter((h) => h !== headline).slice(0, 4)),
          longHeadline: copy?.longHeadline || null,
          descriptions: copy?.descriptions?.slice(0, 5) ?? [],
          cta: copy?.cta ?? "Learn More",
          optimization: "auto_optimize",
        });
        id = (ad as { id: string }).id;
        setAdId(id);
      }
      await setStatus.mutateAsync({ campaignId, status: "pending_review" });
      return true;
    });
    if (ok) setSubmitted(true);
  }

  const progress = ((submitted ? STEPS.length : step) / STEPS.length) * 100;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{submitted ? "Your ad is in review" : "Create an ad"}</DialogTitle>
          <DialogDescription>
            {submitted
              ? "We'll email you as soon as it's approved."
              : `Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}
          </DialogDescription>
        </DialogHeader>
        <Progress value={progress} aria-label="Progress" />

        {submitted ? (
          <div className="space-y-4 py-2 text-center">
            <CheckCircle2 className="mx-auto size-12 text-primary" />
            <p className="text-sm text-muted-foreground">
              Reviews usually take a few hours.{" "}
              {balance <= 0
                ? "Top up your wallet so your ad can start as soon as it's approved."
                : "Once approved, your ad starts showing on websites across Kenya."}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
              {campaignId ? (
                <Button asChild variant="outline">
                  <Link to="/advertiser/campaigns/$campaignId" params={{ campaignId }}>
                    View campaign
                  </Link>
                </Button>
              ) : null}
              <Button onClick={() => close(false)}>Done</Button>
            </div>
          </div>
        ) : null}

        {!submitted && step === 0 ? (
          <div className="space-y-4">
            {!hasProfile ? (
              <>
                <Field id="wiz-business" label="Business name">
                  <Input
                    id="wiz-business"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Mama Njeri Salon"
                  />
                </Field>
                <Field
                  id="wiz-email"
                  label="Contact email"
                  hint="For review updates. Not shown in your ad."
                >
                  <Input
                    id="wiz-email"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                  />
                </Field>
              </>
            ) : (
              <p className="text-sm">
                Advertising as <strong>{brand}</strong>.
              </p>
            )}
            <Field
              id="wiz-link"
              label="Where should people go when they click?"
              hint="Your website, shop page, or a WhatsApp/social link starting with https://"
            >
              <Input
                id="wiz-link"
                inputMode="url"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://yourshop.co.ke"
              />
            </Field>
            <Footer>
              <Button onClick={() => void nextFromBusiness()} disabled={Boolean(busy)}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {busy ?? "Next"} {!busy ? <ArrowRight className="size-4" /> : null}
              </Button>
            </Footer>
          </div>
        ) : null}

        {!submitted && step === 1 ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label>How much per day?</Label>
              <div className="grid grid-cols-3 gap-2">
                {options.map((value) => (
                  <Choice
                    key={value}
                    selected={!customDaily && dailyBudget === value}
                    onClick={() => {
                      setDaily(value);
                      setCustomDaily("");
                    }}
                  >
                    {formatCurrency(value, "KES").replace(/\.00$/, "")}
                  </Choice>
                ))}
              </div>
              <Input
                inputMode="numeric"
                aria-label="Other daily amount in KES"
                placeholder="Or type another amount"
                value={customDaily}
                onChange={(e) => setCustomDaily(e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>
            <div className="space-y-2">
              <Label>For how long?</Label>
              <div className="grid grid-cols-3 gap-2">
                {DURATION_OPTIONS.map((value) => (
                  <Choice key={value} selected={days === value} onClick={() => setDays(value)}>
                    {value} days
                  </Choice>
                ))}
              </div>
            </div>
            <div className="rounded-lg bg-muted/60 p-3 text-sm">
              {plan.error ? (
                <p className="text-destructive">{plan.error}</p>
              ) : (
                <>
                  <p>
                    <strong>{formatCurrency(plan.totalBudget, "KES")}</strong> in total, for about{" "}
                    <strong>{plan.estimatedClicksPerDay.toLocaleString()} visits a day</strong>.
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    You pay {formatCurrency(plan.bidAmount, "KES")} only when someone clicks.
                    Spending stops at your daily amount. Visits are an estimate.
                  </p>
                </>
              )}
            </div>
            <Footer back={() => setStep(0)}>
              <Button
                onClick={() => void nextFromBudget()}
                disabled={Boolean(busy) || Boolean(plan.error)}
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {busy ?? "Next"} {!busy ? <ArrowRight className="size-4" /> : null}
              </Button>
            </Footer>
          </div>
        ) : null}

        {!submitted && step === 2 ? (
          <div className="space-y-4">
            {banner ? (
              <div className="space-y-3">
                <CreativePreview
                  assetId={banner.assetId}
                  alt="Your banner"
                  className="mx-auto max-h-64 w-auto rounded-lg border"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setBanner(null);
                    setAdId(null);
                  }}
                >
                  Use a different banner
                </Button>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={Boolean(busy)}
                  className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-5 text-center hover:bg-muted/50 disabled:opacity-60"
                >
                  <Upload className="size-6 text-muted-foreground" />
                  <span className="text-sm font-medium">Upload an image</span>
                  <span className="text-xs text-muted-foreground">JPG, PNG or GIF, up to 2 MB</span>
                </button>
                <button
                  type="button"
                  onClick={() => void makeWithAi()}
                  disabled={Boolean(busy)}
                  className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-5 text-center hover:bg-muted/50 disabled:opacity-60"
                >
                  <Sparkles className="size-6 text-muted-foreground" />
                  <span className="text-sm font-medium">Make one with AI</span>
                  <span className="text-xs text-muted-foreground">
                    Designed from your website, free
                  </span>
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void onFile(file);
                  }}
                />
              </div>
            )}
            {busy ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="size-4 animate-spin" /> {busy}…
                {busy === "Designing your banner" ? " This can take up to a minute." : ""}
              </p>
            ) : null}
            <Field
              id="wiz-headline"
              label="Headline (optional)"
              hint="A short line about your offer, used where the ad shows text."
            >
              <Input
                id="wiz-headline"
                value={headline}
                maxLength={90}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder={brand ? `${brand}: visit us today` : "Visit us today"}
              />
            </Field>
            <Footer back={() => setStep(1)}>
              <Button onClick={() => setStep(3)} disabled={!banner || Boolean(busy)}>
                Next <ArrowRight className="size-4" />
              </Button>
            </Footer>
          </div>
        ) : null}

        {!submitted && step === 3 ? (
          <div className="space-y-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border p-3 text-sm">
              <dt className="text-muted-foreground">Business</dt>
              <dd className="truncate font-medium">{brand}</dd>
              <dt className="text-muted-foreground">Link</dt>
              <dd className="truncate">{destination}</dd>
              <dt className="text-muted-foreground">Budget</dt>
              <dd>
                {formatCurrency(plan.dailyBudget, "KES")} a day for {plan.days} days (
                {formatCurrency(plan.totalBudget, "KES")})
              </dd>
              <dt className="text-muted-foreground">Cost</dt>
              <dd>{formatCurrency(plan.bidAmount, "KES")} per click</dd>
              <dt className="text-muted-foreground">Wallet</dt>
              <dd>{formatCurrency(balance, "KES")}</dd>
            </dl>
            {banner ? (
              <CreativePreview
                assetId={banner.assetId}
                alt="Your banner"
                className="mx-auto max-h-40 w-auto rounded-lg border"
              />
            ) : null}

            {topUp > 0 && organizationId ? (
              <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                <p className="text-sm">
                  <strong>Top up to run your ad.</strong> You can submit now, but your ad only shows
                  while your wallet has money. We suggest {formatCurrency(topUp, "KES")} for the
                  first week.
                </p>
                {showTopUp ? (
                  <MpesaTopUp
                    organizationId={organizationId}
                    suggestedAmount={topUp}
                    onPaid={() => void wallet.refetch()}
                  />
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setShowTopUp(true)}>
                    <Smartphone className="size-4" /> Top up with M-Pesa
                  </Button>
                )}
              </div>
            ) : null}

            <Footer back={() => setStep(2)}>
              <Button onClick={() => void submit()} disabled={Boolean(busy)}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
                {busy ?? "Submit for review"}
              </Button>
            </Footer>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** The campaign's default ad group (every campaign is created with one). */
async function defaultAdGroupId(
  campaignId: string,
  load: (args: { data: { campaignId: string } }) => Promise<unknown>,
): Promise<string> {
  const detail = (await load({ data: { campaignId } })) as { adGroups?: Array<{ id: string }> };
  const id = detail?.adGroups?.[0]?.id;
  if (!id) throw new Error("We couldn't find this campaign's ad group. Please try again.");
  return id;
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Choice({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "rounded-lg border px-2 py-2.5 text-sm font-medium transition-colors",
        selected ? "border-primary bg-primary/10 text-foreground" : "hover:bg-muted/50",
      )}
    >
      {children}
    </button>
  );
}

function Footer({ back, children }: { back?: () => void; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 pt-2">
      {back ? (
        <Button variant="ghost" onClick={back}>
          <ArrowLeft className="size-4" /> Back
        </Button>
      ) : (
        <span />
      )}
      {children}
    </div>
  );
}
