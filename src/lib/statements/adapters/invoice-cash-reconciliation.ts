/**
 * دوال نقية لمطابقة النقدية الفعلية في كشوف الصناديق والبنوك والمحافظ الإلكترونية.
 *
 * تعالج هذه الوحدة الأخطاء الجذرية التالية:
 *  1. استبعاد التسويات غير النقدية (مرتجعات مسوّاة على الحساب) والدفعات اللاحقة
 *     (سندات قبض/صرف مخصصة أو مجزأة) عند احتساب الدفع الفوري على رأس الفاتورة.
 *  2. حساب طرفَي التحويل المالي متعدد العملات بدقة:
 *     fromBase = round2(toBase - fxGainLoss) + احتساب العمولة إن تحملها المرسل أو المستلم.
 *  3. إسناد الوعاء المالي ذرّيًا (صندوق أو بنك/محفظة) دون خلط وعاء سطر التقسيم بوعاء رأس الفاتورة.
 *  4. منع الإسناد العشوائي إلى أول عنصر في القائمة عند غياب وعاء افتراضي صريح.
 */

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

export interface InvoiceCashDeductions {
  /** مجموع التخصيصات النقدية اللاحقة من سندات القبض/الصرف (شاملةً السندات المجزأة). */
  subsequentAllocatedPayments?: number;
  /** مجموع التسويات المباشرة المرتبطة بالفاتورة غير المشمولة في جدول التخصيصات. */
  subsequentDirectPayments?: number;
  /** مجموع مبالغ المرتجعات المسوّاة على الحساب (غير النقدية) والتي رفعت عمود paid في الفاتورة. */
  nonCashReturnSettlements?: number;
}

/**
 * يحسب المبلغ النقدي الفوري الفعلي المدفوع عند إنشاء الفاتورة (للفواتير التي لا تملك سطور تقسيم).
 * القاعدة:
 *   originalCashPaid = max(0, invoice.paid - subsequentAllocated - subsequentDirect - nonCashReturnSettlements)
 */
export function resolveOriginalInvoiceCashPaid(
  invoicePaid: number | string | null | undefined,
  deductions: InvoiceCashDeductions = {},
): number {
  const paid = Math.max(0, Number(invoicePaid ?? 0) || 0);
  const alloc = Math.max(0, Number(deductions.subsequentAllocatedPayments ?? 0) || 0);
  const direct = Math.max(0, Number(deductions.subsequentDirectPayments ?? 0) || 0);
  const returnSettled = Math.max(0, Number(deductions.nonCashReturnSettlements ?? 0) || 0);
  return round2(Math.max(0, paid - alloc - direct - returnSettled));
}

/**
 * يحسب قيمة التسوية غير النقدية للمرتجع التي رفعت `invoice.paid` دون حركة نقدية.
 */
export function resolveNonCashReturnSettlement(row: {
  party_settled_amount?: number | string | null;
  cash_refund_amount?: number | string | null;
  total?: number | string | null;
  refund_method?: string | null;
}): number {
  if (row.party_settled_amount !== undefined && row.party_settled_amount !== null) {
    return round2(Math.max(0, Number(row.party_settled_amount) || 0));
  }
  const method = String(row.refund_method ?? "")
    .trim()
    .toLowerCase();
  if (method === "credit" || method === "account_credit") {
    const total = Math.max(0, Number(row.total ?? 0) || 0);
    const cashRefund = Math.max(0, Number(row.cash_refund_amount ?? 0) || 0);
    return round2(Math.max(0, total - cashRefund));
  }
  return 0;
}

export interface TransferLegInput {
  amount: number | string | null;
  from_currency_code?: string | null;
  to_currency_code?: string | null;
  from_amount?: number | string | null;
  to_amount?: number | string | null;
  exchange_rate?: number | string | null;
  fx_gain_loss_amount?: number | string | null;
  fee_amount?: number | string | null;
  fee_currency_code?: string | null;
  fee_borne_by?: string | null;
}

