/**
 * تسميات تقارير الرقابة (R7) المشتركة بين الخادم والواجهة.
 * منفصلة عن وحدات تنفيذ التقارير كي تستوردها الواجهة دون سحب منطق الخادم.
 */
export type PostingState = "posted" | "not_posted" | "never_posts" | "unbalanced";

export const POSTING_STATE_LABELS_AR: Record<PostingState, string> = {
  posted: "مرحّلة",
  not_posted: "غير مرحّلة",
  never_posts: "لا تُرحّل",
  unbalanced: "قيد غير متوازن",
};

export type OperationType =
  | "sale"
  | "purchase"
  | "sale_return"
  | "purchase_return"
  | "receipt"
  | "supplier_payment"
  | "cancellation";

export const OPERATION_TYPE_LABELS_AR: Record<OperationType, string> = {
  sale: "فاتورة بيع",
  purchase: "فاتورة شراء",
  sale_return: "مرتجع مبيعات",
  purchase_return: "مرتجع مشتريات",
  receipt: "سند قبض",
  supplier_payment: "سند صرف لمورد",
  cancellation: "إلغاء",
};
