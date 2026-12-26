import assert from "node:assert/strict";
import test from "node:test";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { journalBalance } from "../../../core/database/journal-balance.test-helper";
import { TreasuryService } from "./treasury.service";
import type { ServerSession } from "../../../core/auth/session-context";

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const INVOICE_ID = "22222222-2222-4222-8222-222222222222";
const CHEQUE_ID = "44444444-4444-4444-8444-444444444444";
const PAYMENT_ID = "55555555-5555-4555-8555-555555555555";
const BANK_ID = "66666666-6666-4666-8666-666666666666";
const USER_ID = "33333333-3333-4333-8333-333333333333";

const session: ServerSession = {
  userId: USER_ID,
  role: "accountant",
  claims: {},
};

function makeService(overrides: {
  cheque: Record<string, unknown>;
  repo?: Record<string, unknown>;
  txQuery?: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
  journal?: (arg: unknown) => void;
}) {
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const repoCalls: string[] = [];

  const tx = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params });
      // Y5: العملة الأساسية مضبوطة صراحةً.
      if (sql.includes("FROM public.company_settings")) return { rows: [{ currency: "YER" }] };
      if (overrides.txQuery) return overrides.txQuery(sql, params);
      return { rows: [] };
    },
  };
  const txRunner = {
    withTransaction: (run: (tx: unknown) => Promise<unknown>) => run(tx),
  };
  const treasuryRepo = {
    lockChequeById: async () => overrides.cheque,
    updateChequeStatus: async (...args: unknown[]) => {
      repoCalls.push(`updateChequeStatus:${JSON.stringify(args.slice(1))}`);
    },
    lockAllocatedInvoices: async () => {
      repoCalls.push("lockAllocatedInvoices");
    },
    reverseCustomerPaymentAllocations: async () => {
      repoCalls.push("reverseCustomerPaymentAllocations");
    },
    insertCustomerLedgerPayment: async (_tx: unknown, arg: { amount: number }) => {
      repoCalls.push(`insertCustomerLedgerPayment:${arg.amount}`);
    },
    recalculateCustomerBalance: async () => {
      repoCalls.push("recalculateCustomerBalance");
      return 0;
    },
    ...(overrides.repo ?? {}),
  };
  const identityRepo = { hasRole: async () => true };
  const journalCalls: unknown[] = [];
  const accountingService = {
    createJournalEntryInner: async (_tx: unknown, _session: unknown, arg: unknown) => {
      journalCalls.push(arg);
      overrides.journal?.(arg);
      return { entryId: "entry-1" };
    },
  };
  const cacheService = { delete: () => undefined };

  const service = new TreasuryService(
    txRunner as never,
    {} as never,
    treasuryRepo as never,
    identityRepo as never,
    accountingService as never,
    cacheService as never,
  );

  return { service, queries, repoCalls, journalCalls };
}

