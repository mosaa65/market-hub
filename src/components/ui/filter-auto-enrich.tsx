"use client";

/**
 * توحيد قوائم الفلترة في كل الشاشات.
 *
 * أي فلتر `select` في شيت الفلترة يُعرض الآن بنفس القائمة المنسدلة الغنية
 * المستخدمة في المبيعات والمشتريات (`FilterOptionPicker`). الشاشات التي مرّرت
 * `picker` وأيقونات بنفسها تبقى كما هي؛ وما لم يمرّرها يُكمَّل هنا تلقائياً:
 *
 *  • طريقة الدفع  ← أفاتار طريقة الدفع وعائلة الحساب وشارة الكود.
 *  • العميل / المورد / المستخدم ← الأفاتار الدائري بالحرف الأول.
 *  • المستودع / المركز ← أيقونة المستودع.
 *  • الحالات والأنواع المعروفة (مسدد، آجل، مرحّل، معكوس، استلام، تسليم…)
 *    ← أيقونة ولون ثابت من قاموس واحد مشترك، مع سطر وصف قصير.
 *  • غير ذلك ← أيقونة الحقل بتدرّج لوني ثابت لكل خيار.
 *
 * الخيارات «الحارسة» مثل `all` / `ALL` تُحذف لأن خيار «الكل» موجود دائماً
 * في رأس القائمة ويمسح الفلتر (والشاشات تعامل القيمة الفارغة كـ«الكل»).
 */

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ArrowUpRight,
  Ban,
  Banknote,
  BookOpen,
  Boxes,
  Building2,
  CalendarDays,
  CheckCircle2,
  CircleCheck,
  CircleDollarSign,
  CircleSlash,
  Clock,
  Equal,
  Factory,
  FilePen,
  FileX2,
  GraduationCap,
  HandCoins,
  HandHeart,
  Hash,
  HeartHandshake,
  Hourglass,
  House,
  Landmark,
  Layers,
  Link2,
  Link2Off,
  ListFilter,
  Lock,
  Package,
  PackageCheck,
  PackageOpen,
  PencilLine,
  Phone,
  PhoneOff,
  PieChart,
  Plane,
  Receipt,
  RotateCcw,
  Scale,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Stethoscope,
  Tag,
  TrendingDown,
  TrendingUp,
  Truck,
  Undo2,
  Unlock,
  UserCog,
  UserRound,
  Wallet,
  Warehouse,
  Wheat,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { enrichPaymentMethodOptions } from "@/components/ui/filter-option-presets";
import type {
  FilterDefinition,
  FilterOption,
  FilterPickerConfig,
} from "@/components/ui/table-toolbar";

/* ------------------------------------------------------------------ */
/* Avatar                                                              */
/* ------------------------------------------------------------------ */

export function ToneAvatar({
  icon: Icon,
  gradient,
  className,
}: {
  icon: LucideIcon;
  gradient: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br text-white shadow-xs ring-1 ring-black/5",
        gradient,
        className,
      )}
    >
      <Icon className="size-3.5" />
    </span>
  );
}

const G = {
  emerald: "from-emerald-500/90 to-teal-600/90",
  amber: "from-amber-500/90 to-orange-500/90",
  rose: "from-rose-500/90 to-pink-600/90",
  orange: "from-orange-500/90 to-amber-600/90",
  violet: "from-violet-500/90 to-purple-600/90",
  sky: "from-sky-500/90 to-blue-600/90",
  indigo: "from-indigo-500/90 to-violet-600/90",
  slate: "from-slate-400/90 to-slate-600/90",
  zinc: "from-zinc-400/90 to-zinc-600/90",
  cyan: "from-cyan-500/90 to-sky-600/90",
  lime: "from-lime-500/90 to-green-600/90",
  fuchsia: "from-fuchsia-500/90 to-pink-600/90",
  yellow: "from-yellow-500/90 to-amber-600/90",
  teal: "from-teal-500/90 to-cyan-600/90",
} as const;

