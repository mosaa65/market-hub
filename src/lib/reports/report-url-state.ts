/**
 * حالة التقرير في الرابط — منطق صِرف قابل للاختبار.
 *
 * كل ما يحدد ما يراه المستخدم يُحفظ في الرابط: الفترة، والمقارنة، والبحث،
 * والفلاتر، والتجميع، وطريقة العرض. فيبقى التقرير كما هو عند التبديل بين
 * الجدول والتجميع والرسم، وعند التحديث أو الرجوع، ويمكن مشاركة رابطه.
 *
 * مفاتيح الرابط قصيرة ومستقرة:
 *   report   التقرير المفتوح (يديره useDomainReportSelection)
 *   from/to  الفترة YYYY-MM-DD، و period=all لكل الفترات
 *   cmp      previous | last_year
 *   q        البحث
 *   customers, suppliers, products, warehouses, pm, status   قوائم مفصولة بفواصل
 *   categories  تصنيفات الأصناف (قائمة معرّفات)
 *   rp       إعدادات التقرير الرقمية بصيغة اسم-قيمة (lead-14,cover-30)
 *   group    أبعاد التجميع بالترتيب (product,customer)
 *   view     table | grouped | chart
 */
import { isCompareMode, isValidDay, type ReportCompareMode } from "./report-period";
import { COLLECTION_FILTER_FROM_CODE } from "./execution/calculations/customer-sales";

export type ReportUrlView = "table" | "grouped" | "chart";

export interface ReportUrlState {
  /** فارغان معًا = كل الفترات. */
  from: string;
  to: string;
  compare: ReportCompareMode;
  search: string;
  customerIds: string[];
  supplierIds: string[];
  productIds: string[];
  warehouseIds: string[];
  paymentMethods: string[];
  statuses: string[];
  categoryIds: string[];
  /** إعدادات التقرير الرقمية (عتبات الركود، مدة التوريد...)؛ تُحفظ مع التقرير المحفوظ. */
  params: Record<string, number>;
  group: string[] | null;
  view: ReportUrlView | null;
}

export type ReportSearchParams = Record<string, unknown>;

