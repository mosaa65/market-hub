import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nestApi } from "@/lib/api/nest-client";
import type { PersonalVoucherListFilters } from "@/lib/personal-ledger/types";

export const PERSONAL_LEDGER_PARTIES_KEY = ["personal-ledger", "parties"] as const;
export const personalLedgerVouchersKey = (filters: PersonalVoucherListFilters = {}) =>
  ["personal-ledger", "vouchers", filters] as const;

export function usePersonalLedgerParties() {
  return useQuery({
    queryKey: PERSONAL_LEDGER_PARTIES_KEY,
    queryFn: async () => (await nestApi.personalLedger.listParties()).parties,
    staleTime: 20_000,
    retry: 1,
  });
}

export function usePersonalLedgerVouchers(filters: PersonalVoucherListFilters = {}) {
  return useQuery({
    queryKey: personalLedgerVouchersKey(filters),
    queryFn: async () => (await nestApi.personalLedger.listVouchers(filters)).vouchers,
    staleTime: 15_000,
    retry: 1,
  });
}

export function usePersonalLedgerMutations() {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["personal-ledger"] });
  };

  return {
    createParty: useMutation({
      mutationFn: nestApi.personalLedger.createParty,
      onSuccess: refresh,
    }),
    updateParty: useMutation({
      mutationFn: nestApi.personalLedger.updateParty,
      onSuccess: refresh,
    }),
    createVoucher: useMutation({
      mutationFn: nestApi.personalLedger.createVoucher,
      onSuccess: refresh,
    }),
    reverseVoucher: useMutation({
      mutationFn: nestApi.personalLedger.reverseVoucher,
      onSuccess: refresh,
    }),
  };
}
