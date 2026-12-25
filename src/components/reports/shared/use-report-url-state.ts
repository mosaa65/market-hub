import { useCallback, useMemo, useRef } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { todayKey } from "@/lib/time/business-date";
import {
  REPORT_STATE_KEYS,
  parseReportSearch,
  serializeReportState,
  toServerFilters,
  type ReportSearchParams,
  type ReportUrlState,
} from "@/lib/reports/report-url-state";

/**
 * حالة التقرير المحفوظة في الرابط (الفترة، والمقارنة، والبحث، والفلاتر،
 * والتجميع، وطريقة العرض). كل القوالب تقرأ من هنا، فلا تضيع الفترة عند
 * التبديل بين الجدول والتجميع والرسم، ويُشارَك التقرير برابطه.
 */
export function useReportUrlState() {
  const location = useLocation();
  const navigate = useNavigate();
  const search = location.search as ReportSearchParams;
  const today = todayKey();

  const state = useMemo(() => parseReportSearch(search, today), [search, today]);
  const filters = useMemo(() => toServerFilters(state), [state]);

  // تجميع التعديلات المتتالية في نفس اللحظة (مثل بداية الفترة ثم نهايتها)
  // في انتقال واحد، حتى لا يكتب الثاني فوق الأول من رابط قديم.
  const pending = useRef<Array<(current: ReportUrlState) => ReportUrlState>>([]);

  const flush = useCallback(() => {
    const steps = pending.current;
    pending.current = [];
    if (steps.length === 0) return;
    const next = (current: ReportUrlState) => steps.reduce((acc, step) => step(acc), current);
    void navigate({
      to: location.pathname,
      search: (prev: ReportSearchParams) => {
        const merged = next(parseReportSearch(prev ?? {}, today));
        const out: ReportSearchParams = { ...prev };
        for (const key of REPORT_STATE_KEYS) delete out[key];
        for (const [key, value] of Object.entries(serializeReportState(merged, today))) {
          if (value !== undefined) out[key] = value;
        }
        return out;
      },
      replace: true,
    } as never);
  }, [navigate, location.pathname, today]);

  const write = useCallback(
    (step: (current: ReportUrlState) => ReportUrlState) => {
      pending.current.push(step);
      if (pending.current.length === 1) queueMicrotask(flush);
    },
    [flush],
  );

  /** يدمج تعديلًا جزئيًا في الحالة الحالية. */
  const update = useCallback(
    (patch: Partial<ReportUrlState>) => write((current) => ({ ...current, ...patch })),
    [write],
  );

  /** يمسح الفلاتر والبحث والمقارنة ويعيد الفترة الافتراضية، ويُبقي التجميع والعرض. */
  const resetFilters = useCallback(
    () =>
      write((current) => ({
        ...parseReportSearch({}, today),
        group: current.group,
        view: current.view,
      })),
    [write, today],
  );

  /**
   * قيم بالمفاتيح التي يفهمها شريط الفلاتر الحالي (ReportFiltersBar) ومحوّل
   * تعديلاته — مؤقت حتى يُستبدل الشريط بشيت الفلترة الموحد.
   * فلاتر الفرع والمستودع لا تُحفظ لأن الخادم لا يطبقها بعد، فلا نوهم المستخدم بتصفية لم تحدث.
   */
  const legacyValues = useMemo(
    () => ({
      ...filters,
      startDate: state.from || undefined,
      endDate: state.to || undefined,
      status: state.statuses.length === 1 ? state.statuses[0] : undefined,
      paymentMethod: state.paymentMethods.length === 1 ? state.paymentMethods[0] : undefined,
    }),
    [filters, state],
  );

  const setLegacyValue = useCallback(
    (key: string, value: unknown) => {
      const ids = Array.isArray(value) ? value.map(String) : [];
      const one = typeof value === "string" && value ? [value] : [];
      switch (key) {
        case "startDate":
          return update({ from: typeof value === "string" ? value : "" });
        case "endDate":
          return update({ to: typeof value === "string" ? value : "" });
        case "search":
          return update({ search: typeof value === "string" ? value : "" });
        case "customerIds":
          return update({ customerIds: ids });
        case "supplierIds":
          return update({ supplierIds: ids });
        case "productIds":
          return update({ productIds: ids });
        case "paymentMethods":
          return update({ paymentMethods: ids });
        case "paymentMethod":
          return update({ paymentMethods: one });
        case "status":
          return update({ statuses: one });
        default:
          return undefined;
      }
    },
    [update],
  );

  return { state, filters, update, resetFilters, legacyValues, setLegacyValue };
}
