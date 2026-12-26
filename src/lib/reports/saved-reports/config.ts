/**
 * إعدادات التقرير المحفوظ — منطق صِرف قابل للاختبار.
 *
 * التقرير المحفوظ = تقرير قياسي + حالة الرابط (الفترة، والمقارنة، والبحث، والفلاتر،
 * والتجميع، وطريقة العرض). نحفظ نفس معاملات الرابط التي يكتبها `serializeReportState`
 * فيُفتح التقرير كما حُفظ تمامًا، ويُكتشف «الإعدادات معدّلة» بمقارنة الرابط الحالي بها.
 */
import {
  REPORT_STATE_KEYS,
  parseReportSearch,
  serializeReportState,
  type ReportSearchParams,
} from "../report-url-state";
import type { CustomReportTemplate } from "../custom-templates-store";

export const SAVED_REPORT_CONFIG_VERSION = 1;
/** معامل الرابط الذي يحمل معرّف التقرير المحفوظ المفتوح. لا يُمسح مع «إعادة الضبط». */
export const SAVED_REPORT_PARAM = "saved";

export interface SavedReportConfig {
  /** معاملات حالة التقرير في الرابط، بلا القيم الافتراضية. */
  search: Record<string, string>;
}

export interface SavedReport {
  id: string;
  name: string;
  domain: string;
  reportId: string;
  config: SavedReportConfig;
  isPinned: boolean;
  isDefault: boolean;
  lastOpenedAt: string | null;
  updatedAt: string;
  ownerId: string;
}

/** يلتقط حالة التقرير الحالية من الرابط بصيغة ثابتة (بلا القيم الافتراضية). */
export function captureReportConfig(search: ReportSearchParams, today: string): SavedReportConfig {
  const serialized = serializeReportState(parseReportSearch(search, today), today);
  const out: Record<string, string> = {};
  for (const key of REPORT_STATE_KEYS) {
    const value = serialized[key];
    if (value !== undefined && value !== "") out[key] = value;
  }
  return { search: out };
}

/** يقرأ إعدادات محفوظة بأمان؛ أي قيمة غير معروفة تُهمل بدل كسر الصفحة. */
export function parseSavedConfig(raw: unknown): SavedReportConfig {
  const search: Record<string, string> = {};
  const source =
    raw && typeof raw === "object" && "search" in raw
      ? (raw as { search?: unknown }).search
      : undefined;
  if (source && typeof source === "object") {
    for (const key of REPORT_STATE_KEYS) {
      const value = (source as Record<string, unknown>)[key];
      if (typeof value === "string" && value) search[key] = value;
    }
  }
  return { search };
}

/** مسار صفحة المجال لتقرير محفوظ (operations_audit ← /reports/operations-audit). */
export function savedReportDomainPath(domain: string): string {
  return `/reports/${domain.replace(/_/g, "-")}`;
}

/** معاملات الرابط لفتح تقرير محفوظ: التقرير + حالته + معرّفه. */
export function savedReportSearch(saved: Pick<SavedReport, "id" | "reportId" | "config">) {
  return { report: saved.reportId, [SAVED_REPORT_PARAM]: saved.id, ...saved.config.search };
}

function sameSearch(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if ((a[key] ?? "") !== (b[key] ?? "")) return false;
  return true;
}

/**
 * هل تختلف حالة الرابط عن الأساس؟ الأساس هو التقرير المحفوظ المفتوح، أو حالة التقرير
 * الافتراضية (بلا فلاتر) حين لا يكون تقرير محفوظ مفتوحًا.
 */
export function isConfigModified(
  current: SavedReportConfig,
  baseline: SavedReportConfig | null,
): boolean {
  return !sameSearch(current.search, baseline?.search ?? {});
}

/** ينقل قالبًا مخصصًا قديمًا من localStorage إلى صيغة التقرير المحفوظ. */
export function legacyTemplateToSaved(template: CustomReportTemplate): {
  name: string;
  domain: string;
  reportId: string;
  config: SavedReportConfig;
} {
  const search: Record<string, string> = { group: template.groupBy };
  if (template.viewTemplate === "chart") search.view = "chart";
  else search.view = "grouped";
  return {
    name: template.name.trim().slice(0, 80) || "تقرير محفوظ",
    domain: template.domain,
    reportId: template.baseReportId,
    config: { search },
  };
}

/** ترتيب القائمة: المثبّت أولًا، ثم الأحدث فتحًا، ثم بالاسم. */
export function sortSavedReports<T extends Pick<SavedReport, "isPinned" | "lastOpenedAt" | "name">>(
  list: T[],
): T[] {
  return [...list].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    const at = a.lastOpenedAt ?? "";
    const bt = b.lastOpenedAt ?? "";
    if (at !== bt) return at < bt ? 1 : -1;
    return a.name.localeCompare(b.name, "ar");
  });
}

/** يتحقق من اسم التقرير قبل الحفظ؛ يعيد رسالة الخطأ أو null. */
export function validateSavedReportName(
  name: string,
  existing: Array<Pick<SavedReport, "id" | "name">>,
  editingId?: string,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "اكتب اسمًا للتقرير";
  if (trimmed.length > 80) return "الاسم أطول من 80 حرفًا";
  if (existing.some((r) => r.id !== editingId && r.name.trim() === trimmed)) {
    return "يوجد تقرير محفوظ بهذا الاسم";
  }
  return null;
}
