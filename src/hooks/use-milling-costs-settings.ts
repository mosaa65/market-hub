import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * إعدادات المنشأة الموحّدة لتكاليف التشغيل (الطحن + الإنتاج والتصنيع).
 *
 * مصدر واحد لكل الشاشات (الطحن، سند الاستلام، الإنتاج، الإعدادات) بمفتاح كاش واحد
 * وشكل بيانات واحد — كان المكوّن والهوك يقرآن المفتاح نفسه بشكلين مختلفين فيتعطل
 * الاحتساب التلقائي بحسب أيهما جُلب أولاً.
 *
 * - enabled: تفعيل بطاقة الوقود والأجور وترحيلها.
 * - fuelRatePerBag: لتر ديزل لكل كيس مطحون (الافتراضي 0.700).
 * - autoCalculate: الاحتساب التلقائي مفعّل متى كان المعدل أكبر من صفر.
 * - laborDefault: أجر العمالة المباشرة لكل كيس مرجعي 50 كجم (الافتراضي 100)؛ يُحوّل حسب الوزن.
 * - defaultDieselProductId: صنف الديزل الافتراضي (اختياري).
 * - productionFuelRatePerBag / productionLaborDefault: معدلات لكل كيس مرجعي في شاشة الإنتاج.
 *
 * ملاحظة: العمودان *_direct_labor_default يحملان الآن «الأجر لكل كيس مرجعي 50 كجم» (الاسم محفوظ للتوافق).
 *
 * يُقرأ الصف بـ select("*") حتى لا يفشل الاستعلام إذا لم يُطبَّق ترحيل الأعمدة الجديدة بعد.
 */
export interface MillingCostsSettings {
  enabled: boolean;
  autoCalculate: boolean;
  fuelRatePerBag: number;
  laborDefault: number;
  defaultDieselProductId: string | null;
  productionFuelRatePerBag: number;
  /** وزن الكيس المرجعي (كجم) لمعدل ديزل الإنتاج: الديزل = (الكتلة ÷ المرجع) × المعدل. */
  productionFuelReferenceKg: number;
  productionLaborDefault: number;
  /** مرحلة فاتورة أجور الطحن: «milling» (افتراضي) أو «intake» (السلوك القديم). */
  feeStage: "intake" | "milling";
}

export const MILLING_COSTS_SETTINGS_KEY = ["company-settings", "milling-costs"] as const;

const num = (value: unknown, fallback: number) => {
  const n = Number(value);
  return value == null || value === "" || !Number.isFinite(n) ? fallback : n;
};

export function parseMillingCostsSettings(row: any): MillingCostsSettings {
  const fuelRatePerBag = num(row?.milling_fuel_rate_per_bag, 0.7);
  return {
    enabled: row?.milling_costs_enabled !== false,
    autoCalculate: fuelRatePerBag > 0,
    fuelRatePerBag,
    laborDefault: num(row?.milling_direct_labor_default, 100),
    defaultDieselProductId: row?.milling_default_diesel_product_id ?? null,
    productionFuelRatePerBag: num(row?.production_fuel_rate_per_bag, fuelRatePerBag),
    productionFuelReferenceKg: (() => {
      const kg = num(row?.production_fuel_reference_kg, 50);
      return kg > 0 ? kg : 50;
    })(),
    productionLaborDefault: num(row?.production_direct_labor_default, 100),
    feeStage: row?.milling_fee_stage === "intake" ? "intake" : "milling",
  };
}

