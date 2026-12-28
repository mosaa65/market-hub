/**
 * قوالب رسائل واتساب الجاهزة (عربي/إنجليزي) للديون والموردين.
 *
 * ترتبط مباشرة بالنواة الموحدة للمراسلات (src/lib/communication). الرصيد
 * يُمرَّر رقمًا خامًا موقّعًا؛ لا يُعاد تحليل نص مبلغ منسّق للعرض، لأن
 * `money()` يضيف رمز العملة وعلامات اتجاه وقد يحوّل الأرقام إلى هندية،
 * فكان التحليل القديم يُنتج مبالغ خاطئة (مثل 0.13 بدل 1,250).
 */

import { buildUnifiedContext, renderMessage } from "./communication";

type Lang = "ar" | "en";

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/**
 * تحويل احتياطي لمبلغ نصي إلى رقم (للتوافق مع متصلين قدامى فقط):
 * يدعم الأرقام العربية الهندية، وفواصل الآلاف «,» و«٬»، والفاصلة العشرية «٫»،
 * ويتجاهل رمز العملة وعلامات الاتجاه دون أن يلتقط نقطة «ر.ي».
 */
export function parseAmountInput(value: number | string | null | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value == null) return 0;
  let text = String(value);
  text = text.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)));
  text = text.replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
  text = text.replace(/[\u200e\u200f\u2066-\u2069\u202a-\u202e]/g, "");
  const negative = /[-−]\s*\d|\(\s*\d/.test(text);
  const match = text
    .replace(/[,٬\s]/g, "")
    .replace(/٫/g, ".")
    .match(/\d+(?:\.\d+)?/);
  if (!match) return 0;
  const parsed = Number(match[0]);
  if (!Number.isFinite(parsed)) return 0;
  return negative ? -parsed : parsed;
}

/** تذكير بسداد رصيد مستحق على عميل. `balance` موجب = مستحق على العميل. */
export function debtReminderMessage(opts: {
  name: string;
  balance: number | string;
  lang: Lang;
  phone?: string | null;
}): string {
  const ctx = buildUnifiedContext({
    event: "debt_reminder",
    language: opts.lang,
    customer: {
      id: "",
      name: opts.name,
      phone: opts.phone ?? null,
      balance: parseAmountInput(opts.balance),
    },
  });
  return renderMessage(ctx).text;
}

/**
 * إشعار حساب مورد. `balance` موقّع: موجب = مستحق للمورد لدينا،
 * سالب = مستحق على المورد لنا. لا تمرّر القيمة المطلقة حتى لا يضيع الاتجاه.
 */
export function supplierMessage(opts: {
  name: string;
  balance: number | string;
  lang: Lang;
  phone?: string | null;
}): string {
  const ctx = buildUnifiedContext({
    event: "supplier_notice",
    language: opts.lang,
    customer: {
      id: "",
      name: opts.name,
      phone: opts.phone ?? null,
      balance: parseAmountInput(opts.balance),
    },
  });
  return renderMessage(ctx).text;
}
