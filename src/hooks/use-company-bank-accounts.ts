/**
 * الحسابات البنكية والمحافظ الإلكترونية (عملة ثابتة لكل حساب).
 *
 * E4: كل قراءة وكتابة تمر من عقد `treasury/vessels/*` في الخادم (ADR-002).
 * الخادم يرفض تغيير عملة الحساب أو حسابه المحاسبي بعد أول حركة،
 * ويبدّل الافتراضي ذرياً لكل (فرع، نوع)، ويحفظ هوية المحفظة (`brand_key`).
 */
import { useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { nestApi } from "@/lib/api/nest-client";
import type { CompanyBankAccount, BankAccountKind } from "@/lib/payments/treasury-types";
import { resolveCurrencyForWrite } from "@/lib/currency/base-currency-settings";
import { compactPatch, normalizeIso, planVesselSteps } from "@/lib/treasury/vessel-mutations";

export const COMPANY_BANK_ACCOUNTS_QUERY_KEY = ["treasury", "company_bank_accounts"] as const;

export function useCompanyBankAccounts(kind?: BankAccountKind) {
  const query = useQuery({
    queryKey: [...COMPANY_BANK_ACCOUNTS_QUERY_KEY, kind ?? "ALL"],
    queryFn: async (): Promise<CompanyBankAccount[]> => {
      try {
        const res = await nestApi.treasuryVessels.listBankAccounts({ includeInactive: true });
        const rows = (res.accounts ?? []) as unknown as CompanyBankAccount[];
        return kind ? rows.filter((a) => a.kind === kind) : rows;
      } catch (err) {
        console.warn("Company bank accounts API unreachable:", err);
        return [];
      }
    },
    staleTime: 5 * 60 * 1000,
  });

  const accounts = useMemo(() => query.data ?? [], [query.data]);
  const activeAccounts = useMemo(() => accounts.filter((a) => a.is_active), [accounts]);
  const banks = useMemo(() => activeAccounts.filter((a) => a.kind === "BANK"), [activeAccounts]);
  const wallets = useMemo(
    () => activeAccounts.filter((a) => a.kind === "WALLET"),
    [activeAccounts],
  );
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

function cachedAccounts(queryClient: ReturnType<typeof useQueryClient>): CompanyBankAccount[] {
  return queryClient
    .getQueriesData<CompanyBankAccount[]>({ queryKey: COMPANY_BANK_ACCOUNTS_QUERY_KEY })
    .flatMap(([, rows]) => rows ?? []);
}

export function useCreateCompanyBankAccount() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateCompanyBankAccountInput) => {
      const currencyCode = await resolveCurrencyForWrite(input.currency_code || input.currency);
      const res = await nestApi.treasuryVessels.createBankAccount({
        nameAr: input.name_ar.trim(),
        nameEn: input.name_en?.trim() || null,
        kind: input.kind,
        bankName: input.bank_name.trim(),
        accountNumber: input.account_number?.trim() || null,
        iban: input.iban?.trim() || null,
        currencyCode,
        brandKey: input.brand_key ?? null,
        branchId: input.branch_id || null,
        accountId: input.account_id || null,
        isDefault: input.is_default ?? false,
        notes: input.notes?.trim() || null,
      });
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
        currencyCode: nextCurrency && nextCurrency !== currentCurrency ? nextCurrency : undefined,
        brandKey:
          brand_key !== undefined && brand_key !== (current?.brand_key ?? null)
            ? brand_key
            : undefined,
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
      return { id };
    },
    onSuccess: () => invalidateVessels(queryClient),
    onError: () => invalidateVessels(queryClient),
  });
}
