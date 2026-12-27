/**
 * منطق عرض نافذة «تمت العملية بنجاح» (سند ما بعد البيع/الشراء/القبض/الصرف).
 *
 * دوال نقية بلا React حتى تُختبر مباشرة: من هو الطرف (عميل/مورد/موظف)، وما نوع
 * المستند، وكيف يُكتب سطر المتبقي بدلالته الصحيحة:
 * - العميل: الموجب «متبقي على العميل»، السالب «رصيد دائن للعميل».
 * - المورد: الموجب «متبقي للمورد» (مستحق له علينا)، السالب «متبقي على المورد».
 */
import type { CommunicationEventType } from "@/lib/communication";

export type SuccessPartyRole = "customer" | "supplier" | "employee";

export type SuccessDocumentKind =
  "sale" | "purchase" | "receipt" | "supplier_payment" | "milling" | "payroll" | "generic";

export type SettlementTone = "due" | "partial" | "credit" | "settled";

export interface SettlementLine {
  label: string;
  /** المبلغ المطلق المعروض، أو null عند الاكتفاء بالشارة (مسدد بالكامل). */
  value: number | null;
  badge: string;
  tone: SettlementTone;
}

export const SETTLEMENT_TONE_CLASS: Record<SettlementTone, string> = {
  due: "text-rose-600 dark:text-rose-400",
  partial: "text-amber-600 dark:text-amber-400",
  credit: "text-emerald-600 dark:text-emerald-400",
  settled: "text-emerald-600 dark:text-emerald-400",
};

const EPSILON = 0.005;

const SUPPLIER_EVENTS = new Set<CommunicationEventType>([
  "purchase_invoice_share",
  "supplier_notice",
  "supplier_payment_voucher",
]);
const EMPLOYEE_EVENTS = new Set<CommunicationEventType>(["payroll_payment", "employee_payment"]);
const MILLING_EVENTS = new Set<CommunicationEventType>([
  "milling_document_share",
  "milling_intake",
  "milling_processing",
  "milling_delivery",
]);
const SALE_EVENTS = new Set<CommunicationEventType>([
  "invoice_created",
  "invoice_share",
  "sales_invoice_created",
  "sales_invoice_share",
]);
const RECEIPT_EVENTS = new Set<CommunicationEventType>([
  "payment_received",
  "customer_payment_received",
]);

export function resolvePartyRole(event?: CommunicationEventType | null): SuccessPartyRole {
  if (event && SUPPLIER_EVENTS.has(event)) return "supplier";
  if (event && EMPLOYEE_EVENTS.has(event)) return "employee";
  return "customer";
}

export function resolveDocumentKind(input: {
  event?: CommunicationEventType | null;
  hasInvoice: boolean;
  hasPayment: boolean;
}): SuccessDocumentKind {
  const { event, hasInvoice, hasPayment } = input;
  if (event && MILLING_EVENTS.has(event)) return "milling";
  if (event && EMPLOYEE_EVENTS.has(event)) return "payroll";
  if (event === "purchase_invoice_share" && hasInvoice) return "purchase";
  if (event === "supplier_payment_voucher") return "supplier_payment";
  if (event && SALE_EVENTS.has(event) && hasInvoice) return "sale";
  if (event && RECEIPT_EVENTS.has(event) && !hasInvoice) return "receipt";
  if (hasInvoice) return "sale";
  if (hasPayment) return "receipt";
  return "generic";
}

export function partyLabelFor(role: SuccessPartyRole, isAr: boolean): string {
  if (role === "supplier") return isAr ? "المورد" : "Supplier";
  if (role === "employee") return isAr ? "الموظف" : "Employee";
  return isAr ? "العميل" : "Customer";
}

export function heroLabelFor(
  kind: SuccessDocumentKind,
  direction: "in" | "out" | "neutral",
  isAr: boolean,
): string {
  switch (kind) {
    case "sale":
      return isAr ? "إجمالي فاتورة البيع" : "Sales invoice total";
    case "purchase":
      return isAr ? "إجمالي فاتورة المشتريات" : "Purchase invoice total";
    case "receipt":
      return isAr ? "المبلغ المقبوض" : "Amount received";
    case "supplier_payment":
      return isAr ? "المبلغ المصروف" : "Amount paid";
    default:
      if (direction === "in") return isAr ? "المبلغ المقبوض" : "Amount received";
      if (direction === "out") return isAr ? "المبلغ المصروف" : "Amount paid";
      return isAr ? "قيمة المستند" : "Document amount";
  }
}

