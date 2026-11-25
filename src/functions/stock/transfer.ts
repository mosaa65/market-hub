/** Transport (NestJS) — تحويل مخزني بين مستودعين عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const createStockTransferFn = async (args: { data: any }) => {
  const { transferId } = await nestApi.stock.createTransfer({
    fromWarehouseId: args.data.from,
    toWarehouseId: args.data.to,
    note: args.data.note ?? null,
    items: args.data.items,
  });
  return { ok: true as const, transferId };
};
