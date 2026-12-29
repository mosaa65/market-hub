/**
 * قاموس عربي موحد للقيم الخام التي تصل من الخادم في خلايا التقارير.
 *
 * الجدول يعرض `column.valueMap[قيمة]` أولًا، ثم قاموس المفتاح هنا، ثم القاموس
 * العام. قيمة لا ترجمة لها تُعرض كما هي حتى لا يختفي شيء، ويكشفها اختبار
 * «لا نص لاتيني» حين تُضاف قيمة جديدة إلى قاعدة البيانات.
 */
import { PAYMENT_METHOD_CATALOG } from "@/lib/payments/payment-methods";

export const INVOICE_STATUS_LABELS: Record<string, string> = {
  draft: "مسودة",
  confirmed: "مؤكدة",
  completed: "مكتملة",
  cancelled: "ملغاة",
  returned: "مرتجعة",
  partially_returned: "مرتجعة جزئيًا",
  posted: "مرحّلة",
  paid: "مدفوعة",
  partially_paid: "مدفوعة جزئيًا",
  unpaid: "غير مدفوعة",
  overdue: "متأخرة",
  pending: "قيد الانتظار",
  in_transit: "قيد النقل",
  in_progress: "قيد التنفيذ",
  approved: "معتمدة",
  reversed: "معكوسة",
  superseded: "مُستبدَلة بتعديل",
  rejected: "مرفوضة",
  void: "ملغاة",
  voided: "ملغاة",
  canceled: "ملغاة",
};

export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  opening: "رصيد افتتاحي",
  purchase: "شراء",
  purchase_return: "مرتجع شراء",
  sale: "بيع",
  sale_return: "مرتجع بيع",
  adjustment: "تسوية جردية",
  adjustment_in: "تسوية بالزيادة",
  adjustment_out: "تسوية بالنقص",
  transfer_in: "تحويل وارد",
  transfer_out: "تحويل صادر",
  production_in: "إنتاج وارد",
  production_out: "صرف للإنتاج",
  receipt: "استلام",
  issue: "صرف",
  return_in: "مرتجع وارد",
  return_out: "مرتجع صادر",
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "نقدًا",
  card: "بطاقة",
  credit: "آجل",
  bank_transfer: "تحويل بنكي",
  cheque: "شيك",
  mobile_money: "محفظة إلكترونية",
  split: "دفع مجزأ",
  ...Object.fromEntries(
    PAYMENT_METHOD_CATALOG.flatMap((m) => [
      [m.id, m.nameAr],
      ...(m.legacyValue ? [[m.legacyValue, m.nameAr]] : []),
    ]),
  ),
};

export const COSTING_METHOD_LABELS: Record<string, string> = {
  MOVING_AVERAGE: "المتوسط المرجح",
  FIFO: "الوارد أولًا يصرف أولًا",
  STANDARD: "التكلفة المعيارية",
  NONE: "بدون تكلفة",
};

export const ITEM_NATURE_LABELS: Record<string, string> = { GOOD: "سلعة", SERVICE: "خدمة" };

export const ITEM_CLASS_LABELS: Record<string, string> = {
  RAW_MATERIAL: "مادة خام",
  FINISHED_GOOD: "منتج تام",
  BY_PRODUCT: "منتج ثانوي",
  SERVICE: "خدمة",
  NON_STOCK_ITEM: "صنف غير مخزني",
  PACKAGING: "مواد تغليف",
};

export const INVENTORY_POLICY_LABELS: Record<string, string> = {
  TRACKED: "متتبَّع",
  UNTRACKED: "غير متتبَّع",
  CUSTOMER_OWNED: "أمانة عميل",
};

