/**
 * Pure rules behind the "Create an ad" wizard: budget suggestions, the
 * automatic bid, picking an ad format from the banner's size, and Kenyan
 * phone numbers for the M-Pesa prompt. Unit-tested.
 */
import { AD_FORMATS, type AdFormat } from "@/lib/publisher-domain";

export type WizardPricing = {
  minimumDailyBudget: number;
  campaignMinimumBudget: number;
  startingCpc: number;
  defaultBidAmount: number;
  maximumBidAmount: number;
};

export const DURATION_OPTIONS = [7, 14, 30] as const;

/** Three daily budget choices, each at least the platform minimum. */
export function dailyBudgetOptions(pricing: WizardPricing): number[] {
  const min = Math.max(1, Math.ceil(pricing.minimumDailyBudget));
  const picks = [Math.max(min, 200), Math.max(min, 500), Math.max(min, 1000)];
  // Keep them distinct and increasing even when the minimum is high.
  return picks.map((value, index) => Math.max(value, min * (index + 1)));
}

/**
 * The bid the wizard uses: the platform's recommended cost per click, never
 * below the minimum, above the maximum, or more than the daily budget.
 */
export function automaticBid(pricing: WizardPricing, dailyBudget: number): number {
  const recommended = Math.max(pricing.defaultBidAmount, pricing.startingCpc);
  const capped = Math.min(
    recommended,
    pricing.maximumBidAmount,
    Math.max(dailyBudget, pricing.startingCpc),
  );
  return Math.round(capped * 100) / 100;
}

export type BudgetPlan = {
  dailyBudget: number;
  days: number;
  totalBudget: number;
  bidAmount: number;
  /** Rough clicks per day at the automatic bid (budget ÷ cost per click). */
  estimatedClicksPerDay: number;
  error: string | null;
};

export function planBudget(pricing: WizardPricing, dailyBudget: number, days: number): BudgetPlan {
  const totalBudget = Math.round(dailyBudget * days * 100) / 100;
  const bidAmount = automaticBid(pricing, dailyBudget);
  let error: string | null = null;
  if (!Number.isFinite(dailyBudget) || dailyBudget <= 0) error = "Enter a daily budget.";
  else if (dailyBudget < pricing.minimumDailyBudget)
    error = `The daily budget must be at least KES ${pricing.minimumDailyBudget.toLocaleString("en-KE")}.`;
  else if (totalBudget < pricing.campaignMinimumBudget)
    error = `The total budget must be at least KES ${pricing.campaignMinimumBudget.toLocaleString("en-KE")}. Choose more days or a higher daily budget.`;
  return {
    dailyBudget,
    days,
    totalBudget,
    bidAmount,
    estimatedClicksPerDay: bidAmount > 0 ? Math.floor(dailyBudget / bidAmount) : 0,
    error,
  };
}

/**
 * The ad format for a banner: an exact standard size if it matches one,
 * otherwise "responsive" (any size from 50×50 to 2000×2000).
 */
export function formatForImage(
  width: number,
  height: number,
): { format: AdFormat } | { error: string } {
  const exact = AD_FORMATS.find((f) => f.width === width && f.height === height);
  if (exact) return { format: exact.format };
  if (width < 50 || height < 50)
    return { error: "That image is too small. Use one at least 50×50 pixels." };
  if (width > 2000 || height > 2000)
    return { error: "That image is too large. Use one up to 2000×2000 pixels." };
  return { format: "responsive" as AdFormat };
}

/** 07XX…, 7XX…, +2547… or 2547… → 2547XXXXXXXX; anything else → null. */
export function normalizeKenyanPhone(raw: string): string | null {
  let msisdn = raw.replace(/\D/g, "");
  if (msisdn.startsWith("0")) msisdn = `254${msisdn.slice(1)}`;
  else if (msisdn.startsWith("7") || msisdn.startsWith("1")) msisdn = `254${msisdn}`;
  else if (msisdn.startsWith("2540")) msisdn = `254${msisdn.slice(4)}`;
  return /^254(7|1)\d{8}$/.test(msisdn) ? msisdn : null;
}

