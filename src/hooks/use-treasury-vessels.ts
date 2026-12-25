/**
 * عمليات الأوعية المالية ودليل الحسابات التي تحتاج الخادم:
 *   - إنشاء صندوق/بنك/محفظة مع حسابه الخاص في الدليل (RPC واحدة، معاملة واحدة).
 *   - معاينة الرقم التالي لكل عائلة أو تحت أي حساب تجميعي.
 *   - إنشاء حساب في دليل الحسابات.
 *   - أرصدة الحسابات (بالعملة الأساسية) لبطاقات الإجماليات.
 *
 * الترقيم يُحسب في قاعدة البيانات فقط وتحت قفل؛ ما تعرضه الواجهة «معاينة»
 * قد يتقدم رقمًا واحدًا إن سبقك مستخدم آخر، والرقم النهائي يرجع من الحفظ.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { chartOfAccountsFn } from "@/functions/reports/accounting-reads";
import type { TreasuryVesselKind } from "@/lib/treasury/vessel-kinds";

const db = supabase as any;

export const TREASURY_ACCOUNT_BALANCES_KEY = ["treasury", "account-balances"] as const;
const NEXT_CODE_KEY = ["accounting", "next-account-code"] as const;

function rpcError(error: { message?: string } | null | undefined): Error {
  return new Error(error?.message || "تعذّر تنفيذ العملية");
}

export interface ChartAccountRow {
  id: string;
  code: string;
  name_ar: string;
  account_type: string;
  parent_id: string | null;
  is_postable: boolean;
  is_active: boolean;
  is_system: boolean;
  current_balance: number;
  total_debit: number;
  total_credit: number;
}

/** شجرة الدليل مع الأرصدة — مصدر واحد للأرصدة والاختيار والترقيم. */
export function useChartAccountsWithBalances() {
  return useQuery({
    queryKey: TREASURY_ACCOUNT_BALANCES_KEY,
    queryFn: async (): Promise<ChartAccountRow[]> => {
      const rows = (await chartOfAccountsFn()) ?? [];
      return rows.map((raw) => {
        const r = raw as Record<string, unknown>;
        return {
          id: String(r.id),
          code: String(r.code ?? ""),
          name_ar: String(r.name_ar ?? r.name ?? ""),
          account_type: String(r.account_type ?? ""),
          parent_id: (r.parent_id as string | null) ?? null,
          is_postable: Boolean(r.is_postable),
          is_active: r.is_active === undefined ? true : Boolean(r.is_active),
          is_system: Boolean(r.is_system),
          current_balance: Number(r.current_balance) || 0,
          total_debit: Number(r.total_debit) || 0,
          total_credit: Number(r.total_credit) || 0,
        };
      });
    },
    staleTime: 60_000,
  });
}

export function useNextTreasuryAccountCode(kind: TreasuryVesselKind, enabled = true) {
  return useQuery({
    queryKey: [...NEXT_CODE_KEY, "vessel", kind],
    enabled,
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await db.rpc("next_treasury_account_code", { p_kind: kind });
      if (error) {
        console.warn("next_treasury_account_code:", error.message);
        return null;
      }
      return (data as string) ?? null;
    },
    staleTime: 0,
  });
}

export function useNextChartAccountCode(parentId: string | null | undefined) {
  return useQuery({
    queryKey: [...NEXT_CODE_KEY, "parent", parentId ?? "none"],
    enabled: Boolean(parentId),
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await db.rpc("next_chart_account_code", { p_parent_id: parentId });
      if (error) throw rpcError(error);
      return (data as string) ?? null;
    },
    staleTime: 0,
    retry: false,
  });
}

export interface CreateTreasuryVesselInput {
  kind: TreasuryVesselKind;
  nameAr: string;
  nameEn?: string | null;
  currencyCode?: string | null;
  isDefault?: boolean;
  notes?: string | null;
  /** ربط بحساب قائم بدل إنشاء حساب جديد. */
  accountId?: string | null;
  /** رمز الصندوق (الصناديق فقط). */
  code?: string | null;
  warehouseId?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  iban?: string | null;
  brandKey?: string | null;
}

export interface CreateTreasuryVesselResult {
  id: string;
  kind: TreasuryVesselKind;
  account_id: string;
  account_code: string;
  code: string | null;
}

function invalidateTreasury(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["treasury"] });
  queryClient.invalidateQueries({ queryKey: ["accounting"] });
  queryClient.invalidateQueries({ queryKey: NEXT_CODE_KEY });
}

export function useCreateTreasuryVessel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateTreasuryVesselInput): Promise<CreateTreasuryVesselResult> => {
      const { data, error } = await db.rpc("create_treasury_vessel", {
        p_kind: input.kind,
        p_name_ar: input.nameAr.trim(),
        p_name_en: input.nameEn?.trim() || null,
        p_currency_code: input.currencyCode?.trim().toUpperCase() || null,
        p_is_default: Boolean(input.isDefault),
        p_notes: input.notes?.trim() || null,
        p_account_id: input.accountId || null,
        p_code: input.code?.trim() || null,
        p_warehouse_id: input.warehouseId || null,
        p_bank_name: input.bankName?.trim() || null,
        p_account_number: input.accountNumber?.trim() || null,
        p_iban: input.iban?.trim() || null,
        p_brand_key: input.brandKey || null,
      });
      if (error) throw rpcError(error);
      return data as CreateTreasuryVesselResult;
    },
    onSuccess: () => invalidateTreasury(queryClient),
  });
}

export interface CreateChartAccountInput {
  parentId: string;
  nameAr: string;
  code?: string | null;
  isPostable?: boolean;
  requiresReconciliation?: boolean;
  notes?: string | null;
}

export function useCreateChartAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: CreateChartAccountInput,
    ): Promise<{ id: string; code: string; name_ar: string }> => {
      const { data, error } = await db.rpc("create_chart_account", {
        p_parent_id: input.parentId,
        p_name_ar: input.nameAr.trim(),
        p_code: input.code?.trim() || null,
        p_is_postable: input.isPostable ?? true,
        p_requires_reconciliation: Boolean(input.requiresReconciliation),
        p_notes: input.notes?.trim() || null,
      });
      if (error) throw rpcError(error);
      return data as { id: string; code: string; name_ar: string };
    },
    onSuccess: () => invalidateTreasury(queryClient),
  });
}
