/**
 * أنواع الأوعية المالية (صندوق / بنك / محفظة) كما تعرضها واجهاتها المستقلة.
 *
 * بيانات عرض محضة — لا React ولا شبكة — تشترك فيها صفحات الصناديق والبنوك
 * والمحافظ ونماذجها، فلا يتكرر نص أو لون أو نطاق ترقيم بين ثلاث شاشات.
 *
 * نطاقات الترقيم تطابق `next_treasury_account_code` في قاعدة البيانات
 * (الترحيل 20261231000039): كل وعاء جديد يحصل على حساب ترحيلي خاص به تحت
 * 1100 «النقدية والأرصدة بالبنوك وما في حكمها».
 */

export type TreasuryVesselKind = "CASH" | "BANK" | "WALLET";

export interface TreasuryVesselKindMeta {
  kind: TreasuryVesselKind;
  route: string;
  titleAr: string;
  titleEn: string;
  singularAr: string;
  singularEn: string;
  subtitleAr: string;
  subtitleEn: string;
  newAr: string;
  newEn: string;
  /** صيغة الجمع القصيرة للعدّادات («الصناديق»، «الحسابات البنكية»). */
  pluralAr: string;
  pluralEn: string;
  searchPlaceholderAr: string;
  searchPlaceholderEn: string;
  emptyHintAr: string;
  emptyHintEn: string;
  /** نطاق أرقام حسابات هذه العائلة تحت 1100. */
  codeRange: readonly [number, number];
  /** الحساب الأصلي للعائلة في الدليل الافتراضي. */
  rootAccountCode: string;
}

export const TREASURY_VESSEL_KINDS: Record<TreasuryVesselKind, TreasuryVesselKindMeta> = {
  CASH: {
    kind: "CASH",
    route: "/treasury/cashboxes",
    titleAr: "الصناديق",
    titleEn: "Cashboxes",
    singularAr: "صندوق",
    singularEn: "Cashbox",
    subtitleAr: "صناديق النقدية وأرصدتها وحساباتها في دليل الحسابات",
    subtitleEn: "Cash tills, their balances and ledger accounts",
    newAr: "صندوق جديد",
    newEn: "New cashbox",
    codeRange: [1101, 1110],
    rootAccountCode: "1101",
    pluralAr: "الصناديق",
    pluralEn: "Cashboxes",
    searchPlaceholderAr: "ابحث باسم الصندوق أو رمزه أو رقم حسابه…",
    searchPlaceholderEn: "Search by name, code or account…",
    emptyHintAr: "أضف صندوقًا لكل فرع أو نقطة بيع؛ يُنشأ له حساب مستقل في الدليل تلقائيًا.",
    emptyHintEn: "Add a till per branch; it gets its own ledger account.",
  },
  BANK: {
    kind: "BANK",
    route: "/treasury/banks",
    titleAr: "البنوك",
    titleEn: "Banks",
    singularAr: "حساب بنكي",
    singularEn: "Bank account",
    subtitleAr: "الحسابات البنكية للمنشأة وأرقامها وأرصدتها",
    subtitleEn: "Company bank accounts, numbers and balances",
    newAr: "حساب بنكي جديد",
    newEn: "New bank account",
    codeRange: [1111, 1130],
    rootAccountCode: "1111",
    pluralAr: "الحسابات البنكية",
    pluralEn: "Bank accounts",
    searchPlaceholderAr: "ابحث بالبنك أو رقم الحساب أو IBAN…",
    searchPlaceholderEn: "Search by bank, number or IBAN…",
    emptyHintAr: "أضف حسابات المنشأة البنكية لاستلام التحويلات وصرف الحوالات.",
    emptyHintEn: "Add the company bank accounts used for transfers.",
  },
  WALLET: {
    kind: "WALLET",
    route: "/treasury/wallets",
    titleAr: "المحافظ الإلكترونية",
    titleEn: "E-wallets",
    singularAr: "محفظة",
    singularEn: "Wallet",
    subtitleAr: "محافظ الدفع الإلكتروني (جيب، فلوسك، ون كاش …) وأرصدتها",
    subtitleEn: "Mobile wallets (Jaib, Floosak, One Cash …) and balances",
    newAr: "محفظة جديدة",
    newEn: "New wallet",
    codeRange: [1131, 1199],
    rootAccountCode: "1131",
    pluralAr: "المحافظ",
    pluralEn: "Wallets",
    searchPlaceholderAr: "ابحث باسم المحفظة أو رقمها…",
    searchPlaceholderEn: "Search by wallet name or number…",
    emptyHintAr: "أضف محافظ الدفع الإلكتروني مثل جيب وفلوسك وون كاش.",
    emptyHintEn: "Add mobile wallets like Jaib, Floosak and One Cash.",
  },
};

