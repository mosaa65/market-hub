import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import { useRealtimeSubscription } from "@/domains/realtime";
import type { DrawingsTarget, FiscalPeriodRow } from "@/lib/fiscal/fiscal-types";

/** مفاتيح الاستعلام للسنوات والفترات المالية — مشتركة مع حارس التاريخ في المستندات. */
export const fiscalKeys = {
  all: ["fiscal"] as const,
  years: () => [...fiscalKeys.all, "years"] as const,
  preview: (year: number, target: DrawingsTarget) =>
    [...fiscalKeys.all, "preview", year, target] as const,
  events: (year: number | null) => [...fiscalKeys.all, "events", year] as const,
  periods: () => [...fiscalKeys.all, "periods"] as const,
};

// الجداول الجديدة لم يُولَّد لها نوع بعد في types.ts؛ القراءة عبر RLS.
const db = supabase as unknown as { from: (table: string) => any };

async function fetchPeriods(): Promise<FiscalPeriodRow[]> {
  const { data, error } = await db
    .from("fiscal_periods")
    .select("id,code,fiscal_year,period_no,start_date,end_date,status,closed_at")
    .order("start_date", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as FiscalPeriodRow[];
}

export function useFiscalYears() {
  return useQuery({
    queryKey: fiscalKeys.years(),
    queryFn: () => nestApi.accounting.getFiscalYears(),
    staleTime: 30_000,
  });
}

export function useFiscalClosePreview(year: number | null, target: DrawingsTarget) {
  return useQuery({
    queryKey: fiscalKeys.preview(year ?? 0, target),
    queryFn: () => nestApi.accounting.previewFiscalYearClose(year as number, target),
    enabled: year != null,
    staleTime: 15_000,
  });
}

export function useFiscalYearEvents(year: number | null) {
  return useQuery({
    queryKey: fiscalKeys.events(year),
    queryFn: () => nestApi.accounting.getFiscalYearEvents(year),
    staleTime: 30_000,
  });
}

/** كل الفترات المالية (عددها صغير: 12 لكل سنة) — مخزّنة 5 دقائق ومحدّثة لحظيًا. */
export function useFiscalPeriods() {
  return useQuery({
    queryKey: fiscalKeys.periods(),
    queryFn: fetchPeriods,
    staleTime: 5 * 60_000,
  });
}

export function useFiscalRealtime(enabled = true) {
  const keys = [fiscalKeys.all] as const;
  useRealtimeSubscription(
    enabled
      ? {
          domain: "fiscal",
          table: "fiscal_periods",
          queryKeys: keys,
          mode: "invalidate",
          debounceMs: 400,
        }
      : null,
  );
  useRealtimeSubscription(
    enabled
      ? {
          domain: "fiscal",
          table: "fiscal_years",
          queryKeys: keys,
          mode: "invalidate",
          debounceMs: 400,
        }
      : null,
  );
}

export function useInvalidateFiscal() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: fiscalKeys.all });
    void qc.invalidateQueries({ queryKey: ["journal-entries"] });
    void qc.invalidateQueries({ queryKey: ["general-ledger"] });
  };
}

export type PeriodLockState =
  | { state: "open"; code: string }
  | { state: "closed"; code: string; year: number }
  | { state: "missing" }
  | { state: "unknown" };

/**
 * حالة فترة تاريخ المستند: يستعملها حارس التاريخ في الفواتير والسندات لينبّه
 * قبل الحفظ (القاعدة والخادم يرفضان على أي حال).
 */
export function usePeriodLock(date: string | null | undefined, enabled = true): PeriodLockState {
  const q = useQuery({
    queryKey: fiscalKeys.periods(),
    queryFn: fetchPeriods,
    staleTime: 5 * 60_000,
    enabled,
  });
  return useMemo(() => {
    if (!enabled || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !q.data)
      return { state: "unknown" };
    if (q.data.length === 0) return { state: "unknown" };
    const p = q.data.find((r) => r.start_date <= date && date <= r.end_date);
    if (!p) return { state: "missing" };
    return p.status === "CLOSED"
      ? { state: "closed", code: p.code, year: p.fiscal_year }
      : { state: "open", code: p.code };
  }, [enabled, date, q.data]);
}

/** قائمة الفترات المقفلة لتعليمها في التقويم. */
export function useClosedRanges(enabled = true) {
  const q = useQuery({
    queryKey: fiscalKeys.periods(),
    queryFn: fetchPeriods,
    staleTime: 5 * 60_000,
    enabled,
  });
  return useMemo(
    () =>
      (q.data ?? [])
        .filter((p) => p.status === "CLOSED")
        .map((p) => ({ from: p.start_date, to: p.end_date })),
    [q.data],
  );
}
