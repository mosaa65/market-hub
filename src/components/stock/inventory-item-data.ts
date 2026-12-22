/**
 * بيانات صنف المخزون المشتركة بين شاشة المخزون ومعاينة المخزون في المنتجات.
 */
import { supabase } from "@/integrations/supabase/client";
import type { DecomposeUnit } from "@/lib/stock-decompose";

/* ────────────────────────────── Types & data ────────────────────────────── */

type NamedRef = { name: string; name_ar: string | null } | null;
type UnitRef = { name?: string; short_name: string; name_ar: string | null } | null;

/**
 * صف صنف المخزون كما تحتاجه الشاشة: بيانات العرض من `products`،
 * والأرصدة لكل مستودع من `stock_positions`، ووحدات التعبئة من `product_uoms`.
 */
export type InventoryItemRow = {
  id: string;
  name: string;
  name_ar: string | null;
  sku: string | null;
  barcode: string | null;
  cost_price: number;
  min_stock: number;
  shelf_location: string | null;
  category?: NamedRef;
  brand?: NamedRef;
  unit?: UnitRef;
  /** معرف الوحدة الأساسية للصنف — لإخفاء سطرها المكرر من وحدات التعبئة. */
  unit_id?: string | null;
  item_nature?: string | null;
  item_class?: string | null;
  inventory_policy?: string | null;
  byWarehouse: Record<string, number>;
  uoms?: DecomposeUnit[];
};

/** أعمدة بيانات الصنف المشتركة بين قائمة المخزون والفتح المباشر. */
export const INVENTORY_ITEM_SELECT =
  "id, name, name_ar, sku, barcode, min_stock, cost_price, shelf_location, unit_id, item_nature, item_class, inventory_policy, category:categories(name, name_ar), brand:brands!products_brand_id_fkey(name, name_ar), unit:units!products_unit_id_fkey(name, short_name, name_ar)";

export const PRODUCT_UOM_SELECT =
  "product_id, unit_id, factor_to_base, unit:units!product_uoms_unit_id_fkey(name, name_ar, short_name)";

/** تسمية وحدة من product_uoms حسب اللغة. */
export function uomLabel(
  unit: { name?: string | null; name_ar?: string | null; short_name?: string | null } | null,
  lang: string,
): string {
  return lang === "ar"
    ? unit?.name_ar || unit?.name || unit?.short_name || ""
    : unit?.name || unit?.name_ar || unit?.short_name || "";
}

/** يحوّل صف products المجلوب إلى صف مخزون. */
export function toInventoryItemRow(
  meta: any,
  byWarehouse: Record<string, number>,
  uoms: DecomposeUnit[],
): InventoryItemRow {
  return {
    id: meta.id,
    name: meta.name || meta.name_ar || "",
    name_ar: meta.name_ar || meta.name || null,
    sku: meta.sku ?? null,
    barcode: meta.barcode ?? null,
    min_stock: Number(meta.min_stock ?? 0),
    cost_price: Number(meta.cost_price ?? 0),
    shelf_location: meta.shelf_location ?? null,
    category: meta.category ?? null,
    brand: meta.brand ?? null,
    unit: meta.unit ?? null,
    unit_id: meta.unit_id ?? null,
    item_nature: meta.item_nature ?? null,
    item_class: meta.item_class ?? null,
    inventory_policy: meta.inventory_policy ?? null,
    byWarehouse,
    uoms,
  };
}

/**
 * يجلب صنفًا واحدًا كاملًا: البيانات + أرصدة المنشأة لكل مستودع + وحدات التعبئة.
 * يُستخدم عند فتح الصنف من خارج الصفحات المحمّلة (المنتجات، البحث الشامل).
 */
export async function fetchInventoryItemRow(
  productId: string,
  lang: string,
): Promise<InventoryItemRow | null> {
  const { data: meta, error } = await (supabase.from("products") as any)
    .select(INVENTORY_ITEM_SELECT)
    .eq("id", productId)
    .maybeSingle();
  if (error) throw error;
  if (!meta) return null;

  const byWarehouse: Record<string, number> = {};
  const { data: posData, error: posError } = await (
    supabase.from("stock_positions" as never) as any
  )
    .select("item_id, warehouse_id, quantity")
    .eq("owner_type", "COMPANY")
    .eq("inventory_policy", "TRACKED")
    .eq("item_id", productId);
  if (!posError && Array.isArray(posData)) {
    for (const pos of posData as { warehouse_id: string; quantity: number | string }[]) {
      byWarehouse[pos.warehouse_id] =
        (byWarehouse[pos.warehouse_id] ?? 0) + Number(pos.quantity ?? 0);
    }
  } else {
    // نفس مسار شاشة المخزون الاحتياطي: جدول inventory لمخزون المنشأة.
    const { data: invData } = await (supabase.from("inventory") as any)
      .select("product_id, warehouse_id, quantity")
      .eq("owner_type", "COMPANY")
      .eq("product_id", productId);
    for (const inv of (invData ?? []) as { warehouse_id: string; quantity: number | string }[]) {
      byWarehouse[inv.warehouse_id] =
        (byWarehouse[inv.warehouse_id] ?? 0) + Number(inv.quantity ?? 0);
    }
  }

  const uoms: DecomposeUnit[] = [];
  const { data: uomData } = await (supabase.from("product_uoms") as any)
    .select(PRODUCT_UOM_SELECT)
    .eq("product_id", productId)
    .eq("is_active", true);
  for (const u of (uomData ?? []) as any[]) {
    uoms.push({
      unit_id: u.unit_id,
      label: uomLabel(u.unit, lang),
      factor_to_base: Number(u.factor_to_base),
    });
  }

  return toInventoryItemRow(meta, byWarehouse, uoms);
}
