/**
 * هوية بصرية موحّدة لبنود المصروفات: أيقونة ولون ثابتان لكل نوع مصروف.
 *
 * نفس فكرة أفاتار العملاء والموردين والصناديق في الأرصدة الافتتاحية: المستخدم
 * يتعرّف على البند من لونه وأيقونته قبل أن يقرأ اسمه (الكهرباء صفراء بصاعقة،
 * الإيجار بنفسجي بمبنى، الوقود برتقالي بمضخة…). القاعدة من اسم البند أولًا ثم
 * رمز حسابه، وما لا يطابق شيئًا يأخذ لونًا ثابتًا مشتقًا من اسمه مع أيقونة عامة —
 * فيبقى لون البند نفسه في كل الشاشات وكل الجلسات.
 */
import {
  Banknote,
  Brush,
  Building2,
  Car,
  Coffee,
  FileSignature,
  Fuel,
  Landmark,
  Megaphone,
  Printer,
  ReceiptText,
  Scale,
  ShieldCheck,
  Smartphone,
  Truck,
  Users,
  Utensils,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { CategoryLike } from "./category-catalog";

export interface ExpenseCategoryVisual {
  icon: LucideIcon;
  /** تدرّج الدائرة (أبيض على لون). */
  gradient: string;
  /** لون نصّي/حدّي خفيف للشارات والخلفيات المرافقة. */
  tint: string;
  /** مفتاح ثابت للاختبارات والتمييز. */
  key: string;
}

interface VisualRule {
  key: string;
  match?: RegExp;
  codes?: string[];
  icon: LucideIcon;
  gradient: string;
  tint: string;
}

/** الترتيب مهم: الأدق أولًا. */
const RULES: VisualRule[] = [
  {
    key: "food",
    match: /أكل|اكل|وجب|غداء|غدا|عشاء|فطور|طعام|بوفيه/,
    icon: Utensils,
    gradient: "from-orange-400 to-rose-500",
    tint: "border-orange-500/25 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  },
  {
    key: "hospitality",
    match: /ضياف|شاي|قهوة|مياه شرب/,
    icon: Coffee,
    gradient: "from-amber-600 to-orange-700",
    tint: "border-amber-600/25 bg-amber-600/10 text-amber-800 dark:text-amber-300",
  },
  {
    key: "fuel",
    match: /وقود|بترول|بنزين|ديزل|محروقات|سولار|غاز/,
    icon: Fuel,
    gradient: "from-orange-500 to-red-600",
    tint: "border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300",
  },
  {
    key: "cleaning",
    match: /نظاف|منظف/,
    icon: Brush,
    gradient: "from-teal-400 to-cyan-600",
    tint: "border-teal-500/25 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  },
  {
    key: "telecom",
    match: /اتصال|إنترنت|انترنت|باقة|رصيد|جوال|هاتف/,
    codes: ["5312"],
    icon: Smartphone,
    gradient: "from-sky-500 to-indigo-600",
    tint: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  {
    key: "utilities",
    match: /كهرباء|مرافق|طاقة/,
    codes: ["5311"],
    icon: Zap,
    gradient: "from-yellow-400 to-amber-500",
    tint: "border-yellow-500/30 bg-yellow-500/10 text-yellow-700 dark:text-yellow-300",
  },
  {
    key: "rent",
    match: /إيجار|ايجار/,
    codes: ["5313"],
    icon: Building2,
    gradient: "from-violet-500 to-purple-700",
    tint: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  {
    key: "maintenance",
    match: /صيانة|إصلاح|اصلاح|تصليح/,
    codes: ["5314"],
    icon: Wrench,
    gradient: "from-slate-500 to-slate-700",
    tint: "border-slate-500/25 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  },
  {
    key: "transport",
    match: /شحن|توصيل|نقل بضاعة/,
    icon: Truck,
    gradient: "from-cyan-500 to-blue-600",
    tint: "border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  },
  {
    key: "travel",
    match: /مواصلات|نقل|مشوار|أجرة|اجرة|سيار|تنقل/,
    codes: ["5315"],
    icon: Car,
    gradient: "from-blue-500 to-indigo-600",
    tint: "border-blue-500/25 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  },
  {
    key: "office",
    match: /مكتب|قرطاس|طباعة|حبر|أوراق|اوراق/,
    codes: ["5317"],
    icon: Printer,
    gradient: "from-stone-400 to-stone-600",
    tint: "border-stone-500/25 bg-stone-500/10 text-stone-700 dark:text-stone-300",
  },
  {
    key: "marketing",
    match: /تسويق|إعلان|اعلان|دعاية/,
    codes: ["5318"],
    icon: Megaphone,
    gradient: "from-pink-500 to-fuchsia-600",
    tint: "border-pink-500/25 bg-pink-500/10 text-pink-700 dark:text-pink-300",
  },
  {
    key: "professional",
    match: /أتعاب|اتعاب|محاسب|محامي|استشار|تخليص|معاملة/,
    codes: ["5319"],
    icon: Scale,
    gradient: "from-indigo-500 to-violet-700",
    tint: "border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  },
  {
    key: "insurance",
    match: /تأمين|تامين/,
    icon: ShieldCheck,
    gradient: "from-emerald-500 to-teal-700",
    tint: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  {
    key: "fees",
    match: /رسوم|ضريب|زكاة|ترخيص|بلدية|حكوم/,
    icon: FileSignature,
    gradient: "from-rose-500 to-red-700",
    tint: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
  {
    key: "bank",
    match: /بنك|بنكي|عمولة|عمولات|تحويل/,
    icon: Landmark,
    gradient: "from-emerald-600 to-green-800",
    tint: "border-emerald-600/25 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300",
  },
  {
    key: "staff",
    match: /عمال|موظف|حوافز|مكافأ|مكافا|بدل/,
    icon: Users,
    gradient: "from-sky-600 to-cyan-700",
    tint: "border-sky-600/25 bg-sky-600/10 text-sky-800 dark:text-sky-300",
  },
  {
    key: "petty",
    match: /نثري|نثريات|متنوع/,
    icon: Banknote,
    gradient: "from-lime-500 to-green-600",
    tint: "border-lime-500/25 bg-lime-500/10 text-lime-700 dark:text-lime-300",
  },
];

/** ألوان احتياطية ثابتة للبنود التي لا تطابق قاعدة (مشتقة من الاسم). */
const FALLBACK = [
  {
    gradient: "from-sky-500 to-blue-600",
    tint: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  {
    gradient: "from-emerald-500 to-teal-600",
    tint: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  {
    gradient: "from-violet-500 to-purple-600",
    tint: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  {
    gradient: "from-amber-500 to-orange-600",
    tint: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  {
    gradient: "from-rose-500 to-pink-600",
    tint: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
  {
    gradient: "from-cyan-500 to-sky-600",
    tint: "border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  },
] as const;

function hashName(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

const cache = new Map<string, ExpenseCategoryVisual>();

export function expenseCategoryVisual(
  category: CategoryLike | null | undefined,
): ExpenseCategoryVisual {
  const text = `${category?.name_ar ?? ""} ${category?.name ?? ""}`.trim();
  const code = (category?.account_code ?? "").trim();
  const cacheKey = `${text}|${code}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;

  const rule =
    RULES.find((r) => r.match?.test(text)) ?? RULES.find((r) => code && r.codes?.includes(code));
  const visual: ExpenseCategoryVisual = rule
    ? { key: rule.key, icon: rule.icon, gradient: rule.gradient, tint: rule.tint }
    : {
        key: "general",
        icon: ReceiptText,
        ...FALLBACK[hashName(text || code || "?") % FALLBACK.length],
      };
  cache.set(cacheKey, visual);
  return visual;
}
