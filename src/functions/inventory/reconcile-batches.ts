/** Transport (NestJS) — تسوية الدفعات مع المخزون عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const reconcileBatchesFn = async (args: { data: { warehouseId?: string | null } }) => {
  const { diffs } = await nestApi.inventory.reconcileBatches(args.data);
  return { diffs };
};
