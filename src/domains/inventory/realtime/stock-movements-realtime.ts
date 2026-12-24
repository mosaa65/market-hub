import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import { QUERY_KEYS } from "@/lib/query-keys";

interface StockMovementsRealtimeOptions {
  queryKey?: readonly unknown[];
}

/**
 * اشتراك ريل تايم مركزي لشاشة حركة المخزون عبر RealtimeManager، بنفس نمط
 * المبيعات (`useSalesRealtime`).
 *
 * صفوف الشاشة مُثراة (اسم الصنف، المستودع، المستخدم، رقم المستند المصدري)،
 * لذلك نستخدم وضع `invalidate`: أي تغيير في `stock_movements` يُبطل الاستعلام
 * فيعيد قراءته من الخادم، بدل ترقيع صف خام ناقص الحقول داخل الكاش.
 */
export function useStockMovementsRealtime(options: StockMovementsRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { queryKey } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    const keysToInvalidate: (readonly unknown[])[] = [QUERY_KEYS.settlements];
    if (queryKey) {
      keysToInvalidate.push(queryKey);
    }

    const hMovements = realtimeManager.subscribe({
      domain: "inventory",
      table: "stock_movements",
      queryKeys: keysToInvalidate,
      mode: "invalidate",
      debounceMs: 250,
    });

    // Product names / units shown on each movement row.
    const hProducts = realtimeManager.subscribe({
      domain: "inventory",
      table: "products",
      queryKeys: keysToInvalidate,
      mode: "invalidate",
      debounceMs: 400,
    });

    const hWarehouses = realtimeManager.subscribe({
      domain: "inventory",
      table: "warehouses",
      queryKeys: keysToInvalidate,
      mode: "invalidate",
      debounceMs: 400,
    });

    return () => {
      void hMovements.unsubscribe();
      void hProducts.unsubscribe();
      void hWarehouses.unsubscribe();
    };
  }, [queryClient, queryKey ? JSON.stringify(queryKey) : null]);
}