/** أسباب فجوات التصنيف كما يكتبها العرض `item_classification_gaps`. */
export const CLASSIFICATION_GAP_REASON_LABELS: Record<string, string> = {
  "nature: service, class must be SERVICE": "صنف خدمي: يجب أن يكون تصنيفه «خدمة»",
  "policy: customer owned, class must be NON_STOCK_ITEM":
    "أمانة عميل: يجب أن يكون تصنيفه «صنف غير مخزني»",
  "policy: untracked, class must be SERVICE or NON_STOCK_ITEM":
    "غير متتبَّع: يجب أن يكون «خدمة» أو «صنف غير مخزني»",
  "sku: raw material prefix, class should be RAW_MATERIAL":
    "رمزه يبدأ ببادئة المواد الخام: يجب أن يكون «مادة خام»",
  "catalogue: bran is a by-product": "النخالة منتج ثانوي",
  "unclassified GOOD+TRACKED item": "سلعة متتبَّعة بلا تصنيف",
};

export const STOCK_STATUS_LABELS: Record<string, string> = {
  out_of_stock: "نافد",
  low_stock: "منخفض",
  slow_moving: "راكد",
  negative_balance: "رصيد سالب",
  available: "متوفر",
  no_min_level: "بلا حد أدنى",
};

/** تصنيف الحركة حسب الأيام منذ آخر صرف مؤثر (تقريرا الراكدة والمنتهية). */
export const MOVEMENT_CLASS_LABELS: Record<string, string> = {
  fast: "سريع الحركة",
  medium: "متوسط الحركة",
  slow: "بطيء الحركة",
  stagnant: "راكد",
  dead: "ميت",
  never_moved: "لم يتحرك أبداً",
  no_recent_usage: "لا صرف ضمن النافذة",
};

/** أساس الكمية المقترح طلبها. */
export const REPLENISHMENT_BASIS_LABELS: Record<string, string> = {
  min_level: "الحد الأدنى",
  consumption: "الاستهلاك ومدة التوريد",
  no_min_level: "سد العجز فقط (بلا حد أدنى)",
  not_needed: "المتوقع يكفي",
};

/** مصدر تكلفة الوحدة في تقريري صحة المخزون. */
export const HEALTH_COST_SOURCE_LABELS: Record<string, string> = {
  LAYER_AVERAGE: "متوسط طبقة التكلفة",
  LAST_UNIT_COST: "آخر تكلفة وحدة",
  NO_COST: "بلا تكلفة",
};

export const HEALTH_FLAG_LABELS: Record<string, string> = {
  review: "راجع قبل الطلب",
  mismatch: "طبقة التكلفة لا تطابق الرصيد",
  yes: "نعم",
};

export const BOOLEAN_LABELS: Record<string, string> = {
  true: "نعم",
  false: "لا",
};

export const RECONCILIATION_STATUS_LABELS: Record<string, string> = {
  POSTED: "مرحّل",
  REVERSED: "معكوس",
  DRAFT: "مسودة",
};

export const RECONCILIATION_HEALTH_LABELS: Record<string, string> = {
  healthy: "سليم",
  attention: "يحتاج مراجعة",
  MISSING_MOVEMENT: "حركة مخزون مفقودة",
  DUPLICATE_MOVEMENT: "حركة مخزون مكررة",
  MISSING_JOURNAL: "قيد محاسبي مفقود",
  DUPLICATE_JOURNAL: "قيد محاسبي مكرر",
  UNBALANCED_JOURNAL: "قيد غير متوازن",
  VALUE_MISMATCH: "فرق مطابقة قيمة",
  LEGACY_NO_SNAPSHOT: "بدون لقطة رصيد سابقة",
};

export const VARIANCE_TYPE_LABELS: Record<string, string> = {
  shortage: "عجز",
  surplus: "زيادة",
  matched: "مطابق",
};

export const VALUATION_SOURCE_LABELS: Record<string, string> = {
  LAYER_AVERAGE: "متوسط طبقة المستودع",
  NEGATIVE_LAYER_AVERAGE: "متوسط الرصيد السالب",
  LAST_UNIT_COST: "آخر تكلفة في المستودع",
  COMPANY_AVERAGE: "متوسط الشركة",
  MANUAL: "إدخال يدوي مصرح",
  ZERO: "صفر (بدون تكلفة)",
  LEGACY: "تقييم تاريخي قديم",
};

