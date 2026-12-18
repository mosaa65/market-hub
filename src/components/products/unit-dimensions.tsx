import type { ReactNode } from "react";
import { Clock, Droplets, Hash, Package, Ruler, Scale, Sparkles, Square } from "lucide-react";
import type { FormComboboxFilter } from "@/components/products/product-form-combobox";

/**
 * هوية أنواع وحدات القياس في مكان واحد: الاسم، الأيقونة، واللون.
 * تُستخدم في قائمة وحدة القياس، وفلاتر القائمة السريعة، وبطاقات وحدات البيع
 * والشراء، حتى يرى المستخدم «الوزن» بنفس اللون والأيقونة أينما ظهر.
 */
export type UnitDimensionCode =
  "COUNT" | "MASS" | "VOLUME" | "LENGTH" | "AREA" | "TIME" | "PACKAGING" | "CUSTOM";

export interface UnitDimensionMeta {
  code: UnitDimensionCode;
  labelAr: string;
  labelEn: string;
  /** وصف مختصر يظهر تحت اسم النوع. */
  hintAr: string;
  icon: (cls?: string) => ReactNode;
  /** دائرة الأيقونة: خلفية + لون. */
  tone: string;
  /** حبة/شارة: حد + خلفية + لون. */
  chip: string;
  standard: boolean;
}

export const UNIT_DIMENSION_META: Record<UnitDimensionCode, UnitDimensionMeta> = {
  COUNT: {
    code: "COUNT",
    labelAr: "عدد",
    labelEn: "Count",
    hintAr: "حبة، دستة، طقم",
    icon: (c) => <Hash className={c} />,
    tone: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-300",
    chip: "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
    standard: true,
  },
  MASS: {
    code: "MASS",
    labelAr: "وزن",
    labelEn: "Weight",
    hintAr: "كيلوجرام، جرام، طن",
    icon: (c) => <Scale className={c} />,
    tone: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
    chip: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    standard: true,
  },
  VOLUME: {
    code: "VOLUME",
    labelAr: "حجم",
    labelEn: "Volume",
    hintAr: "لتر، مليلتر، جالون",
    icon: (c) => <Droplets className={c} />,
    tone: "bg-sky-500/12 text-sky-600 dark:text-sky-300",
    chip: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    standard: true,
  },
  LENGTH: {
    code: "LENGTH",
    labelAr: "طول",
    labelEn: "Length",
    hintAr: "متر، سنتيمتر",
    icon: (c) => <Ruler className={c} />,
    tone: "bg-rose-500/12 text-rose-600 dark:text-rose-300",
    chip: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    standard: true,
  },
  AREA: {
    code: "AREA",
    labelAr: "مساحة",
    labelEn: "Area",
    hintAr: "متر مربع",
    icon: (c) => <Square className={c} />,
    tone: "bg-teal-500/12 text-teal-600 dark:text-teal-300",
    chip: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300",
    standard: true,
  },
  TIME: {
    code: "TIME",
    labelAr: "زمن",
    labelEn: "Time",
    hintAr: "ساعة، يوم",
    icon: (c) => <Clock className={c} />,
    tone: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
    chip: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300",
    standard: true,
  },
  PACKAGING: {
    code: "PACKAGING",
    labelAr: "عبوات",
    labelEn: "Packaging",
    hintAr: "كرتون، كيس، علبة — محتواها يُحدد لكل صنف",
    icon: (c) => <Package className={c} />,
    tone: "bg-amber-500/14 text-amber-700 dark:text-amber-300",
    chip: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    standard: false,
  },
  CUSTOM: {
    code: "CUSTOM",
    labelAr: "مخصصة",
    labelEn: "Custom",
    hintAr: "ربطة، حزمة، طبق — تحويلها خاص بكل صنف",
    icon: (c) => <Sparkles className={c} />,
    tone: "bg-violet-500/12 text-violet-600 dark:text-violet-300",
    chip: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
    standard: false,
  },
};

const ORDER: UnitDimensionCode[] = [
  "COUNT",
  "MASS",
  "VOLUME",
  "LENGTH",
  "AREA",
  "TIME",
  "PACKAGING",
  "CUSTOM",
];

export function unitDimensionMeta(code?: string | null): UnitDimensionMeta {
  return UNIT_DIMENSION_META[(code as UnitDimensionCode) ?? "CUSTOM"] ?? UNIT_DIMENSION_META.CUSTOM;
}

/** فلاتر القائمة السريعة لأنواع الوحدات، بنفس الترتيب في كل مكان. */
export function unitDimensionFilters(ar: boolean): FormComboboxFilter[] {
  return ORDER.map((code) => {
    const meta = UNIT_DIMENSION_META[code];
    return { id: code, label: ar ? meta.labelAr : meta.labelEn, icon: meta.icon() };
  });
}

export const UNIT_DIMENSION_ORDER = ORDER;
