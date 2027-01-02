/**
 * العقد الموحد لاستجابة كل تقرير (القسم 7.1 في خطة التقارير).
 *
 * الجدول والبطاقات وفترة المقارنة تُحسب من نفس الصفوف المجلوبة في نداء واحد
 * (PF4)، فلا تختلف أرقام البطاقة عن تذييل الجدول.
 */
export type CostBasisNotice = "ACTUAL" | "REFERENCE_ONLY" | "MIXED";

export interface ReportResponseMeta {
  appliedFilters: Record<string, any>;
  currencySymbol: string;
  page: number;
  pageSize: number;
  totalPages: number;
  [key: string]: any;
}

export interface ReportResponse<Row = Record<string, unknown>> {
  reportId: string;
  rows: Row[];
  totalRowCount: number;
  /** إجماليات كل البيانات المفلترة، لا الصفحة الظاهرة. */
  metrics: Record<string, number | null>;
  costBasisNotice?: CostBasisNotice;
  uncostedLines?: number;
  /** صف الرصيد الافتتاحي (بطاقة الصنف وكشوف الأرصدة). */
  openingRow?: Row;
  closingRow?: Row;
  /** وقت توليد التقرير، يظهر في الطباعة. */
  generatedAt: string;
  /** اسم قديم لنفس الوقت؛ تقرؤه الواجهة الحالية والتصدير. */
  executedAt: string;
  meta: ReportResponseMeta;
}

export const BASE_CURRENCY_SYMBOL = "ر.ي";

export interface BuildReportResponseInput<Row> {
  reportId: string;
  /** كل الصفوف بعد الترتيب، قبل الترقيم. */
  allRows?: Row[];
  /** صفوف الصفحة جاهزة، عندما يرقّم المصدر نفسه (سجل بنود بترقيم قاعدة البيانات). */
  pageRows?: Row[];
  totalRowCount?: number;
  metrics: Record<string, number | null | undefined>;
  filters: Record<string, unknown>;
  page?: number;
  pageSize?: number;
  costBasisNotice?: CostBasisNotice;
  uncostedLines?: number;
  openingRow?: Row;
  closingRow?: Row;
  currencySymbol?: string;
  meta?: Record<string, unknown>;
}

/** يبني الاستجابة الموحدة: يرقّم الصفوف، ويضع عدد الصفوف الكلي في المقاييس. */
export function buildReportResponse<Row>(
  input: BuildReportResponseInput<Row>,
): ReportResponse<Row> {
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.max(1, input.pageSize ?? 50);
  const totalRowCount = input.totalRowCount ?? input.allRows?.length ?? input.pageRows?.length ?? 0;
  const rows =
    input.pageRows ?? (input.allRows ?? []).slice((page - 1) * pageSize, page * pageSize);
  const metrics: Record<string, number | null> = { totalRowCount };
  for (const [key, value] of Object.entries(input.metrics)) {
    metrics[key] = value === undefined ? null : value;
  }
  metrics.totalRowCount = totalRowCount;
  const now = new Date().toISOString();
  return {
    reportId: input.reportId,
    rows,
    totalRowCount,
    metrics,
    costBasisNotice: input.costBasisNotice,
    uncostedLines: input.uncostedLines,
    openingRow: input.openingRow,
    closingRow: input.closingRow,
    generatedAt: now,
    executedAt: now,
    meta: {
      ...(input.meta ?? {}),
      appliedFilters: input.filters,
      currencySymbol: input.currencySymbol ?? BASE_CURRENCY_SYMBOL,
      costBasisNotice: input.costBasisNotice,
      uncostedLines: input.uncostedLines,
      page,
      pageSize,
      totalPages: Math.ceil(totalRowCount / pageSize) || 1,
    },
  };
}

/** ترتيب ثابت للصفوف بعد التجميع: القيم الفارغة في النهاية دائمًا. */
export function sortReportRows<Row extends Record<string, any>>(
  rows: Row[],
  field: string,
  order: "asc" | "desc",
): Row[] {
  const direction = order === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = a[field];
    const right = b[field];
    const leftEmpty = left === null || left === undefined || left === "";
    const rightEmpty = right === null || right === undefined || right === "";
    if (leftEmpty || rightEmpty) return leftEmpty === rightEmpty ? 0 : leftEmpty ? 1 : -1;
    if (typeof left === "number" && typeof right === "number") return (left - right) * direction;
    return String(left).localeCompare(String(right), "ar") * direction;
  });
}

/**
 * يوحّد ناتج أي دالة تقرير على `ReportResponse`: يضيف `generatedAt`، ويرفع
 * `costBasisNotice` و`uncostedLines` من `meta` إلى المستوى الأعلى إن غابا.
 */
export function toReportResponse<T>(result: T): T {
  if (!result || typeof result !== "object" || Array.isArray(result)) return result;
  const value = result as Record<string, any>;
  const meta = (value.meta ?? {}) as Record<string, any>;
  const generatedAt = value.generatedAt ?? value.executedAt ?? new Date().toISOString();
  return {
    ...value,
    generatedAt,
    executedAt: value.executedAt ?? generatedAt,
    costBasisNotice: value.costBasisNotice ?? meta.costBasisNotice,
    uncostedLines:
      value.uncostedLines ?? meta.uncostedLines ?? value.metrics?.uncostedLines ?? undefined,
  } as T;
}

/** يغلّف معالج دالة خادم فيعيد دائمًا الاستجابة الموحدة. */
export function withReportResponse<A extends unknown[], R>(
  handler: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return async (...args: A) => toReportResponse(await handler(...args));
}
