/** Transport (NestJS) — عكس قيد يومية عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const reverseJournalEntryFn = async (args: { data: any }) => {
  const { reversalId, reversalNumber } = await nestApi.accounting.reverseJournalEntry(args.data);
  return { ok: true as const, reversalId, reversalNumber };
};
