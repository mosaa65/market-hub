/** Transport (NestJS) — مستند أرصدة أول المدة عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const openingBalanceFn = async (args: { data: any }) => {
  if (args.data.op === "update") {
    const res = await nestApi.stock.updateOpeningBalance(args.data);
    return { ok: true as const, documentId: res.documentId };
  }
  const res = await nestApi.stock.createOpeningBalance(args.data);
  return { ok: true as const, documentId: res.documentId };
};
