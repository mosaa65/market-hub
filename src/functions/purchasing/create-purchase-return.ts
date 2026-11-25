/** Transport (NestJS) — مرتجع مشتريات عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const createPurchaseReturnFn = async (args: { data: any }) => {
  const { returnId, returnNumber, total } = await nestApi.purchasing.createPurchaseReturn(
    args.data,
  );
  return { ok: true as const, returnId, returnNumber, total };
};
