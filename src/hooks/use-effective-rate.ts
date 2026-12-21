import { useQuery } from "@tanstack/react-query";
import { nestApi } from "@/lib/api/nest-client";

/**
 * سعر الصرف الفعّال (1 وحدة من `from` = rate من `to`) بتاريخ معيّن.
 * يُستخدم في نماذج الفواتير وسندات الخزينة عند اختيار عملة أجنبية:
 *   - إن كانت `from === to` يعيد 1 بلا طلب شبكة.
 *   - `enabled = false` يُعطّل الجلب (افتراضي: يُعطّل إذا تساوت العملتان).
 */
export function useEffectiveRate(from: string, to: string, date?: string | null, enabled = true) {
  const fromCode = (from || "").trim().toUpperCase();
  const toCode = (to || "").trim().toUpperCase();
  const same = !fromCode || !toCode || fromCode === toCode;
  const query = useQuery({
    queryKey: ["currency", "effective-rate", fromCode, toCode, date ?? "today"],
    queryFn: async () => {
      const res = await nestApi.currency.getEffectiveRate(fromCode, toCode, date ?? undefined);
      return res.rate;
    },
    enabled: enabled && !same,
    staleTime: 60 * 1000,
    retry: 1,
  });

  const rate = same ? 1 : Number(query.data);
  const isForeign = !same;
  const rateReady = !isForeign || (Number.isFinite(rate) && rate > 0);
  return {
    rate: isForeign && Number.isFinite(rate) ? rate : 1,
    isForeign,
    rateReady,
    isLoading: isForeign && query.isLoading,
    error: query.error as Error | null,
    refetch: query.refetch,
  };
}
