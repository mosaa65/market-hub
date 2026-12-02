/**
 * Purchasing Execution Bridge
 *
 * جسر موحد لفواتير ومرتجعات المشتريات:
 *  1. يحاول إرسال الطلب إلى خادم NestJS Fastify المستقل أولاً عبر `nestApi.purchasing`.
 *  2. إذا تعذر الوصول لخادم NestJS المستقل، يعود تلقائياً (Graceful Fallback) إلى
 *     الدوال المدمجة دون تعطيل المعاملات.
 */
import { nestApi } from "@/lib/api/nest-client";
import { createPurchaseFn } from "@/functions/purchasing/create-purchase";
import { createPurchaseReturnFn } from "@/functions/purchasing/create-purchase-return";

export interface CreatePurchaseUnifiedArgs {
  warehouseId: string;
  supplierId: string;
  paymentMethod: string;
  /** B5: تاريخ الفاتورة — يُمرر إلى created_at في الباكند. */
  invoiceDate?: string | null;
  paid?: number | null;
  discount?: number | null;
  note?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
  paymentMethodId?: string | null;
  inlineLandedCosts?: {
    splitMethod: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT" | "MANUAL";
    costItems: Array<{
      costTypeId?: string | null;
      description: string;
      /** Optional: a landed cost may be charged to the invoice supplier. */
      supplierId?: string | null;
      amount: number;
      taxRate?: number | null;
      paymentMethod?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentReference?: string | null;
      sourceExpenseId?: string | null;
    }>;
  } | null;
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
    unitCost: number;
    taxRate?: number | null;
    isService?: boolean;
    batchNumber?: string | null;
    expiryDate?: string | null;
    uomId?: string | null;
  }>;
}

export async function executePurchase(args: CreatePurchaseUnifiedArgs): Promise<{
  invoiceId: string;
  invoiceNumber?: string;
  total?: number;
  paid?: number;
  remaining?: number;
}> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  // The standalone Nest endpoint does not yet create and post landed-cost
  // vouchers atomically with the invoice. Keep this flow on the unified
  // internal transaction rather than silently dropping inline cost data.
  if (isNestConfigured && !args.inlineLandedCosts?.costItems?.length) {
    try {
      const res = await nestApi.purchasing.createPurchase(args);
      return res;
    } catch (err: any) {
      console.warn(
        "[Bridge] NestJS purchase failed, falling back to internal runner:",
        err.message,
      );
    }
  }

  const res = await createPurchaseFn({ data: args as any });
  return { invoiceId: res.invoiceId };
}

export async function executePurchaseReturn(args: {
  invoiceId: string;
  warehouseId: string;
  supplierId: string;
  refundMethod: string;
  note?: string | null;
  returnDate?: string | null;
  items: Array<{
    invoiceItemId: string;
    productId: string;
    quantity: number;
    uomId?: string | null;
    unitPrice?: number | null;
  }>;
}): Promise<{ returnId: string; returnNumber?: string; total?: number }> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.purchasing.createPurchaseReturn(args);
      return res;
    } catch (err: any) {
      console.warn(
        "[Bridge] NestJS purchase return failed, falling back to internal runner:",
        err.message,
      );
    }
  }

  const res = await createPurchaseReturnFn({ data: args as any });
  return { returnId: res.returnId };
}
