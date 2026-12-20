/**
 * البيانات المرجعية لواجهة إنشاء الصنف.
 *
 * تستخدم نفس مفتاح الكاش `productKeys.meta()` وبنفس الشكل الذي تقرؤه صفحة
 * المنتجات، فلا تُقرأ الجداول مرتين عند التنقل بين الشاشتين، وأي إضافة سريعة
 * (وحدة / تصنيف / علامة) تظهر في الشاشتين فوراً.
 */
import { selectableUnits } from "@/lib/units/unit-registry";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { productKeys } from "@/lib/query-keys";
import { useRealtimeTable } from "@/lib/realtime";
import type { CostingMethod } from "@/lib/items";

export type PackagingTypeRow = {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  is_active: boolean;
  sort_order: number;
};

export interface ProductCreateMeta {
  categories: { id: string; name: string; name_ar: string | null; parent_id?: string | null }[];
  brands: { id: string; name: string; name_ar: string | null }[];
  units: {
    id: string;
    name: string;
    name_ar: string | null;
    short_name: string;
    dimension_code?: string;
    factor_to_reference?: number | null;
    is_base_eligible?: boolean;
  }[];
  origins: { id: string; code: string; name: string; name_ar: string }[];
  qualities: { id: string; name: string; name_ar: string; code?: string; sort_order?: number }[];
  packagingTypes: PackagingTypeRow[];
}

export const EMPTY_PRODUCT_META: ProductCreateMeta = {
  categories: [],
  brands: [],
  units: [],
  origins: [],
  qualities: [],
  packagingTypes: [],
};

export function useProductCreateMeta() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: productKeys.meta(),
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<ProductCreateMeta> => {
      const [c, b, uResponse, origins, qualities, packagingTypes] = await Promise.all([
        supabase.from("categories").select("id, name, name_ar, parent_id").order("name"),
        supabase.from("brands").select("id, name, name_ar").order("name"),
        (supabase as any)
          .from("units")
          .select(
            "id, name, name_ar, short_name, dimension_code, factor_to_reference, is_base_eligible, is_active, sort_order",
          )
          .order("name_ar"),
        (supabase as any)
          .from("countries_of_origin")
          .select("id, code, name, name_ar")
          .order("name"),
        (supabase as any)
          .from("quality_grades")
          .select("id, code, name, name_ar, sort_order")
          .order("sort_order"),
        (supabase as any)
          .from("packaging_types")
          .select("id, code, name_ar, name_en, is_active, sort_order")
          .order("sort_order")
          .order("code"),
      ]);
      // الوحدات غير المفعّلة لا تظهر في القوائم. وحدات الأصناف المحفوظة مفعّلة دائمًا
      // (القاعدة تمنع إلغاء تفعيل وحدة مستخدمة في صنف)، فلا تختفي قيمة محفوظة.
      const u = uResponse.error
        ? await (supabase as any)
            .from("units")
            .select(
              "id, name, name_ar, short_name, dimension_code, factor_to_reference, is_base_eligible",
            )
            .order("name_ar")
            .then((r: any) =>
              r.error
                ? supabase.from("units").select("id, name, name_ar, short_name").order("name_ar")
                : r,
            )
        : uResponse;
      return {
        categories: (c.data ?? []) as ProductCreateMeta["categories"],
        brands: (b.data ?? []) as ProductCreateMeta["brands"],
        units: selectableUnits((u.data ?? []) as any[]) as ProductCreateMeta["units"],
        origins: (origins.data ?? []) as ProductCreateMeta["origins"],
        qualities: (qualities.data ?? []) as ProductCreateMeta["qualities"],
        packagingTypes: (packagingTypes.data ?? []) as PackagingTypeRow[],
      };
    },
  });

  // وحدة أو تصنيف أو علامة تُضاف من جهاز آخر تظهر في القوائم فوراً.
  useRealtimeTable<{ id: string }>(
    { table: "units", queryKey: productKeys.meta(), mode: "invalidate", debounceMs: 250 },
    qc,
  );
  useRealtimeTable<{ id: string }>(
    { table: "categories", queryKey: productKeys.meta(), mode: "invalidate", debounceMs: 250 },
    qc,
  );
  useRealtimeTable<{ id: string }>(
    { table: "brands", queryKey: productKeys.meta(), mode: "invalidate", debounceMs: 250 },
    qc,
  );

  return query;
}

/** طريقة التكلفة على مستوى المنشأة — نفس مفتاح صفحة المنتجات. */
export function useCompanyCostingMethod() {
  return useQuery<CostingMethod>({
    queryKey: ["company-costing-method"],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("company_costing_settings")
        .select("costing_method")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return (data?.costing_method ?? "MOVING_AVERAGE") as CostingMethod;
    },
  });
}

/** هل جداول وحدات الصنف (product_uoms) مطبّقة في هذه القاعدة؟ */
export function useProductUomSchemaReady() {
  const query = useQuery({
    queryKey: ["product-uom-schema-ready"],
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const { error } = await (supabase as any).from("product_uoms").select("id").limit(1);
      return !error;
    },
  });
  return { ready: query.data === true, loading: query.isLoading };
}

/** عدد المنتجات الحالي لفحص حصة الباقة قبل الإنشاء — نفس مفتاح صفحة المنتجات. */
export function useProductCount() {
  return useQuery({
    queryKey: productKeys.count(),
    staleTime: 60_000,
    queryFn: async () => {
      let { count, error } = await (supabase.from("products") as any)
        .select("id", { count: "exact", head: true })
        .or("is_custody_item.eq.false,is_custody_item.is.null");
      if (error) {
        ({ count, error } = await (supabase.from("products") as any).select("id", {
          count: "exact",
          head: true,
        }));
      }
      if (error) throw error;
      return count ?? 0;
    },
  });
}
