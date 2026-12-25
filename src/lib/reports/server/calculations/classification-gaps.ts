/**
 * أسباب فجوات تصنيف الأصناف برموز ثابتة (R6).
 * نفس ترتيب الشروط في عرض `item_classification_gaps`، لكن الرمز يُحسب في الخادم
 * والواجهة تترجمه عبر `CLASSIFICATION_GAP_LABELS_AR` بدل النص الإنجليزي في العرض.
 */
export type ClassificationGapCode =
  | "missing_sku"
  | "service_class_mismatch"
  | "customer_owned_class_mismatch"
  | "untracked_class_mismatch"
  | "raw_material_class_mismatch"
  | "by_product_class_mismatch"
  | "unclassified";

export const CLASSIFICATION_GAP_LABELS_AR: Record<ClassificationGapCode, string> = {
  missing_sku: "بلا رمز صنف — التصنيف يحتاج تأكيداً يدوياً",
  service_class_mismatch: "صنف خدمي يجب أن يكون تصنيفه «خدمة»",
  customer_owned_class_mismatch: "صنف مملوك للعميل يجب أن يكون «غير مخزني»",
  untracked_class_mismatch: "صنف غير متتبع يجب أن يكون «خدمة» أو «غير مخزني»",
  raw_material_class_mismatch: "رمز مادة خام يجب أن يكون تصنيفه «مادة خام»",
  by_product_class_mismatch: "النخالة منتج ثانوي ويجب أن يكون تصنيفها «منتج ثانوي»",
  unclassified: "صنف مخزني متتبع بلا تصنيف",
};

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
