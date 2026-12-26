/**
 * دليل بنود المصروفات في الواجهة: أي البنود تظهر في شاشة المصروف العامة،
 * وأي تلميح يظهر في حقل البيان عند اختيار البند.
 *
 * الإخفاء هنا **عرض فقط**: لا يحذف بندًا ولا يغيّر حسابه ولا يمس قاعدة البيانات.
 * بنود الإنتاج والطحن تبقى تعمل في شاشاتها (أوامر الإنتاج، المطحنة)، والرواتب
 * تُصرف من الموارد البشرية. والمصروفات القديمة المسجلة عليها تبقى كما هي.
 */

export type ExpenseCategoryScope = "common" | "production" | "milling" | "payroll";

export interface CategoryLike {
  name?: string | null;
  name_ar?: string | null;
  account_code?: string | null;
  account_costing_scope?: string | null;
}

/** حسابات تكاليف الإنتاج المباشرة (أجور/وقود/تعبئة لتشغيلة واحدة). */
const PRODUCTION_CODES = new Set(["5251", "5252", "5253", "5316"]);
/** حسابات خدمة الطحن (عمالة/طاقة/صيانة/مواد تشغيل للمطحنة). */
const MILLING_CODES = new Set(["5351", "5352", "5353", "5354"]);
/** الرواتب والأجور تُصرف من الموارد البشرية لا من شاشة المصروفات. */
const PAYROLL_CODES = new Set(["5211", "5221"]);

const label = (c: CategoryLike) => `${c.name_ar ?? ""} ${c.name ?? ""}`.trim();

export function expenseCategoryScope(category: CategoryLike): ExpenseCategoryScope {
  const code = (category.account_code ?? "").trim();
  const text = label(category);
  if (category.account_costing_scope === "MILLING_SERVICE" || MILLING_CODES.has(code))
    return "milling";
  if (/طحن|مطحن/.test(text)) return "milling";
  if (category.account_costing_scope === "MANUFACTURING" || PRODUCTION_CODES.has(code))
    return "production";
  if (/إنتاج|انتاج|تشغيلة|تعبئة وتغليف/.test(text)) return "production";
  if (PAYROLL_CODES.has(code) || /رواتب|راتب|أجور|اجور/.test(text)) return "payroll";
  return "common";
}

export const isCommonExpenseCategory = (category: CategoryLike) =>
  expenseCategoryScope(category) === "common";

export function expenseScopeLabel(scope: ExpenseCategoryScope, ar: boolean) {
  switch (scope) {
    case "production":
      return ar ? "يُدار من الإنتاج" : "Managed in production";
    case "milling":
      return ar ? "يُدار من المطحنة" : "Managed in milling";
    case "payroll":
      return ar ? "يُصرف من الموارد البشرية" : "Paid from HR";
    default:
      return ar ? "ظاهر في المصروفات" : "Shown in expenses";
  }
}

interface HintRule {
  codes?: string[];
  match?: RegExp;
  ar: string;
  en: string;
}

/** الترتيب مهم: الكلمات الأدق أولًا ثم الحساب ثم الافتراضي. */
const HINT_RULES: HintRule[] = [
  {
    match: /أكل|اكل|وجب|غداء|غدا|عشاء|فطور|طعام|ضياف|بوفيه|شاي|قهوة/,
    ar: "مثال: وجبة غداء للعمال",
    en: "e.g. Lunch for the staff",
  },
  {
    match: /وقود|بترول|بنزين|ديزل|محروقات|سولار/,
    ar: "مثال: بترول للسيارة",
    en: "e.g. Fuel for the car",
  },
  {
    match: /نظاف|منظف/,
    ar: "مثال: صابون ومنظفات للمحل",
    en: "e.g. Cleaning supplies",
  },
  {
    match: /اتصال|إنترنت|انترنت|باقة|رصيد|جوال|هاتف/,
    codes: ["5312"],
    ar: "مثال: تعبئة رصيد / شحن باقة نت",
    en: "e.g. Phone credit / internet bundle",
  },
  {
    match: /كهرباء|مياه|ماء|مرافق/,
    codes: ["5311"],
    ar: "مثال: فاتورة الكهرباء لهذا الشهر",
    en: "e.g. This month's electricity bill",
  },
  {
    match: /إيجار|ايجار/,
    codes: ["5313"],
    ar: "مثال: إيجار المحل لهذا الشهر",
    en: "e.g. Shop rent for this month",
  },
  {
    match: /صيانة|إصلاح|اصلاح|تصليح/,
    codes: ["5314"],
    ar: "مثال: تصليح المكيف / تغيير لمبات",
    en: "e.g. AC repair / replacing bulbs",
  },
  {
    match: /مواصلات|نقل|توصيل|مشوار|أجرة|اجرة/,
    codes: ["5315"],
    ar: "مثال: أجرة مشوار للسوق / توصيل بضاعة",
    en: "e.g. Taxi to the market / delivery fare",
  },
  {
    match: /مكتب|قرطاس|طباعة|حبر|أوراق|اوراق/,
    codes: ["5317"],
    ar: "مثال: أوراق وأقلام وحبر طابعة",
    en: "e.g. Paper, pens and printer ink",
  },
  {
    match: /تسويق|إعلان|اعلان|دعاية/,
    codes: ["5318"],
    ar: "مثال: إعلان ممول في فيسبوك / لوحة للمحل",
    en: "e.g. Facebook ad / shop sign",
  },
  {
    match: /أتعاب|اتعاب|محاسب|محامي|استشار|تخليص|معاملة/,
    codes: ["5319"],
    ar: "مثال: أتعاب المحاسب / تخليص معاملة",
    en: "e.g. Accountant fee / paperwork clearance",
  },
  {
    match: /رسوم|ضريب|زكاة|ترخيص|بلدية/,
    ar: "مثال: رسوم تجديد رخصة المحل",
    en: "e.g. Shop licence renewal fee",
  },
  {
    match: /عموم|متنوع|نثري|أخرى|اخرى/,
    codes: ["5411"],
    ar: "مثال: ماء وشاي للمحل / مصاريف نثرية",
    en: "e.g. Water and tea for the shop / petty items",
  },
];

/** نص تلميحي لحقل «البيان» حسب البند المختار. */
export function expenseDescriptionHint(category: CategoryLike | null | undefined, ar: boolean) {
  const fallback = ar ? "بيان المصروف..." : "Expense description...";
  if (!category) return fallback;
  const text = label(category);
  const code = (category.account_code ?? "").trim();
  const byName = HINT_RULES.find((rule) => rule.match?.test(text));
  const rule = byName ?? HINT_RULES.find((r) => code && r.codes?.includes(code));
  return rule ? (ar ? rule.ar : rule.en) : fallback;
}