test("clearCheque posts to the selected bank's ledger account and stores clearing references", async () => {
  const { service, queries, journalCalls, repoCalls } = makeService({
    cheque: {
      id: CHEQUE_ID,
      cheque_number: "CHQ-1",
      amount: "500.00",
      status: "UNDER_COLLECTION",
      drawer: null,
      bank_name: "Bank",
      due_date: "2026-12-20",
      customer_id: CUSTOMER_ID,
      invoice_id: null,
      payment_id: PAYMENT_ID,
      journal_entry_id: null,
    },
    txQuery: async (sql: string) => {
      if (sql.includes("company_bank_accounts")) return { rows: [{ code: "1112" }] };
      return { rows: [] };
    },
  });

  await service.clearCheque(session, {
    chequeId: CHEQUE_ID,
    clearingBankAccountId: BANK_ID,
    clearedDate: "2026-12-21",
  } as never);

  const entry = journalCalls[0] as {
    sourceType: string;
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(entry.sourceType, "cheque_clear");
  const debitLine = entry.lines.find((l) => l.debit);
  const creditLine = entry.lines.find((l) => l.credit);
  assert.equal(debitLine?.account_code, "1112");
  assert.equal(debitLine?.debit, 500);
  assert.equal(creditLine?.account_code, "1221");
  assert.equal(creditLine?.credit, 500);

  assert.ok(queries.some((q) => q.sql.includes("company_bank_accounts")));
  assert.ok(repoCalls.some((c) => c.includes('"CLEARED"')));
  assert.ok(repoCalls.some((c) => c.includes(BANK_ID)));
  assert.ok(repoCalls.some((c) => c.includes("entry-1")));
});

test("clearCheque rejects an inactive or unlinked clearing bank account", async () => {
  const { service, journalCalls } = makeService({
    cheque: {
      id: CHEQUE_ID,
      cheque_number: "CHQ-1",
      amount: "500.00",
      status: "UNDER_COLLECTION",
      drawer: null,
      bank_name: "Bank",
      due_date: "2026-12-20",
      customer_id: CUSTOMER_ID,
      invoice_id: null,
      payment_id: PAYMENT_ID,
      journal_entry_id: null,
    },
    txQuery: async () => ({ rows: [] }),
  });

  await assert.rejects(
    () =>
      service.clearCheque(session, {
        chequeId: CHEQUE_ID,
        clearingBankAccountId: BANK_ID,
      } as never),
    BusinessRuleError,
  );
  assert.equal(journalCalls.length, 0);
});

test("bounceCheque reverses payment allocations, ledger, and posts reversing entry", async () => {
  const { service, queries, repoCalls, journalCalls } = makeService({
    cheque: {
      id: CHEQUE_ID,
      cheque_number: "CHQ-2",
      amount: "300.00",
      status: "UNDER_COLLECTION",
      drawer: null,
      bank_name: "Bank",
      due_date: "2026-12-20",
      customer_id: CUSTOMER_ID,
      invoice_id: INVOICE_ID,
      payment_id: PAYMENT_ID,
      journal_entry_id: null,
    },
    txQuery: async (sql: string) => {
      if (sql.includes("sum(credit - debit)")) return { rows: [{ net: "300.00" }] };
      if (sql.includes("UPDATE public.sales_invoices")) return { rows: [{ paid: "0.00" }] };
      return { rows: [] };
    },
  });

  await service.bounceCheque(session, {
    chequeId: CHEQUE_ID,
    reason: "رصيد غير كافٍ",
  } as never);

  // Allocations are reversed and invoices are locked first.
  assert.ok(repoCalls.includes("lockAllocatedInvoices"));
  assert.ok(repoCalls.includes("reverseCustomerPaymentAllocations"));

  // Customer ledger receives a debit that cancels the net payment credit.
  const ledgerInsert = queries.find((q) => q.sql.includes("INSERT INTO public.customer_ledger"));
  assert.ok(ledgerInsert);
  assert.equal(ledgerInsert?.params?.[4], "300");
  assert.equal(ledgerInsert?.params?.[5], `cheque_bounce:${CHEQUE_ID}`);

  // Invoice paid/payment_status are not updated directly when payment_id exists.
  const directInvoiceUpdate = queries.find((q) =>
    q.sql.includes("UPDATE public.sales_invoices SET paid = greatest"),
  );
  assert.equal(directInvoiceUpdate, undefined);

  const entry = journalCalls[0] as {
    sourceType: string;
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(entry.sourceType, "cheque_bounce");
  assert.equal(entry.lines.find((l) => l.debit)?.account_code, "1211");
  assert.equal(entry.lines.find((l) => l.credit)?.account_code, "1221");
  assert.ok(repoCalls.some((c) => c.includes('"BOUNCED"')));
  assert.equal(journalBalance(entry.lines).balanced, true);
});

test("bounceCheque for legacy invoice-only cheque reduces paid and updates payment_status", async () => {
  const { service, queries, repoCalls, journalCalls } = makeService({
    cheque: {
      id: CHEQUE_ID,
      cheque_number: "CHQ-3",
      amount: "300.00",
      status: "UNDER_COLLECTION",
      drawer: null,
      bank_name: "Bank",
      due_date: "2026-12-20",
      customer_id: CUSTOMER_ID,
      invoice_id: INVOICE_ID,
      payment_id: null,
      journal_entry_id: null,
    },
    txQuery: async (sql: string) => {
      if (sql.includes("UPDATE public.sales_invoices")) {
        return { rows: [{ paid: "200.00", invoice_number: "INV-9" }] };
      }
      return { rows: [] };
    },
  });

  await service.bounceCheque(session, { chequeId: CHEQUE_ID } as never);

  const invoiceUpdate = queries.find((q) => q.sql.includes("UPDATE public.sales_invoices"));
  assert.ok(invoiceUpdate);
  assert.equal(invoiceUpdate?.params?.[0], INVOICE_ID);
  assert.equal(invoiceUpdate?.params?.[1], "300");
  assert.ok(invoiceUpdate?.sql.includes("derive_payment_status"));

  // Legacy path should also cancel the ledger credit.
  assert.ok(repoCalls.some((c) => c === "insertCustomerLedgerPayment:-300"));

  const entry = journalCalls[0] as { sourceType: string };
  assert.equal(entry.sourceType, "cheque_bounce");
});

test("bounceCheque rejects a cheque that is already bounced or returned", async () => {
  for (const status of ["BOUNCED", "RETURNED"]) {
    const { service, journalCalls, repoCalls } = makeService({
      cheque: {
        id: CHEQUE_ID,
        cheque_number: "CHQ-X",
        amount: "300.00",
        status,
        drawer: null,
        bank_name: "Bank",
        due_date: "2026-12-20",
        customer_id: CUSTOMER_ID,
        invoice_id: INVOICE_ID,
        payment_id: PAYMENT_ID,
        journal_entry_id: null,
      },
    });

    await assert.rejects(
      () => service.bounceCheque(session, { chequeId: CHEQUE_ID } as never),
      BusinessRuleError,
    );
    assert.equal(journalCalls.length, 0);
    assert.equal(repoCalls.length, 0);
  }
});

test("bounceCheque rejects an unknown cheque id", async () => {
  const { service, journalCalls } = makeService({ cheque: null as never });

  await assert.rejects(
    () => service.bounceCheque(session, { chequeId: CHEQUE_ID } as never),
    (err: Error) => err.name === "NotFoundError" || /not found/i.test(err.message),
  );
  assert.equal(journalCalls.length, 0);
});

test("clearCheque rejects a cheque in a non-collectable status", async () => {
  const { service, journalCalls } = makeService({
    cheque: {
      id: CHEQUE_ID,
      cheque_number: "CHQ-9",
      amount: "500.00",
      status: "BOUNCED",
      drawer: null,
      bank_name: "Bank",
      due_date: "2026-12-20",
      customer_id: CUSTOMER_ID,
      invoice_id: null,
      payment_id: PAYMENT_ID,
      journal_entry_id: null,
    },
  });

  await assert.rejects(
    () =>
      service.clearCheque(session, {
        chequeId: CHEQUE_ID,
        clearingBankAccountId: BANK_ID,
      } as never),
    BusinessRuleError,
  );
  assert.equal(journalCalls.length, 0);
});

test("bounceCheque uses the actual ledger net when it differs from the cheque amount (partial/advance receipt)", async () => {
  const { service, queries, journalCalls } = makeService({
    cheque: {
      id: CHEQUE_ID,
      cheque_number: "CHQ-NET",
      amount: "300.00",
      status: "UNDER_COLLECTION",
      drawer: null,
      bank_name: "Bank",
      due_date: "2026-12-20",
      customer_id: CUSTOMER_ID,
      invoice_id: INVOICE_ID,
      payment_id: PAYMENT_ID,
      journal_entry_id: null,
    },
    txQuery: async (sql: string) => {
      if (sql.includes("sum(credit - debit)")) return { rows: [{ net: "250.00" }] };
      return { rows: [] };
    },
  });

  await service.bounceCheque(session, { chequeId: CHEQUE_ID } as never);

  const ledgerInsert = queries.find((q) => q.sql.includes("INSERT INTO public.customer_ledger"));
  assert.ok(ledgerInsert);
  // The cancellation uses the ledger's actual net credit, not the cheque face amount.
  assert.equal(ledgerInsert?.params?.[4], "250");
  // Journal entry still uses the cheque face amount and remains balanced.
  const entry = journalCalls[0] as {
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(entry.lines.find((l) => l.debit)?.debit, 300);
  assert.equal(entry.lines.find((l) => l.credit)?.credit, 300);
  assert.equal(journalBalance(entry.lines).balanced, true);
});

test("bounceCheque after clear credits the clearing bank account instead of 1221", async () => {
  const { service, queries, journalCalls } = makeService({
    cheque: {
      id: CHEQUE_ID,
      cheque_number: "CHQ-CLR",
      amount: "300.00",
      status: "CLEARED",
      drawer: null,
      bank_name: "Bank",
      due_date: "2026-12-20",
      customer_id: CUSTOMER_ID,
      invoice_id: INVOICE_ID,
      payment_id: PAYMENT_ID,
      clearing_bank_account_id: BANK_ID,
      journal_entry_id: "clearing-entry",
    },
    txQuery: async (sql: string) => {
      if (sql.includes("company_bank_accounts")) return { rows: [{ code: "1112" }] };
      if (sql.includes("sum(credit - debit)")) return { rows: [{ net: "300.00" }] };
      return { rows: [] };
    },
  });

  await service.bounceCheque(session, { chequeId: CHEQUE_ID } as never);

  const entry = journalCalls[0] as {
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(entry.lines.find((l) => l.debit)?.account_code, "1211");
  assert.equal(entry.lines.find((l) => l.credit)?.account_code, "1112");
  assert.equal(entry.lines.find((l) => l.credit)?.credit, 300);
  assert.equal(journalBalance(entry.lines).balanced, true);
  assert.ok(queries.some((q) => q.sql.includes("company_bank_accounts")));
});

test("Y4: clearing a USD cheque keeps its currency, frozen rate and original amount on both lines", async () => {
  const { service, journalCalls } = makeService({
    cheque: {
      id: CHEQUE_ID,
      cheque_number: "CHQ-USD",
      amount: "265000.00",
      currency_code: "USD",
      exchange_rate: "2650",
      original_amount: "100",
      status: "UNDER_COLLECTION",
      drawer: null,
      bank_name: "Bank",
      due_date: "2026-12-20",
      customer_id: CUSTOMER_ID,
      invoice_id: null,
      payment_id: PAYMENT_ID,
      journal_entry_id: null,
    },
    txQuery: async (sql: string) => {
      if (sql.includes("company_bank_accounts")) return { rows: [{ code: "1112" }] };
      return { rows: [] };
    },
  });

  await service.clearCheque(session, {
    chequeId: CHEQUE_ID,
    clearingBankAccountId: BANK_ID,
    clearedDate: "2026-12-21",
  } as never);

  const entry = journalCalls[0] as { lines: Array<Record<string, any>> };
  for (const l of entry.lines) {
    assert.equal(l.currency_code, "USD");
    assert.equal(l.exchange_rate, 2650);
  }
  const debitLine = entry.lines.find((l) => l.debit)!;
  const creditLine = entry.lines.find((l) => l.credit)!;
  assert.equal(debitLine.debit, 265000);
  assert.equal(debitLine.original_debit, 100);
  assert.equal(creditLine.original_credit, 100);
});
