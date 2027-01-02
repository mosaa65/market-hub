import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { AccountingService } from "./accounting.service";

const session = { userId: "u-owner", role: "owner", claims: { sub: "u-owner" } } as any;

function buildService(entry: Record<string, unknown>, lines?: any[]) {
  const created: any[] = [];
  const marked: any[] = [];
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ query: async () => ({ rows: [] }) }),
  };
  const accountingRepo = {
    lockEntry: async () => entry,
    entryLines: async () =>
      lines ?? [
        { account_code: "1101", debit: 1000, credit: 0, currency_code: "USD", exchange_rate: 500 },
        { account_code: "4111", debit: 0, credit: 1000, currency_code: "USD", exchange_rate: 500 },
      ],
    markReversed: async (_tx: unknown, entryId: string, reversalId: string) => {
      marked.push({ entryId, reversalId });
    },
    getBaseCurrency: async () => "YER",
    assertPeriodOpen: async () => undefined,
  };
  const identityRepo = { hasRole: async () => true };

  const service = new AccountingService(
    txRunner as never,
    accountingRepo as never,
    identityRepo as never,
  );
  // Stub createJournalEntryInner to capture input while preserving its signature.
  (service as any).createJournalEntryInner = async (_tx: unknown, _s: unknown, input: any) => {
    created.push(input);
    return { entryId: "rev-1", entryNumber: "JE-REV-1" };
  };

  return { service, created, marked };
}

test("reverseJournalEntry passes the original entry currency and exchange rate to the reversal header", async () => {
  const { service, created } = buildService({
    id: "entry-1",
    entry_number: "JE-1",
    entry_date: "2026-12-01",
    status: "POSTED",
    memo: "USD sale",
    is_system: false,
    source_type: "sales_invoice",
    currency_code: "USD",
    exchange_rate: "500",
  });

  await service.reverseJournalEntry(session, {
    entryId: "entry-1",
    reason: "خطأ",
    reversalDate: "2026-12-02",
  } as never);

  assert.equal(created.length, 1);
  assert.equal(created[0].currencyCode, "USD");
  assert.equal(created[0].exchangeRate, 500);
  assert.equal(created[0].isReversal, true);
});

test("reverseJournalEntryInner also carries the original currency and rate", async () => {
  const { service, created } = buildService({
    id: "entry-2",
    entry_number: "JE-2",
    entry_date: "2026-12-01",
    status: "POSTED",
    memo: "USD purchase",
    is_system: true,
    source_type: "purchase_invoice",
    currency_code: "USD",
    exchange_rate: "500",
  });

  const tx = { query: async () => ({ rows: [] }) };
  await service.reverseJournalEntryInner(tx as any, session, {
    entryId: "entry-2",
    reason: "خطأ",
    reversalDate: "2026-12-02",
  } as never);

  assert.equal(created.length, 1);
  assert.equal(created[0].currencyCode, "USD");
  assert.equal(created[0].exchangeRate, 500);
});

test("reverseJournalEntryInner carries reval_currency_code so a reversed FX revaluation nets to zero (A5)", async () => {
  const { service, created } = buildService(
    {
      id: "entry-3",
      entry_number: "JE-3",
      entry_date: "2026-12-31",
      status: "POSTED",
      memo: "إعادة تقييم فروق العملة",
      is_system: true,
      source_type: "fx_revaluation",
      currency_code: "YER",
      exchange_rate: "1",
    },
    [
      {
        account_code: "1211",
        debit: 10000,
        credit: 0,
        partner_type: "customer",
        partner_id: "11111111-1111-4111-8111-111111111111",
        currency_code: "YER",
        exchange_rate: 1,
        original_debit: 0,
        original_credit: 0,
        reval_currency_code: "USD",
      },
      {
        account_code: "4913",
        debit: 0,
        credit: 10000,
        currency_code: "YER",
        exchange_rate: 1,
        original_debit: 0,
        original_credit: 10000,
        reval_currency_code: null,
      },
    ],
  );

  const tx = { query: async () => ({ rows: [] }) };
  await service.reverseJournalEntryInner(tx as any, session, {
    entryId: "entry-3",
    reason: "عكس تلقائي",
    reversalDate: "2027-01-01",
  } as never);

  const lines = created[0].lines;
  const ar = lines.find((l: any) => l.account_code === "1211");
  assert.equal(ar.credit, 10000);
  assert.equal(ar.debit, 0);
  assert.equal(ar.reval_currency_code, "USD");
  assert.equal(ar.partner_id, "11111111-1111-4111-8111-111111111111");
  const gain = lines.find((l: any) => l.account_code === "4913");
  assert.equal(gain.debit, 10000);
  assert.equal(gain.reval_currency_code, null);
});
