import { Link } from "@tanstack/react-router";
import { Check, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { SetupProgress } from "@/lib/setup-checklist";
import { cn } from "@/lib/utils";

/** "Get set up" card: every step with its state, and one clear next action. */
export function SetupChecklist({
  title,
  progress,
  onStepAction,
}: {
  title: string;
  progress: SetupProgress;
  /** Handle a step's button in the page (e.g. open a dialog) instead of navigating. */
  onStepAction?: Partial<Record<string, () => void>>;
}) {
  if (progress.complete) return null;
  const total = progress.steps.length;
  return (
    <Card className="gap-0 py-0 shadow-none">
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
            <p className="text-sm text-muted-foreground">
              {progress.doneCount} of {total} done
              {progress.next ? ` · Next: ${progress.next.title.toLowerCase()}` : ""}
            </p>
          </div>
        </div>
        <Progress
          value={(progress.doneCount / total) * 100}
          aria-label={`${progress.doneCount} of ${total} setup steps done`}
        />
        <ol className="space-y-2">
          {progress.steps.map((step, index) => {
            const isNext = progress.next?.id === step.id;
            return (
              <li
                key={step.id}
                className={cn(
                  "flex flex-wrap items-start gap-3 rounded-lg border p-3 sm:flex-nowrap sm:items-center",
                  isNext ? "border-primary/40 bg-primary/5" : "border-border",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold sm:mt-0",
                    step.done
                      ? "bg-primary text-primary-foreground"
                      : isNext
                        ? "border-2 border-primary text-primary"
                        : "bg-muted text-muted-foreground",
                  )}
                  aria-hidden="true"
                >
                  {step.done ? <Check className="size-4" /> : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-sm font-medium",
                      step.done &&
                        "text-muted-foreground line-through decoration-muted-foreground/50",
                    )}
                  >
                    <span className="sr-only">{step.done ? "Done: " : "To do: "}</span>
                    {step.title}
                  </p>
                  {!step.done ? (
                    <p className="text-xs text-muted-foreground">{step.description}</p>
                  ) : null}
                </div>
                {isNext ? (
                  <div className="basis-full pl-10 sm:basis-auto sm:shrink-0 sm:pl-0">
                    {onStepAction?.[step.id] ? (
                      <Button
                        size="sm"
                        className="w-full sm:w-auto"
                        onClick={onStepAction[step.id]}
                      >
                        {step.action.label}
                        <ChevronRight className="size-4" />
                      </Button>
                    ) : (
                      <Button asChild size="sm" className="w-full sm:w-auto">
                        <Link to={step.action.to}>
                          {step.action.label}
                          <ChevronRight className="size-4" />
                        </Link>
                      </Button>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
