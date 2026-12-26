/**
 * حسابات تقارير الرقابة (R7): حالة الترحيل وسلامة القيد، والخصومات، وتوحيد السجل اليومي.
 * دوال نقية تُختبر دون قاعدة بيانات.
 */
import { round2 } from "../../rules";

export type PostingState = "posted" | "not_posted" | "never_posts" | "unbalanced";

export const POSTING_STATE_LABELS_AR: Record<PostingState, string> = {
  posted: "مرحّلة",
  not_posted: "غير مرحّلة",
  never_posts: "لا تُرحّل",
  unbalanced: "قيد غير متوازن",
};

const num = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/**
 * حالة ترحيل فاتورة من أعمدة القيد الخام: المسودة والملغاة والفاتورة الصفرية لا تُرحّل،
 * وما عداها مرحّل إن وُجد قيد، وغير متوازن إن اختلف المدين عن الدائن بأكثر من هللة.
 */
export function postingState(
  invoice: { status?: string | null; total?: unknown },
  entry: { total_debit?: unknown; total_credit?: unknown } | null | undefined,
): PostingState {
  if (entry) {
    return Math.abs(num(entry.total_debit) - num(entry.total_credit)) >= 0.005
      ? "unbalanced"
      : "posted";
  }
  if (invoice.status === "draft" || invoice.status === "cancelled") return "never_posts";
  if (num(invoice.total) === 0) return "never_posts";
  return "not_posted";
}

/** نسبة الخصم من الإجمالي قبل الخصم؛ فارغة إذا لم يكن هناك إجمالي. */
export function discountPercent(discount: unknown, subtotal: unknown): number | null {
  const base = num(subtotal);
  if (base <= 0) return null;
  return round2((num(discount) / base) * 100);
}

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

export interface OperationRow {
  id: string;
  occurred_at: string;
  operation_type: OperationType;
  document_number: string | null;
  party_name: string | null;
  amount: number;
  user_name: string | null;
  status: string | null;
  route_id: string;
}

/** صف واحد لكل مرتجع: صفوف المصدر لكل بند، ورأس المرتجع مكرر عليها. */
export function uniqueReturns<T extends { return_id: string }>(rows: Iterable<T>): T[] {
  const seen = new Map<string, T>();
  for (const row of rows) if (!seen.has(row.return_id)) seen.set(row.return_id, row);
  return [...seen.values()];
}

/** الفاتورة الملغاة تظهر كعملية «إلغاء» لا كبيع أو شراء. */
export function invoiceOperationType(kind: "sale" | "purchase", status?: string | null) {
  return status === "cancelled" ? "cancellation" : kind;
}

export function summarizeOperations(rows: OperationRow[]) {
  const counts: Record<string, number> = {};
  let amount = 0;
  for (const row of rows) {
    counts[row.operation_type] = (counts[row.operation_type] ?? 0) + 1;
    if (row.operation_type !== "cancellation") amount += row.amount;
  }
  return { counts, amount: round2(amount) };
}
