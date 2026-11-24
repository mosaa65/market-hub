/**
 * Treasury Execution Bridge
 *
 * جسر موحد لسندات القبض والصرف في الخزينة:
 *  1. يحاول إرسال الطلب إلى خادم NestJS Fastify المستقل أولاً عبر `nestApi.treasury`.
 *  2. إذا تعذر الوصول لخادم NestJS المستقل، يعود تلقائياً (Graceful Fallback) إلى
 *     الدوال المدمجة دون تعطيل المعاملات المالية الحية.
 */
import { nestApi } from "@/lib/api/nest-client";
import { recordCustomerPaymentFn } from "@/functions/treasury/record-customer-payment";
import { recordSupplierPaymentFn } from "@/functions/treasury/record-supplier-payment";

export async function executeCustomerPayment(data: {
  customerId: string;
  invoiceId?: string | null;
  amount: number;
  method: string;
  paymentDate?: string | null;
  note?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  chequeNumber?: string | null;
  chequeBank?: string | null;
  chequeDueDate?: string | null;
  chequeDrawer?: string | null;
}): Promise<{ paymentId: string; receiptNumber?: string }> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.treasury.recordCustomerPayment(data);
      return { paymentId: res.paymentId, receiptNumber: res.receiptNumber };
    } catch (err: any) {
      console.warn("[Bridge] NestJS customer payment failed, falling back to internal runner:", err.message);
    }
  }

  const res = await recordCustomerPaymentFn({ data });
  return { paymentId: res.paymentId, receiptNumber: (res as any).receiptNumber };
}

export async function executeSupplierPayment(data: {
  supplierId: string;
  amount: number;
  paymentMethod?: string | null;
  accountCode?: string | null;
  paymentDate?: string | null;
  notes?: string | null;
  dueDate?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
}): Promise<{ paymentId: string; voucherNumber?: string; journalEntryId?: string; newBalance?: number }> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.treasury.recordSupplierPayment(data);
      return res;
    } catch (err: any) {
      console.warn("[Bridge] NestJS supplier payment failed, falling back to internal runner:", err.message);
    }
  }

  const res = await recordSupplierPaymentFn({ data });
  return res as any;
}
