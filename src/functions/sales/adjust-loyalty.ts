/** Transport (NestJS) — تعديل نقاط الولاء عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const adjustLoyaltyFn = async (args: { data: any }) => {
  const { transactionId } = await nestApi.sales.adjustLoyalty(args.data);
  return { ok: true as const, transactionId };
};
