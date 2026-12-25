import type { ReportDefinition, ReportViewTemplateType } from "./types";

/**
 * قوالب لا يملك النظام عارضًا لها حاليًا. كانت تسقط إلى جدول بنود المبيعات،
 * فيظهر مثلًا «بطاقة الصنف» أو «الأصناف المنخفضة» ببيانات مبيعات لا علاقة لها بالتقرير.
 */
const UNSUPPORTED_TEMPLATES = new Set<ReportViewTemplateType>([]);

/** عارضا الملخص والمقارنة مبنيان على سجل المبيعات فقط حاليًا. */
const SALES_ONLY_TEMPLATES = new Set<ReportViewTemplateType>(["summary", "comparison"]);

/** تقارير تعتمد على بيانات غير موجودة بعد في النظام (لا يوجد جدول فروع). */
const UNAVAILABLE_REPORTS = new Set<string>(["rep-sales-branch"]);

/** هل يملك التقرير عارضًا يعرض بياناته الحقيقية؟ */
export function isReportAvailable(definition: ReportDefinition): boolean {
  if ((definition as any).isCustomMultiMethod || definition.id.startsWith("custom-")) return true;
  if (
    SALES_ONLY_TEMPLATES.has(definition.viewTemplate) &&
    definition.dataSourceName !== "sales_register"
  ) {
    return false;
  }
  return (
    !UNSUPPORTED_TEMPLATES.has(definition.viewTemplate) && !UNAVAILABLE_REPORTS.has(definition.id)
  );
}
