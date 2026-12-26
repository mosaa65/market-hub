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

export const adjustPostedOpeningBalanceFn = async (args: {
  data: {
    documentId: string;
    effectiveDate?: string | null;
    lines: Array<Record<string, unknown>>;
    notes?: string | null;
    reason: string;
  };
}) => {
  const res = await nestApi.stock.adjustPostedOpeningBalance(args.data);
  return { ok: true as const, ...res };
};
