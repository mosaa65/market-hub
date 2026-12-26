/**
 * تسميات أسباب فجوات تصنيف الأصناف (R6) المشتركة بين الخادم والواجهة.
 * منفصلة عن وحدات تنفيذ التقارير كي تستوردها الواجهة دون سحب منطق الخادم.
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