export function useMillingCostsSettings() {
  return useQuery({
    queryKey: MILLING_COSTS_SETTINGS_KEY,
    queryFn: async (): Promise<MillingCostsSettings> => {
      const { data, error } = await (supabase as any)
        .from("company_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return parseMillingCostsSettings(data);
    },
    staleTime: 30_000,
  });
}

export interface FuelItem {
  id: string;
  sku: string | null;
  nameAr: string;
  item_class: string;
  baseUnit: string;
  balanceKg: number;
  price: number;
}

const FUEL_NAME_PATTERN = /ديزل|سولار|وقود|diesel|fuel/i;

/**
 * أصناف الوقود المخزنية المملوكة للمنشأة مع رصيدها في المستودع المحدد.
 * مشتركة بين بطاقة تكاليف الطحن وشاشة الإنتاج والإعدادات.
 */
export function useFuelProducts(warehouseId?: string) {
  const products = useQuery({
    queryKey: ["milling", "tracked-fuel-products"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("products")
        .select(
          "id, sku, name, name_ar, item_class, cost_price, inventory_policy, is_custody_item, base_uom_id, unit_id",
        )
        .eq("is_active", true)
        .eq("item_nature", "GOOD")
        .eq("inventory_policy", "TRACKED")
        .eq("item_class", "RAW_MATERIAL")
        .eq("is_custody_item", false)
        .order("name_ar", { ascending: true, nullsFirst: false });
      if (error) throw error;
      return (data ?? []).filter((product: any) =>
        FUEL_NAME_PATTERN.test(
          `${product.name_ar ?? ""} ${product.name ?? ""} ${product.sku ?? ""}`,
        ),
      );
    },
    staleTime: 60_000,
  });
  const unitIds = useMemo(
    () =>
      [
        ...new Set(
          (products.data ?? [])
            .map((product: any) => product.base_uom_id || product.unit_id)
            .filter(Boolean),
        ),
      ] as string[],
    [products.data],
  );
  const units = useQuery({
    queryKey: ["milling", "fuel-units", unitIds.join(",")],
    enabled: unitIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("units")
        .select("id, name, name_ar, short_name")
        .in("id", unitIds);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
  });
  const inventory = useQuery({
    queryKey: ["milling", "fuel-inventory", warehouseId ?? ""],
    enabled: Boolean(warehouseId),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("inventory")
        .select("product_id, quantity")
        .eq("warehouse_id", warehouseId)
        .eq("owner_type", "COMPANY")
        .is("owner_id", null);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 15_000,
  });
  // تكلفة الوحدة المعروضة = متوسط طبقة التكلفة في المستودع نفسه (هي ما يحتسبه محرك
  // المخزون عند الصرف)، وتُستخدم تكلفة الصنف العامة فقط إن لم يكن للطبقة رصيد موجب.
  const costLayers = useQuery({
    queryKey: ["milling", "fuel-cost-layers", warehouseId ?? ""],
    enabled: Boolean(warehouseId),
    queryFn: async () => {
      const { data, error } = await (supabase.from("item_cost_layers" as never) as any)
        .select("product_id, quantity, total_value")
        .eq("warehouse_id", warehouseId)
        .eq("owner_type", "COMPANY")
        .is("owner_id", null);
      if (error) return [];
      return (data ?? []) as Array<{
        product_id: string;
        quantity: number | string | null;
        total_value: number | string | null;
      }>;
    },
    staleTime: 15_000,
  });
  const items = useMemo<FuelItem[]>(() => {
    const layerCost = new Map<string, number>();
    for (const layer of costLayers.data ?? []) {
      const qty = Number(layer.quantity ?? 0);
      const value = Number(layer.total_value ?? 0);
      if (qty > 0 && value >= 0) layerCost.set(layer.product_id, value / qty);
    }
    const unitById = new Map((units.data ?? []).map((unit: any) => [unit.id, unit]));
    const balanceById = new Map(
      (inventory.data ?? []).map((row: any) => [row.product_id, Number(row.quantity ?? 0)]),
    );
    return (products.data ?? []).map((product: any) => {
      const unit: any = unitById.get(product.base_uom_id || product.unit_id);
      return {
        id: product.id,
        sku: product.sku,
        nameAr: product.name_ar || product.name,
        item_class: product.item_class,
        baseUnit: unit?.short_name || unit?.name_ar || unit?.name || "لتر",
        balanceKg: balanceById.get(product.id) ?? 0,
        price: layerCost.get(product.id) ?? Number(product.cost_price ?? 0),
      };
    });
  }, [products.data, units.data, inventory.data, costLayers.data]);
  return { items, isLoading: products.isLoading, isSuccess: products.isSuccess };
}

/** يختار صنف الديزل الافتراضي: المحدد في الإعدادات، ثم الوحيد، ثم الأعلى رصيداً. */
export function pickDefaultFuel(items: FuelItem[], preferredId?: string | null) {
  if (items.length === 0) return undefined;
  const preferred = preferredId ? items.find((item) => item.id === preferredId) : undefined;
  if (preferred) return preferred;
  if (items.length === 1) return items[0];
  return [...items].sort((a, b) => b.balanceKg - a.balanceKg)[0];
}

export const roundQty = (value: number) => Math.round(value * 1000) / 1000;
