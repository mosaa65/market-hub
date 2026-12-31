/**
 * سطور الأرصدة الافتتاحية للخزينة متعددة العملات — بند E7 (يعتمد على M4).
 *
 * الصندوق النقدي متعدد العملات: قد يبدأ بـ 2,000$ و5,000,000 ريال معاً، فيُمثَّل
 * كل رصيد عملة بسطر مستقل على الوعاء نفسه يحمل عملته وسعره ومبلغه الأصلي.
 * الحساب البنكي/المحفظة بعملة ثابتة واحدة.
 *
 * عقد الخادم (M4): لسطور CASH/BANK ذات الوعاء
 *   • currency_code إلزامي، وexchange_rate إلى الأساسية، وoriginal_amount بعملة السطر.
 *   • amount هو المعادل بالأساسية (= original_amount × exchange_rate).
 *   • حقول العملة مرفوضة على أي سطر آخر.
 *   • لا يتكرر (الوعاء، العملة) داخل المستند نفسه.
 * هذه الدوال نقية لتُختبر دون واجهة.
 */
import { resolveTenderCurrency } from "@/lib/payments/tender-currency";
import {
  normalizeCurrencyCode,
  vesselCurrencyOf,
  type VesselLike,
} from "@/lib/payments/vessel-currency";
import type { OpeningLineDraft } from "./index";

type TreasuryFields = Pick<
  OpeningLineDraft,
  | "section"
  | "amount"
  | "cashbox_id"
  | "bank_account_id"
  | "currency_code"
  | "exchange_rate"
  | "original_amount"
>;

const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

/** سطر صندوق/بنك مرتبط بوعاء فعلي — وحده يحمل عملة (حساب أستاذ مباشر لا يحملها). */
export function isTreasuryVesselLine(
  line: Pick<TreasuryFields, "section" | "cashbox_id" | "bank_account_id">,
): boolean {
  return (
    (line.section === "CASH" || line.section === "BANK") &&
    Boolean(line.cashbox_id || line.bank_account_id)
  );
}

/** مفتاح الوعاء لتجميع سطور العملات وكشف التكرار. */
export function treasuryVesselKey(
  line: Pick<TreasuryFields, "cashbox_id" | "bank_account_id">,
): string | null {
  if (line.cashbox_id) return `cashbox:${line.cashbox_id}`;
  if (line.bank_account_id) return `bank:${line.bank_account_id}`;
  return null;
}

/** المبلغ الأصلي بعملة السطر (للسطور القديمة: المبلغ نفسه). */
export function treasuryOriginalAmount(
  line: Pick<TreasuryFields, "amount" | "original_amount">,
): number {
  if (line.original_amount != null && Number.isFinite(Number(line.original_amount))) {
    return Math.max(0, Number(line.original_amount));
  }
  return Math.max(0, Number(line.amount) || 0);
}

/**
 * يعيد حساب المعادل بالأساسية بعد تعديل المبلغ الأصلي أو العملة أو السعر.
 * عملة أجنبية بلا سعر تُبقي amount = 0 حتى يُدخل السعر — لا يُفترض سعر 1.
 */
export function recomputeTreasuryLine<T extends TreasuryFields>(
  line: T,
  baseCurrency: string | null | undefined,
): T {
  if (!isTreasuryVesselLine(line)) return line;
  const currency = normalizeCurrencyCode(line.currency_code);
  const base = normalizeCurrencyCode(baseCurrency);
  const original = round2(treasuryOriginalAmount(line));
  if (!currency) return { ...line, original_amount: original };
  if (base && currency === base) {
    return {
      ...line,
      currency_code: currency,
      exchange_rate: 1,
      original_amount: original,
      amount: original,
    };
  }
  const resolved = resolveTenderCurrency(
    { amount: original, currencyCode: currency, exchangeRate: line.exchange_rate },
    base,
  );
  return {
    ...line,
    currency_code: currency,
    original_amount: original,
    amount: resolved.ok ? resolved.baseAmount : 0,
  };
}

/**
 * السطر عند تحميل مستند قديم (قبل M4): سطر وعاء بلا عملة كان بالأساسية بحكم
 * تصميم النظام وقتها، فنعرضه بالأساسية وسعر 1 صراحةً ليراه المستخدم ويعدله.
 */
