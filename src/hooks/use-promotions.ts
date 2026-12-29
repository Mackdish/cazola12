import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import {
  adminFetchPromotions,
  adminGrantPromoCredit,
  adminRevokePromoCredit,
  adminSavePromotion,
  adminSetPromotionStatus,
  fetchPromoOverview,
  type PromotionInput,
} from "@/lib/promotions.functions";

export function usePromoOverview(organizationId: string | null) {
  const fn = useServerFn(fetchPromoOverview);
  return useQuery({
    queryKey: ["promotions", "overview", organizationId],
    queryFn: () => fn({ data: { organizationId: organizationId! } }),
    enabled: Boolean(organizationId),
  });
}

export function useAdminPromotions() {
  const fn = useServerFn(adminFetchPromotions);
  return useQuery({ queryKey: ["promotions", "admin"], queryFn: () => fn() });
}

function useInvalidatingMutation<TInput, TOutput>(call: (input: TInput) => Promise<TOutput>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["promotions"] });
      void qc.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}

export function useAdminSavePromotion() {
  const fn = useServerFn(adminSavePromotion);
  return useInvalidatingMutation((data: PromotionInput) => fn({ data }));
}

export function useAdminSetPromotionStatus() {
  const fn = useServerFn(adminSetPromotionStatus);
  return useInvalidatingMutation((data: { id: string; status: "active" | "paused" | "ended" }) =>
    fn({ data }),
  );
}

export function useAdminGrantPromoCredit() {
  const fn = useServerFn(adminGrantPromoCredit);
  return useInvalidatingMutation(
    (data: { organizationId: string; amount: number; expiryDays: number; note: string }) =>
      fn({ data }),
  );
}

export function useAdminRevokePromoCredit() {
  const fn = useServerFn(adminRevokePromoCredit);
  return useInvalidatingMutation((data: { creditId: string; reason: string }) => fn({ data }));
}
