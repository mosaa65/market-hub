/** الواجهة العامة لنطاق المحاسبة (ADR-007). */
export {
  createJournalEntry,
  createJournalEntryInner,
  reverseJournalEntry,
  reverseJournalEntryInner,
  setPeriodStatus,
  setPeriodStatusInner,
} from "./application/accounting.usecases";
export type { CreateJournalEntryInput } from "./application/accounting.usecases";
export { balanceAndPostReturnInner } from "./application/return-posting.usecase";
export type {
  BalanceAndPostReturnInput,
  ReturnPostingLine,
} from "./application/return-posting.usecase";
export type { JournalLineInput } from "./infrastructure/accounting.repository";
