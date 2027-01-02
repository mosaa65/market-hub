/**
 * Market-Hub ERP — How an item's role is shown, in one place.
 *
 * WHY THIS EXISTS
 * ---------------
 * The data model already separates what a thing IS from what it DOES:
 *
 *   item_nature        GOOD | SERVICE        — is it sellable stock or a service
 *   inventory_policy   TRACKED | UNTRACKED | CUSTOMER_OWNED
 *   item_class         RAW_MATERIAL | FINISHED_GOOD | BY_PRODUCT |
 *                      SERVICE | NON_STOCK_ITEM  — what role it plays
 *
 * These labels are the general ERP vocabulary. Activity-specific workflows
 * may present more specific wording in their own screens, but a shared product
 * form must not assume that every business is a mill.
 */
import type { ReactNode } from "react";

export type ItemClass =
  "RAW_MATERIAL" | "FINISHED_GOOD" | "BY_PRODUCT" | "SERVICE" | "NON_STOCK_ITEM" | "PACKAGING";

export interface ItemRoleStyle {
  labelAr: string;
  labelEn: string;
  /** Tailwind classes. Kept literal so the JIT compiler can see them. */
  chip: string;
  dot: string;
  /** A short glyph so the distinction survives a narrow column. */
  mark: string;
}

export const ITEM_ROLE_STYLES: Record<ItemClass, ItemRoleStyle> = {
  RAW_MATERIAL: {
    labelAr: "مادة أولية",
    labelEn: "Raw material",
    chip: "bg-amber-500/15 text-amber-600 border-amber-500/30 dark:text-amber-300",
    dot: "bg-amber-500",
    mark: "◆",
  },
  FINISHED_GOOD: {
    labelAr: "منتج تام",
    labelEn: "Finished good",
    chip: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30 dark:text-emerald-300",
    dot: "bg-emerald-500",
    mark: "●",
  },
  BY_PRODUCT: {
    labelAr: "ناتج ثانوي",
    labelEn: "By-product",
    chip: "bg-orange-500/15 text-orange-600 border-orange-500/30 dark:text-orange-300",
    dot: "bg-orange-500",
    mark: "◐",
  },
  SERVICE: {
    labelAr: "خدمة",
    labelEn: "Service",
    chip: "bg-violet-500/15 text-violet-600 border-violet-500/30 dark:text-violet-300",
    dot: "bg-violet-500",
    mark: "◇",
  },
  NON_STOCK_ITEM: {
    labelAr: "صنف غير مخزني",
    labelEn: "Non-stock item",
    chip: "bg-slate-500/15 text-slate-600 border-slate-500/30 dark:text-slate-300",
    dot: "bg-slate-500",
    mark: "○",
  },
  PACKAGING: {
    labelAr: "مواد تعبئة",
    labelEn: "Packaging materials",
    chip: "bg-cyan-500/15 text-cyan-700 border-cyan-500/30 dark:text-cyan-300",
    dot: "bg-cyan-500",
    mark: "□",
  },
};

const UNCLASSIFIED_ROLE_STYLE: ItemRoleStyle = {
  labelAr: "غير مصنف",
  labelEn: "Unclassified",
  chip: "bg-slate-500/10 text-slate-600 border-slate-500/25 dark:text-slate-300",
  dot: "bg-slate-400",
  mark: "?",
};

/**
 * Resolves the stored item role. Legacy service/customer-owned products can
 * still be inferred from their other policy fields; missing classification is
 * intentionally neutral instead of being presented as a finished good.
 */
export function resolveItemClass(
  itemClass: string | null | undefined,
  itemNature: string | null | undefined,
  inventoryPolicy: string | null | undefined,
): ItemClass | null {
  if (itemClass && itemClass in ITEM_ROLE_STYLES) return itemClass as ItemClass;
  if (itemNature === "SERVICE") return "SERVICE";
  if (inventoryPolicy === "CUSTOMER_OWNED") return "RAW_MATERIAL";
  return null;
}

export function itemRoleStyle(
  itemClass: string | null | undefined,
  itemNature?: string | null,
  inventoryPolicy?: string | null,
): ItemRoleStyle {
  const resolved = resolveItemClass(itemClass, itemNature, inventoryPolicy);
  return resolved ? ITEM_ROLE_STYLES[resolved] : UNCLASSIFIED_ROLE_STYLE;
}

export function itemRoleLabel(
  itemClass: string | null | undefined,
  itemNature?: string | null,
  inventoryPolicy?: string | null,
  isRtl = true,
): string {
  const s = itemRoleStyle(itemClass, itemNature, inventoryPolicy);
  return isRtl ? s.labelAr : s.labelEn;
}

/** The coloured role badge used in table cells and cards. */
export function ItemRoleBadge({
  itemClass,
  itemNature,
  inventoryPolicy,
  isRtl = true,
  compact = false,
  iconOnly = false,
}: {
  itemClass?: string | null;
  itemNature?: string | null;
  inventoryPolicy?: string | null;
  isRtl?: boolean;
  compact?: boolean;
  /** Render only the role mark while preserving its accessible name. */
  iconOnly?: boolean;
}): ReactNode {
  const style = itemRoleStyle(itemClass, itemNature, inventoryPolicy);
  const label = isRtl ? style.labelAr : style.labelEn;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border text-[10px] font-semibold whitespace-nowrap ${
        iconOnly
          ? "size-5 justify-center p-0"
          : compact
            ? "size-6 justify-center p-0 sm:size-auto sm:px-2 sm:py-0.5"
            : "px-2 py-0.5"
      } ${style.chip}`}
      title={label}
      aria-label={label}
      role="img"
    >
      <span className="text-[9px] leading-none" aria-hidden>
        {style.mark}
      </span>
      {/*
        على البطاقات يُرسَل compact لتوفير المساحة، لكن إخفاء النص تماماً
        يترك رمزاً ملوّناً لا يُعرف معناه إلا بتمرير المؤشر. الرمز يبقى،
        والنص يظهر على الشاشات العرضية حيث تسمح المساحة بالقراءة.
      */}
      <span className={iconOnly ? "sr-only" : compact ? "sr-only sm:not-sr-only" : undefined}>
        {label}
      </span>
    </span>
  );
}

/** A bare colour dot, for dense tables where a full chip would crowd the row. */
function ItemRoleDot({
  itemClass,
  itemNature,
  inventoryPolicy,
  isRtl = true,
}: {
  itemClass?: string | null;
  itemNature?: string | null;
  inventoryPolicy?: string | null;
  isRtl?: boolean;
}): ReactNode {
  const style = itemRoleStyle(itemClass, itemNature, inventoryPolicy);
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${style.dot}`}
      title={isRtl ? style.labelAr : style.labelEn}
    />
  );
}