/** "Mama Njeri Salon · Jan 2027" */
export function defaultCampaignName(brand: string, now = new Date()): string {
  const month = now.toLocaleString("en-KE", { month: "short", year: "numeric" });
  const base = brand.trim() || "My ad";
  return `${base.slice(0, 100)} · ${month}`;
}

/** How much to suggest topping up so the campaign can run: the first week's spend. */
export function suggestedTopUp(
  plan: Pick<BudgetPlan, "dailyBudget" | "days" | "totalBudget">,
  balance: number,
  minimumDeposit: number,
): number {
  const need = Math.min(plan.totalBudget, plan.dailyBudget * Math.min(plan.days, 7));
  const shortfall = Math.max(0, need - balance);
  if (shortfall <= 0) return 0;
  return Math.max(Math.ceil(shortfall), Math.ceil(minimumDeposit || 0));
}

// ---------------------------------------------------------------- Google-style

export type GoalId = "visits" | "sales" | "calls" | "awareness" | "none";

/** Start with a goal, like Google Ads: the goal picks the objective and how you pay. */
export const GOALS: Array<{
  id: GoalId;
  title: string;
  description: string;
  objective: "traffic" | "conversions" | "engagement" | "awareness";
  bidType: "cpc" | "cpm";
  linkHint: string;
}> = [
  {
    id: "visits",
    title: "More website visits",
    description: "Bring people to your website or shop page.",
    objective: "traffic",
    bidType: "cpc",
    linkHint: "Your website or shop page, starting with https://",
  },
  {
    id: "sales",
    title: "More sales or sign-ups",
    description: "Send people straight to where they buy, book or register.",
    objective: "conversions",
    bidType: "cpc",
    linkHint: "The page where people buy, book or sign up, starting with https://",
  },
  {
    id: "calls",
    title: "More calls or WhatsApp messages",
    description: "Get people to contact you directly.",
    objective: "engagement",
    bidType: "cpc",
    linkHint: "A WhatsApp link like https://wa.me/254712345678, or your contact page",
  },
  {
    id: "awareness",
    title: "Get your business known",
    description: "Show your brand to as many people as possible. You pay per 1,000 views.",
    objective: "awareness",
    bidType: "cpm",
    linkHint: "Your website or social page, starting with https://",
  },
  {
    id: "none",
    title: "Create without a goal",
    description: "Choose every setting yourself, with no suggestions.",
    objective: "traffic",
    bidType: "cpc",
    linkHint: "Where people should go when they click, starting with https://",
  },
];

export function goalById(id: GoalId) {
  return GOALS.find((g) => g.id === id) ?? GOALS[0]!;
}

export type LocationChoice = "kenya" | "counties" | "anywhere";
export type Device = "desktop" | "mobile" | "tablet";

/** The targeting the "Where are your customers?" step saves. Empty list = no limit. */
export function buildTargeting(input: {
  location: LocationChoice;
  counties: string[];
  cities?: string[];
  devices: Device[];
  websiteCategories?: string[];
  operatingSystems?: string[];
  browsers?: string[];
  schedule?: Record<string, unknown>;
  frequencyCap?: { impressions: number; periodHours: number } | null;
}) {
  const allDevices = input.devices.length === 0 || input.devices.length === 3;
  return {
    countries: input.location === "anywhere" ? [] : ["KE"],
    counties: input.location === "counties" ? [...new Set(input.counties)] : [],
    cities:
      input.location === "anywhere"
        ? []
        : [...new Set((input.cities ?? []).map((c) => c.trim()).filter(Boolean))],
    devices: allDevices ? [] : [...new Set(input.devices)],
    operatingSystems: [...new Set(input.operatingSystems ?? [])],
    browsers: [...new Set(input.browsers ?? [])],
    websiteCategories: [...new Set(input.websiteCategories ?? [])],
    schedule: input.schedule ?? {},
    frequencyCap: input.frequencyCap ?? null,
  };
}

