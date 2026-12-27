/**
 * صحة مصادر كشف الخزينة (بند E2-أ).
 *
 * كشف الخزينة يُبنى من عدة جداول. كان فشل أي استعلام يتحول إلى قائمة فارغة
 * (`res.error ? []`)، فيظهر رصيد ناقص بثقة كأنه صحيح. هذه الدالة النقية تحصر
 * المصادر الفاشلة بأسماء يفهمها المستخدم، وتقرر هل الكشف جزئي، وهل فشلت كل
 * المصادر الأساسية فيجب إظهار خطأ بدل كشف فارغ.
 */

export interface CashSourceResult {
  error?: { message?: string } | null;
}

export interface CashSourceSpec {
  /** مفتاح تقني (اسم الجدول). */
  key: string;
  result: CashSourceResult | undefined | null;
  /** مصدر أساسي لحركات النقدية (فشل كل الأساسية = خطأ كامل). */
  core: boolean;
  /**
   * مصدر يؤثر فقده على الأرصدة (حركات مالية). المصادر المرجعية مثل أسماء
   * الأوعية والتصنيفات لا تغير المبالغ.
   */
  affectsBalances?: boolean;
}

export interface CashSourceFailure {
  key: string;
  label: string;
  message: string;
  core: boolean;
  affectsBalances: boolean;
}

export interface CashSourceHealth {
  failures: CashSourceFailure[];
  /** فشل مصدر واحد على الأقل يؤثر على المبالغ. */
  balancesIncomplete: boolean;
  /** فشلت كل المصادر الأساسية. */
  allCoreFailed: boolean;
  warnings: string[];
}

const SOURCE_LABELS: Record<string, { ar: string; en: string }> = {
  cashboxes: { ar: "الصناديق", en: "Cashboxes" },
  accounts: { ar: "دليل الحسابات", en: "Chart of accounts" },
  company_bank_accounts: { ar: "الحسابات البنكية والمحافظ", en: "Bank accounts & wallets" },
  customer_payments: { ar: "سندات قبض العملاء", en: "Customer receipts" },
  "customer_payment_splits(payment)": {
    ar: "تفاصيل وسائل دفع سندات القبض",
    en: "Receipt payment splits",
  },
  sales_invoices: { ar: "المبالغ المدفوعة في فواتير البيع", en: "Sales invoice payments" },
  "customer_payment_splits(sale)": {
    ar: "تفاصيل وسائل دفع فواتير البيع",
    en: "Sales payment splits",
  },
  purchase_invoices: { ar: "المبالغ المدفوعة في فواتير الشراء", en: "Purchase invoice payments" },
  "payment_splits(purchase)": {
    ar: "تفاصيل وسائل دفع فواتير الشراء",
    en: "Purchase payment splits",
  },
  expenses: { ar: "المصروفات القديمة", en: "Legacy expenses" },
  expense_categories: { ar: "تصنيفات المصروفات", en: "Expense categories" },
  expense_payments: { ar: "مدفوعات المصروفات", en: "Expense payments" },
  expense_entries: { ar: "فحص المصروفات المرحّلة", en: "Bridged expenses check" },
  supplier_payments: { ar: "سندات صرف الموردين", en: "Supplier payments" },
  treasury_vouchers: { ar: "سندات الخزينة العامة", en: "Treasury vouchers" },
  treasury_transfers: { ar: "التحويلات بين الأوعية", en: "Treasury transfers" },
  sales_returns: { ar: "مرتجعات المبيعات النقدية", en: "Sales returns refunds" },
  purchase_returns: { ar: "مرتجعات المشتريات النقدية", en: "Purchase returns refunds" },
  supplier_refunds: { ar: "استردادات الموردين", en: "Supplier refunds" },
};

/** المصادر المرجعية التي لا يغير فقدها المبالغ. */
const REFERENCE_ONLY = new Set([
  "cashboxes",
  "accounts",
  "company_bank_accounts",
  "expense_categories",
]);

export function cashSourceLabel(key: string, lang: "ar" | "en" = "ar"): string {
  return SOURCE_LABELS[key]?.[lang] ?? key;
}

export function summarizeCashSources(
  sources: readonly CashSourceSpec[],
  lang: "ar" | "en" = "ar",
): CashSourceHealth {
  const failures: CashSourceFailure[] = [];
  let coreTotal = 0;
  let coreFailed = 0;

  for (const source of sources) {
    if (source.core) coreTotal += 1;
    const error = source.result?.error;
    if (!error) continue;
    if (source.core) coreFailed += 1;
    const affectsBalances = source.affectsBalances ?? !REFERENCE_ONLY.has(source.key);
    failures.push({
      key: source.key,
      label: cashSourceLabel(source.key, lang),
      message: error.message?.trim() || (lang === "ar" ? "خطأ غير معروف" : "Unknown error"),
      core: source.core,
      affectsBalances,
    });
  }

  const warnings = failures.map((f) =>
    lang === "ar"
      ? `تعذّر تحميل «${f.label}»${f.affectsBalances ? " — الأرصدة قد تكون ناقصة" : ""}: ${f.message}`
      : `Failed to load "${f.label}"${f.affectsBalances ? " — balances may be incomplete" : ""}: ${f.message}`,
  );

  return {
    failures,
    balancesIncomplete: failures.some((f) => f.affectsBalances),
    allCoreFailed: coreTotal > 0 && coreFailed === coreTotal,
    warnings,
  };
}
