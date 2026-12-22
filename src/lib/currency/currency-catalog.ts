/**
 * كتالوج العملات المعروفة — بيانات عرض فقط (العلم، الاسم، الرمز، الكسور).
 *
 * لا يُستخدم كمصدر للحقيقة: العملات الفعلية تأتي من الخادم. يُستخدم لإظهار
 * علم الدولة بجانب كل عملة، ولتعبئة نموذج «إضافة عملة» بضغطة واحدة.
 */

export interface KnownCurrency {
  code: string;
  /** رمز الدولة ISO-3166 alpha-2 لعرض العلم (EU لليورو). */
  country: string;
  name_ar: string;
  name_en: string;
  symbol: string;
  decimal_places: number;
  region: "gulf" | "arab" | "world";
}

export const KNOWN_CURRENCIES: KnownCurrency[] = [
  {
    code: "YER",
    country: "YE",
    name_ar: "ريال يمني",
    name_en: "Yemeni Rial",
    symbol: "ر.ي",
    decimal_places: 2,
    region: "arab",
  },
  {
    code: "SAR",
    country: "SA",
    name_ar: "ريال سعودي",
    name_en: "Saudi Riyal",
    symbol: "ر.س",
    decimal_places: 2,
    region: "gulf",
  },
  {
    code: "USD",
    country: "US",
    name_ar: "دولار أمريكي",
    name_en: "US Dollar",
    symbol: "$",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "EUR",
    country: "EU",
    name_ar: "يورو",
    name_en: "Euro",
    symbol: "€",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "AED",
    country: "AE",
    name_ar: "درهم إماراتي",
    name_en: "UAE Dirham",
    symbol: "د.إ",
    decimal_places: 2,
    region: "gulf",
  },
  {
    code: "KWD",
    country: "KW",
    name_ar: "دينار كويتي",
    name_en: "Kuwaiti Dinar",
    symbol: "د.ك",
    decimal_places: 3,
    region: "gulf",
  },
  {
    code: "QAR",
    country: "QA",
    name_ar: "ريال قطري",
    name_en: "Qatari Riyal",
    symbol: "ر.ق",
    decimal_places: 2,
    region: "gulf",
  },
  {
    code: "OMR",
    country: "OM",
    name_ar: "ريال عماني",
    name_en: "Omani Rial",
    symbol: "ر.ع",
    decimal_places: 3,
    region: "gulf",
  },
  {
    code: "BHD",
    country: "BH",
    name_ar: "دينار بحريني",
    name_en: "Bahraini Dinar",
    symbol: "د.ب",
    decimal_places: 3,
    region: "gulf",
  },
  {
    code: "EGP",
    country: "EG",
    name_ar: "جنيه مصري",
    name_en: "Egyptian Pound",
    symbol: "ج.م",
    decimal_places: 2,
    region: "arab",
  },
  {
    code: "JOD",
    country: "JO",
    name_ar: "دينار أردني",
    name_en: "Jordanian Dinar",
    symbol: "د.أ",
    decimal_places: 3,
    region: "arab",
  },
  {
    code: "IQD",
    country: "IQ",
    name_ar: "دينار عراقي",
    name_en: "Iraqi Dinar",
    symbol: "د.ع",
    decimal_places: 3,
    region: "arab",
  },
  {
    code: "SYP",
    country: "SY",
    name_ar: "ليرة سورية",
    name_en: "Syrian Pound",
    symbol: "ل.س",
    decimal_places: 2,
    region: "arab",
  },
  {
    code: "LBP",
    country: "LB",
    name_ar: "ليرة لبنانية",
    name_en: "Lebanese Pound",
    symbol: "ل.ل",
    decimal_places: 2,
    region: "arab",
  },
  {
    code: "SDG",
    country: "SD",
    name_ar: "جنيه سوداني",
    name_en: "Sudanese Pound",
    symbol: "ج.س",
    decimal_places: 2,
    region: "arab",
  },
  {
    code: "LYD",
    country: "LY",
    name_ar: "دينار ليبي",
    name_en: "Libyan Dinar",
    symbol: "د.ل",
    decimal_places: 3,
    region: "arab",
  },
  {
    code: "TND",
    country: "TN",
    name_ar: "دينار تونسي",
    name_en: "Tunisian Dinar",
    symbol: "د.ت",
    decimal_places: 3,
    region: "arab",
  },
  {
    code: "DZD",
    country: "DZ",
    name_ar: "دينار جزائري",
    name_en: "Algerian Dinar",
    symbol: "د.ج",
    decimal_places: 2,
    region: "arab",
  },
  {
    code: "MAD",
    country: "MA",
    name_ar: "درهم مغربي",
    name_en: "Moroccan Dirham",
    symbol: "د.م",
    decimal_places: 2,
    region: "arab",
  },
  {
    code: "SOS",
    country: "SO",
    name_ar: "شلن صومالي",
    name_en: "Somali Shilling",
    symbol: "Sh",
    decimal_places: 2,
    region: "arab",
  },
  {
    code: "DJF",
    country: "DJ",
    name_ar: "فرنك جيبوتي",
    name_en: "Djiboutian Franc",
    symbol: "Fdj",
    decimal_places: 0,
    region: "arab",
  },
  {
    code: "GBP",
    country: "GB",
    name_ar: "جنيه إسترليني",
    name_en: "British Pound",
    symbol: "£",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "TRY",
    country: "TR",
    name_ar: "ليرة تركية",
    name_en: "Turkish Lira",
    symbol: "₺",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "CNY",
    country: "CN",
    name_ar: "يوان صيني",
    name_en: "Chinese Yuan",
    symbol: "¥",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "JPY",
    country: "JP",
    name_ar: "ين ياباني",
    name_en: "Japanese Yen",
    symbol: "¥",
    decimal_places: 0,
    region: "world",
  },
  {
    code: "INR",
    country: "IN",
    name_ar: "روبية هندية",
    name_en: "Indian Rupee",
    symbol: "₹",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "PKR",
    country: "PK",
    name_ar: "روبية باكستانية",
    name_en: "Pakistani Rupee",
    symbol: "₨",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "ETB",
    country: "ET",
    name_ar: "بر إثيوبي",
    name_en: "Ethiopian Birr",
    symbol: "Br",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "KES",
    country: "KE",
    name_ar: "شلن كيني",
    name_en: "Kenyan Shilling",
    symbol: "KSh",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "CHF",
    country: "CH",
    name_ar: "فرنك سويسري",
    name_en: "Swiss Franc",
    symbol: "CHF",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "CAD",
    country: "CA",
    name_ar: "دولار كندي",
    name_en: "Canadian Dollar",
    symbol: "C$",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "AUD",
    country: "AU",
    name_ar: "دولار أسترالي",
    name_en: "Australian Dollar",
    symbol: "A$",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "RUB",
    country: "RU",
    name_ar: "روبل روسي",
    name_en: "Russian Ruble",
    symbol: "₽",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "MYR",
    country: "MY",
    name_ar: "رينغيت ماليزي",
    name_en: "Malaysian Ringgit",
    symbol: "RM",
    decimal_places: 2,
    region: "world",
  },
  {
    code: "IDR",
    country: "ID",
    name_ar: "روبية إندونيسية",
    name_en: "Indonesian Rupiah",
    symbol: "Rp",
    decimal_places: 2,
    region: "world",
  },
];

const BY_CODE = new Map(KNOWN_CURRENCIES.map((c) => [c.code, c]));

export function knownCurrency(code: string | null | undefined): KnownCurrency | undefined {
  return code ? BY_CODE.get(code.trim().toUpperCase()) : undefined;
}

/** رمز الدولة للعلم: من الكتالوج، وإلا أول حرفين من رمز ISO 4217 (غالبًا يطابق الدولة). */
export function currencyCountry(code: string | null | undefined): string | null {
  if (!code) return null;
  const known = knownCurrency(code);
  if (known) return known.country;
  const upper = code.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(upper) ? upper.slice(0, 2) : null;
}
