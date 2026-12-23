/**
 * محوّل أصناف المخزون (`StockableItem`) إلى شكل باحث الأصناف الموحّد
 * (`InvoiceProductFinder`) — حتى تستخدم الأرصدة الافتتاحية والتسوية الجردية
 * نفس الباحث ونفس الأيقونات الدائرية والحالات المتحركة في فاتورة المبيعات
 * والمشتريات والإنتاج، بدل باحث قديم منفصل.
 */
import type { SellableProduct } from "@/lib/sales-invoice";
import type { StockableItem } from "@/lib/opening-balances";
import { formatUnitLabel } from "@/lib/unit-label";

export function stockableToFinderProduct(
  item: StockableItem,
  isRtl: boolean,
  onHand = 0,
): SellableProduct {
  const unitLabel =
    formatUnitLabel(
      isRtl ? item.unit?.name_ar || item.unit?.name : item.unit?.name,
      item.unit?.short_name,
    ) || null;
  return {
    id: item.id,
    sku: item.sku ?? null,
    barcode: item.barcode ?? null,
    // الباحث يعرض ويبحث بحقل name: نعرض الاسم بلغة الواجهة كما في الفاتورة.
    name: (isRtl ? item.name_ar || item.name : item.name || item.name_ar) || "—",
    sale_price: Number(item.sale_price ?? 0) || 0,
    cost_price: Number(item.cost_price ?? 0) || 0,
    tax_rate: 0,
    unit_id: item.unit_id ?? null,
    item_class: item.item_class ?? null,
    item_nature: item.item_nature ?? null,
    inventory_policy: item.inventory_policy ?? "TRACKED",
    on_hand: onHand,
    base_unit_label: unitLabel,
    sale_uoms: [],
    default_sales_uom_id: null,
    default_sales_factor: 1,
    default_unit_label: unitLabel,
  };
}