/** لوحة ألوان ثابتة للخيارات التي لا يعرفها القاموس (حسب الترتيب). */
const FALLBACK_PALETTE = [G.sky, G.violet, G.emerald, G.amber, G.rose, G.cyan, G.indigo, G.lime];

/* ------------------------------------------------------------------ */
/* Semantic dictionary (value → icon, colour, hint)                    */
/* ------------------------------------------------------------------ */

type Meta = { icon: LucideIcon; gradient: string; ar?: string; en?: string };

const VALUE_META: Record<string, Meta> = {
  // السداد
  paid: {
    icon: CheckCircle2,
    gradient: G.emerald,
    ar: "سُدّد المبلغ كاملاً",
    en: "Settled in full",
  },
  fully_paid: {
    icon: CheckCircle2,
    gradient: G.emerald,
    ar: "سُدّد المبلغ كاملاً",
    en: "Settled in full",
  },
  partial: { icon: PieChart, gradient: G.amber, ar: "سُدّد جزء والباقي متبقٍّ", en: "Part paid" },
  unpaid: { icon: Hourglass, gradient: G.rose, ar: "لم يُسدَّد بعد", en: "Not paid yet" },
  no_invoice: { icon: FileX2, gradient: G.slate, ar: "لا توجد فاتورة أجور", en: "No fee invoice" },
  debtor: { icon: TrendingUp, gradient: G.rose, ar: "عليه رصيد مستحق", en: "Has a balance due" },
  clear: { icon: CircleCheck, gradient: G.emerald, ar: "لا يوجد رصيد مستحق", en: "Nothing due" },
  over_limit: {
    icon: AlertTriangle,
    gradient: G.orange,
    ar: "تجاوز سقف الائتمان",
    en: "Over credit limit",
  },
  positive: { icon: TrendingUp, gradient: G.rose, ar: "رصيد مستحق", en: "Balance due" },
  negative: { icon: TrendingDown, gradient: G.sky, ar: "رصيد مقدم", en: "Advance balance" },
  zero: { icon: Equal, gradient: G.emerald, ar: "الرصيد صفر", en: "Zero balance" },

  // حالة المستند
  posted: {
    icon: ShieldCheck,
    gradient: G.emerald,
    ar: "معتمد ومرحّل للقيود",
    en: "Posted to ledger",
  },
  edited: {
    icon: PencilLine,
    gradient: G.amber,
    ar: "عُدّل بعد الاعتماد",
    en: "Edited after posting",
  },
  reversed: {
    icon: RotateCcw,
    gradient: G.violet,
    ar: "أُلغي أثره بقيد عكسي",
    en: "Reversed entry",
  },
  draft: { icon: FilePen, gradient: G.slate, ar: "لم يُعتمد بعد", en: "Not posted yet" },
  pending: { icon: Clock, gradient: G.amber, ar: "بانتظار الإكمال", en: "Awaiting completion" },
  completed: { icon: CircleCheck, gradient: G.emerald, ar: "اكتملت العملية", en: "Completed" },
  cancelled: { icon: Ban, gradient: G.zinc, ar: "ملغى بدون أثر", en: "No effect" },
  canceled: { icon: Ban, gradient: G.zinc, ar: "ملغى بدون أثر", en: "No effect" },
  active: { icon: CircleCheck, gradient: G.emerald },
  inactive: { icon: CircleSlash, gradient: G.zinc },
  open: { icon: Unlock, gradient: G.emerald },
  closed: { icon: Lock, gradient: G.zinc },
  locked: { icon: Lock, gradient: G.zinc },
  balanced: {
    icon: Scale,
    gradient: G.emerald,
    ar: "المدين يساوي الدائن",
    en: "Debit equals credit",
  },
  unbalanced: {
    icon: AlertTriangle,
    gradient: G.rose,
    ar: "يوجد فرق بين المدين والدائن",
    en: "Debit ≠ credit",
  },
  partial_return: { icon: Undo2, gradient: G.orange },
  returned: { icon: RotateCcw, gradient: G.violet },

  // المطحنة
  intake: {
    icon: ArrowDownToLine,
    gradient: G.sky,
    ar: "استلام حبوب من العميل",
    en: "Grain received",
  },
  delivery: {
    icon: ArrowUpFromLine,
    gradient: G.emerald,
    ar: "تسليم نواتج للعميل",
    en: "Output handed over",
  },
  intake_delivery: {
    icon: ArrowLeftRight,
    gradient: G.indigo,
    ar: "استلام وتسليم في سند واحد",
    en: "Both in one voucher",
  },
  direct: { icon: Factory, gradient: G.amber, ar: "عملية طحن مستقلة", en: "Standalone run" },
  service: {
    icon: Link2,
    gradient: G.indigo,
    ar: "مرتبطة بمستند خدمة طحن",
    en: "Linked to a service document",
  },
  raw_material: { icon: Wheat, gradient: G.amber, ar: "حبوب خام", en: "Raw grain" },
  raw: { icon: Wheat, gradient: G.amber },
  output: { icon: PackageCheck, gradient: G.emerald, ar: "نواتج الطحن", en: "Milling outputs" },

  // الخزينة
  cash: { icon: Banknote, gradient: G.emerald },
  cashbox: {
    icon: Banknote,
    gradient: G.emerald,
    ar: "حركات الصناديق النقدية",
    en: "Cashbox movements",
  },
  bank: { icon: Landmark, gradient: G.sky, ar: "حركات الحسابات البنكية", en: "Bank movements" },
  wallet: {
    icon: Smartphone,
    gradient: G.violet,
    ar: "حركات المحافظ الإلكترونية",
    en: "Wallet movements",
  },
  unassigned: {
    icon: CircleSlash,
    gradient: G.slate,
    ar: "بدون صندوق أو حساب محدد",
    en: "No vessel",
  },
  sale: {
    icon: Receipt,
    gradient: G.sky,
  },
  payment: {
    icon: HandCoins,
    gradient: G.emerald,
  },
  expense: { icon: Wallet, gradient: G.rose, ar: "المصروفات التشغيلية", en: "Operating expenses" },
  transfer: {
    icon: ArrowLeftRight,
    gradient: G.indigo,
  },
  return: {
    icon: Undo2,
    gradient: G.orange,
  },
  in: { icon: ArrowDownLeft, gradient: G.emerald, ar: "المبالغ الداخلة", en: "Money in" },
  out: { icon: ArrowUpRight, gradient: G.rose, ar: "المبالغ الخارجة", en: "Money out" },
  today: { icon: CalendarDays, gradient: G.sky },
  week: { icon: CalendarDays, gradient: G.indigo },
  month: { icon: CalendarDays, gradient: G.violet },

  // المسحوبات الشخصية
  household: { icon: House, gradient: G.amber },
  housing: { icon: Building2, gradient: G.sky },
  education: { icon: GraduationCap, gradient: G.indigo },
  medical: { icon: Stethoscope, gradient: G.rose },
  travel: { icon: Plane, gradient: G.cyan },
  personal_purchase: { icon: ShoppingBag, gradient: G.violet },
  personal_debt: { icon: HandCoins, gradient: G.orange },
  charity: { icon: HeartHandshake, gradient: G.emerald },
  family_support: { icon: HandHeart, gradient: G.fuchsia },

  // أنواع المستندات والحركات (القيود، الجرد، الكشوف)
  opening: { icon: BookOpen, gradient: G.teal },
  opening_balance: { icon: BookOpen, gradient: G.teal },
  adjustment: { icon: Scale, gradient: G.amber },
  stock_adjustment: { icon: Scale, gradient: G.amber },
  purchase: { icon: Truck, gradient: G.sky },
  purchases: { icon: Truck, gradient: G.sky },
  purchase_invoice: { icon: Truck, gradient: G.sky },
  sales_invoice: { icon: Receipt, gradient: G.emerald },
  sales: { icon: Receipt, gradient: G.emerald },
  transfer_in: { icon: ArrowDownLeft, gradient: G.emerald },
  transfer_out: { icon: ArrowUpRight, gradient: G.rose },
  return_in: { icon: Undo2, gradient: G.orange },
  return_out: { icon: Undo2, gradient: G.violet },
  purchase_return: { icon: Undo2, gradient: G.violet },
  sale_return: { icon: Undo2, gradient: G.orange },
  sales_return: { icon: Undo2, gradient: G.orange },
  production_in: { icon: PackageCheck, gradient: G.emerald },
  production_out: { icon: PackageOpen, gradient: G.amber },
  production_material_issue: { icon: PackageOpen, gradient: G.amber },
  production_expense_allocation: { icon: Factory, gradient: G.orange },
  production_completion: { icon: PackageCheck, gradient: G.emerald },
  smart_manufacture: { icon: Factory, gradient: G.indigo },
  stock_conversion: { icon: ArrowLeftRight, gradient: G.cyan },
  expense_payment: { icon: Wallet, gradient: G.rose },
  customer_payment: { icon: HandCoins, gradient: G.emerald },
  customer_advance_payment: { icon: HandCoins, gradient: G.teal },
  supplier_payment: { icon: HandCoins, gradient: G.rose },
  supplier_refund: { icon: Undo2, gradient: G.sky },
  purchase_landed_cost: { icon: Truck, gradient: G.amber },
  journal_reversal: { icon: RotateCcw, gradient: G.violet },
  refund: { icon: Undo2, gradient: G.sky },
  receipt: { icon: ArrowDownLeft, gradient: G.emerald },
  disbursement: { icon: ArrowUpRight, gradient: G.rose },

  // عامة
  has: { icon: Link2, gradient: G.sky },
  none: { icon: Link2Off, gradient: G.slate },
  manual: { icon: PencilLine, gradient: G.slate },
  other: { icon: Tag, gradient: G.slate },
  true: { icon: CircleCheck, gradient: G.emerald },
  false: { icon: CircleSlash, gradient: G.zinc },
};