export function hydrateTreasuryLine<T extends TreasuryFields>(
  line: T,
  baseCurrency: string | null | undefined,
): T {
  if (!isTreasuryVesselLine(line)) return line;
  if (normalizeCurrencyCode(line.currency_code)) return recomputeTreasuryLine(line, baseCurrency);
  const base = normalizeCurrencyCode(baseCurrency);
  if (!base) return line;
  return recomputeTreasuryLine(
    { ...line, currency_code: base, exchange_rate: 1, original_amount: Number(line.amount) || 0 },
    base,
  );
}

/** العملة المقترحة لسطر وعاء جديد: عملة البنك الثابتة، وإلا الأساسية للصندوق. */
export function defaultTreasuryCurrency(
  bank: VesselLike | null | undefined,
  baseCurrency: string | null | undefined,
): string | null {
  return vesselCurrencyOf(bank) ?? normalizeCurrencyCode(baseCurrency);
}

/** أول عملة نشطة لم تُستخدم بعد على هذا الصندوق (الأساسية أولاً). */
export function nextUnusedTreasuryCurrency(
  lines: ReadonlyArray<TreasuryFields>,
  vesselKey: string,
  candidates: ReadonlyArray<string>,
  baseCurrency: string | null | undefined,
): string | null {
  const used = new Set(
    lines
      .filter((l) => treasuryVesselKey(l) === vesselKey)
      .map((l) => normalizeCurrencyCode(l.currency_code))
      .filter(Boolean) as string[],
  );
  const base = normalizeCurrencyCode(baseCurrency);
  const ordered = [
    ...(base ? [base] : []),
    ...candidates
      .map((c) => normalizeCurrencyCode(c))
      .filter((c): c is string => Boolean(c) && c !== base),
  ];
  return ordered.find((c) => !used.has(c)) ?? null;
}

/** يزيل حقول العملة عن أي سطر ليس وعاء خزينة — الخادم يرفضها هناك. */
export function stripNonTreasuryCurrency<T extends TreasuryFields>(line: T): T {
  if (isTreasuryVesselLine(line)) return line;
  if (line.currency_code == null && line.exchange_rate == null && line.original_amount == null)
    return line;
  return { ...line, currency_code: null, exchange_rate: null, original_amount: null };
}

export interface TreasuryLineIssue {
  index: number;
  message: string;
}

/**
 * أول خطأ يمنع حفظ سطور الخزينة، بنفس قواعد الخادم (M4) وفهرس السطر للتركيز عليه.
 */
export function treasuryLinesIssue(
  lines: ReadonlyArray<TreasuryFields & { description?: string | null }>,
  options: {
    baseCurrency: string | null | undefined;
    bankById?: ReadonlyMap<string, VesselLike>;
    lang?: "ar" | "en";
  },
): TreasuryLineIssue | null {
  const lang = options.lang ?? "ar";
  const seen = new Map<string, number>();
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!isTreasuryVesselLine(line)) continue;
    const label = line.description?.trim() || (lang === "ar" ? "الصندوق" : "Cashbox");
    const original = treasuryOriginalAmount(line);
    const resolved = resolveTenderCurrency(
      { amount: original, currencyCode: line.currency_code, exchangeRate: line.exchange_rate },
      options.baseCurrency,
    );
    if (!resolved.ok) {
      if (resolved.issue === "missing_currency") {
        return {
          index,
          message:
            lang === "ar"
              ? `اختر عملة رصيد «${label}» — لا تُفترض العملة الأساسية تلقائياً.`
              : `Choose the currency of "${label}" — the base currency is never assumed.`,
        };
      }
      return {
        index,
        message:
          lang === "ar"
            ? `أدخل سعر صرف ${resolved.currencyCode} لرصيد «${label}».`
            : `Enter the ${resolved.currencyCode} exchange rate for "${label}".`,
      };
    }
    if (line.bank_account_id) {
      const bankCurrency = vesselCurrencyOf(options.bankById?.get(line.bank_account_id));
      if (bankCurrency && bankCurrency !== resolved.currencyCode) {
        return {
          index,
          message:
            lang === "ar"
              ? `عملة رصيد البنك «${label}» يجب أن تطابق عملة الحساب الثابتة ${bankCurrency}.`
              : `The currency of bank balance "${label}" must match the account's fixed currency ${bankCurrency}.`,
        };
      }
    }
    const key = `${treasuryVesselKey(line)}|${resolved.currencyCode}`;
    if (seen.has(key)) {
      return {
        index,
        message:
          lang === "ar"
            ? `رصيد ${resolved.currencyCode} لـ «${label}» مكرر — اجمعه في سطر واحد.`
            : `The ${resolved.currencyCode} balance of "${label}" is duplicated — merge it into one line.`,
      };
    }
    seen.set(key, index);
  }
  return null;
}
