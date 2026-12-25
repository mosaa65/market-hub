/**
 * حدود التنفيذ الخادمية للتقارير.
 *
 * لا تستدعي الواجهة Supabase مباشرةً: تمر كل الفلاتر عبر Zod، ويُنفذ الاستعلام
 * بجلسة المستخدم الموثقة حتى تبقى سياسات RLS نافذة.
 *
 * التنفيذ نفسه مقسّم حسب المجال في `src/lib/reports/server/` (R2)، وهذا الملف
 * يعيد تصديره فقط حتى لا يتغير أي استيراد في الواجهة.
 */
export {
  executeComparisonReport,
  executeSalesDailySummaryReport,
  executeSalesGroupedReport,
  executeSalesRegisterReport,
} from "./server/sales.functions";
export {
  executePurchaseRegisterReport,
  executePurchasesGroupedReport,
} from "./server/purchases.functions";
export { executeInventoryMovementsReport } from "./server/inventory.functions";
export { executeExceptionsReport } from "./server/exceptions.functions";
export { searchReportFilterOptions } from "./server/options.functions";
