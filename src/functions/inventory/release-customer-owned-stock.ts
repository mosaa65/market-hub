/** Transport (NestJS) — تسليم مادة مملوكة للعميل عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const releaseCustomerOwnedStockFn = async (args: { data: any }) => {
  return nestApi.inventory.releaseCustomerOwnedStock(args.data);
};