/* ------------------------------------------------------------------ */
/* Field kinds (key → icon + behaviour)                                */
/* ------------------------------------------------------------------ */

type FieldKind =
  | "payment"
  | "customer"
  | "supplier"
  | "user"
  | "warehouse"
  | "center"
  | "status"
  | "kind"
  | "date"
  | "phone"
  | "account"
  | "category"
  | "generic";

function fieldKindOf(key: string): FieldKind {
  const k = key.toLowerCase();
  if (/payment_method|pay_method|tender|^method$/.test(k)) return "payment";
  if (/customer|client/.test(k)) return "customer";
  if (/supplier|vendor/.test(k)) return "supplier";
  if (/created_by|user|employee|cashier|staff|owner_user/.test(k)) return "user";
  if (/warehouse|^from$|^to$|store|branch/.test(k)) return "warehouse";
  if (/center|machine|line/.test(k)) return "center";
  if (/status|state|balance$/.test(k)) return "status";
  if (/date|period|weekday|range|month|year/.test(k)) return "date";
  if (/phone/.test(k)) return "phone";
  if (/account|owner|vessel|cashbox|bank/.test(k)) return "account";
  if (/category|class|group|unit|brand/.test(k)) return "category";
  if (/kind|type|source|purpose|direction/.test(k)) return "kind";
  return "generic";
}

