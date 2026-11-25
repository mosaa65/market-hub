/** Transport (NestJS) — ترحيل/عكس مستند الأرصدة الافتتاحية عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const postOpeningBalanceFn = async (args: { data: { documentId: string } }) => {
  const { documentId } = await nestApi.stock.postOpeningBalance(args.data);
  return { ok: true as const, documentId };
};

export const reverseOpeningBalanceFn = async (args: {
  data: { documentId: string; reason: string };
}) => {
  const { reversalDocumentId } = await nestApi.stock.reverseOpeningBalance(args.data);
  return { ok: true as const, reversalDocumentId };
};
