/**
 * وجهة النقر على صف التقرير — منطق صِرف قابل للاختبار.
 *
 * إن عرّف التقرير `drillDown` (R1) يُستخدم كما هو: `route` والمعاملات في `search`،
 * وأي قيمة "$id" تُستبدل بقيمة `row[idKey]`. وإلا تُستنتج الوجهة من معرّفات الصف:
 *   invoice_id   ← تفاصيل فاتورة البيع أو الشراء
 *   customer_id  ← كشف حساب العميل
 *   supplier_id  ← كشف حساب المورد
 *   product_id   ← كشف حركة الصنف
 */
import type { ReportDefinition } from "./types";

export interface ReportRowLink {
  to: string;
  params?: Record<string, string>;
  search: Record<string, string>;
  /** وصف عربي قصير لقارئ الشاشة وتلميح الصف. */
  label: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function id(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}

function isPurchases(definition: Pick<ReportDefinition, "dataSourceName" | "domain">): boolean {
  return (
    definition.dataSourceName === "purchase_register" ||
    definition.domain === "purchases" ||
    definition.domain === "suppliers"
  );
}

export function resolveRowLink(
  definition: Pick<ReportDefinition, "id" | "domain" | "dataSourceName" | "drillDown">,
  row: Record<string, unknown>,
): ReportRowLink | null {
  const drill = definition.drillDown;
  if (drill) {
    const value = id(row[drill.idKey]);
    if (!value) return null;
    const search: Record<string, string> = {};
    for (const [key, template] of Object.entries(drill.search ?? { id: "$id" })) {
      search[key] = template === "$id" ? value : template;
    }
    return { to: drill.route, search, label: "فتح التفاصيل" };
  }

  // صفوف التجميع حسب العميل أو المورد أو الصنف تفتح كشفها، لا فاتورة بعينها.
  const customer = id(row.customer_id);
  const supplier = id(row.supplier_id);
  const product = id(row.product_id);
  const invoice = id(row.invoice_id);

  if (invoice && definition.dataSourceName !== "stock_movements") {
    return isPurchases(definition)
      ? { to: "/purchases", search: { invoiceId: invoice }, label: "فتح فاتورة الشراء" }
      : { to: "/sales", search: { invoiceId: invoice }, label: "فتح فاتورة البيع" };
  }
  if (customer) {
    return {
      to: "/statements/$entityType",
      params: { entityType: "customer" },
      search: { customerId: customer },
      label: "فتح كشف حساب العميل",
    };
  }
  if (supplier) {
    return {
      to: "/statements/$entityType",
      params: { entityType: "supplier" },
      search: { entityId: supplier },
      label: "فتح كشف حساب المورد",
    };
  }
  if (product && definition.id !== "rep-inventory-item-card") {
    return {
      to: "/reports/inventory",
      search: { report: "rep-inventory-item-card", products: product },
      label: "فتح كشف حركة الصنف",
    };
  }
  return null;
}
