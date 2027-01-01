/**
 * بيانات العملة والسداد لإعادة طباعة فاتورة محفوظة (مبيعات/مشتريات).
 *
 * القاعدة المخزنة (ADR-008): مبالغ رأس الفاتورة **بالعملة الأساسية دائمًا**،
 * وعملة المستند وسعره في `currency_code`/`exchange_rate`. لذا لا يجوز طباعة
 * `total` كما هو بجانب رمز عملة أجنبية — يجب تحويله لعملة المستند أولًا.
 *
 * هذا الملف يجلب: عملة المستند، السعر، المسوّى من الرصيد، وأرجل الدفع المجزأ
 * بصناديقها وبنوكها وعملاتها الأصلية، ثم `applyInvoiceSettlement` يطبقها على
 * مستند الطباعة بتحويل صحيح.
 */
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
import type { PrintPaymentLine, UnifiedDocumentData } from "@/lib/templates/types";

const NON_CASH_METHODS = new Set(["credit", "deferred", "customer_credit", "supplier_credit"]);

export interface StoredInvoiceSettlement {
  currencyCode?: string;
  exchangeRate: number;
  baseCurrencyCode?: string;
  /** المسوّى من رصيد/دفعة مقدمة — بالأساسية. */
  advanceAppliedBase: number;
  /** أرجل الدفع — `amount` بالأساسية. */
  payments: PrintPaymentLine[];
}

type SettlementRow = {
  method: string | null;
  amount: number | string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
  reference_no?: string | null;
};

async function loadVesselNames(
  cashboxIds: string[],
  bankIds: string[],
  lang: "ar" | "en",
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  // E4: أسماء الأوعية تُقرأ من الخادم (نفس عقد treasury/vessels) لا من Supabase مباشرةً.
  // includeInactive = true لأن مستندات قديمة قد تشير إلى وعاء أصبح معطّلاً.
  const [boxes, banks] = await Promise.all([
    cashboxIds.length ? nestApi.treasuryVessels.listCashboxes({ includeInactive: true }) : null,
    bankIds.length ? nestApi.treasuryVessels.listBankAccounts({ includeInactive: true }) : null,
  ]);
  const cashboxSet = new Set(cashboxIds);
  const bankSet = new Set(bankIds);
  for (const box of (boxes?.cashboxes ?? []) as unknown as Array<{
    id: string;
    name_ar: string | null;
    name_en: string | null;
  }>) {
    if (!cashboxSet.has(box.id)) continue;
    names.set(box.id, lang === "ar" ? (box.name_ar ?? "") : box.name_en || box.name_ar || "");
  }
  for (const bank of (banks?.accounts ?? []) as unknown as Array<{
    id: string;
    name_ar: string | null;
    name_en: string | null;
    bank_name: string | null;
    account_number: string | null;
  }>) {
    if (!bankSet.has(bank.id)) continue;
    const label = lang === "ar" ? (bank.name_ar ?? "") : bank.name_en || bank.name_ar || "";
    const bankName = bank.bank_name && bank.bank_name !== label ? ` (${bank.bank_name})` : "";
    const number = bank.account_number ? ` · ${bank.account_number}` : "";
    names.set(bank.id, `${label || bank.bank_name || ""}${bankName}${number}`.trim());
  }
  return names;
}

