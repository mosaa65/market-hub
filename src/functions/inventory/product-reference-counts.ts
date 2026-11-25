/** Transport (NestJS) — فحص مراجع المنتج قبل الحذف عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const productReferenceCountsFn = async (args: { data: { productId: string } }) => {
  const { counts } = await nestApi.inventory.checkProductReferences(args.data);
  return { counts };
};
