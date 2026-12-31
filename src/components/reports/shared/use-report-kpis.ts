import { useEffect, useMemo, useState } from "react";
import { useCanViewReportCost } from "@/hooks/use-can-view-report-cost";
import { resolveComparePeriod } from "@/lib/reports/report-period";
import {
  buildReportKpis,
  kpiSource,
  reportKpiDomain,
  type ReportKpiDomain,
} from "@/lib/reports/report-kpis";
import {
  executePurchasesGroupedReport,
  executeSalesGroupedReport,
} from "@/lib/reports/report-execution.functions";
import type { ReportDefinition } from "@/lib/reports/types";
import { useReportUrlState } from "./use-report-url-state";

type Metrics = Record<string, unknown> | null;

/** إجماليات الفترة الحالية وفترة المقارنة من نفس دوال الخادم التي تبني التقرير. */
function useReportTotals(
  domain: ReportKpiDomain | null,
  reportId: string,
  filters: Record<string, unknown>,
  compareRange: { from: string; to: string } | null,
  serverMetrics?: Record<string, unknown> | null,
) {
  const [current, setCurrent] = useState<Metrics>(null);
  const [previous, setPrevious] = useState<Metrics>(null);
  const [loading, setLoading] = useState(false);

  const compareFrom = compareRange?.from;
  const compareTo = compareRange?.to;

  const hasServerMetrics = Boolean(serverMetrics && Object.keys(serverMetrics).length > 0);
  useEffect(() => {
    if (!domain) return;
    if (hasServerMetrics && !compareFrom) {
      setCurrent(serverMetrics ?? null);
      setPrevious(null);
      setLoading(false);
      return;
    }
    let active = true;
    const run = (periodFilters: Record<string, unknown>) => {
      const request = { reportId, filters: periodFilters, pagination: { page: 1, pageSize: 1 } };
      return kpiSource(domain) === "purchases"
        ? executePurchasesGroupedReport({
            data: { ...request, sort: { field: "net_purchases", order: "desc" as const } },
          })
        : executeSalesGroupedReport({
            data: {
              ...request,
              sort: { field: "net_sales", order: "desc" as const },
              ...(domain === "customer_sales" ? { dimensions: ["customer" as const] } : {}),
            },
          });
    };
    setLoading(true);
    Promise.all([
      hasServerMetrics ? Promise.resolve({ metrics: serverMetrics }) : run(filters),
      compareFrom && compareTo
        ? run({ ...filters, startDate: compareFrom, endDate: compareTo })
        : Promise.resolve(null),
    ])
      .then(([now, before]) => {
        if (!active) return;
        setCurrent(((now as { metrics?: Metrics } | null)?.metrics ?? null) as Metrics);
        setPrevious(((before as { metrics?: Metrics } | null)?.metrics ?? null) as Metrics);
      })
      .catch(() => {
        if (!active) return;
        // الخطأ يظهر في جدول التقرير نفسه؛ البطاقات تبقى فارغة بدل أرقام خاطئة.
        setCurrent(null);
        setPrevious(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [domain, reportId, filters, compareFrom, compareTo, hasServerMetrics, serverMetrics]);

  return { current, previous, loading };
}

/** بطاقات مؤشرات التقرير مع فترة المقارنة المختارة في الرابط. */
export function useReportKpis(
  definition: ReportDefinition,
  serverMetrics?: Record<string, unknown> | null,
) {
  const { state, filters } = useReportUrlState();
  const canViewCost = useCanViewReportCost();
  const domain = reportKpiDomain(definition);

  const compareRange = useMemo(
    () => resolveComparePeriod({ from: state.from, to: state.to }, state.compare),
    [state.from, state.to, state.compare],
  );
  const { current, previous, loading } = useReportTotals(
    domain,
    definition.id,
    filters,
    compareRange,
    serverMetrics,
  );
  const kpis = useMemo(
    () =>
      domain
        ? buildReportKpis(domain, current, compareRange ? previous : null, { canViewCost })
        : [],
    [domain, current, previous, compareRange, canViewCost],
  );

  return { kpis, loading, hasCurrent: current !== null, compareRange, compare: state.compare };
}
