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
  X,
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
import { Textarea } from "@/components/ui/textarea";
import {
  useAdvertiserProfile,
  useCreateAd,
  useCreateCampaign,
  useSaveAdvertiserProfile,
  useSaveCampaign,
  useSaveTargeting,
  useSetCampaignStatus,
  useUploadCreative,
} from "@/hooks/use-advertiser";
import { useAiGenerateAdCreative } from "@/hooks/use-ai-ad-creative";
import { useAiGenerateAdImage } from "@/hooks/use-ai-image";
import { useBillingSettings, useSupportedCurrencies, useWallet } from "@/hooks/use-billing";
import { useAuth } from "@/lib/auth-context";
import { formatCurrency, normalizeDestinationUrl } from "@/lib/advertiser-domain";
import { fetchCampaignDetail } from "@/lib/advertiser.functions";
import {
  DURATION_OPTIONS,
  GOALS,
  buildTargeting,
  dailyBudgetOptions,
  defaultCampaignName,
  formatForImage,
  goalById,
  planBudget,
  responsiveAdInputs,
  suggestedTopUp,
  type Device,
  type GoalId,
  type LocationChoice,
  type ResponsiveImage,
  type WizardPricing,
} from "@/lib/create-ad-wizard";
import { toFriendlyError } from "@/lib/errors";
import { KENYA_COUNTIES, POPULAR_COUNTIES } from "@/lib/kenya-counties";
import { WEBSITE_CATEGORIES } from "@/lib/publisher-domain";
import { cn } from "@/lib/utils";

const STEPS = ["Goal", "Business", "Ad", "Customers", "Budget", "Review"] as const;
const MAX_IMAGES = 5;
const CTA_OPTIONS = [
  "Learn More",
  "Shop Now",
  "Contact Us",
  "Book Now",
  "Sign Up",
  "Get Quote",
  "Call Now",
];
const CTA_FOR_GOAL: Record<GoalId, string> = {
  visits: "Learn More",
  sales: "Shop Now",
  calls: "Contact Us",
  awareness: "Learn More",
};
const DEVICES: Array<{ value: Device; label: string }> = [
  { value: "mobile", label: "Phones" },
  { value: "desktop", label: "Computers" },
  { value: "tablet", label: "Tablets" },
];

type Mode = "smart" | "expert";

