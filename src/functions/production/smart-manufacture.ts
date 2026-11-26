/** Transport — تصنيع ذكي وتحويل مخزون عبر الباكند NestJS (B2: يستبدل RPC المحذوف). */
import { nestApi } from "@/lib/api/nest-client";

export const smartManufactureFn = async (args: { data: any }) => {
  const res = await nestApi.production.smartManufacture({
    warehouseId: args.data.warehouseId,
    grainItemId: args.data.grainItemId,
    grainQty: args.data.grainQty,
    grainUomId: args.data.grainUomId ?? null,
    outputs: args.data.outputs ?? [],
    notes: args.data.notes ?? null,
  });
  return { ok: true as const, ref: res.ref };
};

export const convertStockFn = async (args: { data: any }) => {
  const res = await nestApi.stock.convertStock({
    warehouseId: args.data.warehouseId,
    sourceItemId: args.data.sourceItemId,
    sourceQty: args.data.sourceQty,
    outputs: (args.data.outputs ?? []).map((o: any) => ({
      itemId: o.item_id ?? o.itemId,
      qty: o.qty,
    })),
    lossQty: args.data.lossQty ?? 0,
    notes: args.data.notes ?? null,
  });
  return { ok: true as const, ref: res.ref };
};
