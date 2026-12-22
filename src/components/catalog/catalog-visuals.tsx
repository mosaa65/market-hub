/**
 * عناصر بصرية مشتركة لأبعاد الفهرس: أيقونة كل بعد وشاراته.
 */
import type { ReactNode } from "react";
import { Award, Car, CarFront, Folder, FolderOpen, FolderTree, Globe2, Tag } from "lucide-react";

import type { CatalogTab } from "@/lib/catalog/catalog-registry";

export function dimensionIcon(tab: CatalogTab, className = "size-4"): ReactNode {
  switch (tab) {
    case "categories":
      return <FolderTree className={className} />;
    case "brands":
      return <Tag className={className} />;
    case "origins":
      return <Globe2 className={className} />;
    case "qualities":
      return <Award className={className} />;
    case "makes":
      return <Car className={className} />;
    case "models":
      return <CarFront className={className} />;
  }
}

/** أيقونة عقدة الشجرة حسب مستواها. */
export function categoryLevelIcon(depth: number, className = "size-4"): ReactNode {
  if (depth === 0) return <FolderTree className={className} />;
  if (depth === 1) return <FolderOpen className={className} />;
  return <Folder className={className} />;
}

export const CATEGORY_LEVEL_TONES = [
  "bg-primary/12 text-primary",
  "bg-sky-500/10 text-sky-600 dark:text-sky-300",
  "bg-slate-500/10 text-slate-600 dark:text-slate-300",
];

export function categoryLevelLabel(depth: number, ar = true): string {
  if (depth === 0) return ar ? "مجموعة رئيسية" : "Group";
  if (depth === 1) return ar ? "تصنيف" : "Category";
  return ar ? "تصنيف فرعي" : "Sub-category";
}
