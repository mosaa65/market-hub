/**
 * الحسابات البنكية والمحافظ الإلكترونية (عملة ثابتة لكل حساب).
 *
 * E4: كل كتابة تمر من عقد يونس (Y10) `treasury/vessels/*` بدل الكتابة المباشرة
 * من المتصفح (ADR-002). الخادم يرفض تغيير عملة الحساب أو حسابه المحاسبي بعد
 * أول حركة، ويبدّل الافتراضي ذرياً لكل (فرع، نوع).
 *
 * القراءة ما زالت من `company_bank_accounts` لأن قائمة الخادم لا تُرجع بعد هوية
 * المحفظة (`brand_key`) — [طلب-عقد] ليونس لإضافتها ثم نقل القراءة.
 */
import { useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import type { CompanyBankAccount, BankAccountKind } from "@/lib/payments/treasury-types";
import { resolveCurrencyForWrite } from "@/lib/currency/base-currency-settings";
import { compactPatch, normalizeIso, planVesselSteps } from "@/lib/treasury/vessel-mutations";

export const COMPANY_BANK_ACCOUNTS_QUERY_KEY = ["treasury", "company_bank_accounts"] as const;

const db = supabase as any;

export function useCompanyBankAccounts(kind?: BankAccountKind) {
  const query = useQuery({
    queryKey: [...COMPANY_BANK_ACCOUNTS_QUERY_KEY, kind ?? "ALL"],
    queryFn: async (): Promise<CompanyBankAccount[]> => {
      try {
        let q = db
          .from("company_bank_accounts")
          .select("*, account:accounts(id, code, name_ar)")
          .order("is_default", { ascending: false })
          .order("name_ar", { ascending: true });

        if (kind) {
          q = q.eq("kind", kind);
        }

        const { data, error } = await q;

        if (error) {
          console.warn("Could not fetch company bank accounts from db:", error.message);
          return [];
        }

        return (data ?? []) as CompanyBankAccount[];
      } catch (err) {
        console.warn("Company bank accounts table not yet ready:", err);
        return [];
      }
    },
    staleTime: 5 * 60 * 1000,
  });

  const accounts = useMemo(() => query.data ?? [], [query.data]);
  const activeAccounts = useMemo(() => accounts.filter((a) => a.is_active), [accounts]);
  const banks = useMemo(() => activeAccounts.filter((a) => a.kind === "BANK"), [activeAccounts]);
  const wallets = useMemo(() => activeAccounts.filter((a) => a.kind === "WALLET"), [activeAccounts]);
  const defaultBank = useMemo(() => banks.find((b) => b.is_default) ?? banks[0], [banks]);
  const defaultWallet = useMemo(() => wallets.find((w) => w.is_default) ?? wallets[0], [wallets]);

  return {
    accounts,
    activeAccounts,
    banks,
    wallets,
    defaultBank,
    defaultWallet,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export interface CreateCompanyBankAccountInput {
  name_ar: string;
  name_en?: string | null;
  kind: BankAccountKind;
  bank_name: string;
  account_number?: string | null;
  iban?: string | null;
  currency?: string;
  /** عملة الحساب الثابتة (ISO 4217) — مرجعية لكتالوج العملات. */
  currency_code?: string | null;
  /** اختياري: إن غاب يُنشئ الخادم حساباً فرعياً مستقلاً تحت 1111 (بنك) أو 1131 (محفظة). */
  account_id?: string | null;
  branch_id?: string | null;
  is_default?: boolean;
  notes?: string | null;
  brand_key?: string | null;
}

function invalidateVessels(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: COMPANY_BANK_ACCOUNTS_QUERY_KEY });
  queryClient.invalidateQueries({ queryKey: ["treasury"] });
  queryClient.invalidateQueries({ queryKey: ["accounting"] });
}

/** هوية المحفظة/البنك (شعار العرض) — حقل عرض بلا أثر محاسبي لا يحمله عقد Y10 بعد. */
async function saveBrandKey(id: string, brandKey: string | null) {
  const { error } = await db
    .from("company_bank_accounts")
    .update({ brand_key: brandKey, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.warn("Could not save bank account brand:", error.message);
}

function cachedAccounts(queryClient: ReturnType<typeof useQueryClient>): CompanyBankAccount[] {
  return queryClient
    .getQueriesData<CompanyBankAccount[]>({ queryKey: COMPANY_BANK_ACCOUNTS_QUERY_KEY })
    .flatMap(([, rows]) => rows ?? []);
}

export function useCreateCompanyBankAccount() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateCompanyBankAccountInput) => {
      // عملة البنك/المحفظة ثابتة وإلزامية: المُدخلة أو العملة الأساسية من الإعدادات.
      const currencyCode = await resolveCurrencyForWrite(input.currency_code || input.currency);
      const res = await nestApi.treasuryVessels.createBankAccount({
        nameAr: input.name_ar.trim(),
        nameEn: input.name_en?.trim() || null,
        kind: input.kind,
        bankName: input.bank_name.trim(),
        accountNumber: input.account_number?.trim() || null,
        iban: input.iban?.trim() || null,
        currencyCode,
        branchId: input.branch_id || null,
        accountId: input.account_id || null,
        isDefault: input.is_default ?? false,
        notes: input.notes?.trim() || null,
      });
      if (input.brand_key) await saveBrandKey(res.id, input.brand_key);
      return { id: res.id, account_id: res.accountId, currency_code: res.currencyCode };
    },
    onSuccess: () => invalidateVessels(queryClient),
  });
}