export const WEEKDAY_LABELS: Array<{ value: string; label: string }> = [
  { value: "mon", label: "Mon" },
  { value: "tue", label: "Tue" },
  { value: "wed", label: "Wed" },
  { value: "thu", label: "Thu" },
  { value: "fri", label: "Fri" },
  { value: "sat", label: "Sat" },
  { value: "sun", label: "Sun" },
];

/**
 * Ad schedule: the chosen days, between two hours, in Nairobi time (the
 * server converts using the time zone). All days and 0–24 means "any time",
 * saved as an empty schedule.
 */
export function buildSchedule(days: string[], startHour: number, endHour: number) {
  const start = Math.max(0, Math.min(23, Math.floor(startHour)));
  const end = Math.max(1, Math.min(24, Math.floor(endHour)));
  if (end <= start) return { error: "The end time must be after the start time." } as const;
  if (days.length === 0) return { error: "Choose at least one day." } as const;
  if (days.length === 7 && start === 0 && end === 24) return { schedule: {} } as const;
  const schedule: Record<string, unknown> = { timezone: "Africa/Nairobi" };
  for (const day of days) schedule[day] = [{ start, end }];
  return { schedule } as const;
}

/** Hours a week the schedule allows (168 = always). */
export function scheduledHoursPerWeek(days: string[], startHour: number, endHour: number): number {
  return Math.max(0, endHour - startHour) * days.length;
}

/**
 * "URL parameters" (Google's final URL suffix): tracking parameters added
 * to every ad's link, e.g. utm_source=trademall&utm_campaign=jan.
 * Returns null if the combination isn't a valid https link.
 */
export function appendUrlParams(url: string, suffix: string): string | null {
  const clean = suffix.trim().replace(/^[?&]+/, "");
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    if (!clean) return parsed.toString();
    for (const [key, value] of new URLSearchParams(clean)) parsed.searchParams.set(key, value);
    return parsed.toString();
  } catch {
    return null;
  }
}

export type ReviewIssue = {
  level: "error" | "warning";
  message: string;
  step: number;
  fix: string;
};

