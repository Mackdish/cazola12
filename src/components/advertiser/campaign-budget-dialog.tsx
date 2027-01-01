import { useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { useSaveCampaign } from "@/hooks/use-advertiser";
import { formatCurrency } from "@/lib/advertiser-domain";
import { toFriendlyError } from "@/lib/errors";

/**
 * Change a campaign's budget, cost per click/view and end date at any stage,
 * like Google Ads: these apply straight away and don't need a new review.
 */
export function CampaignBudgetDialog({
  campaign,
  currency,
}: {
  campaign: {
    id: string;
    bid_type: string;
    bid_amount: number;
    daily_budget: number | null;
    total_budget: number;
    spent_amount?: number | null;
    end_date: string | null;
  };
  currency: string;
}) {
  const save = useSaveCampaign();
  const [open, setOpen] = useState(false);
  const [daily, setDaily] = useState(String(campaign.daily_budget ?? ""));
  const [total, setTotal] = useState(String(campaign.total_budget ?? ""));
  const [bid, setBid] = useState(String(campaign.bid_amount ?? ""));
  const [endDate, setEndDate] = useState(campaign.end_date ?? "");
  const spent = Number(campaign.spent_amount ?? 0);

  async function submit() {
    const totalValue = Number(total);
    const dailyValue = daily ? Number(daily) : null;
    const bidValue = Number(bid);
    if (!Number.isFinite(totalValue) || totalValue <= 0)
      return void toast.error("Enter a total budget.");
    if (dailyValue !== null && dailyValue > totalValue)
      return void toast.error("The daily budget can't be more than the total budget.");
    try {
      await save.mutateAsync({
        campaignId: campaign.id,
        totalBudget: totalValue,
        dailyBudget: dailyValue,
        bidAmount: bidValue,
        endDate: endDate || null,
      });
      toast.success("Budget updated. It applies straight away.");
      setOpen(false);
    } catch (error) {
      toast.error(toFriendlyError(error, "We couldn't update the budget").message);
    }
  }

  const perWhat = campaign.bid_type === "cpm" ? "per 1,000 views" : "per click";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Pencil className="size-4" /> Edit budget
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Budget and bid</DialogTitle>
          <DialogDescription>
            Changes apply straight away and don't need a new review.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="budget-daily">Daily budget ({currency})</Label>
              <Input
                id="budget-daily"
                inputMode="decimal"
                value={daily}
                onChange={(e) => setDaily(e.target.value)}
                placeholder="No daily limit"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="budget-total">Total budget ({currency})</Label>
              <Input
                id="budget-total"
                inputMode="decimal"
                value={total}
                onChange={(e) => setTotal(e.target.value)}
              />
              {spent > 0 ? (
                <p className="text-xs text-muted-foreground">
                  Spent so far: {formatCurrency(spent, currency)}
                </p>
              ) : null}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="budget-bid">
                Cost {perWhat} ({currency})
              </Label>
              <Input
                id="budget-bid"
                inputMode="decimal"
                value={bid}
                onChange={(e) => setBid(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Higher wins more ad spaces.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="budget-end">End date (optional)</Label>
              <Input
                id="budget-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={save.isPending}>
            {save.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