/** سطر المتبقي من الفاتورة نفسها: على العميل في البيع، وللمورد في الشراء. */
export function invoiceSettlementLine(input: {
  total: number;
  paid: number;
  remaining: number;
  role: SuccessPartyRole;
  isAr: boolean;
}): SettlementLine {
  const { total, paid, remaining, role, isAr } = input;
  if (!Number.isFinite(remaining) || remaining <= EPSILON) {
    return {
      label: isAr ? "حالة السداد" : "Payment status",
      value: null,
      badge: isAr ? "مسددة بالكامل" : "Fully paid",
      tone: "settled",
    };
  }
  const partial = paid > EPSILON && remaining < total - EPSILON;
  const badge = partial ? (isAr ? "سداد جزئي" : "Partial") : isAr ? "آجل" : "On credit";
  const label =
    role === "supplier"
      ? isAr
        ? "المتبقي للمورد"
        : "Remaining to supplier"
      : isAr
        ? "المتبقي على العميل"
        : "Remaining on customer";
  return { label, value: Math.abs(remaining), badge, tone: partial ? "partial" : "due" };
}

/**
 * رصيد حساب الطرف بدلالته (العميل: موجب = عليه. المورد: موجب = له علينا).
 * `afterOperation` يكتب «المتبقي» بعد سند، وإلا «رصيد حساب ...».
 */
export function partyBalanceLine(input: {
  balance: number;
  role: SuccessPartyRole;
  isAr: boolean;
  afterOperation?: boolean;
}): SettlementLine {
  const { balance, role, isAr, afterOperation = true } = input;
  const name = partyLabelFor(role, isAr);
  if (!Number.isFinite(balance) || Math.abs(balance) < EPSILON) {
    return {
      label: isAr ? `رصيد ${name}` : `${name} balance`,
      value: null,
      badge: isAr ? "مسدد بالكامل" : "Settled",
      tone: "settled",
    };
  }
  const amount = Math.abs(balance);
  if (role === "supplier") {
    if (balance > 0) {
      return {
        label: afterOperation
          ? isAr
            ? "المتبقي للمورد"
            : "Remaining to supplier"
          : isAr
            ? "رصيد حساب المورد"
            : "Supplier balance",
        value: amount,
        badge: isAr ? "له" : "Payable",
        tone: "partial",
      };
    }
    return {
      label: afterOperation
        ? isAr
          ? "المتبقي على المورد"
          : "Remaining on supplier"
        : isAr
          ? "رصيد حساب المورد"
          : "Supplier balance",
      value: amount,
      badge: isAr ? "عليه" : "Receivable",
      tone: "credit",
    };
  }
  if (balance > 0) {
    return {
      label: afterOperation
        ? isAr
          ? `المتبقي على ${name}`
          : `Remaining on ${name.toLowerCase()}`
        : isAr
          ? `رصيد حساب ${name}`
          : `${name} balance`,
      value: amount,
      badge: isAr ? "عليه" : "Due",
      tone: afterOperation ? "partial" : "due",
    };
  }
  return {
    label: isAr ? `رصيد دائن لل${name.replace(/^ال/, "")}` : `${name} credit`,
    value: amount,
    badge: isAr ? "له" : "Credit",
    tone: "credit",
  };
}

/** اسم العملة المقروء مع رمزها ISO: «دولار أمريكي (USD)». */
export function currencyDisplayName(code: string, isAr: boolean): string {
  const iso = String(code || "")
    .trim()
    .toUpperCase();
  if (!iso) return "";
  try {
    const names = new Intl.DisplayNames([isAr ? "ar" : "en"], { type: "currency" });
    const name = names.of(iso);
    return name && name !== iso ? `${name} (${iso})` : iso;
  } catch {
    return iso;
  }
}