/**
 * "Create an ad", modelled on Google Ads. Smart mode asks a few plain
 * questions; Expert mode shows every setting in the same steps. Switching
 * keeps everything entered so far.
 *   Goal → Business → Ad (responsive: several images + headlines) →
 *   Customers (locations, devices) → Budget → Review (M-Pesa top-up, publish)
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
  const saveTargeting = useSaveTargeting();
  const uploadCreative = useUploadCreative();
  const aiCopy = useAiGenerateAdCreative();
  const aiImage = useAiGenerateAdImage();
  const createAd = useCreateAd();
  const setStatus = useSetCampaignStatus();
  const loadCampaign = useServerFn(fetchCampaignDetail);

  const [mode, setMode] = useState<Mode>("smart");
  const [step, setStep] = useState(0);
  const [goal, setGoal] = useState<GoalId | null>(null);
  const [bidTypeOverride, setBidTypeOverride] = useState<"cpc" | "cpm" | null>(null);
  const [businessName, setBusinessName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [link, setLink] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [images, setImages] = useState<ResponsiveImage[]>([]);
  const [headlines, setHeadlines] = useState<string[]>(["", "", "", "", ""]);
  const [descriptions, setDescriptions] = useState<string[]>(["", "", "", "", ""]);
  const [longHeadline, setLongHeadline] = useState("");
  const [cta, setCta] = useState("");
  const [location, setLocation] = useState<LocationChoice>("kenya");
  const [counties, setCounties] = useState<string[]>([]);
  const [countySearch, setCountySearch] = useState("");
  const [cities, setCities] = useState("");
  const [devices, setDevices] = useState<Device[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [daily, setDaily] = useState<number | null>(null);
  const [customDaily, setCustomDaily] = useState("");
  const [days, setDays] = useState<number>(14);
  const [bidOverride, setBidOverride] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [createdAds, setCreatedAds] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const expert = mode === "expert";
  const goalInfo = goal ? goalById(goal) : null;
  const bidType = bidTypeOverride ?? goalInfo?.bidType ?? "cpc";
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
  const autoPlan = planBudget(pricing, dailyBudget, days);
  const manualBid = expert && bidOverride ? Number(bidOverride) : null;
  const bidAmount = manualBid && manualBid > 0 ? manualBid : autoPlan.bidAmount;
  const bidError =
    manualBid !== null && manualBid < pricing.startingCpc
      ? `The bid must be at least ${formatCurrency(pricing.startingCpc, "KES")}.`
      : manualBid !== null && manualBid > pricing.maximumBidAmount
        ? `The bid can't be more than ${formatCurrency(pricing.maximumBidAmount, "KES")}.`
        : null;
  const planError = autoPlan.error ?? bidError;
  const reachPerDay =
    bidAmount > 0
      ? Math.floor(bidType === "cpm" ? (dailyBudget / bidAmount) * 1000 : dailyBudget / bidAmount)
      : 0;
  const balance = Number(wallet.data?.balance ?? 0);
  const minimumDeposit = Number(
    (currencies.data ?? []).find((c) => c.currencyCode === "KES")?.minimumDeposit ?? 0,
  );
  const topUp = suggestedTopUp(autoPlan, balance, minimumDeposit);
  const brand = (profile.data?.business_name as string | undefined) || businessName;
  const destination = normalizeDestinationUrl(link);
  const activeHeadlines = headlines.filter((h) => h.trim());
  const visibleHeadlines = expert ? 5 : 3;

  useEffect(() => {
    if (!open) return;
    setBusinessName((v) => v || String(profile.data?.business_name ?? ""));
    setContactEmail((v) => v || String(profile.data?.contact_email ?? user?.email ?? ""));
  }, [open, profile.data, user?.email]);

  function reset() {
    setStep(0);
    setGoal(null);
    setBidTypeOverride(null);
    setLink("");
    setCampaignName("");
    setCampaignId(null);
    setImages([]);
    setHeadlines(["", "", "", "", ""]);
    setDescriptions(["", "", "", "", ""]);
    setLongHeadline("");
    setCta("");
    setLocation("kenya");
    setCounties([]);
    setCities("");
    setDevices([]);
    setCategories([]);
    setDaily(null);
    setCustomDaily("");
    setDays(14);
    setBidOverride("");
    setStartDate("");
    setEndDate("");
    setCreatedAds({});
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

  // --------------------------------------------------------------- steps

  function nextFromGoal(): void {
    if (!goal) return void toast.error("Choose what you want your ad to do.");
    setStep(1);
  }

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
    // A draft campaign now, so banners can be attached; the budget is set later.
    const fields = {
      name: (campaignName.trim() || defaultCampaignName(brand || businessName)).slice(0, 120),
      objective: goalInfo!.objective,
      bidType,
      bidAmount: autoPlan.bidAmount,
      totalBudget: Math.max(autoPlan.totalBudget, pricing.campaignMinimumBudget),
      dailyBudget: Math.max(autoPlan.dailyBudget, pricing.minimumDailyBudget),
      landingPageUrl: destination,
    };
    const id = await run("Setting up your campaign", async () => {
      if (campaignId) {
        await saveCampaign.mutateAsync({ campaignId, ...fields });
        return campaignId;
      }
      const created = await createCampaign.mutateAsync({
        organizationId,
        startDate: null,
        endDate: null,
        ...fields,
      });
      return (created as { id: string }).id;
    });
    if (!id) return;
    setCampaignId(id);
    if (!cta && goal) setCta(CTA_FOR_GOAL[goal]);
    setStep(2);
  }

  async function addFiles(files: File[]): Promise<void> {
    if (!organizationId || !campaignId) return;
    if (!profile.data?.id) {
      void profile.refetch();
      return void toast.error("Still saving your business details. Please try again in a moment.");
    }
    for (const file of files.slice(0, MAX_IMAGES - images.length)) {
      const asset = await run(`Uploading ${file.name}`, () =>
        uploadCreative.mutateAsync({
          organizationId,
          advertiserId: String(profile.data!.id),
          campaignId,
          file,
        }),
      );
      if (!asset) continue;
      const a = asset as { id: string; width: number | null; height: number | null };
      const width = Number(a.width ?? 0);
      const height = Number(a.height ?? 0);
      const fit = formatForImage(width, height);
      if ("error" in fit) {
        toast.error(`${file.name}: ${fit.error}`);
        continue;
      }
      setImages((list) => [...list, { assetId: a.id, format: fit.format, width, height }]);
    }
  }

  async function makeWithAi(): Promise<void> {
    if (!organizationId || !campaignId || !destination) return;
    const copyResult = await run("Reading your website", () =>
      aiCopy.mutateAsync({
        organizationId,
        websiteUrl: destination,
        format: "responsive",
        brandName: brand,
        goal: goalInfo?.title ?? "Get more customers",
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
    // Fill only the empty boxes, so nothing typed is overwritten.
    setHeadlines((list) => fillEmpty(list, c.headlines ?? []));
    setDescriptions((list) => fillEmpty(list, c.descriptions ?? []));
    setLongHeadline((v) => v || c.longHeadline || "");
    const concepts = c.creativeConcepts ?? [];
    const concept = concepts.length ? concepts[images.length % concepts.length] : undefined;
    const image = await run("Designing a banner", () =>
      aiImage.mutateAsync({
        organizationId,
        campaignId,
        productFocus: c.productFocus,
        productHighlights: c.productHighlights ?? [],
        concept: concept ?? c.productFocus,
        brandName: brand,
        headline: c.headlines?.[0] ?? "",
        cta: cta || c.ctaRecommendations?.[0] || "",
        format: "responsive",
      }),
    );
    if (!image) return;
    const img = image as { assetId: string; width?: number | null; height?: number | null };
    setImages((list) => [
      ...list,
      {
        assetId: img.assetId,
        format: "responsive",
        width: Number(img.width ?? 0),
        height: Number(img.height ?? 0),
      },
    ]);
  }

  function nextFromAd(): void {
    if (images.length === 0) return void toast.error("Add at least one image.");
    if (activeHeadlines.length === 0) return void toast.error("Add at least one headline.");
    setStep(3);
  }

  async function nextFromCustomers(): Promise<void> {
    if (!campaignId) return;
    if (location === "counties" && counties.length === 0)
      return void toast.error("Choose at least one county, or pick all of Kenya.");
    const targeting = buildTargeting({
      location,
      counties,
      cities: expert ? cities.split(",") : [],
      devices,
      websiteCategories: expert ? categories : [],
    });
    const ok = await run("Saving where your ad shows", () =>
      saveTargeting.mutateAsync({ campaignId, ...targeting } as Parameters<
        typeof saveTargeting.mutateAsync
      >[0]),
    );
    if (ok === undefined) return;
    setStep(4);
  }

  async function nextFromBudget(): Promise<void> {
    if (!campaignId) return;
    if (planError) return void toast.error(planError);
    if (expert && startDate && endDate && endDate < startDate)
      return void toast.error("The end date must be after the start date.");
    const ok = await run("Saving your budget", () =>
      saveCampaign.mutateAsync({
        campaignId,
        bidType,
        bidAmount,
        totalBudget: autoPlan.totalBudget,
        dailyBudget: autoPlan.dailyBudget,
        ...(expert ? { startDate: startDate || null, endDate: endDate || null } : {}),
      }),
    );
    if (ok === undefined) return;
    setStep(5);
  }

  async function publish(): Promise<void> {
    if (!campaignId || !destination) return;
    const ok = await run("Publishing", async () => {
      const adGroupId = await defaultAdGroupId(campaignId, loadCampaign);
      const inputs = responsiveAdInputs({
        images,
        headlines,
        descriptions: expert ? descriptions : descriptions.slice(0, 1),
        cta: cta || (goal ? CTA_FOR_GOAL[goal] : "Learn More"),
        brand,
        destination,
        longHeadline: expert ? longHeadline : "",
      });
      // One ad per image, each created once even if publishing is retried.
      const made = { ...createdAds };
      for (const ad of inputs) {
        if (made[ad.mediaAssetId]) continue;
        const created = await createAd.mutateAsync({ campaignId, adGroupId, ...ad });
        made[ad.mediaAssetId] = (created as { id: string }).id;
        setCreatedAds({ ...made });
      }
      await setStatus.mutateAsync({ campaignId, status: "pending_review" });
      return true;
    });
    if (ok) setSubmitted(true);
  }

  // ---------------------------------------------------------------- view

  const progress = ((submitted ? STEPS.length : step) / STEPS.length) * 100;
  const filteredCounties = KENYA_COUNTIES.filter((c) =>
    c.toLowerCase().includes(countySearch.trim().toLowerCase()),
  );

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{submitted ? "Your ad is in review" : "Create an ad"}</DialogTitle>
          <DialogDescription>
            {submitted
              ? "We'll email you as soon as it's approved."
              : `Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}
          </DialogDescription>
          {!submitted ? (
            <button
              type="button"
              onClick={() => setMode(expert ? "smart" : "expert")}
              className="w-fit text-xs font-medium text-primary underline-offset-4 hover:underline"
            >
              {expert ? "Switch to Smart mode (simpler)" : "Switch to Expert mode (all settings)"}
            </button>
          ) : null}
        </DialogHeader>
        <Progress value={progress} aria-label="Progress" />

        {submitted ? (
          <div className="space-y-4 py-2 text-center">
            <CheckCircle2 className="mx-auto size-12 text-primary" />
            <p className="text-sm text-muted-foreground">
              Reviews usually take a few hours. You can still change the budget, targeting or ads
              while you wait.{" "}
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

        {/* 1. Goal */}
        {!submitted && step === 0 ? (
          <div className="space-y-4">
            <p className="text-sm font-medium">
              What's the most important thing for your ad to do?
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {GOALS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={goal === g.id}
                  onClick={() => setGoal(g.id)}
                  className={cn(
                    "rounded-lg border p-3 text-left transition-colors",
                    goal === g.id ? "border-primary bg-primary/10" : "hover:bg-muted/50",
                  )}
                >
                  <p className="text-sm font-medium">{g.title}</p>
                  <p className="text-xs text-muted-foreground">{g.description}</p>
                </button>
              ))}
            </div>
            {expert && goal ? (
              <div className="space-y-2">
                <Label>How you pay</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Choice selected={bidType === "cpc"} onClick={() => setBidTypeOverride("cpc")}>
                    Per click (CPC)
                  </Choice>
                  <Choice selected={bidType === "cpm"} onClick={() => setBidTypeOverride("cpm")}>
                    Per 1,000 views (CPM)
                  </Choice>
                </div>
              </div>
            ) : null}
            <Footer>
              <Button onClick={nextFromGoal}>
                Next <ArrowRight className="size-4" />
              </Button>
            </Footer>
          </div>
        ) : null}

        {/* 2. Business */}
        {!submitted && step === 1 ? (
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
              hint={goalInfo?.linkHint}
            >
              <Input
                id="wiz-link"
                inputMode="url"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://yourshop.co.ke"
              />
            </Field>
            {expert ? (
              <Field id="wiz-name" label="Campaign name" hint="Only you see this.">
                <Input
                  id="wiz-name"
                  value={campaignName}
                  maxLength={120}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder={defaultCampaignName(brand || businessName)}
                />
              </Field>
            ) : null}
            <Footer back={() => setStep(0)}>
              <NextButton busy={busy} onClick={() => void nextFromBusiness()} />
            </Footer>
          </div>
        ) : null}

        {/* 3. Ad (responsive) */}
        {!submitted && step === 2 ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label>Images</Label>
              <p className="text-xs text-muted-foreground">
                Add up to {MAX_IMAGES}. Different shapes (square, wide, tall) let your ad fit more
                spaces: TradeMall picks the best one for each space.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {images.map((img) => (
                  <div key={img.assetId} className="relative rounded-lg border p-1">
                    <CreativePreview
                      assetId={img.assetId}
                      alt="Ad image"
                      className="h-24 w-full rounded object-contain"
                    />
                    <p className="mt-1 text-center text-[11px] text-muted-foreground">
                      {img.width && img.height ? `${img.width}×${img.height}` : "Image"}
                    </p>
                    {!createdAds[img.assetId] ? (
                      <button
                        type="button"
                        aria-label="Remove image"
                        onClick={() =>
                          setImages((list) => list.filter((x) => x.assetId !== img.assetId))
                        }
                        className="absolute right-1 top-1 rounded-full bg-background/90 p-1 shadow"
                      >
                        <X className="size-3" />
                      </button>
                    ) : null}
                  </div>
                ))}
                {images.length < MAX_IMAGES ? (
                  <>
                    <Tile
                      onClick={() => fileRef.current?.click()}
                      disabled={Boolean(busy)}
                      icon={<Upload className="size-5" />}
                    >
                      Upload
                    </Tile>
                    <Tile
                      onClick={() => void makeWithAi()}
                      disabled={Boolean(busy)}
                      icon={<Sparkles className="size-5" />}
                    >
                      Make with AI
                    </Tile>
                  </>
                ) : null}
              </div>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (files.length) void addFiles(files);
                }}
              />
              {busy ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                  <Loader2 className="size-4 animate-spin" /> {busy}…
                  {busy === "Designing a banner" ? " This can take up to a minute." : ""}
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label>Headlines</Label>
              <p className="text-xs text-muted-foreground">
                Short lines about your business. Add a few different ones. "Make with AI" fills
                empty boxes from your website.
              </p>
              {headlines.slice(0, visibleHeadlines).map((value, i) => (
                <Input
                  key={`h${i}`}
                  aria-label={`Headline ${i + 1}`}
                  value={value}
                  maxLength={90}
                  placeholder={
                    i === 0
                      ? `${brand || "Your business"}: visit us today`
                      : `Headline ${i + 1} (optional)`
                  }
                  onChange={(e) => setHeadlines((list) => setAt(list, i, e.target.value))}
                />
              ))}
            </div>

            <div className="space-y-2">
              <Label>{expert ? "Descriptions" : "Description (optional)"}</Label>
              {descriptions.slice(0, expert ? 5 : 1).map((value, i) => (
                <Textarea
                  key={`d${i}`}
                  aria-label={`Description ${i + 1}`}
                  rows={2}
                  value={value}
                  maxLength={150}
                  placeholder="What makes you worth a visit?"
                  onChange={(e) => setDescriptions((list) => setAt(list, i, e.target.value))}
                />
              ))}
            </div>

            {expert ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="wiz-long" label="Long headline (optional)">
                  <Input
                    id="wiz-long"
                    value={longHeadline}
                    maxLength={120}
                    onChange={(e) => setLongHeadline(e.target.value)}
                  />
                </Field>
                <div className="space-y-1.5">
                  <Label>Button text</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {CTA_OPTIONS.map((option) => (
                      <Chip key={option} selected={cta === option} onClick={() => setCta(option)}>
                        {option}
                      </Chip>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            <Footer back={() => setStep(1)}>
              <Button onClick={nextFromAd} disabled={Boolean(busy)}>
                Next <ArrowRight className="size-4" />
              </Button>
            </Footer>
          </div>
        ) : null}

        {/* 4. Customers */}
        {!submitted && step === 3 ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label>Where are your customers?</Label>
              <div className="grid gap-2 sm:grid-cols-3">
                <Choice selected={location === "kenya"} onClick={() => setLocation("kenya")}>
                  All of Kenya
                </Choice>
                <Choice selected={location === "counties"} onClick={() => setLocation("counties")}>
                  Specific counties
                </Choice>
                <Choice selected={location === "anywhere"} onClick={() => setLocation("anywhere")}>
                  Anywhere
                </Choice>
              </div>
            </div>
            {location === "counties" ? (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap gap-1.5">
                  {POPULAR_COUNTIES.map((c) => (
                    <Chip
                      key={c}
                      selected={counties.includes(c)}
                      onClick={() => setCounties((list) => toggle(list, c))}
                    >
                      {c}
                    </Chip>
                  ))}
                </div>
                <Input
                  aria-label="Find a county"
                  placeholder="Find another county"
                  value={countySearch}
                  onChange={(e) => setCountySearch(e.target.value)}
                />
                {countySearch.trim() ? (
                  <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                    {filteredCounties.map((c) => (
                      <Chip
                        key={c}
                        selected={counties.includes(c)}
                        onClick={() => setCounties((list) => toggle(list, c))}
                      >
                        {c}
                      </Chip>
                    ))}
                  </div>
                ) : null}
                {counties.length ? (
                  <p className="text-xs text-muted-foreground">Selected: {counties.join(", ")}</p>
                ) : null}
              </div>
            ) : null}
            {expert && location !== "anywhere" ? (
              <Field
                id="wiz-cities"
                label="Towns (optional)"
                hint="Separate with commas, e.g. Thika, Ruiru. Leave empty for all."
              >
                <Input id="wiz-cities" value={cities} onChange={(e) => setCities(e.target.value)} />
              </Field>
            ) : null}
            <div className="space-y-2">
              <Label>Which devices?</Label>
              <p className="text-xs text-muted-foreground">
                Leave all off to show on every device.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {DEVICES.map((d) => (
                  <Chip
                    key={d.value}
                    selected={devices.includes(d.value)}
                    onClick={() => setDevices((list) => toggle(list, d.value))}
                  >
                    {d.label}
                  </Chip>
                ))}
              </div>
            </div>
            {expert ? (
              <div className="space-y-2">
                <Label>Website topics (optional)</Label>
                <p className="text-xs text-muted-foreground">
                  Show only on sites about these topics. Leave empty for all.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {WEBSITE_CATEGORIES.map((c) => (
                    <Chip
                      key={c.value}
                      selected={categories.includes(c.value)}
                      onClick={() => setCategories((list) => toggle(list, c.value))}
                    >
                      {c.label}
                    </Chip>
                  ))}
                </div>
              </div>
            ) : null}
            <Footer back={() => setStep(2)}>
              <NextButton busy={busy} onClick={() => void nextFromCustomers()} />
            </Footer>
          </div>
        ) : null}

        {/* 5. Budget */}
        {!submitted && step === 4 ? (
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
            {expert ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <Field
                  id="wiz-bid"
                  label={bidType === "cpm" ? "Bid per 1,000 views (KES)" : "Bid per click (KES)"}
                  hint={`Recommended ${formatCurrency(autoPlan.bidAmount, "KES")}. Leave empty to use it.`}
                >
                  <Input
                    id="wiz-bid"
                    inputMode="decimal"
                    value={bidOverride}
                    onChange={(e) => setBidOverride(e.target.value)}
                  />
                </Field>
                <Field id="wiz-start" label="Start date (optional)">
                  <Input
                    id="wiz-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </Field>
                <Field id="wiz-end" label="End date (optional)">
                  <Input
                    id="wiz-end"
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </Field>
              </div>
            ) : null}
            <div className="rounded-lg bg-muted/60 p-3 text-sm">
              {planError ? (
                <p className="text-destructive">{planError}</p>
              ) : (
                <>
                  <p>
                    <strong>{formatCurrency(autoPlan.totalBudget, "KES")}</strong> in total, for
                    about{" "}
                    <strong>
                      {reachPerDay.toLocaleString()} {bidType === "cpm" ? "views" : "visits"} a day
                    </strong>
                    .
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    You pay {formatCurrency(bidAmount, "KES")}{" "}
                    {bidType === "cpm" ? "per 1,000 views" : "only when someone clicks"}. Spending
                    stops at your daily amount. This is an estimate.
                  </p>
                </>
              )}
            </div>
            <Footer back={() => setStep(3)}>
              <NextButton
                busy={busy}
                disabled={Boolean(planError)}
                onClick={() => void nextFromBudget()}
              />
            </Footer>
          </div>
        ) : null}

        {/* 6. Review */}
        {!submitted && step === 5 ? (
          <div className="space-y-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border p-3 text-sm">
              <dt className="text-muted-foreground">Goal</dt>
              <dd>{goalInfo?.title}</dd>
              <dt className="text-muted-foreground">Business</dt>
              <dd className="truncate font-medium">{brand}</dd>
              <dt className="text-muted-foreground">Link</dt>
              <dd className="truncate">{destination}</dd>
              <dt className="text-muted-foreground">Ad</dt>
              <dd>
                {images.length} image{images.length === 1 ? "" : "s"} · {activeHeadlines.length}{" "}
                headline
                {activeHeadlines.length === 1 ? "" : "s"}
              </dd>
              <dt className="text-muted-foreground">Where</dt>
              <dd>
                {location === "anywhere"
                  ? "Anywhere"
                  : location === "counties"
                    ? counties.join(", ")
                    : "All of Kenya"}
                {devices.length && devices.length < 3
                  ? ` · ${devices.map((d) => DEVICES.find((x) => x.value === d)?.label).join(", ")}`
                  : ""}
              </dd>
              <dt className="text-muted-foreground">Budget</dt>
              <dd>
                {formatCurrency(autoPlan.dailyBudget, "KES")} a day for {days} days (
                {formatCurrency(autoPlan.totalBudget, "KES")})
              </dd>
              <dt className="text-muted-foreground">Cost</dt>
              <dd>
                {formatCurrency(bidAmount, "KES")}{" "}
                {bidType === "cpm" ? "per 1,000 views" : "per click"}
              </dd>
              <dt className="text-muted-foreground">Wallet</dt>
              <dd>{formatCurrency(balance, "KES")}</dd>
            </dl>

            {topUp > 0 && organizationId ? (
              <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                <p className="text-sm">
                  <strong>Top up to run your ad.</strong> You can publish now, but your ad only
                  shows while your wallet has money. We suggest {formatCurrency(topUp, "KES")} for
                  the first week.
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

            <Footer back={() => setStep(4)}>
              <Button onClick={() => void publish()} disabled={Boolean(busy)}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
                {busy ?? "Publish"}
              </Button>
            </Footer>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

// ----------------------------------------------------------------- helpers

function fillEmpty(current: string[], suggestions: string[]): string[] {
  const queue = suggestions.map((s) => s.trim()).filter((s) => s && !current.includes(s));
  return current.map((value) => (value.trim() ? value : (queue.shift() ?? "")));
}

function setAt(list: string[], index: number, value: string): string[] {
  const next = [...list];
  next[index] = value;
  return next;
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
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
  hint?: string | undefined;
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

function Chip({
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
        "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        selected ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted/50",
      )}
    >
      {children}
    </button>
  );
}

function Tile({
  onClick,
  disabled,
  icon,
  children,
}: {
  onClick: () => void;
  disabled: boolean;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-[7.5rem] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed text-sm font-medium text-muted-foreground hover:bg-muted/50 disabled:opacity-60"
    >
      {icon}
      {children}
    </button>
  );
}

function NextButton({
  busy,
  disabled,
  onClick,
}: {
  busy: string | null;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button onClick={onClick} disabled={Boolean(busy) || Boolean(disabled)}>
      {busy ? <Loader2 className="size-4 animate-spin" /> : null}
      {busy ?? "Next"} {!busy ? <ArrowRight className="size-4" /> : null}
    </Button>
  );
}

function Footer({ back, children }: { back?: () => void; children: ReactNode }) {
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
