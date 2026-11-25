/** Transport (NestJS) — فاتورة مشتريات ذرّية عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const createPurchaseFn = async (args: { data: any }) => {
  const res = await nestApi.purchasing.createPurchase(args.data);
  return { ok: true as const, invoiceId: res.invoiceId };
};