const FIELD_ICON: Record<FieldKind, LucideIcon> = {
  payment: Wallet,
  customer: UserRound,
  supplier: Truck,
  user: UserCog,
  warehouse: Warehouse,
  center: Wrench,
  status: CircleDollarSign,
  kind: Layers,
  date: CalendarDays,
  phone: Phone,
  account: BookOpen,
  category: Boxes,
  generic: ListFilter,
};

const SENTINELS = new Set(["all", "ALL", "*", "__all__"]);

function isPartyField(kind: FieldKind) {
  return kind === "customer" || kind === "supplier" || kind === "user";
}

function enrichOption(
  option: FilterOption,
  index: number,
  kind: FieldKind,
  isAr: boolean,
): FilterOption {
  if (option.icon) return option;
  if (isPartyField(kind)) {
    return {
      ...option,
      icon: <PartyAvatar name={option.label || "—"} className="size-8 text-xs" />,
    };
  }
  if (kind === "phone") {
    const has = /has|yes|true|with/.test(option.value.toLowerCase());
    return {
      ...option,
      icon: <ToneAvatar icon={has ? Phone : PhoneOff} gradient={has ? G.emerald : G.slate} />,
    };
  }
  const meta = VALUE_META[option.value.toLowerCase()];
  if (meta) {
    return {
      ...option,
      icon: <ToneAvatar icon={meta.icon} gradient={meta.gradient} />,
      description: option.description ?? (isAr ? meta.ar : meta.en),
    };
  }
  if (kind === "warehouse") {
    return { ...option, icon: <ToneAvatar icon={Warehouse} gradient={G.indigo} /> };
  }
  if (kind === "center") {
    return { ...option, icon: <ToneAvatar icon={Factory} gradient={G.amber} /> };
  }
  if (kind === "account") {
    return {
      ...option,
      icon: <ToneAvatar icon={Hash} gradient={G.teal} />,
    };
  }
  const Icon = kind === "generic" ? Activity : FIELD_ICON[kind];
  return {
    ...option,
    icon: (
      <ToneAvatar
        icon={kind === "category" ? Package : Icon}
        gradient={FALLBACK_PALETTE[index % FALLBACK_PALETTE.length]}
      />
    ),
  };
}

