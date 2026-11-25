/** Transport (NestJS) — أمر إنتاج كامل عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const createAndPostProductionOrderFn = async (args: { data: any }) => {
  const res = await nestApi.production.createAndPostOrder(args.data);
  return { ok: true as const, orderId: res.orderId };
};
