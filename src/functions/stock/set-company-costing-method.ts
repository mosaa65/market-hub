/** Transport (NestJS) — طريقة تكلفة المنشأة عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const setCompanyCostingMethodFn = async (args: { data: any }) => {
  const res = await nestApi.stock.setCompanyCostingMethod(args.data);
  return { ok: true as const, changed: res.changed };
};
