import { useEffect, useMemo } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime/realtime-manager";
import type { ReportDefinition } from "@/lib/reports/types";
import { reportKeys, reportSourceTables } from "@/lib/reports/report-query-keys";

export { reportKeys, reportSourceTables };

export interface ReportQueryResult {
  rows: Record<string, any>[];
  metrics: Record<string, number | null>;
  totalRowCount: number;
  [key: string]: unknown;
}

interface UseReportQueryOptions<TRequest> {
  definition: ReportDefinition;
  /** يميز طلبات العارض الواحد (جدول، تجميع، رسم...). */
  kind: string;
  request: TRequest;
  fetcher: (request: TRequest) => Promise<any>;
  enabled?: boolean;
  errorMessage?: string;
}

const EMPTY: ReportQueryResult = { rows: [], metrics: {}, totalRowCount: 0 };

/**
 * جلب التقرير عبر React Query: الصفحة السابقة تبقى ظاهرة أثناء تحميل التالية (بلا وميض)،
 * والبطاقات والجدول من نفس الاستجابة، والتقرير يُبطل لحظيًا عند تغيّر جداول مصدره.
 */
export function useReportQuery<TRequest>({
  definition,
  kind,
  request,
  fetcher,
  enabled = true,
  errorMessage = "تعذر تحميل بيانات التقرير",
}: UseReportQueryOptions<TRequest>) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: reportKeys.run(definition.id, kind, request),
    queryFn: async () => {
      const result = await fetcher(request);
      return {
        ...(result ?? {}),
        rows: result?.rows ?? [],
        metrics: result?.metrics ?? {},
        totalRowCount: result?.totalRowCount ?? result?.rows?.length ?? 0,
      } as ReportQueryResult;
    },
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: 1,
  });

  const tables = useMemo(() => reportSourceTables(definition), [definition]);
  useEffect(() => {
    if (!enabled) return;
    realtimeManager.setQueryClient(queryClient);
    const handles = tables.map((table) =>
      realtimeManager.subscribe({
        domain: "reports",
        table,
        queryKeys: [reportKeys.report(definition.id) as unknown as unknown[]],
        mode: "invalidate",
        debounceMs: 1500,
      }),
    );
    return () => {
      for (const handle of handles) void handle.unsubscribe();
    };
  }, [definition.id, tables, enabled, queryClient]);

  const data = query.data ?? EMPTY;
  const error = query.error ? (query.error as Error).message || errorMessage : null;
  return {
    data: query.error ? EMPTY : data,
    rows: query.error ? [] : data.rows,
    metrics: query.error ? {} : data.metrics,
    totalRowCount: query.error ? 0 : data.totalRowCount,
    /** أول تحميل بلا بيانات سابقة. */
    loading: query.isFetching,
    initialLoading: query.isLoading,
    error,
    refetch: () => void query.refetch(),
  };
}
