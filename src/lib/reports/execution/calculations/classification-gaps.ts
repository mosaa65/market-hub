/**
 * أسباب فجوات تصنيف الأصناف برموز ثابتة (R6).
 * نفس ترتيب الشروط في عرض `item_classification_gaps`، لكن الرمز يُحسب في الخادم
 * والواجهة تترجمه عبر `CLASSIFICATION_GAP_LABELS_AR` بدل النص الإنجليزي في العرض.
 */
import type { ClassificationGapCode } from "../../labels/classification-gap-labels";

export {
  CLASSIFICATION_GAP_LABELS_AR,
  type ClassificationGapCode,
} from "../../labels/classification-gap-labels";

export function classificationGapCode(item: {
  sku?: string | null;
  item_nature?: string | null;
  inventory_policy?: string | null;
}): ClassificationGapCode {
  const sku = (item.sku ?? "").trim();
  if (!sku) return "missing_sku";
  if (item.item_nature === "SERVICE") return "service_class_mismatch";
  if (item.inventory_policy === "CUSTOMER_OWNED") return "customer_owned_class_mismatch";
  if (item.inventory_policy === "UNTRACKED") return "untracked_class_mismatch";
  if (sku.startsWith("RM-")) return "raw_material_class_mismatch";
  if (sku === "FG-BRAN-40") return "by_product_class_mismatch";
  return "unclassified";
}
