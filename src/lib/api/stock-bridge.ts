/**
 * Stock Execution Bridge
 *
 * جسر موحد لحركات المخزون والمناقلات والتسويات.
 * بعد اكتمال مرحلة Decommissioning، أصبح خادم NestJS Fastify المستقل هو
 * مسار التنفيذ الوحيد والرسمي — لم يعد هناك أي احتياطي داخلي (Fallback).
 */
import { nestApi } from "@/lib/api/nest-client";

export async function executeDirectStockIn(args: {
  productId: string;
  warehouseId: string;
  quantity: number;
  unitCost?: number | null;
  note?: string | null;
}): Promise<{ ok: boolean }> {
    return nestApi.stock.directStockIn(args);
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
  const res = await nestApi.stock.createTransfer(args);
  return { transferId: res.transferId, transferNumber: res.transferNumber };
}
