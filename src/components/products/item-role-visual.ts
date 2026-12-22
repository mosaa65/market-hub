/**
 * item-role-visual — أيقونة ولون دور الصنف، في موضع واحد للنظام كله.
 *
 * الدور (`item_class`) هو ما يميّز الصنف في المستند: منتج تام، مادة أولية،
 * مواد تعبئة… فالأيقونة تعبّر عن الدور لا عن نشاط بعينه. المادة الأولية قد
 * تكون حبوباً أو ديزلاً أو قماشاً، لذلك لا تُستخدم أيقونة السنبلة هنا.
 *
 * الألوان نفسها ألوان `ITEM_ROLE_STYLES` (شارة الدور) حتى تتطابق الأيقونة
 * الدائرية مع الشارة بجانب الاسم في كل الشاشات.
 *
 * الملف منفصل عن المكوّن لأن قاعدة React Refresh تمنع تصدير غير المكوّنات من
 * ملف مكوّن.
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
import { resolveItemClass } from "@/components/item-role-badge";

export interface ItemRoleVisual {
  icon: LucideIcon;
  /** الدائرة في حالتها العادية: تدرّج شفاف + حلقة رفيعة + لون الأيقونة. */
  avatarClass: string;
  /** الدائرة عند تحديد الصف (لوحة المفاتيح أو المؤشر). */
  avatarActiveClass: string;
}

const VISUALS: Record<string, ItemRoleVisual> = {
  FINISHED_GOOD: {
    icon: PackageCheck,
    avatarClass:
      "bg-gradient-to-br from-emerald-400/25 to-emerald-500/5 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300",
    avatarActiveClass:
      "bg-gradient-to-br from-emerald-500 to-emerald-600 text-white ring-emerald-500/40 shadow-emerald-500/25",
  },
  RAW_MATERIAL: {
    icon: Cylinder,
    avatarClass:
      "bg-gradient-to-br from-amber-400/25 to-amber-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300",
    avatarActiveClass:
      "bg-gradient-to-br from-amber-500 to-amber-600 text-white ring-amber-500/40 shadow-amber-500/25",
  },
  PACKAGING: {
    icon: PackageOpen,
    avatarClass:
      "bg-gradient-to-br from-cyan-400/25 to-cyan-500/5 text-cyan-700 ring-cyan-500/25 dark:text-cyan-300",
    avatarActiveClass:
      "bg-gradient-to-br from-cyan-500 to-cyan-600 text-white ring-cyan-500/40 shadow-cyan-500/25",
  },
  BY_PRODUCT: {
    icon: Recycle,
    avatarClass:
      "bg-gradient-to-br from-orange-400/25 to-orange-500/5 text-orange-600 ring-orange-500/25 dark:text-orange-300",
    avatarActiveClass:
      "bg-gradient-to-br from-orange-500 to-orange-600 text-white ring-orange-500/40 shadow-orange-500/25",
  },
  SERVICE: {
    icon: Wrench,
    avatarClass:
      "bg-gradient-to-br from-violet-400/25 to-violet-500/5 text-violet-600 ring-violet-500/25 dark:text-violet-300",
    avatarActiveClass:
      "bg-gradient-to-br from-violet-500 to-violet-600 text-white ring-violet-500/40 shadow-violet-500/25",
  },
  NON_STOCK_ITEM: {
    icon: Tag,
    avatarClass:
      "bg-gradient-to-br from-slate-400/25 to-slate-500/5 text-slate-600 ring-slate-500/25 dark:text-slate-300",
    avatarActiveClass:
      "bg-gradient-to-br from-slate-500 to-slate-600 text-white ring-slate-500/40 shadow-slate-500/25",
  },
  TRADED_GOOD: {
    icon: ShoppingBag,
    avatarClass:
      "bg-gradient-to-br from-indigo-400/25 to-indigo-500/5 text-indigo-600 ring-indigo-500/25 dark:text-indigo-300",
    avatarActiveClass:
      "bg-gradient-to-br from-indigo-500 to-indigo-600 text-white ring-indigo-500/40 shadow-indigo-500/25",
  },
};

const FALLBACK_VISUAL: ItemRoleVisual = {
  icon: Box,
  avatarClass:
    "bg-gradient-to-br from-slate-300/30 to-slate-400/5 text-muted-foreground ring-border/70",
  avatarActiveClass:
    "bg-gradient-to-br from-primary to-primary/80 text-primary-foreground ring-primary/40 shadow-primary/25",
};

export function itemRoleVisual(
  itemClass: string | null | undefined,
  itemNature?: string | null,
  inventoryPolicy?: string | null,
): ItemRoleVisual {
  if (itemClass && VISUALS[itemClass]) return VISUALS[itemClass];
  const resolved = resolveItemClass(itemClass, itemNature, inventoryPolicy);
  return (resolved && VISUALS[resolved]) || FALLBACK_VISUAL;
}