/** المفاتيح التي تخص حالة التقرير — تُمسح كلها عند «إعادة الضبط». */
export const REPORT_STATE_KEYS = [
  "from",
  "to",
  "period",
  "cmp",
  "q",
  "customers",
  "suppliers",
  "products",
  "warehouses",
  "pm",
  "status",
  "categories",
  "rp",
  "group",
  "view",
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_LIST = 200;
const PARAM_RE = /^([a-zA-Z][a-zA-Z0-9_]{0,24})-(\d{1,12}(?:\.\d{1,4})?)$/;

/** يقرأ إعدادات التقرير «اسم-قيمة» المفصولة بفواصل، ويهمل ما لا يطابق الصيغة. */
export function parseReportParams(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const raw = typeof value === "string" ? value : "";
  for (const part of raw.split(",").slice(0, 30)) {
    const match = PARAM_RE.exec(part.trim());
    if (match) out[match[1]] = Number(match[2]);
  }
  return out;
}

export function serializeReportParams(params: Record<string, number>): string | undefined {
  const parts = Object.entries(params)
    .filter(
      ([key, value]) =>
        /^[a-zA-Z][a-zA-Z0-9_]{0,24}$/.test(key) && Number.isFinite(value) && value >= 0,
    )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}-${value}`);
  return parts.length ? parts.join(",") : undefined;
}

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function list(value: unknown, valid: RegExp): string[] {
  const raw = Array.isArray(value) ? value.map(text).join(",") : text(value);
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const item = part.trim();
    if (item && valid.test(item) && !out.includes(item)) out.push(item);
    if (out.length >= MAX_LIST) break;
  }
  return out;
}

/** الفترة الافتراضية: من أول الشهر حتى اليوم (كما كانت قوالب التقارير). */
export function defaultReportPeriod(today: string): { from: string; to: string } {
  return { from: `${today.slice(0, 8)}01`, to: today };
}

export function parseReportSearch(search: ReportSearchParams, today: string): ReportUrlState {
  const allPeriods = text(search.period) === "all";
  let from = text(search.from);
  let to = text(search.to);
  if (!isValidDay(from)) from = "";
  if (!isValidDay(to)) to = "";
  if (!allPeriods && !from && !to) ({ from, to } = defaultReportPeriod(today));
  if (from && to && from > to) [from, to] = [to, from];

  const cmp = text(search.cmp);
  const view = text(search.view);
  const group = list(search.group, TOKEN_RE);

  return {
    from,
    to,
    compare: isCompareMode(cmp) ? cmp : "none",
    search: text(search.q).slice(0, 120),
    customerIds: list(search.customers, UUID_RE),
    supplierIds: list(search.suppliers, UUID_RE),
    productIds: list(search.products, UUID_RE),
    warehouseIds: list(search.warehouses, UUID_RE),
    paymentMethods: list(search.pm, TOKEN_RE),
    statuses: list(search.status, TOKEN_RE),
    categoryIds: list(search.categories, UUID_RE),
    params: parseReportParams(search.rp),
    group: "group" in search ? group : null,
    view: view === "table" || view === "grouped" || view === "chart" ? view : null,
  };
}

const join = (values: string[]) => (values.length ? values.join(",") : undefined);

/**
 * يحوّل الحالة إلى معاملات رابط. القيم الافتراضية تُحذف (undefined) حتى يبقى
 * الرابط قصيرًا: فترة «الشهر حتى اليوم» لا تُكتب.
 */
export function serializeReportState(
  state: ReportUrlState,
  today: string,
): Record<string, string | undefined> {
  const def = defaultReportPeriod(today);
  const isDefaultPeriod = state.from === def.from && state.to === def.to;
  const isAll = !state.from && !state.to;
  return {
    from: isDefaultPeriod || isAll ? undefined : state.from || undefined,
    to: isDefaultPeriod || isAll ? undefined : state.to || undefined,
    period: isAll ? "all" : undefined,
    cmp: state.compare === "none" ? undefined : state.compare,
    q: state.search.trim() || undefined,
    customers: join(state.customerIds),
    suppliers: join(state.supplierIds),
    products: join(state.productIds),
    warehouses: join(state.warehouseIds),
    pm: join(state.paymentMethods),
    status: join(state.statuses),
    categories: join(state.categoryIds ?? []),
    rp: serializeReportParams(state.params ?? {}),
    group: state.group ? state.group.join(",") : undefined,
    view: state.view ?? undefined,
  };
}

/** الفلاتر بالشكل الذي تقبله دوال الخادم (SalesRegisterFilterSchema وأخواتها). */
export function toServerFilters(state: ReportUrlState): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  if (state.from) filters.startDate = state.from;
  if (state.to) filters.endDate = state.to;
  if (state.search.trim()) filters.search = state.search.trim();
  if (state.customerIds.length) filters.customerIds = state.customerIds;
  if (state.supplierIds.length) filters.supplierIds = state.supplierIds;
  if (state.productIds.length) filters.productIds = state.productIds;
  if (state.warehouseIds.length) filters.warehouseIds = state.warehouseIds;
  if (state.paymentMethods.length) filters.paymentMethods = state.paymentMethods;
  if (state.statuses.length) filters.statuses = state.statuses;
  if (state.categoryIds?.length) filters.categoryIds = state.categoryIds;
  const csCode = state.params?.cs;
  if (csCode && COLLECTION_FILTER_FROM_CODE[csCode]) {
    filters.collectionStatus = COLLECTION_FILTER_FROM_CODE[csCode];
  }
  if (state.params?.xw === 1) {
    filters.excludeWalkIn = true;
  }
  if (
    typeof state.params?.ms === "number" &&
    Number.isFinite(state.params.ms) &&
    state.params.ms > 0
  ) {
    filters.minNetSales = state.params.ms;
  }
  return filters;
}

/** عدد الفلاتر المفعّلة غير الفترة والبحث (للشارة على زر الفلترة). */
export function countEntityFilters(state: ReportUrlState): number {
  const base = [
    state.customerIds,
    state.supplierIds,
    state.productIds,
    state.warehouseIds,
    state.paymentMethods,
    state.statuses,
    state.categoryIds ?? [],
  ].filter((values) => values.length > 0).length;
  const paramCount =
    (state.params?.cs && COLLECTION_FILTER_FROM_CODE[state.params.cs] ? 1 : 0) +
    (state.params?.xw === 1 ? 1 : 0) +
    (typeof state.params?.ms === "number" && state.params.ms > 0 ? 1 : 0);
  return base + paramCount;
}
