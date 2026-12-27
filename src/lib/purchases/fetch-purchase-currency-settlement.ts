/**
 * يجلب بيانات العملة لفاتورة شراء (عملة المستند وسعره + أرجل الدفع بعملاتها الأصلية)
 * ويحسب «تسوية العملة» المعروضة في تفاصيل الفاتورة.
 */
import { supabase } from "@/integrations/supabase/client";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
import {
  computeCurrencySettlement,
  type CurrencySettlement,
} from "@/lib/currency/purchase-currency";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
type NamedVessel = { id: string; name_ar: string; name_en?: string | null };

type HeaderRow = {
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  base_currency_code?: string | null;
  advance_applied?: number | string | null;
  total?: number | string | null;
  paid?: number | string | null;
  payment_method?: string | null;
};

type SplitRow = {
  method: string | null;
  amount: number | string | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
  currency_code: string | null;
  exchange_rate: number | string | null;
  original_amount: number | string | null;
};

export async function fetchPurchaseCurrencySettlement(args: {
  invoiceId: string;
  baseCurrency: string;
  cashboxes: readonly NamedVessel[];
  bankAccounts: readonly NamedVessel[];
  lang: "ar" | "en";
}): Promise<CurrencySettlement | null> {
  const db = supabase as any;
  const headerCols = "currency_code,exchange_rate,base_currency_code,total,paid,payment_method";
  let header: HeaderRow | null = null;
  const withAdvance = await db
    .from("purchase_invoices")
    .select(`${headerCols},advance_applied`)
    .eq("id", args.invoiceId)
    .maybeSingle();
  if (withAdvance.error) {
    const plain = await db
      .from("purchase_invoices")
      .select(headerCols)
      .eq("id", args.invoiceId)
      .maybeSingle();
    if (plain.error) {
      console.error("Failed to load purchase currency header:", plain.error);
      return null;
    }
    header = plain.data as HeaderRow | null;
  } else {
    header = withAdvance.data as HeaderRow | null;
  }
  if (!header) return null;

  const { data: splitData, error: splitError } = await db
    .from("payment_splits")
    .select(
      "method,amount,cashbox_id,bank_account_id,currency_code,exchange_rate,original_amount,occurred_at",
    )
    .eq("document_type", "purchase_invoice")
    .eq("document_id", args.invoiceId)
    .order("occurred_at", { ascending: true });
  if (splitError) console.error("Failed to load purchase payment legs:", splitError);
  const splits = ((splitData ?? []) as SplitRow[]).filter(
    (row) =>
      !["credit", "deferred", "customer_credit", "supplier_credit"].includes(
        (row.method ?? "").toLowerCase(),
      ),
  );

  const base = (header.base_currency_code || args.baseCurrency || FALLBACK_BASE_CURRENCY)
    .trim()
    .toUpperCase();
  const pick = (v: NamedVessel) => (args.lang === "ar" ? v.name_ar : v.name_en || v.name_ar);
  const totalBase = Number(header.total) || 0;
  const advance = Number(header.advance_applied) || 0;
  const cashPaid = Math.max(0, (Number(header.paid) || 0) - advance);

  return computeCurrencySettlement({
    baseCurrency: base,
    documentCurrency: header.currency_code,
    documentRate: Number(header.exchange_rate) || 1,
    totalBase,
    paidBase: cashPaid,
    advanceAppliedBase: advance,
    legs: (splits.length === 0 && cashPaid > 0
      ? // فاتورة قديمة بلا صف دفع: نعتبر المدفوع بعملة المستند وسعره.
        [
          {
            method: header.payment_method ?? "cash",
            amount: cashPaid,
            cashbox_id: null,
            bank_account_id: null,
            currency_code: header.currency_code ?? base,
            exchange_rate: header.exchange_rate ?? 1,
            original_amount: null,
          } as SplitRow,
        ]
      : splits
    ).map((row) => {
      const method = (row.method ?? "").toLowerCase();
      const box = row.cashbox_id ? args.cashboxes.find((c) => c.id === row.cashbox_id) : undefined;
      const acc = row.bank_account_id
        ? args.bankAccounts.find((b) => b.id === row.bank_account_id)
        : undefined;
      return {
        methodLabel: paymentMethodLabel(method, args.lang),
        vesselName: box ? pick(box) : acc ? pick(acc) : defaultVesselLabel(method, args.lang),
        // صفوف الدفع القديمة تحمل الافتراضي 'YER' حتى لو كانت الأساسية غيرها.
        currencyCode:
          Number(row.exchange_rate) === 1 && !row.original_amount ? base : row.currency_code,
        exchangeRate: Number(row.exchange_rate) || 1,
        baseAmount: Number(row.amount) || 0,
        originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
      };
    }),
  });
}
