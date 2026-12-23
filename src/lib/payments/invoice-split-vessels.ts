/**
 * أرجل الدفع المجزأ لفاتورة بيع/شراء مع الوعاء المالي الفعلي لكل رجل.
 *
 * رأس الفاتورة المجزأة يحمل وعاءً واحدًا فقط (أو لا شيء)، فعرضه كوعاء للفاتورة
 * يُظهر صندوقًا واحدًا حتى لو ذهب جزء من المبلغ إلى البنك أو المحفظة. المصدر
 * الصحيح هو صفوف التقسيم: `customer_payment_splits` للمبيعات و
 * `payment_splits` (document_type = purchase_invoice) للمشتريات.
 */
import { supabase } from "@/integrations/supabase/client";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";

export type InvoiceSplitLegRow = {
  method: string | null;
  amount: number | string | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
};

export type InvoiceVesselLeg = {
  /** اسم الوسيلة (نقدًا، تحويل بنكي…) */
  methodLabel: string;
  /** اسم الوعاء المالي الذي استقبل/دفع هذا الجزء */
  vesselName: string;
  amount: number;
};

type NamedVessel = { id: string; name_ar: string; name_en?: string | null };

export async function fetchInvoiceSplitLegs(
  kind: "sales" | "purchase",
  invoiceId: string,
): Promise<InvoiceSplitLegRow[]> {
  const query =
    kind === "sales"
      ? (supabase as any)
          .from("customer_payment_splits")
          .select("method,amount,cashbox_id,bank_account_id,occurred_at")
          .eq("invoice_id", invoiceId)
          .is("payment_id", null)
      : (supabase as any)
          .from("payment_splits")
          .select("method,amount,cashbox_id,bank_account_id,occurred_at")
          .eq("document_type", "purchase_invoice")
          .eq("document_id", invoiceId);
  const { data, error } = await query.order("occurred_at", { ascending: true });
  if (error) {
    console.error("Failed to load split payment legs:", error);
    return [];
  }
  return (data ?? []) as InvoiceSplitLegRow[];
}

export function resolveSplitVesselLegs(
  rows: readonly InvoiceSplitLegRow[],
  cashboxes: readonly NamedVessel[],
  bankAccounts: readonly NamedVessel[],
  lang: "ar" | "en",
): InvoiceVesselLeg[] {
  const pick = (v: NamedVessel) => (lang === "ar" ? v.name_ar : v.name_en || v.name_ar);
  return rows
    .filter((r) => Number(r.amount) > 0)
    .map((r) => {
      const method = (r.method ?? "").toLowerCase();
      const box = r.cashbox_id ? cashboxes.find((c) => c.id === r.cashbox_id) : undefined;
      const acc = r.bank_account_id
        ? bankAccounts.find((b) => b.id === r.bank_account_id)
        : undefined;
      return {
        methodLabel: paymentMethodLabel(method, lang),
        vesselName: box ? pick(box) : acc ? pick(acc) : defaultVesselLabel(method, lang),
        amount: Number(r.amount) || 0,
      };
    });
}
