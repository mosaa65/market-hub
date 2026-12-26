/**
 * أدوات المال المشتركة (Y5 + Y6 — خطة معالجة الخزينة والعملات).
 *
 * - التقريب حسب منازل العملة (currencies.decimal_places) بدل round2 الثابت.
 * - قراءة العملة الأساسية للمنشأة بلا افتراض صامت لـ YER.
 *
 * ملاحظة دقة التخزين: أعمدة المبالغ في القاعدة (journal_lines.debit/credit،
 * original_debit/credit، المدفوعات...) من النوع numeric(18,2)، لذا لا نقرّب
 * إلى أكثر من منزلتين حتى لا تُقصّ القيم بصمت عند الحفظ فينكسر توازن القيد.
 * عملة بثلاث منازل (KWD/BHD/OMR) تحتاج توسيع الأعمدة أولاً (طلب عقد لموسى).
 */
import { BusinessRuleError } from "../../core/errors/domain-error";

/** أقصى منازل عشرية تحفظها أعمدة المبالغ الحالية numeric(18,2). */
export const MONEY_STORAGE_SCALE = 2;

/** المنازل الافتراضية حين لا يتوفر صف في كتالوج العملات (ISO 4217). */
const ISO_DEFAULT_DECIMALS: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  KWD: 3,
  BHD: 3,
  OMR: 3,
  JOD: 3,
  TND: 3,
  LYD: 3,
  IQD: 3,
};

export function isoDefaultDecimals(currencyCode: string | null | undefined): number {
  const code = (currencyCode ?? "").trim().toUpperCase();
  return ISO_DEFAULT_DECIMALS[code] ?? 2;
}

/** منازل التقريب الفعلية = min(منازل العملة، دقة التخزين)، ومحصورة في [0..6]. */
export function effectiveDecimals(decimals: number | null | undefined): number {
  const d = Number.isFinite(Number(decimals)) ? Math.trunc(Number(decimals)) : 2;
  return Math.max(0, Math.min(MONEY_STORAGE_SCALE, Math.min(6, d)));
}

/**
 * تقريب نصف-بعيد-عن-الصفر بعدد منازل محدد مع تصحيح أخطاء الفاصلة العائمة
 * (1.005 → 1.01 لا 1.00). القيم السالبة متناظرة مع الموجبة.
 */
export function roundMoney(amount: number, decimals: number = MONEY_STORAGE_SCALE): number {
  const value = Number(amount);
  if (!Number.isFinite(value)) return 0;
  const d = effectiveDecimals(decimals);
  const factor = 10 ** d;
  const sign = value < 0 ? -1 : 1;
  const scaled = Math.round(Math.abs(value) * factor + Number.EPSILON * factor * 10);
  const out = (sign * scaled) / factor;
  return Object.is(out, -0) ? 0 : out;
}

/** فرق مسموح لمقارنة مبلغين بعملة لها `decimals` منازل (نصف وحدة أصغر + هامش). */
export function moneyTolerance(decimals: number = MONEY_STORAGE_SCALE): number {
  return 10 ** -effectiveDecimals(decimals);
}

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * يحلّ منازل العملات من كتالوج `currencies` مع ذاكرة لكل معاملة/خدمة.
 * عند غياب الصف أو الجدول (اختبارات وهمية) يرجع إلى منازل ISO الافتراضية.
 */
export class CurrencyPrecision {
  private readonly cache = new Map<string, number>();

  constructor(private readonly tx: Queryable) {}

  async decimals(currencyCode: string | null | undefined): Promise<number> {
    const code = (currencyCode ?? "").trim().toUpperCase();
    if (!code) return MONEY_STORAGE_SCALE;
    const hit = this.cache.get(code);
    if (hit !== undefined) return hit;
    let dec = isoDefaultDecimals(code);
    try {
      const { rows } = await this.tx.query(
        "SELECT decimal_places FROM public.currencies WHERE code = $1",
        [code],
      );
      const raw = rows?.[0]?.decimal_places;
      if (raw !== undefined && raw !== null && Number.isFinite(Number(raw))) dec = Number(raw);
    } catch {
      /* كتالوج غير متاح — منازل ISO */
    }
    const eff = effectiveDecimals(dec);
    this.cache.set(code, eff);
    return eff;
  }

  async round(amount: number, currencyCode: string | null | undefined): Promise<number> {
    return roundMoney(amount, await this.decimals(currencyCode));
  }
}

/**
 * Y5: العملة الأساسية من company_settings.currency — بلا افتراض YER صامت.
 * إعداد مفقود أو تالف يُرفض برسالة واضحة بدل ترحيل قيود بعملة خاطئة.
 */
export async function readBaseCurrency(tx: Queryable): Promise<string> {
  const { rows } = await tx.query("SELECT currency FROM public.company_settings WHERE id = 1");
  const raw = String(rows?.[0]?.currency ?? "")
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(raw)) {
    throw new BusinessRuleError(
      "العملة الأساسية للمنشأة غير مضبوطة في إعدادات الشركة — اضبطها قبل تسجيل أي حركة مالية",
    );
  }
  return raw;
}

/** يطبّع رمز عملة ISO أو يرجع null إن كان فارغاً/غير صالح. */
export function normalizeCurrencyCode(code: string | null | undefined): string | null {
  const c = (code ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : null;
}

/**
 * Y8: كل حركة نقدية تحمل عملتها صراحةً — الصندوق متعدد العملات، فلا افتراض أساسية بصمت.
 */
export function requireExplicitCurrency(code: string | null | undefined, context: string): string {
  const c = normalizeCurrencyCode(code);
  if (!c) {
    throw new BusinessRuleError(
      `${context}: يجب تحديد عملة الحركة صراحةً (ISO 4217) — لا تُفترض العملة الأساسية بصمت`,
    );
  }
  return c;
}
