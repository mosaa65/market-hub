import { KNOWN_CURRENCIES, knownCurrency } from "@/lib/currency/currency-catalog";
/**
 * Tafqeet Utility: Convert monetary numbers to Arabic words
 * (مثال: 700.00 -> فقط سبعمائة دولار أمريكي لا غير)
 */

const ones = [
  "",
  "واحد",
  "اثنان",
  "ثلاثة",
  "أربعة",
  "خمسة",
  "ستة",
  "سبعة",
  "ثمانية",
  "تسعة",
  "عشرة",
  "أحد عشر",
  "اثنا عشر",
  "ثلاثة عشر",
  "أربعة عشر",
  "خمسة عشر",
  "ستة عشر",
  "سبعة عشر",
  "ثمانية عشر",
  "تسعة عشر",
];

const tens = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];

const hundreds = [
  "",
  "مائة",
  "مائتان",
  "ثلاثمائة",
  "أربعمائة",
  "خمسمائة",
  "ستمائة",
  "سبعمائة",
  "ثمانمائة",
  "تسعمائة",
];

function convertGroup(n: number): string {
  if (n === 0) return "";
  const h = Math.floor(n / 100);
  const remainder = n % 100;
  let result = hundreds[h];

  if (remainder > 0) {
    if (result) result += " و";
    if (remainder < 20) {
      result += ones[remainder];
    } else {
      const t = Math.floor(remainder / 10);
      const o = remainder % 10;
      if (o > 0) {
        result += `${ones[o]} و${tens[t]}`;
      } else {
        result += tens[t];
      }
    }
  }

  return result;
}

/** أسماء الكسور العربية لكل عملة (الافتراضي: «فلس» لغير المعروفة). */
const SUB_UNIT_AR: Record<string, string> = {
  YER: "فلس",
  SAR: "هللة",
  USD: "سنت",
  EUR: "سنت",
  GBP: "بنس",
  AED: "فلس",
  KWD: "فلس",
  BHD: "فلس",
  QAR: "درهم",
  OMR: "بيسة",
  EGP: "قرش",
  JOD: "قرش",
  IQD: "فلس",
  TRY: "قرش",
};

/** يحدد عملة التفقيط من رمز ISO أو رمز عرض أو اسم عربي. */
function resolveTafqeetCurrency(currency: string): { name: string; sub: string; decimals: number } {
  const raw = (currency || "").trim();
  const upper = raw.toUpperCase();
  const byCode = /^[A-Z]{3}$/.test(upper) ? knownCurrency(upper) : undefined;
  const bySymbol = byCode ? undefined : KNOWN_CURRENCIES.find((c) => c.symbol === raw);
  const byName =
    byCode || bySymbol ? undefined : KNOWN_CURRENCIES.find((c) => raw.includes(c.name_ar));
  const known = byCode || bySymbol || byName;
  if (known) {
    return {
      name: known.name_ar,
      sub: SUB_UNIT_AR[known.code] ?? "فلس",
      decimals: Math.max(0, Math.min(3, known.decimal_places)),
    };
  }
  if (upper.includes("دولار") || raw === "$")
    return { name: "دولار أمريكي", sub: "سنت", decimals: 2 };
  if (raw.includes("سعودي")) return { name: "ريال سعودي", sub: "هللة", decimals: 2 };
  if (raw.includes("يمني") || raw.includes("﷼"))
    return { name: "ريال يمني", sub: "فلس", decimals: 2 };
  if (raw) return { name: raw, sub: "", decimals: 2 };
  return { name: "ريال", sub: "فلس", decimals: 2 };
}

export function numberToArabicWords(amount: number, currency = "", includeCurrency = true): string {
  if (isNaN(amount) || amount === 0) return "فقط صفر لا غير";

  const isNegative = amount < 0;
  const absAmount = Math.abs(amount);
  const resolved = resolveTafqeetCurrency(currency);
  const scale = 10 ** resolved.decimals;

  let integerPart = Math.floor(absAmount);
  let decimalPart = resolved.decimals > 0 ? Math.round((absAmount - integerPart) * scale) : 0;
  if (decimalPart >= scale) {
    integerPart += 1;
    decimalPart = 0;
  }

  const billions = Math.floor(integerPart / 1_000_000_000);
  const millions = Math.floor((integerPart % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((integerPart % 1_000_000) / 1000);
  const onesGroup = integerPart % 1000;

  const parts: string[] = [];

  if (billions > 0) {
    if (billions === 1) parts.push("مليار");
    else if (billions === 2) parts.push("ملياران");
    else if (billions >= 3 && billions <= 10) parts.push(`${convertGroup(billions)} مليارات`);
    else parts.push(`${convertGroup(billions)} مليار`);
  }

  if (millions > 0) {
    if (millions === 1) parts.push("مليون");
    else if (millions === 2) parts.push("مليونان");
    else if (millions >= 3 && millions <= 10) parts.push(`${convertGroup(millions)} ملايين`);
    else parts.push(`${convertGroup(millions)} مليون`);
  }

  if (thousands > 0) {
    if (thousands === 1) parts.push("ألف");
    else if (thousands === 2) parts.push("ألفان");
    else if (thousands >= 3 && thousands <= 10) parts.push(`${convertGroup(thousands)} آلاف`);
    else parts.push(`${convertGroup(thousands)} ألف`);
  }

  if (onesGroup > 0) {
    parts.push(convertGroup(onesGroup));
  }

  let text = parts.join(" و");

  const mainCurrencyName = resolved.name;
  const subCurrencyName = resolved.sub || resolved.name;

  if (text && includeCurrency) {
    text = `${text} ${mainCurrencyName}`;
  }

  if (decimalPart > 0) {
    const decimalText = convertGroup(decimalPart);
    if (text) {
      text += includeCurrency ? ` و${decimalText} ${subCurrencyName}` : ` و${decimalText}`;
    } else {
      text = includeCurrency ? `${decimalText} ${subCurrencyName}` : decimalText;
    }
  }

  if (isNegative) {
    text = `سالب ${text}`;
  }

  return `فقط ${text} لا غير`;
}
