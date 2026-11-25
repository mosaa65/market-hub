/** Transport (NestJS) — التوريد المخزني المباشر عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const directStockInFn = async (args: { data: any }) => {
  return nestApi.stock.directStockIn(args.data);
};
