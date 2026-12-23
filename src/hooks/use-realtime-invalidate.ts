/**
 * useRealtimeInvalidate — يبطل مفاتيح كاش React Query عند أي تغيير في جداول
 * محددة عبر مدير Realtime المشترك (عدّاد مراجع، تجميع 300ms، ومطابقة تلقائية
 * عند انقطاع القناة أو العودة للتبويب).
 *
 * الشاشات تحتفظ ببياناتها في الكاش (تظهر فوراً عند إعادة الفتح)، وهذا الخطاف
 * يحدّثها لحظياً عند بيع أو شراء أو مرتجع أو تعديل من جهاز آخر.
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime/realtime-manager";

export function useRealtimeInvalidate(
  domain: string,
  tables: readonly string[],
  queryKeys: readonly (readonly unknown[])[],
  options: { enabled?: boolean; filter?: string } = {},
): void {
  const queryClient = useQueryClient();
  const tablesSignature = tables.join(",");
  const keysSignature = JSON.stringify(queryKeys);
  const enabled = options.enabled !== false;
  const filter = options.filter;

  useEffect(() => {
    if (!enabled || !tablesSignature) return;
    realtimeManager.setQueryClient(queryClient);
    const keys = JSON.parse(keysSignature) as unknown[][];
    const handles = tablesSignature.split(",").map((table) =>
      realtimeManager.subscribe({
        domain,
        table,
        filter,
        queryKeys: keys,
        mode: "invalidate",
      }),
    );
    return () => {
      for (const handle of handles) void handle.unsubscribe();
    };
  }, [queryClient, domain, tablesSignature, keysSignature, enabled, filter]);
}
