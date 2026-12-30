/**
 * أرجل الدفع في نافذة «تمت العملية بنجاح» — دوال نقية بلا React.
 *
 * القاعدة المعتمدة في النظام كله:
 *   - سعر الصرف: 1 وحدة من العملة X = rate من العملة الأساسية.
 *   - مبالغ الفاتورة (الإجمالي/المدفوع/المتبقي) بعملة المستند.
 *   - مبلغ الرِّجل `amount` بعملة المستند، و`originalAmount` بعملة الدفع الفعلية.
 *   - أرصدة العملاء والموردين بالعملة الأساسية دائماً.
 *
 * كل رِجل تُطبَّع إلى: المبلغ بعملة المستند، والمبلغ بعملة الدفع، والمعادل بالأساسية
 * (المصارفة)، حتى لا تُعرض دفعة بالدولار كأنها بالريال.
 */

const EPSILON = 0.005;

export interface SuccessPaymentLegInput {
  method: string;
  methodId?: string | null;
  account?: string | null;
  reference?: string | null;
  /** المبلغ بعملة المستند. */
  amount: number;
  /** عملة الدفع الفعلية لهذه الرِّجل (فارغة = عملة المستند). */
  currencyCode?: string | null;
  /** المبلغ بعملة الدفع الفعلية. */
  originalAmount?: number | null;
  /** 1 وحدة من عملة الدفع = rate من العملة الأساسية. */
  exchangeRate?: number | null;
}

export interface SuccessPaymentLeg {
  method: string;
  methodId: string | null;
  account: string | null;
  reference: string | null;
  /** المبلغ بعملة المستند. */
  documentAmount: number;
  /** عملة الدفع الفعلية (ISO). */
  currencyCode: string;
  /** هل عملة الدفع تختلف عن عملة المستند؟ */
  isForeign: boolean;
  /** المبلغ بعملة الدفع الفعلية. */
  paidAmount: number;
  /** سعر عملة الدفع بالأساسية، أو null إن كانت هي الأساسية/غير معروف. */
  rate: number | null;
  /** المعادل بالعملة الأساسية (المصارفة)، أو null إن تعذّر حسابه. */
  baseAmount: number | null;
}

export function normCode(code: unknown, fallback: string): string {
  const raw = String(code ?? "")
    .trim()
    .toUpperCase();
  return /^[A-Z]{3}$/.test(raw) ? raw : fallback;
}

export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function positiveRate(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** تحويل مبلغ بعملة ما إلى الأساسية. null إن كان السعر مجهولاً لعملة أجنبية. */
export function toBaseAmount(
  amount: number,
  code: string,
  baseCode: string,
  rate: number | null,
): number | null {
  if (!Number.isFinite(amount)) return null;
  if (code === baseCode) return round2(amount);
  if (!rate) return null;
  return round2(amount * rate);
}

export interface NormalizeLegsInput {
  legs?: SuccessPaymentLegInput[] | null;
  documentCurrency: string;
  baseCurrency: string;
  /** 1 وحدة من عملة المستند = documentRate أساسي (1 عند الأساسية). */
  documentRate?: number | null;
}

/** يطبّع أرجل الدفع ويستبعد الأرجل الصفرية. */
export function normalizePaymentLegs(input: NormalizeLegsInput): SuccessPaymentLeg[] {
  const baseCode = normCode(input.baseCurrency, "YER");
  const docCode = normCode(input.documentCurrency, baseCode);
  const docRate = docCode === baseCode ? 1 : positiveRate(input.documentRate);
  const out: SuccessPaymentLeg[] = [];
  for (const leg of input.legs ?? []) {
    const documentAmount = Number(leg.amount);
    const original = Number(leg.originalAmount);
    if (!(Math.abs(documentAmount) > EPSILON) && !(Math.abs(original) > EPSILON)) continue;
    const code = normCode(leg.currencyCode, docCode);
    const isForeign = code !== docCode;
    let rate = code === baseCode ? null : positiveRate(leg.exchangeRate);
    if (!isForeign && code !== baseCode && !rate) rate = docRate;

    let paidAmount: number;
    if (!isForeign) {
      paidAmount = Number.isFinite(documentAmount) ? documentAmount : original;
    } else if (Number.isFinite(original) && Math.abs(original) > EPSILON) {
      paidAmount = original;
    } else {
      // استنتاج المبلغ بعملة الدفع من مبلغ المستند وسعري الصرف.
      const docBase = toBaseAmount(documentAmount, docCode, baseCode, docRate);
      if (docBase == null) paidAmount = documentAmount;
      else if (code === baseCode) paidAmount = docBase;
      else paidAmount = rate ? round2(docBase / rate) : documentAmount;
    }

    const baseFromPaid = toBaseAmount(paidAmount, code, baseCode, rate);
    const baseFromDoc = toBaseAmount(documentAmount, docCode, baseCode, docRate);
    out.push({
      method: leg.method,
      methodId: leg.methodId ?? null,
      account: leg.account?.trim() || null,
      reference: leg.reference?.trim() || null,
      documentAmount: Number.isFinite(documentAmount)
        ? documentAmount
        : baseFromPaid != null && docRate
          ? round2(baseFromPaid / docRate)
          : 0,
      currencyCode: code,
      isForeign,
      paidAmount: round2(paidAmount),
      rate,
      baseAmount: baseFromPaid ?? baseFromDoc,
    });
  }
  return out;
}

/** عملة الدفع الموحّدة للأرجل، أو null إن تعددت العملات. */
export function commonLegCurrency(legs: SuccessPaymentLeg[]): string | null {
  if (legs.length === 0) return null;
  const codes = new Set(legs.map((leg) => leg.currencyCode));
  return codes.size === 1 ? legs[0].currencyCode : null;
}

/** إجمالي المصارفة بالأساسية لكل الأرجل الأجنبية، أو null إن تعذّر أحدها. */
export function legsBaseTotal(legs: SuccessPaymentLeg[]): number | null {
  let total = 0;
  for (const leg of legs) {
    if (leg.baseAmount == null) return null;
    total += leg.baseAmount;
  }
  return round2(total);
}

/** أرجل الدفع من المستند المطبوع (نفس الدلالة: amount بعملة المستند، والأصل بعملة الرِّجل). */
export function legsFromPrintPayments(
  lines:
    | Array<{
        method: string;
        account?: string | null;
        amount: number;
        currencyCode?: string | null;
        originalAmount?: number | null;
        exchangeRate?: number | null;
        reference?: string | null;
      }>
    | null
    | undefined,
): SuccessPaymentLegInput[] | null {
  if (!lines || lines.length === 0) return null;
  return lines.map((line) => ({
    method: line.method,
    account: line.account ?? null,
    reference: line.reference ?? null,
    amount: Number(line.amount) || 0,
    currencyCode: line.currencyCode ?? null,
    originalAmount: line.originalAmount ?? null,
    exchangeRate: line.exchangeRate ?? null,
  }));
}
