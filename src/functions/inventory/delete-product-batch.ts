/** Transport (NestJS) — حذف دفعة عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const deleteProductBatchFn = async (args: {
  data: { batchId: string; syncInventory?: boolean };
}) => {
  return nestApi.inventory.deleteBatch(args.data);
};
