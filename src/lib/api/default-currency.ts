/**
 * العملة الافتراضية لحركات النقد المرسلة للخادم.
 *
 * منذ تحديث الخزينة (Y5/Y8) صار الخادم يرفض أي حركة نقدية (سند قبض/صرف،
 * استرداد، دفعة مقدمة، سداد مصروف، قسط دفع في فاتورة) بلا عملة صريحة، ولا
 * يفترض العملة الأساسية بصمت. أما الواجهات فتعرض العملة الأساسية (الريال اليمني
 * افتراضيًا) عندما لا يختار المستخدم عملة، وترسل الحقل فارغًا.
 *
 * هذه الدوال تُكمل الفجوة في مكان واحد قبل الإرسال: الحقل الفارغ يصبح العملة
 * الأساسية للمنشأة صراحةً بسعر صرف 1 — وهو بالضبط ما تعرضه الشاشة للمستخدم.
 * العملة التي يختارها المستخدم لا تُلمس أبدًا.
 */

/** العملة الأساسية الاحتياطية إن تعذر جلبها من الخادم (الريال اليمني). */
export const FALLBACK_BASE_CURRENCY = "YER";

type AnyRecord = Record<string, any>;

export function normalizeCurrencyCode(code: unknown): string | null {
  if (typeof code !== "string") return null;
  const c = code.trim().toUpperCase();
  return c.length > 0 ? c : null;
}

/**
 * يملأ حقل العملة الفارغ في كائن واحد بالعملة الأساسية.
 * - العملة المختارة صراحةً تُترك كما هي.
 * - عند الملء بالأساسية: سعر الصرف = 1 (الأساسية مقابل نفسها).
 */
export function fillCurrencyField<T extends AnyRecord>(
  obj: T,
  baseCurrency: string,
  codeKey = "currencyCode",
  rateKey: string | null = "exchangeRate",
): T {
  if (!obj || typeof obj !== "object") return obj;
  if (normalizeCurrencyCode(obj[codeKey])) return obj;
  const next: AnyRecord = { ...obj, [codeKey]: baseCurrency };
  if (rateKey) next[rateKey] = 1;
  return next as T;
}

/**
 * يملأ عملة كل قسط/سطر دفع فارغ العملة بالعملة الأساسية.
 * مبلغ القسط بلا عملة كان يعني دائمًا مبلغًا بالأساسية، فيصبح المبلغ الأصلي
 * مساويًا للمبلغ وسعره 1.
 */
export function fillTenderCurrencies<T extends AnyRecord>(
  tenders: ReadonlyArray<T> | null | undefined,
  baseCurrency: string,
): T[] | null | undefined {
  if (!Array.isArray(tenders)) return tenders as null | undefined;
  return tenders.map((t) => {
    if (!t || typeof t !== "object" || normalizeCurrencyCode(t.currencyCode)) return t;
    const next: AnyRecord = { ...t, currencyCode: baseCurrency, exchangeRate: 1 };
    if (typeof t.amount === "number" && "originalAmount" in t) next.originalAmount = t.amount;
    return next as T;
  });
}

/**
 * فاتورة بيع/شراء: عملة كل قسط في الدفع المجزأ، و(اختياريًا) عملة الدفع المباشر.
 * `fillDirect` لفاتورة المبيعات فقط: الخادم يرفض الدفع المباشر لصندوق/بنك بلا
 * `paymentCurrencyCode`، والمبلغ المدفوع `paid` يُرسل أصلًا بالعملة الأساسية.
 * فاتورة الشراء لا تحتاجه لأن الخادم يفترض عملة الفاتورة نفسها للدفع المباشر.
 */
export function fillInvoicePaymentCurrencies<T extends AnyRecord>(
  dto: T,
  baseCurrency: string,
  options: { fillDirect?: boolean } = {},
): T {
  let next: AnyRecord = dto;
  if (
    options.fillDirect &&
    Number(dto.paid ?? 0) > 0 &&
    Boolean(dto.cashboxId || dto.bankAccountId) &&
    dto.paymentMethod !== "split" &&
    !normalizeCurrencyCode(dto.paymentCurrencyCode)
  ) {
    next = { ...next, paymentCurrencyCode: baseCurrency, paymentExchangeRate: 1 };
  }
  if (Array.isArray(dto.paymentSplits)) {
    next = { ...next, paymentSplits: fillTenderCurrencies(dto.paymentSplits, baseCurrency) };
  }
  return next as T;
}

/** المصروفات: السداد الفوري أو سداد لاحق يحتاج عملة صريحة. */
export function fillExpensePaymentCurrency<T extends AnyRecord>(dto: T, baseCurrency: string): T {
  return fillCurrencyField(dto, baseCurrency);
}

/** تحويل بين وعاءين: عملة المصدر والوجهة. */
export function fillTransferCurrencies<T extends AnyRecord>(dto: T, baseCurrency: string): T {
  let next = fillCurrencyField(dto, baseCurrency, "fromCurrencyCode", null);
  next = fillCurrencyField(next, baseCurrency, "toCurrencyCode", null);
  return next;
}
