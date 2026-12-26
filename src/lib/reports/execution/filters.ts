/**
 * تطبيق فلاتر التقارير على استعلامات المصادر المسطحة في قاعدة البيانات.
 * كل الفلترة في WHERE حتى يصل إلى الخادم ما يحتاجه التقرير فقط (PF3).
 */
import { resolveDateRangeBoundaries } from "../rules";
import { orSearchFilter } from "./shared";

/** الحالات المستبعدة افتراضياً من الإجماليات حين لا يختار المستخدم حالة. */
/**
 * الحالات المستبعدة افتراضياً (D3، D4): المسودة غير مؤكدة، والملغاة، والمرتجعة كلياً.
 * تدخل فقط إذا اختارها المستخدم صراحة في فلتر الحالة. مرتجعات الفاتورة المستبعدة
 * تُستبعد معها عبر `statusIncluded` فلا يظهر مرتجع بلا بيعه.
 */
export const DEFAULT_EXCLUDED_STATUSES = ["draft", "cancelled", "returned"] as const;

type AnyFilters = Record<string, any>;

function applyStatus(query: any, filters: AnyFilters) {
  if (filters.statuses?.length) return query.in("status", filters.statuses);
  if (filters.status) return query.eq("status", filters.status);
  return query.not("status", "in", `(${DEFAULT_EXCLUDED_STATUSES.join(",")})`);
}

function applyDate(query: any, filters: AnyFilters, column = "created_at") {
  const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
  if (filters.startDate) query = query.gte(column, boundaries.startIso);
  if (filters.endDate) query = query.lte(column, boundaries.endIso);
  return query;
}

function applyOneOrMany(query: any, column: string, many?: string[], one?: string) {
  if (many?.length) return query.in(column, many);
  if (one) return query.eq(column, one);
  return query;
}

/** فلاتر بنود المبيعات (`sales_register`). */
export function applySalesLineFilters(query: any, filters: AnyFilters) {
  query = applyDate(query, filters);
  query = applyOneOrMany(query, "customer_id", filters.customerIds, filters.customerId);
  query = applyOneOrMany(query, "product_id", filters.productIds, filters.productId);
  query = applyOneOrMany(query, "payment_method", filters.paymentMethods, filters.paymentMethod);
  query = applyOneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
  query = applyStatus(query, filters);
  const search = orSearchFilter(filters.search, ["invoice_number", "item_name", "sku"]);
  return search ? query.or(search) : query;
}

/** فلاتر بنود المشتريات (`purchase_register`). */
export function applyPurchaseLineFilters(query: any, filters: AnyFilters) {
  query = applyDate(query, filters);
  query = applyOneOrMany(query, "supplier_id", filters.supplierIds, filters.supplierId);
  query = applyOneOrMany(query, "product_id", filters.productIds, filters.productId);
  query = applyOneOrMany(query, "payment_method", filters.paymentMethods, filters.paymentMethod);
  query = applyOneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
  query = applyStatus(query, filters);
  const search = orSearchFilter(filters.search, ["invoice_number", "item_name", "sku"]);
  return search ? query.or(search) : query;
}

/** فلاتر بنود المرتجعات (`sales_return_register` / `purchase_return_register`). */
export function applyReturnLineFilters(
  query: any,
  filters: AnyFilters,
  party: "customer" | "supplier",
) {
  query = applyDate(query, filters);
  query =
    party === "customer"
      ? applyOneOrMany(query, "customer_id", filters.customerIds, filters.customerId)
      : applyOneOrMany(query, "supplier_id", filters.supplierIds, filters.supplierId);
  query = applyOneOrMany(query, "product_id", filters.productIds, filters.productId);
  query = applyOneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
  return query;
}

export { applyDate as applyDateFilter, applyOneOrMany, applyStatus as applyStatusFilter };

/** هل تدخل فاتورة بهذه الحالة التقرير حسب فلتر الحالة نفسه؟ (لربط المرتجع بفاتورته) */
export function statusIncluded(status: string | null | undefined, filters: AnyFilters): boolean {
  if (filters.statuses?.length) return filters.statuses.includes(status);
  if (filters.status) return filters.status === status;
  return !(DEFAULT_EXCLUDED_STATUSES as readonly string[]).includes(String(status ?? ""));
}