/** يجلب عملة الفاتورة وأرجل سدادها. لا يرمي خطأ: عند الفشل يعيد null فتُطبع البيانات الأساسية. */
export async function fetchStoredInvoiceSettlement(
  kind: "sales" | "purchase",
  invoiceId: string,
  lang: "ar" | "en" = "ar",
): Promise<StoredInvoiceSettlement | null> {
  if (!invoiceId) return null;
  try {
    const db = supabase as any;
    const table = kind === "sales" ? "sales_invoices" : "purchase_invoices";
    let header = await db
      .from(table)
      .select(
        "currency_code,exchange_rate,base_currency_code,advance_applied,payment_method,cashbox_id,bank_account_id,payment_reference,paid",
      )
      .eq("id", invoiceId)
      .maybeSingle();
    if (header.error) {
      // مخطط أقدم بلا أعمدة الوعاء/المرجع: نكتفي بالعملة والمدفوع.
      header = await db
        .from(table)
        .select("currency_code,exchange_rate,base_currency_code,payment_method,paid")
        .eq("id", invoiceId)
        .maybeSingle();
    }
    if (header.error || !header.data) return null;
    const h = header.data as Record<string, any>;

    const splitQuery =
      kind === "sales"
        ? db
            .from("customer_payment_splits")
            .select(
              "method,amount,cashbox_id,bank_account_id,currency_code,exchange_rate,original_amount,occurred_at",
            )
            .eq("invoice_id", invoiceId)
            .is("payment_id", null)
        : db
            .from("payment_splits")
            .select(
              "method,amount,cashbox_id,bank_account_id,currency_code,exchange_rate,original_amount,occurred_at",
            )
            .eq("document_type", "purchase_invoice")
            .eq("document_id", invoiceId);
    const splitResult = await splitQuery.order("occurred_at", { ascending: true });
    let rows = ((splitResult.data ?? []) as SettlementRow[]).filter(
      (row) =>
        Number(row.amount) > 0 && !NON_CASH_METHODS.has(String(row.method ?? "").toLowerCase()),
    );

    const advance = Number(h.advance_applied) || 0;
    const cashPaid = Math.max(0, (Number(h.paid) || 0) - advance);
    if (
      rows.length === 0 &&
      cashPaid > 0 &&
      h.payment_method &&
      !NON_CASH_METHODS.has(h.payment_method)
    ) {
      rows = [
        {
          method: h.payment_method,
          amount: cashPaid,
          cashbox_id: h.cashbox_id,
          bank_account_id: h.bank_account_id,
          reference_no: h.payment_reference,
        },
      ];
    }

    const names = await loadVesselNames(
      rows.map((r) => r.cashbox_id).filter(Boolean) as string[],
      rows.map((r) => r.bank_account_id).filter(Boolean) as string[],
      lang,
    );
    const base =
      String(h.base_currency_code || "")
        .trim()
        .toUpperCase() || undefined;

    return {
      currencyCode:
        String(h.currency_code || "")
          .trim()
          .toUpperCase() || undefined,
      exchangeRate: Number(h.exchange_rate) > 0 ? Number(h.exchange_rate) : 1,
      baseCurrencyCode: base,
      advanceAppliedBase: advance,
      payments: rows.map((row) => {
        const method = String(row.method ?? "").toLowerCase();
        const vessel =
          (row.bank_account_id && names.get(row.bank_account_id)) ||
          (row.cashbox_id && names.get(row.cashbox_id)) ||
          undefined;
        const rowCode =
          String(row.currency_code || "")
            .trim()
            .toUpperCase() || undefined;
        const rate = Number(row.exchange_rate) || 1;
        // صفوف قديمة تحمل الافتراضي YER بسعر 1 دون مبلغ أصلي: هي بالأساسية.
        const legacyDefault =
          rate === 1 && (row.original_amount === null || row.original_amount === undefined);
        return {
          method: paymentMethodLabel(method, lang),
          account: vessel || (method === "cash" ? undefined : defaultVesselLabel(method, lang)),
          amount: Number(row.amount) || 0,
          currencyCode: legacyDefault ? base : rowCode,
          originalAmount:
            row.original_amount !== null && row.original_amount !== undefined
              ? Number(row.original_amount)
              : null,
          exchangeRate: legacyDefault ? 1 : rate,
          reference: row.reference_no || null,
        } satisfies PrintPaymentLine;
      }),
    };
  } catch (error) {
    console.error("Failed to load invoice settlement for print:", error);
    return null;
  }
}

const round = (value: number, digits = 6) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * يطبق العملة والسداد على مستند طباعة مبالغه **بالأساسية** (كما تُخزن).
 * عند عملة أجنبية تُحوّل مبالغ الرأس والسداد لعملة المستند، فيصبح الإجمالي
 * المطبوع بجانب الرمز صحيحًا، ويظهر المعادل بالأساسية عبر سعر الصرف.
 *
 * `linesInDocumentCurrency`: البنود مُمررة بعملة المستند (entered/original) — لا تُحوّل.
 */
export function applyInvoiceSettlement<T extends Partial<UnifiedDocumentData>>(
  doc: T,
  settlement: StoredInvoiceSettlement | null | undefined,
  options: { linesInDocumentCurrency?: boolean } = {},
): T {
  if (!settlement) return doc;
  const code = settlement.currencyCode;
  const base = settlement.baseCurrencyCode;
  const foreign = Boolean(code && base && code !== base && settlement.exchangeRate > 0);
  const rate = foreign ? settlement.exchangeRate : 1;
  const toDoc = (value: number | undefined) =>
    value === undefined || value === null ? value : round((Number(value) || 0) / rate, 6);

  const next: T = {
    ...doc,
    currencyCode: code ?? doc.currencyCode,
    exchangeRate: foreign ? settlement.exchangeRate : doc.exchangeRate,
    baseCurrencyCode: base ?? doc.baseCurrencyCode,
    // عملة العرض تُشتق من الرمز في المحرك؛ نزيل رمزًا أساسيًا قديمًا لا يطابق.
    currency: foreign ? undefined : doc.currency,
    advanceApplied:
      settlement.advanceAppliedBase > 0 ? toDoc(settlement.advanceAppliedBase) : doc.advanceApplied,
    // `amount` مخزن بالأساسية → يُطبع بعملة المستند. المبلغ الأصلي يبقى بعملة القسط،
    // ولقسط بالأساسية في فاتورة أجنبية يكون الأصل هو المبلغ الأساسي نفسه.
    payments: settlement.payments.map((p) => {
      const payCode = p.currencyCode?.toUpperCase();
      const sameAsDoc = !payCode || payCode === code;
      return {
        ...p,
        amount: toDoc(p.amount) ?? 0,
        currencyCode: sameAsDoc ? code : payCode,
        originalAmount: sameAsDoc
          ? null
          : (p.originalAmount ?? (payCode === base ? Number(p.amount) || 0 : null)),
      };
    }),
  };
  if (foreign) {
    next.subtotal = toDoc(doc.subtotal);
    next.discount = toDoc(doc.discount);
    next.tax = toDoc(doc.tax);
    next.total = toDoc(doc.total);
    next.paid = toDoc(doc.paid);
    next.balance = toDoc(doc.balance);
    if (!options.linesInDocumentCurrency && doc.lines) {
      next.lines = doc.lines.map((line) => ({
        ...line,
        price: toDoc(line.price),
        total: toDoc(line.total),
        discount: toDoc(line.discount),
        tax: toDoc(line.tax),
      }));
    }
  }
  return next;
}
