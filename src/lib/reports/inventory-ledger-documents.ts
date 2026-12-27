/**
 * ربط حركات المخزون بمستنداتها التجارية الأصلية وقيود دفتر الأستاذ العام.
 *
 * يعيد استخدام `movementDocumentTarget` من خدمة المستندات المعتمدة دون إنشاء
 * نظام موازٍ، ويحوّل المراجع التقنية (مثل production_output:UUID) إلى أسماء عربية
 * واضحة وأرقام مستندات فعلية وروابط مباشرة قابلة للفتح في النظام.
 */
import {
  movementDocumentTarget,
  type MovementDocumentSource,
} from "@/domains/inventory/services/stock-movement-documents";
import { journalSourceLabel } from "@/lib/accounting/journal-source-labels";

export interface InventoryDocumentLink {
  to: string;
  search?: Record<string, string>;
}

export interface InventoryDocumentDescriptor {
  sourceType: string;
  sourceId: string | null;
  table: string | null;
  numberColumn: string | null;
  statusColumn: string | null;
  typeLabelAr: string;
  link: InventoryDocumentLink | null;
  isReversal: boolean;
}

/** خريطة الجداول التي تحمل عمود status في قاعدة البيانات الفعلية. */
export const DOCUMENT_STATUS_COLUMNS: Record<string, string | null> = {
  sales_invoices: "status",
  sales_returns: "status",
  purchase_invoices: "status",
  purchase_returns: "status",
  stock_adjustments: null, // جدول التسويات ليس له عمود status في DDL الأساسي (الحركات المنشأة مرحلة فعليًا)
  stock_transfers: "status",
  opening_balance_documents: "status",
  production_orders: "status",
  milling_service_documents: "status",
};

/** حالات المستندات الملغاة أو المعكوسة التي لا تُحتسب كحركات نافذة مستقلة. */
export const CANCELLED_DOCUMENT_STATUSES = new Set([
  "cancelled",
  "canceled",
  "void",
  "voided",
  "reversed",
  "superseded",
  "rejected",
]);

/** ترجمة حالات المستندات المخزنية والتجارية إلى العربية. */
export const DOCUMENT_STATUS_LABELS_AR: Record<string, string> = {
  draft: "مسودة",
  pending: "قيد الانتظار",
  in_transit: "قيد النقل",
  confirmed: "مؤكدة",
  completed: "مكتملة",
  posted: "مرحّلة",
  approved: "معتمدة",
  paid: "مدفوعة",
  partially_paid: "مدفوعة جزئيًا",
  unpaid: "غير مدفوعة",
  overdue: "متأخرة",
  returned: "مرتجعة",
  partially_returned: "مرتجعة جزئيًا",
  cancelled: "ملغاة",
  canceled: "ملغاة",
  void: "ملغاة",
  voided: "ملغاة",
  reversed: "معكوسة",
  superseded: "مُستبدَلة بتعديل",
  rejected: "مرفوضة",
  archived: "مؤرشفة",
  in_progress: "قيد التنفيذ",
};

const SOURCE_TYPE_AR_OVERRIDES: Record<string, string> = {
  sales_invoice: "فاتورة بيع",
  sales_invoice_edit_reversal: "عكس تعديل فاتورة بيع",
  sales_return: "مرتجع بيع",
  purchase: "فاتورة شراء",
  purchase_invoice: "فاتورة شراء",
  purchase_invoice_edit_reversal: "عكس تعديل فاتورة شراء",
  purchase_return: "مرتجع شراء",
  stock_adjustment: "تسوية جردية",
  stock_opening: "رصيد افتتاحي",
  stock_transfer: "تحويل مستودعي",
  stock_conversion: "تحويل وحدات مخزنية",
  opening_balance: "رصيد افتتاحي",
  opening_balance_reversal: "عكس رصيد افتتاحي",
  opening_balance_adjustment: "تسوية رصيد افتتاحي",
  opening_balance_adjustment_reversal: "عكس تسوية رصيد افتتاحي",
  production: "أمر إنتاج",
  production_order: "أمر إنتاج",
  production_material: "استهلاك مواد إنتاج",
  production_material_issue: "استهلاك مواد إنتاج",
  production_output: "إنتاج وارد",
  production_reversal: "عكس أمر إنتاج",
  production_reversal_output: "عكس إنتاج وارد",
  production_reversal_material: "عكس استهلاك مواد إنتاج",
  production_order_edit_reversal: "عكس تعديل أمر إنتاج",
  production_order_superseded: "نسخة أمر إنتاج مُستبدَلة",
  milling_service_document: "سند خدمة طحن",
  milling_fuel: "صرف وقود طحن",
  milling_fuel_reversal: "عكس صرف وقود طحن",
  milling_packaging: "صرف مواد تعبئة",
  milling_packaging_reversal: "عكس مواد تعبئة",
  milling_packaging_exchange: "استبدال عبوات طحن",
  direct_stock_in: "إدخال مخزون مباشر",
  batch_adjustment: "تسوية تشغيلة",
  batch_deletion: "حذف تشغيلة",
  custody_intake: "استلام أمانة عميل",
  custody_delivery: "تسليم أمانة عميل",
};