export interface TransferCashLegMetrics {
  /** المبلغ الأساسي الخارج من الوعاء المصدر (= toBase - fxGainLoss). */
  fromBase: number;
  /** المبلغ الأساسي الداخل إلى الوعاء الوجهة (= amount). */
  toBase: number;
  fromCurrency: string | null;
  toCurrency: string | null;
  fromOriginalAmount: number | null;
  toOriginalAmount: number | null;
  fromExchangeRate: number | null;
  toExchangeRate: number | null;
  fxGainLoss: number;
  /** عمولة التحويل إن تحملها المرسل أو المستلم وأمكن تحويلها بأمان. */
  fee: {
    bearer: "sender" | "receiver";
    baseAmount: number;
    originalAmount: number;
    currencyCode: string | null;
    exchangeRate: number | null;
  } | null;
}

const normCurrency = (code: string | null | undefined): string | null => {
  const c = String(code ?? "")
    .trim()
    .toUpperCase();
  return c || null;
};

/**
 * يستخرج القيم المحاسبية الحقيقية لطرفَي التحويل والعمولة (إن وُجدت).
 * في قاعدة البيانات:
 *   amount = toBaseValue
 *   fx_gain_loss_amount = toBaseValue - fromBaseValue
 * وبالتالي:
 *   fromBaseValue = toBaseValue - fx_gain_loss_amount
 */
export function resolveTransferCashLegs(
  row: TransferLegInput,
  baseCurrencyCode?: string | null,
): TransferCashLegMetrics {
  const toBase = round2(Math.max(0, Number(row.amount ?? 0) || 0));
  const fxGainLoss = round2(Number(row.fx_gain_loss_amount ?? 0) || 0);
  const fromBaseRaw = round2(toBase - fxGainLoss);
  const fromBase = fromBaseRaw > 0 ? fromBaseRaw : toBase;

  const fromCurrency = normCurrency(row.from_currency_code);
  const toCurrency = normCurrency(row.to_currency_code);
  const baseCcy = normCurrency(baseCurrencyCode);

  const fromOrigRaw = row.from_amount != null ? Number(row.from_amount) : NaN;
  const toOrigRaw = row.to_amount != null ? Number(row.to_amount) : NaN;
  const fromOriginalAmount = Number.isFinite(fromOrigRaw) && fromOrigRaw > 0 ? fromOrigRaw : null;
  const toOriginalAmount = Number.isFinite(toOrigRaw) && toOrigRaw > 0 ? toOrigRaw : null;

  const fromExchangeRate =
    fromOriginalAmount != null && fromBase > 0 ? fromBase / fromOriginalAmount : null;
  const toExchangeRate = toOriginalAmount != null && toBase > 0 ? toBase / toOriginalAmount : null;

  const feeAmount = round2(Math.max(0, Number(row.fee_amount ?? 0) || 0));
  const feeCurrency = normCurrency(row.fee_currency_code);
  const feeBearerRaw = String(row.fee_borne_by ?? "")
    .trim()
    .toLowerCase();

  let fee: TransferCashLegMetrics["fee"] = null;
  if (feeAmount > 0 && (feeBearerRaw === "sender" || feeBearerRaw === "receiver")) {
    let feeRate: number | null = null;
    if (feeCurrency && fromCurrency && feeCurrency === fromCurrency && fromExchangeRate != null) {
      feeRate = fromExchangeRate;
    } else if (feeCurrency && toCurrency && feeCurrency === toCurrency && toExchangeRate != null) {
      feeRate = toExchangeRate;
    } else if (!feeCurrency || (baseCcy && feeCurrency === baseCcy)) {
      feeRate = 1;
    }
    if (feeRate != null && feeRate > 0) {
      fee = {
        bearer: feeBearerRaw,
        baseAmount: round2(feeAmount * feeRate),
        originalAmount: feeAmount,
        currencyCode: feeCurrency ?? baseCcy,
        exchangeRate: feeRate,
      };
    }
  }

  return {
    fromBase,
    toBase,
    fromCurrency,
    toCurrency,
    fromOriginalAmount,
    toOriginalAmount,
    fromExchangeRate,
    toExchangeRate,
    fxGainLoss,
    fee,
  };
}

