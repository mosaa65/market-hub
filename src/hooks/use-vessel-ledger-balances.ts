/**
 * E2(ب)/E9 — أرصدة الأوعية الرسمية من دفتر الأستاذ (عقد يونس Y11).
 * الفرع بُعد تقارير (D9): الأوعية بلا فرع تظهر مع كل فرع، كما في الخادم.
 */
import { useQuery } from "@tanstack/react-query";
import { nestApi } from "@/lib/api/nest-client";

export const VESSEL_LEDGER_BALANCES_KEY = "treasury-vessel-ledger-balances";

export function useVesselLedgerBalances(branchId: string | "all" = "all") {
  return useQuery({
    queryKey: [VESSEL_LEDGER_BALANCES_KEY, branchId],
    queryFn: () =>
      nestApi.treasuryVessels.balances({ branchId: branchId === "all" ? null : branchId }),
    staleTime: 30_000,
    retry: 1,
  });
}
