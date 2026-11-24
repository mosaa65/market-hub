/**
 * Sales Execution Bridge
 *
 * جسر موحد لتنفيذ فواتير المبيعات:
 *  1. يحاول إرسال الطلب إلى خادم NestJS Fastify المستقل أولاً عبر `nestApi.sales.createSale`.
 *  2. إذا كان خادم NestJS يعمل (أو تم تحديد VITE_BACKEND_API_URL)، ينفذ بأقصى سرعة وأداء.
 *  3. إذا تعذر الوصول لخادم NestJS المستقل (مثلاً في مرحلة التطوير المحلي قبل تشغيل الحاوية)،
 *     يعود تلقائياً (Graceful Fallback) إلى `createSaleFn` الداخلي القديم دون مقاطعة الكاشير.
 */
import { nestApi } from "@/lib/api/nest-client";
import { createSaleFn } from "@/functions/sales/create-sale";

export interface CreateSaleUnifiedArgs {
  warehouseId: string;
  customerId?: string | null;
  paymentMethod: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paid?: number | null;
  discount?: number | null;
  note?: string | null;
  saleDate?: string | null;
  paymentSplits?: Array<{
    method: string;
    amount: number;
    paymentMethodId?: string | null;
    cashboxId?: string | null;
    bankAccountId?: string | null;
    reference?: string | null;
  }> | null;
  items: Array<{
    productId?: string | null;
    quantity: number;
    unitPrice: number;
    taxRate?: number | null;
    isService?: boolean;
    name?: string | null;
    batchId?: string | null;
    batchNumber?: string | null;
    uomId?: string | null;
  }>;
}

export interface CreateSaleUnifiedResult {
  invoiceId: string;
  invoiceNumber?: string;
  paid?: number;
  remaining?: number;
  total?: number;
}

export async function executeSale(args: CreateSaleUnifiedArgs): Promise<CreateSaleUnifiedResult> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  // إذا تم تحديد عنوان NestJS أو كنا في بيئة تدعم خادم NestJS المستقل، نحاول عبره أولاً
  if (isNestConfigured) {
    try {
      const res = await nestApi.sales.createSale(args);
      return {
        invoiceId: res.invoiceId,
        invoiceNumber: res.invoiceNumber,
        paid: res.paid,
        remaining: res.remaining,
        total: res.total,
      };
    } catch (err: any) {
      console.warn("[Bridge] NestJS backend request failed, falling back to internal runner:", err.message);
      // Fallback below
    }
  }

  // Fallback إلى دالة التشغيل المدمجة
  const fallbackRes = await createSaleFn({
    data: args as any,
  });

  return {
    invoiceId: fallbackRes.invoiceId,
    invoiceNumber: (fallbackRes as any).invoiceNumber,
    paid: (fallbackRes as any).paid,
    remaining: (fallbackRes as any).remaining,
    total: (fallbackRes as any).total,
  };
}
