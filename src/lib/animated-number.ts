/**
 * أدوات تحريك الأرقام داخل النصوص المنسّقة مسبقًا.
 *
 * كثير من بطاقات النظام تستقبل قيمة جاهزة كنص («12,500.50»، «٣٤ فاتورة»،
 * «75%»، «-1,200 ر.ي»). لتطبيق حركة العدّاد (count-up) عليها جميعًا بلا تعديل
 * كل شاشة، نفكّك النص إلى: بادئة + رقم واحد + لاحقة، مع حفظ نمط الأرقام
 * (عربية/لاتينية) وفاصل الآلاف وعدد المنازل العشرية، ثم نعيد بناءه أثناء الحركة.
 *
 * لا يُحرَّك النص إذا لم يكن فيه رقم واحد واضح (تواريخ، أوقات، «3 / 5»، أرقام
 * مستندات مثل INV-0012 أو أرقام بأصفار بادئة)، فيُعرض كما هو.
 */

export interface NumericTextParts {
  prefix: string;
  suffix: string;
  value: number;
  decimals: number;
  /** فاصل الآلاف المستخدم في النص الأصلي، أو null إذا لم يكن مُجمّعًا. */
  grouping: string | null;
  decimalSeparator: string;
  digits: "latin" | "arabic" | "persian";
  /** رمز السالب كما ورد في النص («-» أو «−»). */
  minus: string;
}

const ARABIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";
const D = "0-9٠-٩۰-۹";
const TOKEN = new RegExp(`[-−]?[${D}]+(?:[,٬][${D}]{3})*(?:[.٫][${D}]+)?`, "g");
const LETTER = /\p{L}/u;

function toLatin(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (c) => {
    const a = ARABIC.indexOf(c);
    return String(a >= 0 ? a : PERSIAN.indexOf(c));
  });
}

export function parseNumericText(
  input: string | number | null | undefined,
): NumericTextParts | null {
  if (input == null) return null;
  const text = String(input);
  if (!text.trim()) return null;
  const matches = text.match(TOKEN);
  if (!matches || matches.length !== 1) return null;
  const token = matches[0];
  const index = text.indexOf(token);
  const before = text[index - 1];
  const after = text[index + token.length];
  // رقم ملتصق بحرف (INV12، v2، 3x) ليس مبلغًا.
  if ((before && LETTER.test(before)) || (after && LETTER.test(after))) return null;

  let minus = "";
  let body = token;
  if (body[0] === "-" || body[0] === "−") {
    minus = body[0];
    body = body.slice(1);
  }
  const decimalMatch = body.match(/[.٫]/);
  const decimalSeparator = decimalMatch ? decimalMatch[0] : ".";
  const [intRaw, fracRaw = ""] = decimalMatch ? body.split(decimalSeparator) : [body];
  const groupMatch = intRaw.match(/[,٬]/);
  const intDigits = intRaw.replace(/[,٬]/g, "");
  // أصفار بادئة (0012) تعني رقم مستند لا قيمة.
  if (intDigits.length > 1 && toLatin(intDigits[0]) === "0" && !groupMatch) return null;

  const latin = `${minus ? "-" : ""}${toLatin(intDigits)}${fracRaw ? `.${toLatin(fracRaw)}` : ""}`;
  const value = Number(latin);
  if (!Number.isFinite(value)) return null;

  const digits = /[٠-٩]/.test(token) ? "arabic" : /[۰-۹]/.test(token) ? "persian" : "latin";
  return {
    prefix: text.slice(0, index),
    suffix: text.slice(index + token.length),
    value,
    decimals: fracRaw.length,
    grouping: groupMatch ? groupMatch[0] : null,
    decimalSeparator,
    digits,
    minus: minus || "-",
  };
}

export function formatNumericParts(parts: NumericTextParts, value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const fixed = Math.abs(safe).toFixed(parts.decimals);
  const negative = safe < 0 && Number(fixed) !== 0;
  const [intPart, fracPart] = fixed.split(".");
  const grouped = parts.grouping
    ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, parts.grouping)
    : intPart;
  let out = `${negative ? parts.minus : ""}${grouped}${fracPart ? parts.decimalSeparator + fracPart : ""}`;
  if (parts.digits !== "latin") {
    const map = parts.digits === "arabic" ? ARABIC : PERSIAN;
    out = out.replace(/[0-9]/g, (c) => map[Number(c)]);
  }
  return `${parts.prefix}${out}${parts.suffix}`;
}
