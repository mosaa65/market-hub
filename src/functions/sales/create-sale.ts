/** Transport (NestJS) — إنشاء فاتورة بيع ذرّية عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const createSaleFn = async (args: { data: any }) => {
  const invoice = await nestApi.sales.createSale(args.data);
  return { ...invoice, ok: true as const };
};
