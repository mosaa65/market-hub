/** Transport (NestJS) — تسوية مخزون موثقة عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const postStockAdjustmentFn = async (args: { data: any }) => {
  const { adjustmentId } = await nestApi.stock.postAdjustment(args.data);
  return { ok: true as const, adjustmentId };
};
