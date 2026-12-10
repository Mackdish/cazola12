import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";

export function MetricCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ReactNode;
}) {
  return (
    <Card className="gap-0 py-0 shadow-none transition-colors hover:border-foreground/15">
      <CardContent className="flex items-start justify-between gap-3 p-4 sm:gap-4 sm:p-5">
        <div className="min-w-0 space-y-2">
          <p className="text-eyebrow truncate">{label}</p>
          <p className="font-display text-xl font-semibold sm:text-[1.75rem] leading-none tracking-tight tabular-nums">
            {value}
          </p>
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {icon ? (
          <span className="hidden size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground sm:flex">
            {icon}
          </span>
        ) : null}
      </CardContent>
    </Card>
  );
}