export function vesselCodeRangeLabel(kind: TreasuryVesselKind): string {
  const [lo, hi] = TREASURY_VESSEL_KINDS[kind].codeRange;
  return `${lo} – ${hi}`;
}

/* ------------------------------------------------------------------ */
/*  هويات المحافظ                                                      */
/* ------------------------------------------------------------------ */

export interface WalletBrand {
  key: string;
  nameAr: string;
  nameEn: string;
  /** شعار مضمّن في `public/`؛ غيابه يعني أيقونة عامة. */
  logo?: string;
  /** لون الهوية لخلفية الشعار والإطار. */
  accent: string;
}

/**
 * المحافظ المعروفة. «جيب» أولًا لأنها المحفظة الافتراضية للمنشأة.
 * الشعارات هي نفسها المسجلة في `PAYMENT_METHOD_ICON_ASSETS`.
 */
export const WALLET_BRANDS: readonly WalletBrand[] = [
  {
    key: "jaib",
    nameAr: "جيب",
    nameEn: "Jaib",
    logo: "/yemeni_wallet_icons_svg/%D8%B4%D8%B9%D8%A7%D8%B1-%D9%85%D8%AD%D9%81%D8%B7%D8%A9-%D8%AC%D9%8A%D8%A8.svg",
    accent: "#7c3aed",
  },
  {
    key: "floosak",
    nameAr: "فلوسك",
    nameEn: "Floosak",
    logo: "/yemeni_wallet_icons_svg/floosak.svg",
    accent: "#0ea5e9",
  },
  {
    key: "one_cash",
    nameAr: "ون كاش",
    nameEn: "One Cash",
    logo: "/yemeni_wallet_icons_svg/one-cash.svg",
    accent: "#f59e0b",
  },
  { key: "jawali", nameAr: "جوالي", nameEn: "Jawali", accent: "#10b981" },
  { key: "other", nameAr: "محفظة أخرى", nameEn: "Other wallet", accent: "#64748b" },
];

const BRAND_BY_KEY = new Map(WALLET_BRANDS.map((brand) => [brand.key, brand]));

/** يطابق المحافظ القديمة التي لا تحمل brand_key من اسمها. */
const NAME_HINTS: readonly [RegExp, string][] = [
  [/جيب|jaib|jeeb/i, "jaib"],
  [/فلوسك|floosak/i, "floosak"],
  [/ون\s*كاش|one\s*cash/i, "one_cash"],
  [/جوالي|jawali/i, "jawali"],
];

export function resolveWalletBrand(
  brandKey?: string | null,
  ...names: (string | null | undefined)[]
): WalletBrand | undefined {
  if (brandKey) {
    const direct = BRAND_BY_KEY.get(brandKey.toLowerCase());
    if (direct) return direct;
  }
  const haystack = names.filter(Boolean).join(" ");
  if (!haystack) return undefined;
  for (const [pattern, key] of NAME_HINTS) {
    if (pattern.test(haystack)) return BRAND_BY_KEY.get(key);
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/*  تحقق حقول البنك                                                   */
/* ------------------------------------------------------------------ */

/** IBAN بلا مسافات وبأحرف كبيرة. */
export function normalizeIban(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase();
}

/** تحقق شكلي (الطول وبادئة البلد) — لا يُرفض الحفظ على أساس checksum. */
export function isPlausibleIban(value: string): boolean {
  const iban = normalizeIban(value);
  if (!iban) return true;
  return /^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/.test(iban);
}

/** يعرض IBAN على مجموعات من أربعة. */
export function formatIban(value: string | null | undefined): string {
  const iban = normalizeIban(value ?? "");
  return iban.replace(/(.{4})/g, "$1 ").trim();
}
