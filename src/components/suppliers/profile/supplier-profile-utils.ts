import type { SupplierMovement } from "@/lib/statements/adapters/supplier-movements";

/**
 * ما دُفع للمورد عند إصدار فاتورة غير آجلة. الفواتير الآجلة تُسدَّد بسندات صرف
 * تظهر في السجل كحركات مستقلة، فلا نحسب مدفوعها هنا كي لا يتكرر المبلغ.
 */
export function invoicePaidAtIssue(m: SupplierMovement): number {
  if (m.kind !== "invoice" || !m.invoice) return 0;
  if (m.paymentMethod === "آجل") return 0;
  return m.invoice.paid;
}
