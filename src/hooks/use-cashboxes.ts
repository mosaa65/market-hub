/**
 * الصناديق النقدية.
 *
 * E4: كل قراءة وكتابة تمر من عقد `treasury/vessels/*` في الخادم (ADR-002):
 * تبديل الافتراضي ذري في الخادم، والتعطيل يُرفض لصندوق رصيده غير صفري،
 * وتغيير الحساب يُرفض لصندوق له حركات، والعملة المقترحة تُدار من الخادم.
 */
import { useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { nestApi } from "@/lib/api/nest-client";
import type { Cashbox } from "@/lib/payments/treasury-types";
import { resolveCurrencyForWrite } from "@/lib/currency/base-currency-settings";
import { compactPatch, normalizeIso, planVesselSteps } from "@/lib/treasury/vessel-mutations";

export const CASHBOXES_QUERY_KEY = ["treasury", "cashboxes"] as const;

export function useCashboxes() {
  const query = useQuery({
    queryKey: CASHBOXES_QUERY_KEY,
    queryFn: async (): Promise<Cashbox[]> => {
      try {
        const res = await nestApi.treasuryVessels.listCashboxes({ includeInactive: true });
        return (res.cashboxes ?? []) as unknown as Cashbox[];
      } catch (err) {
        console.warn("Cashboxes API unreachable:", err);
        return [];
      }
    },
    staleTime: 5 * 60 * 1000,
  });

  const cashboxes = useMemo(() => query.data ?? [], [query.data]);
  const activeCashboxes = useMemo(() => cashboxes.filter((c) => c.is_active), [cashboxes]);
  const defaultCashbox = useMemo(
    () => activeCashboxes.find((c) => c.is_default) ?? activeCashboxes[0],
    [activeCashboxes],
  );

  return {
    cashboxes,
    activeCashboxes,
    defaultCashbox,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export interface CreateCashboxInput {
  name_ar: string;
  name_en?: string | null;
  code: string;
  /** اختياري: إن غاب يُنشئ الخادم حساباً فرعياً مستقلاً تحت 1101 بدل مشاركة 1101. */
  account_id?: string | null;
  /** العملة الافتراضية المقترحة لحركات الصندوق (ISO 4217)؛ لا تقيّد بقية العملات. */
  currency_code?: string | null;
  warehouse_id?: string | null;
  branch_id?: string | null;
  is_default?: boolean;
  notes?: string | null;
}

function invalidateVessels(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: CASHBOXES_QUERY_KEY });
  queryClient.invalidateQueries({ queryKey: ["treasury"] });
  queryClient.invalidateQueries({ queryKey: ["accounting"] });
}

export function useCreateCashbox() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateCashboxInput) => {
      const currencyCode = normalizeIso(await resolveCurrencyForWrite(input.currency_code));
      const res = await nestApi.treasuryVessels.createCashbox({
        nameAr: input.name_ar.trim(),
        nameEn: input.name_en?.trim() || null,
        code: input.code.trim().toUpperCase(),
        currencyCode: currencyCode ?? null,
        warehouseId: input.warehouse_id || null,
        branchId: input.branch_id || null,
        accountId: input.account_id || null,
        isDefault: input.is_default ?? false,
        notes: input.notes?.trim() || null,
      });
      return { id: res.id, account_id: res.accountId };
    },
    onSuccess: () => invalidateVessels(queryClient),
  });
}

export type UpdateCashboxInput = { id: string } & Partial<CreateCashboxInput> & {
    is_active?: boolean;
  };

export function useUpdateCashbox() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      is_default,
      is_active,
      currency_code,
      ...rest
    }: UpdateCashboxInput) => {
      const current = (queryClient.getQueryData<Cashbox[]>(CASHBOXES_QUERY_KEY) ?? []).find(
        (c) => c.id === id,
      );
      const suggested = normalizeIso(currency_code);
      const data = compactPatch({
        nameAr: rest.name_ar?.trim() || undefined,
        nameEn: rest.name_en === undefined ? undefined : rest.name_en?.trim() || null,
        code: rest.code?.trim().toUpperCase() || undefined,
        currencyCode:
          suggested && suggested !== normalizeIso(current?.currency_code) ? suggested : undefined,
        warehouseId: rest.warehouse_id === undefined ? undefined : rest.warehouse_id || null,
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
        if (step.op === "update") await nestApi.treasuryVessels.updateCashbox({ id, ...data });
        else if (step.op === "set-active")
          await nestApi.treasuryVessels.setActive({ type: "cashbox", id, isActive: step.isActive });
        else await nestApi.treasuryVessels.setDefault({ type: "cashbox", id });
      }
      return { id };
    },
    onSuccess: () => invalidateVessels(queryClient),
    onError: () => invalidateVessels(queryClient),
  });
}
