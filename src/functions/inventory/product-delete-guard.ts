/** Transport (NestJS) — حذف منتج محروس عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const productDeleteGuardFn = async (args: { data: { productId: string } }) => {
  const { counts } = await nestApi.inventory.checkProductReferences(args.data);
  const totalReferences = Object.values(counts).reduce((a, b) => a + b, 0);
  return {
    deleted: totalReferences === 0,
    reason: totalReferences > 0 ? "المنتج مرتبط بسجلات أخرى ولا يمكن حذفه" : null,
    counts,
  };
};