/** قاموس كل عمود معروف بمفتاحه في السجل. */
export const REPORT_VALUE_LABELS_BY_KEY: Record<string, Record<string, string>> = {
  attribution: { exclusive: "حصري", shared: "مشترك بين موردين" },
  collection_status: {
    settled: "مسدد بالكامل",
    partial: "تحصيل جزئي",
    unpaid: "غير مسدد",
    no_balance: "بلا رصيد",
  },
  status: INVOICE_STATUS_LABELS,
  stock_status: STOCK_STATUS_LABELS,
  invoice_status: INVOICE_STATUS_LABELS,
  payment_status: INVOICE_STATUS_LABELS,
  movement_type: MOVEMENT_TYPE_LABELS,
  kind: MOVEMENT_TYPE_LABELS,
  payment_method: PAYMENT_METHOD_LABELS,
  payment_method_name: PAYMENT_METHOD_LABELS,
  costing_method: COSTING_METHOD_LABELS,
  valuation_method: COSTING_METHOD_LABELS,
  document_status: INVOICE_STATUS_LABELS,
  journal_entry_status: INVOICE_STATUS_LABELS,
  item_nature: ITEM_NATURE_LABELS,
  item_class: ITEM_CLASS_LABELS,
  inventory_policy: INVENTORY_POLICY_LABELS,
  reason: CLASSIFICATION_GAP_REASON_LABELS,
  valuation_is_reference_based: BOOLEAN_LABELS,
  reconciliation_status: RECONCILIATION_STATUS_LABELS,
  health: RECONCILIATION_HEALTH_LABELS,
  variance_type: VARIANCE_TYPE_LABELS,
  valuation_source: VALUATION_SOURCE_LABELS,
  movement_class: MOVEMENT_CLASS_LABELS,
  replenishment_basis: REPLENISHMENT_BASIS_LABELS,
  cost_source: HEALTH_COST_SOURCE_LABELS,
  order_review_required: HEALTH_FLAG_LABELS,
  cost_layer_mismatch: HEALTH_FLAG_LABELS,
  active_elsewhere: HEALTH_FLAG_LABELS,
};

export type ReportBadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

/** لون شارة الحالة لكل قيمة خام معروفة. */
export const REPORT_BADGE_TONES: Record<string, ReportBadgeTone> = {
  draft: "neutral",
  confirmed: "info",
  completed: "success",
  posted: "success",
  paid: "success",
  settled: "success",
  partial: "warning",
  unpaid: "danger",
  no_balance: "neutral",
  cancelled: "danger",
  returned: "warning",
  partially_returned: "warning",
  overdue: "danger",
  out_of_stock: "danger",
  low_stock: "warning",
  slow_moving: "neutral",
  negative_balance: "danger",
  available: "success",
  no_min_level: "neutral",
  fast: "success",
  medium: "info",
  slow: "warning",
  stagnant: "warning",
  dead: "danger",
  never_moved: "danger",
  no_recent_usage: "neutral",
  review: "warning",
  mismatch: "warning",
  opening: "neutral",
  purchase: "success",
  sale: "info",
  sale_return: "warning",
  purchase_return: "warning",
  adjustment: "neutral",
  transfer_in: "success",
  transfer_out: "info",
  production_in: "success",
  production_out: "info",
};

/** يترجم قيمة خلية إلى العربية إن عُرفت؛ غير ذلك يعيدها كما هي. */
export function reportValueLabel(
  key: string,
  value: unknown,
  valueMap?: Record<string, string>,
): string {
  const raw = String(value);
  return valueMap?.[raw] ?? REPORT_VALUE_LABELS_BY_KEY[key]?.[raw] ?? raw;
}

/** يكشف أي حرف لاتيني في نص يراه المستخدم. */
export const LATIN_TEXT_RE = /[A-Za-z]/;
