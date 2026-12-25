/**
 * كتالوج الأصناف القابلة للشراء لفاتورة المشتريات.
 *
 * نفس منطق التسعير السابق في `PurchaseInvoiceComposer` حرفياً، لكن كل الجداول
 * تُطلب في جولة شبكة واحدة متوازية (كانت ثلاث جولات متتابعة)، وبلا قوائم
 * معرّفات في الرابط (`in(...)`) التي تفشل مع مئات الأصناف، وعلى صفحات حتى لا
 * يُقطع الكتالوج عند 1000 صنف.
 */
import { supabase } from "@/integrations/supabase/client";
import { formatUnitLabel } from "@/lib/unit-label";
import { fetchAllRows } from "@/lib/catalog/fetch-all-rows";
import type {
  PurchasableProduct,
  PurchasableUom,
} from "@/components/purchases/purchase-product-finder";
import { resolveUomUnitCost } from "@/lib/catalog/uom-unit-cost";

const db = supabase as any;

export async function fetchPurchasableCatalog(isRtl: boolean): Promise<PurchasableProduct[]> {
  const [productsRes, uomsRes, companyItemsRes, pricesRes, barcodesRes] = await Promise.all([
    fetchAllRows<any>((from, to) =>
      db
        .from("products")
        .select(
          "id, name, name_ar, sku, barcode, unit_id, cost_price, sale_price, tax_rate, tracking, item_class, item_nature, inventory_policy, package_weight_kg, unit:units!products_unit_id_fkey(short_name, name, name_ar)",
        )
        .eq("is_active", true)
        .eq("is_custody_item", false)
        .eq("is_purchasable", true)
        .order("name")
        .order("id")
        .range(from, to),
    ),
    fetchAllRows<any>((from, to) =>
      db
        .from("product_uoms")
        .select(
          "id, product_id, unit_id, factor_to_base, quantity_increment, can_purchase, is_default_purchase, unit:units!product_uoms_unit_id_fkey(short_name, name, name_ar)",
        )
        .eq("is_active", true)
        .order("id")
        .range(from, to),
    ),
    fetchAllRows<any>((from, to) =>
      db
        .from("company_items")
        .select("item_id, default_cost")
        .eq("company_id", 1)
        .eq("is_active", true)
        .order("item_id")
        .range(from, to),
    ),
    fetchAllRows<any>((from, to) =>
      db
        .from("product_uom_prices")
        .select("product_uom_id, purchase_price")
        .eq("company_id", 1)
        .order("product_uom_id")
        .range(from, to),
    ),
    fetchAllRows<any>((from, to) =>
      db
        .from("product_uom_barcodes")
        .select("product_uom_id, barcode")
        .order("product_uom_id")
        .order("barcode")
        .range(from, to),
    ),
  ]);

  if (productsRes.error) throw new Error(productsRes.error.message);

  const rawProducts = productsRes.data ?? [];
  const productIds = new Set<string>(rawProducts.map((p) => p.id));
  const productCostMap = new Map<string, number>(
    rawProducts.map((p) => [p.id, Number(p.cost_price || 0)]),
  );

  const baseCosts = new Map<string, number>();
  for (const item of companyItemsRes.data ?? []) {
    if (productIds.has(item.item_id) && item.default_cost != null) {
      baseCosts.set(item.item_id, Number(item.default_cost));
    }
  }

  const uomMap = new Map<string, PurchasableUom[]>();
  if (!uomsRes.error) {
    const priceByUom = new Map<string, number>();
    for (const p of pricesRes.data ?? []) {
      if (p.purchase_price != null) priceByUom.set(p.product_uom_id, Number(p.purchase_price));
    }
    const barcodesByUom = new Map<string, string[]>();
    for (const b of barcodesRes.data ?? []) {
      const arr = barcodesByUom.get(b.product_uom_id) ?? [];
      arr.push(b.barcode);
      barcodesByUom.set(b.product_uom_id, arr);
    }
    for (const row of uomsRes.data ?? []) {
      if (!productIds.has(row.product_id) || row.can_purchase === false) continue;
      const companyCost = baseCosts.get(row.product_id);
      const productCost = productCostMap.get(row.product_id) ?? 0;
      const bCost = companyCost != null && companyCost > 0 ? companyCost : productCost;
      const factor = Number(row.factor_to_base) || 1;
      const uomPrice = priceByUom.get(row.id);
      const list = uomMap.get(row.product_id) ?? [];
      const unit = row.unit;
      list.push({
        unit_id: row.unit_id,
        factor_to_base: factor,
        cost_price: resolveUomUnitCost(bCost, factor, uomPrice),
        quantity_increment: Number(row.quantity_increment) || 1,
        label: unit
          ? formatUnitLabel(
              isRtl ? unit.name_ar || unit.name : unit.name || unit.name_ar,
              unit.short_name,
            )
          : "",
        is_default_purchase: row.is_default_purchase === true,
        barcodes: barcodesByUom.get(row.id) ?? [],
      });
      uomMap.set(row.product_id, list);
    }
  }

  return rawProducts.map((p) => {
    const uoms = uomMap.get(p.id) ?? [];
    const companyCost = baseCosts.get(p.id);
    const baseCost =
      companyCost != null && companyCost > 0 ? companyCost : Number(p.cost_price || 0);
    const baseUnitLabel = p.unit
      ? p.unit.short_name || (isRtl ? p.unit.name_ar || p.unit.name : p.unit.name || p.unit.name_ar)
      : null;
    const defaultUom = uoms.find((u) => u.is_default_purchase) ?? uoms[0];
    const effectiveCost = defaultUom
      ? resolveUomUnitCost(baseCost, defaultUom.factor_to_base, defaultUom.cost_price)
      : baseCost;

    return {
      id: p.id,
      sku: p.sku,
      barcode: p.barcode,
      name: (isRtl ? p.name_ar || p.name : p.name || p.name_ar) as string,
      cost_price: effectiveCost,
      base_cost_price: baseCost,
      tax_rate: Number(p.tax_rate || 0),
      unit_id: p.unit_id,
      item_class: p.item_class ?? null,
      item_nature: p.item_nature ?? null,
      inventory_policy: p.inventory_policy ?? null,
      package_weight_kg: p.package_weight_kg ? Number(p.package_weight_kg) : null,
      on_hand: 0,
      base_unit_label: baseUnitLabel,
      purchase_uoms: uoms,
      default_purchase_uom_id: defaultUom?.unit_id ?? p.unit_id,
      default_purchase_factor: defaultUom?.factor_to_base ?? 1,
      default_unit_label: defaultUom?.label ?? baseUnitLabel,
      tracking: p.tracking,
    } satisfies PurchasableProduct;
  });
}