/** خريطة نوع الحركة القديم إلى وصف عربي احتياطي عند غياب source_type. */
const MOVEMENT_TYPE_FALLBACK_DOC_AR: Record<string, string> = {
  purchase: "فاتورة شراء",
  purchase_return: "مرتجع شراء",
  sale: "فاتورة بيع",
  sale_return: "مرتجع بيع",
  adjustment: "تسوية جردية",
  transfer_in: "تحويل مستودعي",
  transfer_out: "تحويل مستودعي",
  opening: "رصيد افتتاحي",
  production_in: "إنتاج وارد",
  production_out: "استهلاك مواد إنتاج",
};

export function documentStatusLabelAr(status: string | null | undefined): string {
  if (!status) return "مرحّلة";
  const normalized = status.trim().toLowerCase();
  return DOCUMENT_STATUS_LABELS_AR[normalized] ?? status;
}

export function isCancelledDocumentStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return CANCELLED_DOCUMENT_STATUSES.has(status.trim().toLowerCase());
}

/**
 * استخراج source_type و source_id من المرجع التقني عند غياب الأعمدة الصريحة
 * (مثل production_output:550e8400-e29b-41d4-a716-446655440000).
 */
export function parseTechnicalReference(reference: string | null | undefined): {
  type: string | null;
  id: string | null;
} {
  if (!reference) return { type: null, id: null };
  const trimmed = reference.trim();
  const idx = trimmed.indexOf(":");
  if (idx <= 0) return { type: null, id: null };
  const type = trimmed.slice(0, idx).trim();
  const idPart = trimmed.slice(idx + 1).trim();
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return {
    type: type || null,
    id: uuidRe.test(idPart) ? idPart : null,
  };
}

export function isReversalSourceType(sourceType: string | null | undefined): boolean {
  if (!sourceType) return false;
  return /_reversal$|_superseded$/i.test(sourceType);
}

/** تحديد نوع المستند بالعربية من مصدر الحركة، بدون عرض مراجع تقنية للمستخدم. */
export function documentTypeLabelAr(
  sourceType: string | null | undefined,
  movementType?: string | null,
): string {
  const key = (sourceType ?? "").trim().toLowerCase();
  if (key && SOURCE_TYPE_AR_OVERRIDES[key]) return SOURCE_TYPE_AR_OVERRIDES[key];
  if (key) {
    const label = journalSourceLabel(key, "ar");
    if (label && label !== key) return label;
  }
  const mType = (movementType ?? "").trim().toLowerCase();
  if (mType && MOVEMENT_TYPE_FALLBACK_DOC_AR[mType]) {
    return MOVEMENT_TYPE_FALLBACK_DOC_AR[mType];
  }
  return "حركة مخزنية";
}

/** توليد رابط مباشر لفتح المستند الأصلي في واجهة Vortex ERP وفق المسارات الفعلية. */
export function resolveDocumentLink(
  table: string | null,
  id: string | null,
): InventoryDocumentLink | null {
  if (!table || !id) return null;
  switch (table) {
    case "sales_invoices":
      return { to: "/sales", search: { invoiceId: id } };
    case "sales_returns":
      return { to: "/sales-returns", search: { returnId: id } };
    case "purchase_invoices":
      return { to: "/purchases", search: { invoiceId: id } };
    case "purchase_returns":
      return { to: "/purchase-returns", search: { returnId: id } };
    case "stock_adjustments":
      return { to: "/settlements" };
    case "stock_transfers":
      return { to: "/transfers" };
    case "opening_balance_documents":
      return { to: "/opening-balances" };
    case "production_orders":
      return { to: "/production/orders" };
    case "milling_service_documents":
      return { to: "/milling/operations" };
    default:
      return null;
  }
}

