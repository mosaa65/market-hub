/**
 * E4 — هل للوعاء حركات مسجلة؟ (لقفل عملة البنك/المحفظة وحسابها المحاسبي).
 *
 * نفس قائمة جداول الحركات في خادم يونس (`countMovements` / trigger
 * `tg_vessels_immutable_currency_account`). الخادم هو الحكم النهائي ويرفض
 * التغيير برسالة واضحة؛ هذا الفحص يمنع المستخدم من المحاولة أصلاً.
 * إذا تعذّرت قراءة أي جدول (صلاحيات) تُرجع `null` = «غير معروف».
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { TreasuryVesselType } from "@/lib/api/nest-client";

const db = supabase as any;

const CASHBOX_MOVES = [
  "customer_payments",
  "supplier_payments",
  "customer_payment_splits",
  "payment_splits",
  "treasury_vouchers",
  "expense_payments",
  "sales_invoices",
  "purchase_invoices",
  "sales_returns",
  "purchase_returns",
  "hr_payroll_payments",
  "owner_drawings",
] as const;

const BANK_MOVES = [
  "customer_payments",
  "supplier_payments",
  "customer_payment_splits",
  "payment_splits",
  "expense_payments",
  "sales_invoices",
  "purchase_invoices",
] as const;

export function useVesselHasMovements(
  type: TreasuryVesselType,
  id: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: ["treasury", "vessel-movements", type, id ?? null],
    enabled: Boolean(id) && enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<boolean | null> => {
      const col = type === "cashbox" ? "cashbox_id" : "bank_account_id";
      const tables = type === "cashbox" ? CASHBOX_MOVES : BANK_MOVES;
      const prefix = type === "cashbox" ? "cashbox_id" : "bank_account_id";
      const checks = [
        ...tables.map((t) =>
          db.from(t).select("id", { head: true, count: "exact" }).eq(col, id).limit(1),
        ),
        db
          .from("treasury_transfers")
          .select("id", { head: true, count: "exact" })
          .or(`from_${prefix}.eq.${id},to_${prefix}.eq.${id}`)
          .limit(1),
      ];
      const results = await Promise.all(checks);
      let unknown = false;
      for (const r of results) {
        if (r.error) {
          unknown = true;
          continue;
        }
        if ((r.count ?? 0) > 0) return true;
      }
      return unknown ? null : false;
    },
  });
}