export type UpdateCompanyBankAccountInput = {
  id: string;
  kind?: BankAccountKind;
} & Partial<CreateCompanyBankAccountInput> & { is_active?: boolean };

export function useUpdateCompanyBankAccount() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      kind: _kind,
      is_default,
      is_active,
      brand_key,
      ...rest
    }: UpdateCompanyBankAccountInput) => {
      const current = cachedAccounts(queryClient).find((a) => a.id === id);
      const currentCurrency = normalizeIso(current?.currency_code ?? current?.currency);
      const nextCurrency = normalizeIso(rest.currency_code ?? rest.currency);
      const data = compactPatch({
        nameAr: rest.name_ar?.trim() || undefined,
        nameEn: rest.name_en === undefined ? undefined : rest.name_en?.trim() || null,
        bankName: rest.bank_name?.trim() || undefined,
        accountNumber:
          rest.account_number === undefined ? undefined : rest.account_number?.trim() || null,
        iban: rest.iban === undefined ? undefined : rest.iban?.trim() || null,
        // نرسل العملة فقط عند تغييرها فعلاً: الخادم يرفض تغييرها لحساب له حركات.
        currencyCode: nextCurrency && nextCurrency !== currentCurrency ? nextCurrency : undefined,
        branchId: rest.branch_id === undefined ? undefined : rest.branch_id || null,
        accountId:
          rest.account_id && rest.account_id !== current?.account_id ? rest.account_id : undefined,
        notes: rest.notes === undefined ? undefined : rest.notes?.trim() || null,
      });
      const steps = planVesselSteps(
        current,
        { is_default, is_active },
        Object.keys(data).length > 0,
      );
      for (const step of steps) {
        if (step.op === "update") await nestApi.treasuryVessels.updateBankAccount({ id, ...data });
        else if (step.op === "set-active")
          await nestApi.treasuryVessels.setActive({
            type: "bank_account",
            id,
            isActive: step.isActive,
          });
        else await nestApi.treasuryVessels.setDefault({ type: "bank_account", id });
      }
      if (brand_key !== undefined && brand_key !== (current?.brand_key ?? null)) {
        await saveBrandKey(id, brand_key);
      }
      return { id };
    },
    onSuccess: () => invalidateVessels(queryClient),
    onError: () => invalidateVessels(queryClient),
  });
}
