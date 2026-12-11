/**
 * التحقق من مسودة المرتجع قبل الإرسال — دالة نقية قابلة للاختبار.
 * الخادم يعيد التحقق؛ هذه لتوجيه المستخدم ومنع طلبات مرفوضة مسبقاً.
 */
import type { ReturnKind, ReturnSourceInvoice } from "./create-return";

export interface ReturnDraftLine {
  invoice_item_id: string | null;
  quantity: number;
  available: number;
  step: number;
}

export interface ReturnDraftValidation {
  valid: boolean;
  errors: Partial<Record<"invoice" | "party" | "warehouse" | "returnDate" | "lines", string>>;
  firstError?: string;
}

export function validateReturnDraft(args: {
  kind: ReturnKind;
  isRtl: boolean;
  invoice: Pick<ReturnSourceInvoice, "id" | "created_at" | "party_id"> | null;
  partyId: string;
  warehouseId: string;
  returnDate: string;
  today: string;
  lines: ReturnDraftLine[];
}): ReturnDraftValidation {
  const { isRtl, invoice } = args;
  const errors: ReturnDraftValidation["errors"] = {};
  const isSales = args.kind === "sales";

  if (!invoice) {
    errors.invoice = isRtl ? "اختر الفاتورة الأصلية" : "Select the original invoice";
  } else {
    if (!isSales && !(args.partyId || invoice.party_id)) {
      errors.party = isRtl ? "الفاتورة بلا مورد" : "The invoice has no supplier";
    }
    if (!args.warehouseId) errors.warehouse = isRtl ? "لا يوجد مستودع" : "No warehouse";
    const invoiceDay = invoice.created_at.slice(0, 10);
    if (!args.returnDate) {
      errors.returnDate = isRtl ? "اختر تاريخ المرتجع" : "Pick a return date";
    } else if (args.returnDate < invoiceDay) {
      errors.returnDate = isRtl
        ? "تاريخ المرتجع لا يمكن أن يسبق تاريخ الفاتورة الأصلية"
        : "The return date cannot precede the original invoice date";
    } else if (args.returnDate > args.today) {
      errors.returnDate = isRtl
        ? "تاريخ المرتجع لا يمكن أن يكون في المستقبل"
        : "The return date cannot be in the future";
    }

    const active = args.lines.filter((l) => l.quantity > 0);
    if (active.length === 0) {
      errors.lines = isRtl
        ? "أدخل كمية إرجاع لبند واحد على الأقل"
        : "Enter a return quantity for at least one line";
    } else if (active.some((l) => !l.invoice_item_id)) {
      errors.lines = isRtl
        ? "كل البنود يجب أن ترتبط بالفاتورة الأصلية"
        : "All lines must link to the original invoice";
    } else if (active.some((l) => l.quantity - l.available > 1e-9)) {
      errors.lines = isRtl
        ? "كمية أحد البنود تتجاوز المتاح للإرجاع"
        : "A line exceeds the returnable quantity";
    } else if (
      active.some((l) => {
        const step = l.step > 0 ? l.step : 0.001;
        return (
          Math.abs(l.quantity / step - Math.round(l.quantity / step)) > 1e-7 &&
          l.quantity !== l.available
        );
      })
    ) {
      errors.lines = isRtl
        ? "الكمية يجب أن تطابق خطوة الوحدة"
        : "Quantity must follow the unit increment";
    }
  }

  const order = ["invoice", "party", "warehouse", "returnDate", "lines"] as const;
  const firstKey = order.find((k) => errors[k]);
  return { valid: !firstKey, errors, firstError: firstKey ? errors[firstKey] : undefined };
}