/** توليد رابط فتح القيد المحاسبي في شاشة اليومية/الأستاذ العام. */
export function resolveJournalEntryLink(
  entryDate?: string | null,
): InventoryDocumentLink {
  const search: Record<string, string> = {};
  if (entryDate && /^\d{4}-\d{2}-\d{2}/.test(entryDate)) {
    search.date = entryDate.slice(0, 10);
  }
  return { to: "/daily-journal", search: Object.keys(search).length ? search : undefined };
}

/** بناء وصف كامل للمستند المرتبط بحركة المخزون. */
export function describeMovementDocument(
  row: MovementDocumentSource & {
    movement_type?: string | null;
    reference?: string | null;
  },
): InventoryDocumentDescriptor {
  const parsed = parseTechnicalReference(row.reference);
  const normalizedSource: MovementDocumentSource = {
    source_type: row.source_type ?? row.reference_type ?? parsed.type,
    source_id: row.source_id ?? row.reference_id ?? parsed.id,
    reference_type: row.reference_type ?? parsed.type,
    reference_id: row.reference_id ?? parsed.id,
    production_order_id: row.production_order_id ?? null,
  };
  const target = movementDocumentTarget(normalizedSource);
  const sourceType = normalizedSource.source_type ?? row.movement_type ?? "";
  const sourceId = target?.id ?? normalizedSource.source_id ?? null;
  const table = target?.table ?? null;
  return {
    sourceType,
    sourceId,
    table,
    numberColumn: target?.numberColumn ?? null,
    statusColumn: table ? (DOCUMENT_STATUS_COLUMNS[table] ?? null) : null,
    typeLabelAr: documentTypeLabelAr(sourceType, row.movement_type),
    link: resolveDocumentLink(table, sourceId),
    isReversal: isReversalSourceType(sourceType),
  };
}

/** خيارات فلتر نوع المستند في واجهة تقرير كشف حركة الصنف. */
export const INVENTORY_DOCUMENT_TYPE_OPTIONS: Array<{ value: string; labelAr: string }> = [
  { value: "sales_invoice", labelAr: "فاتورة بيع" },
  { value: "purchase_invoice", labelAr: "فاتورة شراء" },
  { value: "sales_return", labelAr: "مرتجع بيع" },
  { value: "purchase_return", labelAr: "مرتجع شراء" },
  { value: "stock_adjustment", labelAr: "تسوية جردية" },
  { value: "stock_transfer", labelAr: "تحويل مستودعي" },
  { value: "opening_balance", labelAr: "رصيد افتتاحي" },
  { value: "production_order", labelAr: "أمر إنتاج" },
  { value: "production_output", labelAr: "إنتاج وارد" },
  { value: "production_material", labelAr: "استهلاك مواد إنتاج" },
  { value: "milling_service_document", labelAr: "سند خدمة طحن" },
];

/** خيارات فلتر نوع الحركة في واجهة تقرير كشف حركة الصنف. */
export const INVENTORY_MOVEMENT_TYPE_OPTIONS: Array<{ value: string; labelAr: string }> = [
  { value: "purchase", labelAr: "شراء" },
  { value: "sale", labelAr: "بيع" },
  { value: "sale_return", labelAr: "مرتجع بيع" },
  { value: "purchase_return", labelAr: "مرتجع شراء" },
  { value: "adjustment", labelAr: "تسوية جردية" },
  { value: "transfer_in", labelAr: "تحويل وارد" },
  { value: "transfer_out", labelAr: "تحويل صادر" },
  { value: "production_in", labelAr: "إنتاج وارد" },
  { value: "production_out", labelAr: "استهلاك مواد إنتاج" },
  { value: "opening", labelAr: "رصيد افتتاحي" },
];

/** خيارات فلتر حالة المستند. */
export const INVENTORY_DOCUMENT_STATUS_OPTIONS: Array<{ value: string; labelAr: string }> = [
  { value: "posted", labelAr: "مرحّلة" },
  { value: "completed", labelAr: "مكتملة" },
  { value: "confirmed", labelAr: "مؤكدة" },
  { value: "paid", labelAr: "مدفوعة" },
  { value: "partially_paid", labelAr: "مدفوعة جزئيًا" },
  { value: "in_transit", labelAr: "قيد النقل" },
  { value: "draft", labelAr: "مسودة" },
  { value: "cancelled", labelAr: "ملغاة" },
  { value: "reversed", labelAr: "معكوسة" },
  { value: "superseded", labelAr: "مُستبدَلة بتعديل" },
];