function defaultPicker(def: FilterDefinition, kind: FieldKind, isAr: boolean): FilterPickerConfig {
  const Icon = FIELD_ICON[kind];
  const label = def.label;
  const searchByName = isAr ? `ابحث بالاسم في ${label}...` : `Search ${label} by name...`;
  return {
    title: label,
    subtitle: isPartyField(kind)
      ? isAr
        ? `اعرض السجلات حسب ${label}`
        : `Show records for one ${label.toLowerCase()}`
      : isAr
        ? `اختر ${label} للتصفية`
        : `Choose a ${label.toLowerCase()} to filter`,
    icon: <Icon />,
    searchPlaceholder: isPartyField(kind)
      ? isAr
        ? `ابحث باسم ${label} أو رقم الهاتف...`
        : searchByName
      : isAr
        ? `ابحث في ${label}...`
        : `Search ${label}...`,
    allDescription: isAr ? `بدون تصفية حسب ${label}` : `Any ${label.toLowerCase()}`,
  };
}

/**
 * يُكمل فلتر `select` بما ينقصه ليظهر بالقائمة الغنية الموحّدة:
 * رأس وأيقونات وأوصاف، ويحذف خيارات «الكل» المكرّرة.
 */
export function autoEnrichFilterDefinition(def: FilterDefinition, isAr: boolean): FilterDefinition {
  if (def.type !== "select") return def;
  const kind = fieldKindOf(def.key);
  const raw = (def.options ?? []).filter((option) => !SENTINELS.has(option.value));

  let options: FilterOption[];
  if (kind === "payment" && raw.every((option) => !option.icon)) {
    options = enrichPaymentMethodOptions(raw, isAr);
  } else {
    options = raw.map((option, index) => enrichOption(option, index, kind, isAr));
  }

  return {
    ...def,
    options,
    picker: { ...defaultPicker(def, kind, isAr), ...(def.picker ?? {}) },
  };
}

/** قيمة «حارسة» مخزّنة (مثل `all`) تُعامل كأن لا فلتر. */
export function isSentinelFilterValue(value: string) {
  return SENTINELS.has(value);
}
