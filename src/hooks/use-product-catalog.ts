/**
 * كتالوج الأصناف لباحث الأصناف الموحّد — كاش مشترك وتحديث لحظي.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * لماذا كان الباحث بطيئاً
 * ════════════════════════
 * كل شاشة كانت تجلب الكتالوج بنفسها عند كل فتح (useState + useEffect)، عبر
 * جولات شبكة متتابعة، بلا أي كاش. فتح الفاتورة مرة ثانية يعيد الانتظار نفسه،
 * وتغيير المستودع يعيد جلب الأسماء والأسعار والوحدات رغم أن الرصيد وحده تغيّر.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * الطريقة هنا
 * ════════════
 * 1. **كاش React Query مشترك**: الكتالوج (أسماء/أسعار/وحدات/باركود) يُحفظ
 *    بمفتاح ثابت، فيظهر فوراً عند إعادة فتح أي شاشة تستخدمه، ويُحدَّث في الخلفية.
 * 2. **الرصيد منفصل عن الكتالوج**: يتغير مع كل بيع، فيُجلب وحده بطلب خفيف
 *    لمستودع واحد ويُدمج في الذاكرة.
 * 3. **Realtime بدل الانتظار**: أي تغيير في الأصناف أو الأسعار أو الوحدات أو
 *    الباركود يُبطل الكتالوج، وأي حركة مخزون في المستودع المفتوح (بيع من نقطة
 *    بيع أخرى، شراء، تسوية) تُبطل الرصيد فقط. مدير Realtime يجمع الأحداث
 *    المتلاحقة (300ms) فلا تتكرر الطلبات عند دفعة حركات.
 * 4. عند انقطاع القناة أو العودة للتبويب يعيد مدير Realtime المطابقة تلقائياً.
 */
import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime/realtime-manager";
import {
  applyOnHand,
  fetchSellableCatalog,
  fetchWarehouseOnHand,
  type SellableProduct,
} from "@/lib/sales-invoice";
import { fetchPurchasableCatalog } from "@/lib/catalog/purchasable-catalog";
import type { PurchasableProduct } from "@/components/purchases/purchase-product-finder";

export const productCatalogKeys = {
  all: ["product-catalog"] as const,
  sellable: (lang: "ar" | "en", includeCost: boolean) =>
    ["product-catalog", "sellable", lang, includeCost] as const,
  purchasable: (lang: "ar" | "en") => ["product-catalog", "purchasable", lang] as const,
  stock: (warehouseId: string | null | undefined) =>
    ["product-catalog", "stock", warehouseId ?? null] as const,
};

/** الجداول التي يتكون منها الكتالوج (الأسماء، الأسعار، الوحدات، الباركود). */
const CATALOG_TABLES = [
  "products",
  "company_items",
  "product_uoms",
  "product_uom_prices",
  "product_uom_barcodes",
  "units",
] as const;

/** الكتالوج يبقى صالحاً طويلاً لأن Realtime يبطله لحظة أي تغيير. */
const CATALOG_STALE_MS = 5 * 60_000;
const STOCK_STALE_MS = 20_000;
const CATALOG_GC_MS = 30 * 60_000;

/**
 * يشترك في تغييرات الكتالوج (ورصيد المستودع إن وُجد) ويبطل مفاتيح الكاش
 * المعنية فقط. القنوات مشتركة بعدّاد مراجع بين كل الشاشات المفتوحة.
 */
export function useProductCatalogRealtime(
  catalogKey: readonly unknown[],
  warehouseId?: string | null,
  extraKeys: readonly (readonly unknown[])[] = [],
): void {
  const queryClient = useQueryClient();
  const catalogSignature = JSON.stringify(catalogKey);
  const extraSignature = JSON.stringify(extraKeys);

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);
    const keys = [JSON.parse(catalogSignature), ...JSON.parse(extraSignature)] as unknown[][];
    const handles = CATALOG_TABLES.map((table) =>
      realtimeManager.subscribe({
        domain: "product-catalog",
        table,
        queryKeys: keys,
        mode: "invalidate",
      }),
    );
    return () => {
      for (const handle of handles) void handle.unsubscribe();
    };
  }, [queryClient, catalogSignature, extraSignature]);

  useEffect(() => {
    if (!warehouseId) return;
    realtimeManager.setQueryClient(queryClient);
    const handle = realtimeManager.subscribe({
      domain: "product-catalog",
      table: "inventory",
      filter: `warehouse_id=eq.${warehouseId}`,
      queryKeys: [productCatalogKeys.stock(warehouseId)],
      mode: "invalidate",
    });
    return () => {
      void handle.unsubscribe();
    };
  }, [queryClient, warehouseId]);
}

export interface SellableProductsState {
  products: SellableProduct[];
  /** المستودع الذي يطابقه الرصيد المعروض حالياً (null أثناء التحميل الأول). */
  productsWarehouseId: string | null;
  /** أول تحميل فقط — التحديثات اللاحقة تتم في الخلفية دون إخفاء القائمة. */
  isLoading: boolean;
  isFetching: boolean;
  error: Error | null;
}

/** أصناف فاتورة البيع مع رصيد المستودع المختار، من الكاش مع تحديث لحظي. */
export function useSellableProducts(
  warehouseId: string | null | undefined,
  lang: "ar" | "en",
  includeCost: boolean,
): SellableProductsState {
  const catalogKey = productCatalogKeys.sellable(lang, includeCost);
  const catalog = useQuery({
    queryKey: catalogKey,
    queryFn: () => fetchSellableCatalog(lang, includeCost),
    staleTime: CATALOG_STALE_MS,
    gcTime: CATALOG_GC_MS,
  });
  const stock = useQuery({
    queryKey: productCatalogKeys.stock(warehouseId),
    queryFn: () => fetchWarehouseOnHand(warehouseId as string),
    enabled: Boolean(warehouseId),
    staleTime: STOCK_STALE_MS,
    gcTime: CATALOG_GC_MS,
  });

  useProductCatalogRealtime(catalogKey, warehouseId);

  const products = useMemo(
    () => (catalog.data ? applyOnHand(catalog.data, stock.data) : []),
    [catalog.data, stock.data],
  );

  const catalogSettled = catalog.isSuccess || catalog.isError;
  const stockSettled = !warehouseId || stock.isSuccess || stock.isError;

  return {
    products,
    productsWarehouseId: warehouseId && catalogSettled && stockSettled ? warehouseId : null,
    isLoading: catalog.isPending || (Boolean(warehouseId) && stock.isPending),
    isFetching: catalog.isFetching || stock.isFetching,
    error: (catalog.error ?? stock.error) as Error | null,
  };
}

/** أصناف فاتورة الشراء، من الكاش مع تحديث لحظي للأسعار والوحدات. */
export function usePurchasableProducts(lang: "ar" | "en") {
  const catalogKey = productCatalogKeys.purchasable(lang);
  const query = useQuery<PurchasableProduct[]>({
    queryKey: catalogKey,
    queryFn: () => fetchPurchasableCatalog(lang === "ar"),
    staleTime: CATALOG_STALE_MS,
    gcTime: CATALOG_GC_MS,
  });
  useProductCatalogRealtime(catalogKey);
  return {
    products: query.data ?? EMPTY_PURCHASABLE,
    isLoading: query.isPending,
    isFetching: query.isFetching,
    error: query.error as Error | null,
    refetch: query.refetch,
  };
}

const EMPTY_PURCHASABLE: PurchasableProduct[] = [];
