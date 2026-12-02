/**
 * شاشات القيد الافتتاحي — مصدر واحد لترتيبها وعناوينها وأنواعها.
 *
 * كان القيد يُسجَّل من تبويب واحد بكل الأقسام (عملاء، موردون، صندوق، بنك،
 * أصول، التزامات، رأس مال) فكان المشغّل يمرّ على حقول لا تخصّه. الآن قسمنا
 * الإدخال إلى ثلاث شاشات، كل شاشة تعرض أقسامها فقط، وهذا الملف يضمن:
 *
 *   - نفس الترتيب في تنقّل الشاشات والقائمة الجانبية ونوع القيد داخل كل شاشة.
 *   - أن نوع القيد المحدد هو **افتراضي** الشاشة، ويبقى المشغّل قادراً على
 *     تغييره من نفس مكوّن اختيار القيد المستخدم في السجل.
 *   - أن الأقسام التي لا تخصّ شاشةً ما غير موجودة أصلاً في قائمتها.
 */
import {
  Users,
  Truck,
  Wallet,
  Landmark,
  Building2,
  Scale,
  Coins,
  BookOpen,
  Package,
} from "lucide-react";

import type { OpeningSection } from "@/lib/opening-balances";

/* eslint-disable react-refresh/only-export-components -- ملف بيانات مشترك (ثوابت ومساعدات بلا مكوّنات React) يُستورد من الشاشات والسجل. */

export type OpeningEntryScreenKey = "records" | "parties" | "treasury" | "equity";

/* --- تصنيف الأقسام: تصنيف واحد لكل قسم، ومستهلك من كل الشاشات والسجل --- */

/** العميل: إما مدين (مستحق عليه) أو دائن (دفعة مقدمة له). */
export type OpeningPartyRole = "customer" | "supplier";

/**
 * ما يميّز سطور أطراف التداول عن بقية الأقسام: لكل سطر طرف محدّد، ولكل طرف
 * قائمة من السطور المحفوظة تظهر في نفس الشاشة، تماماً كما في كشف الحساب.
 */
export const PARTY_ROLE_BY_SECTION: Partial<Record<OpeningSection, OpeningPartyRole>> = {
  RECEIVABLE: "customer",
  PAYABLE: "supplier",
};

/** الأقسام التي تظهر في كل شاشة إنشاء — وبالترتيب نفسه. */
export const SCREEN_SECTIONS: Record<"parties" | "treasury" | "equity", OpeningSection[]> = {
  parties: ["RECEIVABLE", "PAYABLE"],
  treasury: ["CURRENT_ASSET", "CASH", "BANK"],
  equity: ["ASSET", "LIABILITY", "CAPITAL"],
};

export const SCREEN_DEFAULT_SECTION: Record<"parties" | "treasury" | "equity", OpeningSection> = {
  parties: "RECEIVABLE",
  treasury: "CASH",
  equity: "CAPITAL",
};

/* -------------------------- نوع القيد (مسمّى الشاشة) -------------------------- */

export interface OpeningKindEntry {
  id: string;
  label: string;
  shortLabel: string;
  path:
    | "/opening-balances"
    | "/opening-balances/parties"
    | "/opening-balances/treasury"
    | "/opening-balances/equity";
  icon: React.ReactNode;
  hint: string;
}

/* eslint-disable react-refresh/only-export-components -- ملف بيانات مشترك (بلا مكوّنات React) يُستورد من الشاشات والسجل. */

/** أنواع القيود كما تُعرض في مكوّن اختيار القيد. الترتيب هو نفسه في:
 * السجل، شاشات الإنشاء، والقائمة الجانبية.
 */
export const OPENING_KIND_ENTRIES: OpeningKindEntry[] = [
  {
    id: "all",
    label: "كل القيود",
    shortLabel: "السجل",
    path: "/opening-balances",
    icon: <BookOpen className="size-3.5" />,
    hint: "سجل كل أرصدة الافتتاح",
  },
  {
    id: "PARTIES",
    label: "قيد الموردين والعملاء",
    shortLabel: "الموردين والعملاء",
    path: "/opening-balances/parties",
    icon: <Users className="size-3.5" />,
    hint: "ذمم العملاء (1211) وذمم الموردين (2111)",
  },
  {
    id: "TREASURY",
    label: "قيد الصندوق والبنوك والمحافظ",
    shortLabel: "الصندوق والبنوك",
    path: "/opening-balances/treasury",
    icon: <Landmark className="size-3.5" />,
    hint: "النقدية (1101) والبنوك (1111) والمحافظ (1131)",
  },
  {
    id: "EQUITY",
    label: "قيد الالتزامات الأخرى ورأس المال",
    shortLabel: "الالتزامات ورأس المال",
    path: "/opening-balances/equity",
    icon: <Scale className="size-3.5" />,
    hint: "الأصول (14) والالتزامات (21/22) ورأس المال (3111)",
  },
];

export const OPENING_ENTRY_SCREENS = OPENING_KIND_ENTRIES.filter(
  (entry): entry is OpeningKindEntry & { id: Exclude<string, "all"> } => entry.id !== "all",
);

/* --------------------------------- الأيقونات --------------------------------- */

export const OPENING_SECTION_ICONS: Record<OpeningSection, React.ReactNode> = {
  STOCK: <Package className="size-3.5" />,
  RECEIVABLE: <Users className="size-3.5" />,
  PAYABLE: <Truck className="size-3.5" />,
  CURRENT_ASSET: <Coins className="size-3.5" />,
  CASH: <Wallet className="size-3.5" />,
  BANK: <Landmark className="size-3.5" />,
  ASSET: <Building2 className="size-3.5" />,
  LIABILITY: <Scale className="size-3.5" />,
  CAPITAL: <Coins className="size-3.5" />,
};

/**
 * هل ينتمي مستند السجل إلى نوع القيد المطلوب؟
 * مستند واحد قد يحمل أكثر من قسم، فيُصنَّف بالفرع الذي يحمل مبلغاً فعلياً.
 */
export function openingRowMatchesKind(
  row: {
    receivable_amount: number;
    payable_amount: number;
    cash_amount: number;
    bank_amount: number;
    asset_amount: number;
    liability_amount: number;
    capital_amount: number;
  },
  kind: string,
): boolean {
  if (!kind || kind === "all") return true;
  switch (kind) {
    case "PARTIES":
      return row.receivable_amount > 0 || row.payable_amount > 0;
    case "TREASURY":
      return row.cash_amount > 0 || row.bank_amount > 0;
    case "EQUITY":
      return row.asset_amount > 0 || row.liability_amount > 0 || row.capital_amount > 0;
    default:
      return true;
  }
}
