/** Transport (NestJS) — قيد يومية يدوي عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const createJournalEntryFn = async (args: { data: any }) => {
  const { entryId, entryNumber } = await nestApi.accounting.createJournalEntry(args.data);
  return { ok: true as const, entryId, entryNumber };
};
