/**
 * useRealtimeRefresh — تحديث لحظي للشاشات التي تحمّل بياناتها يدوياً
 * (useState + دالة تحميل) بدل React Query.
 *
 * يشترك عبر مدير Realtime المشترك (عدّاد مراجع، قناة واحدة لكل جدول، إعادة
 * بناء القناة عند انقطاعها) ويستدعي دالة التحميل مرة واحدة بعد تجميع دفعة
 * الأحداث، لأن ترحيل مستند واحد يكتب عدة صفوف في عدة جداول.
 *
 * الدالة تُقرأ من ref، فتغيّر هويتها بين الإرسالات لا يعيد إنشاء القنوات.
 */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime/realtime-manager";

export function useRealtimeRefresh(
  domain: string,
  tables: readonly string[],
  onChange: () => void,
  options: { enabled?: boolean; debounceMs?: number } = {},
): void {
  const queryClient = useQueryClient();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const tablesSignature = tables.join(",");
  const enabled = options.enabled !== false;
  const debounceMs = options.debounceMs ?? 400;

  useEffect(() => {
    if (!enabled || !tablesSignature) return;
    realtimeManager.setQueryClient(queryClient);

    let timer: ReturnType<typeof setTimeout> | null = null;
    const trigger = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onChangeRef.current();
      }, debounceMs);
    };

    const handles = tablesSignature.split(",").map((table) =>
      realtimeManager.subscribe({
        domain,
        table,
        queryKeys: [],
        mode: "invalidate",
        onInsert: trigger,
        onUpdate: trigger,
        onDelete: trigger,
      }),
    );

    return () => {
      if (timer) clearTimeout(timer);
      for (const handle of handles) void handle.unsubscribe();
    };
  }, [queryClient, domain, tablesSignature, enabled, debounceMs]);
}