/**
 * يسترجع زوج الوعاء (cashboxId, bankAccountId) ذرّيًا:
 *  - إذا حملت الحركة نفسه أي وعاء (في الحقول العليا أو في meta) نأخذ زوج الحركة بالكامل
 *    ولا نخلطه أبدًا برأس المستند.
 *  - فقط إن خلت الحركة من أي وعاء (وليست تحويلاً ماليًا)، نعود إلى رأس المستند.
 */
export function resolveAtomicVesselPair(
  entry: {
    referenceType?: string | null;
    cashboxId?: string | null;
    bankAccountId?: string | null;
    walletId?: string | null;
    meta?: Record<string, unknown>;
  },
  header?: {
    cashbox_id?: unknown;
    bank_account_id?: unknown;
  } | null,
): { cashboxId: string | null; bankAccountId: string | null } {
  const clean = (v: unknown): string | null => {
    if (v == null) return null;
    const s = String(v).trim();
    return s ? s : null;
  };

  const entryCashbox = clean(entry.cashboxId) ?? clean(entry.meta?.cashboxId);
  const entryBank =
    clean(entry.bankAccountId) ?? clean(entry.walletId) ?? clean(entry.meta?.bankAccountId);

  if (entryCashbox || entryBank) {
    return { cashboxId: entryCashbox, bankAccountId: entryBank };
  }
  if (entry.referenceType === "treasury_transfer") {
    return { cashboxId: null, bankAccountId: null };
  }
  if (header) {
    return {
      cashboxId: clean(header.cashbox_id),
      bankAccountId: clean(header.bank_account_id),
    };
  }
  return { cashboxId: null, bankAccountId: null };
}

/**
 * يختار الوعاء فقط إن كان التحديد غير قابل للالتباس:
 *  1. وجود وعاء نشط معيَّن صراحةً كـ `is_default`.
 *  2. أو وجود وعاء نشط وحيد فقط من هذا النوع.
 *  لا يسند أبدًا إلى `list[0]` عشوائيًا عند تعدد الأوعية دون افتراضي!
 */
export function pickUnambiguousVessel<
  T extends { id: string; is_default?: boolean; is_active?: boolean },
>(list: readonly T[]): T | undefined {
  const active = list.filter((v) => v.is_active !== false);
  const explicitDefault = active.find((v) => v.is_default === true);
  if (explicitDefault) return explicitDefault;
  if (active.length === 1) return active[0];
  return undefined;
}

/**
 * يحل المبلغ بالعملة الأصلية للسطر دون افتراض خاطئ بأن المبلغ الأساسي هو الأصلي.
 */
export function resolveOriginalAmountForEntry(params: {
  baseAmount: number;
  originalAmount?: number | string | null;
  exchangeRate?: number | string | null;
  currencyCode?: string | null;
  baseCurrencyCode?: string | null;
}): number | null {
  const orig = params.originalAmount != null ? Number(params.originalAmount) : NaN;
  if (Number.isFinite(orig) && Math.abs(orig) > 0) return orig;
  const currency = normCurrency(params.currencyCode);
  const baseCcy = normCurrency(params.baseCurrencyCode);
  const rate = Number(params.exchangeRate ?? 0);
  if (currency && (!baseCcy || currency !== baseCcy) && Number.isFinite(rate) && rate > 0) {
    return round2(params.baseAmount / rate);
  }
  if (currency && baseCcy && currency === baseCcy) {
    return round2(params.baseAmount);
  }
  return null;
}

/**
 * يحدد قيمة الدفع المجزأ لحماية الفاتورة من خلط الأقساط النقدية بالجزء الآجل.
 * يرجع فقط الحصص النقدية الفعلية (يستبعد credit و customer_credit).
 */
export function filterRealTenderSplits<
  T extends { method?: string | null; amount?: number | string | null },
>(splits: readonly T[]): T[] {
  return splits.filter((s) => {
    const method = String(s.method ?? "")
      .trim()
      .toLowerCase();
    if (method === "credit" || method === "customer_credit" || method === "split") return false;
    return Number(s.amount ?? 0) > 0;
  });
}
