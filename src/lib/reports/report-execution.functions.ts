/**
 * حدود التنفيذ الخادمية للتقارير.
 *
 * لا تستدعي الواجهة Supabase مباشرةً: تمر كل الفلاتر عبر Zod، ويُنفذ الاستعلام
 * بجلسة المستخدم الموثقة حتى تبقى سياسات RLS نافذة.
 *
 * التنفيذ نفسه مقسّم حسب المجال في `src/lib/reports/execution/` (R2)، وهذا الملف
 * يعيد تصديره فقط حتى لا يتغير أي استيراد في الواجهة.
 */
export {
  executeComparisonReport,
  executeSalesDailySummaryReport,
  executeSalesGroupedReport,
  executeSalesRegisterReport,
} from "./execution/sales.functions";
export {
  executePurchaseRegisterReport,
  executePurchasesGroupedReport,
} from "./execution/purchases.functions";
export { executeInventoryMovementsReport } from "./execution/inventory.functions";
export { executeExceptionsReport } from "./execution/exceptions.functions";
export { searchReportFilterOptions } from "./execution/options.functions";
export {
  executeStockReconciliationReport,
  executeStockReconciliationDetail,
} from "./execution/stock-reconciliation.functions";
export {
  executeSupplierItemMovementReport,
  executeSupplierItemMovementDetail,
} from "./execution/supplier-item-movement.functions";
