import { useQuery } from "@tanstack/react-query";
import {
  fetchStoredInvoiceSettlement,
  type StoredInvoiceSettlement,
} from "@/lib/printing/document-settlement";

/**
 * عملة الفاتورة المحفوظة وسعر صرفها وأرجل سدادها — لمعاينة الطباعة.
 * يُجلب فقط عند فتح المعاينة (`enabled`) ويُخزّن مؤقتًا دقيقة.
 */
export function useStoredInvoiceSettlement(
  kind: "sales" | "purchase",
  invoiceId: string | null | undefined,
  lang: "ar" | "en",
  enabled = true,
): StoredInvoiceSettlement | null {
  const query = useQuery({
    queryKey: ["print-invoice-settlement", kind, invoiceId, lang],
    queryFn: () => fetchStoredInvoiceSettlement(kind, String(invoiceId), lang),
    enabled: Boolean(invoiceId) && enabled,
    staleTime: 60_000,
  });
  return query.data ?? null;
}

/** سطر بند: السعر المُدخل بعملة المستند، والإجمالي المخزن بالأساسية يُحوّل إن لزم. */
export function lineTotalInDocument(
  storedTotal: number,
  settlement: StoredInvoiceSettlement | null,
): number {
  const foreign = Boolean(
    settlement?.currencyCode &&
    settlement.baseCurrencyCode &&
    settlement.currencyCode !== settlement.baseCurrencyCode &&
    settlement.exchangeRate > 0,
  );
  return foreign ? storedTotal / (settlement as StoredInvoiceSettlement).exchangeRate : storedTotal;
}