/** Problems to fix before publishing (errors) or worth a look (warnings), each linked to its step. */
export function reviewIssues(input: {
  goalChosen: boolean;
  linkValid: boolean;
  groups: Array<{ name: string; images: number; headlines: number; imageShapes: number }>;
  dailyBudget: number;
  bidAmount: number;
  bidType: "cpc" | "cpm";
  location: LocationChoice;
  counties: number;
  hoursPerWeek: number;
  frequencyCap: { impressions: number; periodHours: number } | null;
  walletBalance: number;
  /** Native ads: headlines longer than fit small spaces. */
  longNativeHeadlines?: number;
}): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const steps = { goal: 0, business: 1, ad: 2, customers: 3, budget: 4 };
  if (!input.goalChosen)
    issues.push({
      level: "error",
      message: "Choose a goal.",
      step: steps.goal,
      fix: "Choose goal",
    });
  if (!input.linkValid)
    issues.push({
      level: "error",
      message: "The link isn't a valid https address.",
      step: steps.business,
      fix: "Fix link",
    });
  const multi = input.groups.length > 1;
  for (const group of input.groups) {
    const where = multi ? ` in “${group.name}”` : "";
    if (group.images === 0)
      issues.push({
        level: "error",
        message: `Add at least one image${where}.`,
        step: steps.ad,
        fix: "Add image",
      });
    if (group.headlines === 0)
      issues.push({
        level: "error",
        message: `Add at least one headline${where}.`,
        step: steps.ad,
        fix: "Add headline",
      });
    if (group.images > 0 && group.imageShapes < 2)
      issues.push({
        level: "warning",
        message: `Only one image shape${where}. Add a wide or tall one to fit more ad spaces.`,
        step: steps.ad,
        fix: "Add images",
      });
    if (group.headlines === 1)
      issues.push({
        level: "warning",
        message: `Only one headline${where}. A few different ones help you learn what works.`,
        step: steps.ad,
        fix: "Add headlines",
      });
  }
  if (input.longNativeHeadlines)
    issues.push({
      level: "warning",
      message: `${input.longNativeHeadlines} headline${input.longNativeHeadlines === 1 ? " is" : "s are"} over 40 characters and will be cut short in small ad spaces.`,
      step: steps.ad,
      fix: "Shorten",
    });
  if (input.location === "counties" && input.counties === 0)
    issues.push({
      level: "error",
      message: "Choose at least one county.",
      step: steps.customers,
      fix: "Choose counties",
    });
  if (input.hoursPerWeek > 0 && input.hoursPerWeek < 20)
    issues.push({
      level: "warning",
      message: `Your schedule allows only ${input.hoursPerWeek} hours a week, so your ad will show rarely.`,
      step: steps.customers,
      fix: "Widen schedule",
    });
  if (
    input.frequencyCap &&
    input.frequencyCap.impressions <= 1 &&
    input.frequencyCap.periodHours >= 24
  )
    issues.push({
      level: "warning",
      message:
        "Showing your ad only once a day per person limits how many people see it repeatedly.",
      step: steps.customers,
      fix: "Change limit",
    });
  const units =
    input.bidType === "cpm"
      ? (input.dailyBudget / Math.max(input.bidAmount, 0.01)) * 1000
      : input.dailyBudget / Math.max(input.bidAmount, 0.01);
  if (input.bidType === "cpc" && units < 10)
    issues.push({
      level: "warning",
      message: `Your daily budget covers only about ${Math.floor(units)} clicks at this bid.`,
      step: steps.budget,
      fix: "Adjust budget",
    });
  if (input.walletBalance <= 0)
    issues.push({
      level: "warning",
      message: "Your wallet is empty. The ad can be approved, but it won't show until you top up.",
      step: 5,
      fix: "Top up below",
    });
  return issues;
}

export type ResponsiveImage = { assetId: string; format: AdFormat; width: number; height: number };

/**
 * A responsive ad, Google style: several images plus headlines and
 * descriptions. TradeMall serves one image per ad space, so it becomes one ad
 * per image, each sized for the spaces it fits, sharing the same text and
 * link. The engine then picks the best-fitting image for every space.
 */
export function responsiveAdInputs(input: {
  images: ResponsiveImage[];
  headlines: string[];
  descriptions: string[];
  cta: string;
  brand: string;
  destination: string;
  longHeadline?: string;
  logoAssetId?: string | null;
  /**
   * Native: TradeMall draws the image with the logo, headline, description
   * and button, laid out for each ad space (so every ad is "responsive").
   * Otherwise the image is shown as designed.
   */
  native?: boolean;
}) {
  const headlines = input.headlines
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, 5);
  const descriptions = input.descriptions
    .map((d) => d.trim())
    .filter(Boolean)
    .slice(0, 5);
  const mainHeadline = headlines[0] || input.brand || "Ad";
  const unique = input.images.filter(
    (img, i, all) => all.findIndex((x) => x.assetId === img.assetId) === i,
  );
  return unique.slice(0, 5).map((img) => ({
    name: `${mainHeadline.slice(0, 90)} · ${img.format === "responsive" ? `${img.width}×${img.height}` : img.format}`.slice(
      0,
      120,
    ),
    format: input.native ? ("responsive" as AdFormat) : img.format,
    adType: input.native ? ("responsive_display" as const) : ("static_image" as const),
    destinationUrl: input.destination,
    mediaAssetId: img.assetId,
    brandName: input.brand || null,
    logoMediaAssetId: input.logoAssetId || null,
    headlines: headlines.length ? headlines : [mainHeadline],
    longHeadline: input.longHeadline?.trim() || null,
    descriptions,
    cta: input.cta || "Learn More",
    optimization: "auto_optimize" as const,
  }));
}
