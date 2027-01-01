/**
 * The "Get set up" checklists on the advertiser and publisher dashboards.
 * The same steps as the activation reminder emails, so the email and the
 * dashboard tell one story. Pure: unit-tested.
 */
export type SetupStep = {
  id: string;
  title: string;
  description: string;
  done: boolean;
  action: { label: string; to: string };
};

export type SetupProgress = {
  steps: SetupStep[];
  doneCount: number;
  complete: boolean;
  /** The first step that isn't done: the one to highlight. */
  next: SetupStep | null;
};

function progress(steps: SetupStep[]): SetupProgress {
  const doneCount = steps.filter((s) => s.done).length;
  return {
    steps,
    doneCount,
    complete: doneCount === steps.length,
    next: steps.find((s) => !s.done) ?? null,
  };
}

export function advertiserSetup(facts: {
  hasProfile: boolean;
  lifetimeDeposited: number;
  balance: number;
  campaigns: number;
  ads: number;
  liveOrApprovedCampaigns: number;
  campaignsInReview: number;
}): SetupProgress {
  const toppedUp = facts.lifetimeDeposited > 0 || facts.balance > 0;
  return progress([
    {
      id: "profile",
      title: "Add your business details",
      description: "Your business name and contacts, so we can review your ads.",
      done: facts.hasProfile,
      action: { label: "Add details", to: "/advertiser/settings" },
    },
    {
      id: "topup",
      title: "Top up your wallet",
      description: "Pay with M-Pesa in a few taps. Your ads spend from this balance.",
      done: toppedUp,
      action: { label: "Top up with M-Pesa", to: "/advertiser/wallet" },
    },
    {
      id: "campaign",
      title: "Create a campaign",
      description: "Name it, set a daily budget and the page people should visit.",
      done: facts.campaigns > 0,
      action: { label: "Create campaign", to: "/advertiser/campaigns" },
    },
    {
      id: "ad",
      title: "Add your banner",
      description: "Upload an image, or let the AI assistant make one for you.",
      done: facts.ads > 0,
      action: { label: "Add a banner", to: "/advertiser/campaigns" },
    },
    {
      id: "live",
      title: "Go live",
      description:
        facts.campaignsInReview > 0 && facts.liveOrApprovedCampaigns === 0
          ? "Your campaign is in review, usually within a few hours. We'll email you."
          : "Submit your campaign for review. Once approved, your ads start showing.",
      done: facts.liveOrApprovedCampaigns > 0,
      action: { label: "View campaigns", to: "/advertiser/campaigns" },
    },
  ]);
}

export function publisherSetup(facts: {
  websites: number;
  approvedWebsites: number;
  websitesInReview: number;
  adZones: number;
  impressions: number;
}): SetupProgress {
  return progress([
    {
      id: "website",
      title: "Add your website",
      description: "Enter its address so we can review it.",
      done: facts.websites > 0,
      action: { label: "Add website", to: "/publisher/websites" },
    },
    {
      id: "approved",
      title: "Get approved",
      description:
        facts.websitesInReview > 0 && facts.approvedWebsites === 0
          ? "Your website is in review. We'll email you the result."
          : "We check your site meets our policies, usually quickly.",
      done: facts.approvedWebsites > 0,
      action: { label: "View websites", to: "/publisher/websites" },
    },
    {
      id: "adcode",
      title: "Place ads on your site",
      description: "Create an ad zone and paste its code into your site. One snippet.",
      done: facts.adZones > 0,
      action: { label: "Create ad zone", to: "/publisher/ad-zones" },
    },
    {
      id: "earning",
      title: "Start earning",
      description:
        "Earnings appear here as your readers see ads. Not showing yet? Check the install guide.",
      done: facts.impressions > 0,
      action: { label: "Install guide", to: "/publisher/get-started" },
    },
  ]);
}
