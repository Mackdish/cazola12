import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import {
  addConversionAction,
  fetchConversionReport,
  saveConversionAction,
} from "@/lib/conversion.functions";
import type { ConversionCategory, Counting } from "@/lib/conversion-domain";

export function useConversionReport(organizationId: string | null, days = 30) {
  const fn = useServerFn(fetchConversionReport);
  return useQuery({
    queryKey: ["conversions", "report", organizationId, days],
    enabled: Boolean(organizationId),
    queryFn: () => fn({ data: { organizationId: organizationId!, days } }),
  });
}

export function useCreateConversionAction() {
  const fn = useServerFn(addConversionAction);
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      organizationId: string;
      name: string;
      category: ConversionCategory;
      defaultValue?: number | null;
      counting?: Counting;
      windowDays?: number;
    }) => fn({ data: input }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["conversions"] }),
  });
}

export function useSaveConversionAction() {
  const fn = useServerFn(saveConversionAction);
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      actionId: string;
      name?: string;
      defaultValue?: number | null;
      counting?: Counting;
      windowDays?: number;
      status?: "active" | "paused";
    }) => fn({ data: input }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["conversions"] }),
  });
}
