/** Transport (NestJS) — استلام مادة مملوكة للعميل عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const receiveCustomerOwnedStockFn = async (args: { data: any }) => {
  return nestApi.inventory.receiveCustomerOwnedStock(args.data);
};
