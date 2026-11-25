/** Transport (NestJS) — حفظ دفعة منتج عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const saveProductBatchFn = async (args: { data: any }) => {
  const { batchId } = await nestApi.inventory.saveBatch(args.data);
  return { ok: true as const, batchId };
};
