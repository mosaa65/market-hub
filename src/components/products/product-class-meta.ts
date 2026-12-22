/**
 * product-class-meta — how an item class looks, in one place.
 *
 * الملف منفصل عن `ProductPicker` عن قصد: قاعدة React Refresh في هذا المشروع
 * تمنع تصدير غير المكوّنات من ملف مكوّن. وهذه القيم يحتاجها أكثر من موضع —
 * المنتقي والشارات خارج المنتقي ونموذج إضافة المنتج.
 */

import {
  Box,
  Cylinder,
  PackageCheck,
  PackageOpen,
  Recycle,
  ShoppingBag,
  Tag,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export interface ProductClassTone {
  label: string;
  icon: LucideIcon;
  /** خلفية أيقونة العائلة. */
  iconClass: string;
  /** شارة صغيرة بجانب الاسم. */
  chipClass: string;
  /** خلفية الصف النشط في القائمة. */
  activeClass: string;
}

/**
 * الأيقونات والألوان مطابقة لـ `item-role-visual` و`ITEM_ROLE_STYLES` حتى يظهر
 * الدور نفسه بالشكل نفسه في كل الشاشات. التسميات عامة لا تفترض نشاط الطحن:
 * المادة الأولية قد تكون حبوباً أو ديزلاً أو أي مادة أخرى.
 */
const PRODUCT_CLASS_TONES: Record<string, ProductClassTone> = {
  RAW_MATERIAL: {
    label: "مادة أولية",
    icon: Cylinder,
    iconClass: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    chipClass: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
    activeClass: "border-amber-500/40 bg-amber-500/[0.07]",
  },
  FINISHED_GOOD: {
    label: "منتج تام",
    icon: PackageCheck,
    iconClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    chipClass: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    activeClass: "border-emerald-500/40 bg-emerald-500/[0.07]",
  },
  BY_PRODUCT: {
    label: "ناتج ثانوي",
    icon: Recycle,
    iconClass: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
    chipClass: "bg-orange-500/12 text-orange-700 dark:text-orange-300",
    activeClass: "border-orange-500/40 bg-orange-500/[0.07]",
  },
  PACKAGING: {
    label: "مواد تعبئة",
    icon: PackageOpen,
    iconClass: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
    chipClass: "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
    activeClass: "border-cyan-500/40 bg-cyan-500/[0.07]",
  },
  SERVICE: {
    label: "خدمة",
    icon: Wrench,
    iconClass: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
    chipClass: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
    activeClass: "border-violet-500/40 bg-violet-500/[0.07]",
  },
  NON_STOCK_ITEM: {
    label: "صنف غير مخزني",
    icon: Tag,
    iconClass: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
    chipClass: "bg-slate-500/12 text-slate-700 dark:text-slate-300",
    activeClass: "border-slate-500/40 bg-slate-500/[0.07]",
  },
  TRADED_GOOD: {
    label: "منتج تجاري",
    icon: ShoppingBag,
    iconClass: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
    chipClass: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
    activeClass: "border-indigo-500/40 bg-indigo-500/[0.07]",
  },
};

const FALLBACK_CLASS_TONE: ProductClassTone = {
  label: "صنف",
  icon: Box,
  iconClass: "bg-muted text-muted-foreground",
  chipClass: "bg-muted text-muted-foreground",
  activeClass: "border-primary/40 bg-primary/[0.06]",
};

export function productClassTone(itemClass: string | null | undefined): ProductClassTone {
  return (itemClass && PRODUCT_CLASS_TONES[itemClass]) || FALLBACK_CLASS_TONE;
}

/** شارة التصنيف: تُستخدم خارج المنتقي (جداول، رؤوس، تقارير). */
export function productClassBadgeClass(itemClass: string | null | undefined): string {
  return productClassTone(itemClass).chipClass;
}

export function productClassLabel(itemClass: string | null | undefined): string {
  return productClassTone(itemClass).label;
}
