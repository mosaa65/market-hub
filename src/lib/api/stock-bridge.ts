/**
 * Stock Execution Bridge
 *
 * جسر موحد لحركات المخزون والمناقلات والتسويات:
 *  1. يحاول إرسال الطلب إلى خادم NestJS Fastify المستقل أولاً عبر `nestApi.stock`.
 *  2. إذا تعذر الوصول لخادم NestJS المستقل، يعود تلقائياً (Graceful Fallback) إلى
 *     الدوال المدمجة دون تعطيل المعاملات المخزنية.
 */
import { nestApi } from "@/lib/api/nest-client";
import { directStockInFn } from "@/functions/stock/direct-stock-in";
import { createStockTransferFn } from "@/functions/stock/transfer";

export async function executeDirectStockIn(args: {
  productId: string;
  warehouseId: string;
  quantity: number;
  unitCost?: number | null;
  note?: string | null;
}): Promise<{ ok: boolean }> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.stock.directStockIn(args);
      return res;
    } catch (err: any) {
      console.warn("[Bridge] NestJS direct-in failed, falling back to internal runner:", err.message);
    }
  }

  const res = await directStockInFn({ data: args });
  return { ok: res.ok };
}

export async function executeStockTransfer(args: {
  fromWarehouseId: string;
  toWarehouseId: string;
  transferDate?: string | null;
  note?: string | null;
  items: Array<{
    productId: string;
    quantity: number;
    unitCost?: number | null;
    batchId?: string | null;
    note?: string | null;
  }>;
}): Promise<{ transferId: string; transferNumber?: string }> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.stock.createTransfer(args);
      return { transferId: res.transferId, transferNumber: res.transferNumber };
    } catch (err: any) {
      console.warn("[Bridge] NestJS stock transfer failed, falling back to internal runner:", err.message);
    }
  }

  const res = await createStockTransferFn({ data: args as any });
  return { transferId: res.transferId };
}
