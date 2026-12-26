import { supabase } from "@/integrations/supabase/client";

/**
 * فاتورة مبيعات صادرة عن عملية طحن (فاتورة أجور الطحن) تُعدَّل من شاشة الطحن نفسها،
 * لأن كمياتها وقيدها ومواد التعبئة وأكياس العميل مشتقة من العملية.
 * يعيد رقم العملية النشطة المرتبطة بالفاتورة، أو null لفاتورة عادية.
 */
export async function findMillingOperationForInvoice(invoiceId: string): Promise<string | null> {
  if (!invoiceId) return null;
  const { data, error } = await (supabase as any)
    .from("milling_operation_invoices")
    .select("operation_number,reversed_at")
    .eq("sales_invoice_id", invoiceId)
    .is("reversed_at", null)
    .maybeSingle();
  if (error || !data?.operation_number) return null;
  return String(data.operation_number);
}
