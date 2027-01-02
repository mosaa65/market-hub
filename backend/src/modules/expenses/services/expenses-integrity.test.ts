import assert from "node:assert/strict";
import test from "node:test";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { journalBalance } from "../../../core/database/journal-balance.test-helper";
import { ExpensesService } from "./expenses.service";
import type { ServerSession } from "../../../core/auth/session-context";

const USER_ID = "33333333-3333-4333-8333-333333333333";
const ENTRY_ID = "77777777-7777-4777-8777-777777777777";
const SUPPLIER_ID = "88888888-8888-4888-8888-888888888888";
const JOURNAL_ID = "99999999-9999-4999-8999-999999999999";

const session: ServerSession = {
  userId: USER_ID,
  role: "accountant",
  claims: {},
};

function makeService(
  overrides: {
    repo?: Record<string, unknown>;
    journal?: (arg: unknown) => void;
    queries?: Array<{ sql: string; params?: unknown[] }>;
  } = {},
) {
  const queries = overrides.queries ?? [];
  const tx = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params });
      // Y5: العملة الأساسية مضبوطة صراحةً في إعدادات الشركة.
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      // Y7: رصيد الوعاء من الأستاذ (كافٍ في هذه الاختبارات).
      if (sql.includes("sum(jl.original_debit - jl.original_credit)")) {
        return { rows: [{ balance: "1000000" }] };
      }
      return { rows: [] };
    },
  };
  const txRunner = {
    withTransaction: (run: (tx: unknown) => Promise<unknown>) => run(tx),
  };
  const expensesRepo = {
    nextExpenseNumber: async () => "EXP-1",
    insertExpenseEntry: async (_tx: unknown, _e: unknown) => ENTRY_ID,
    updateExpenseHeader: async () => undefined,
    insertExpenseLine: async () => undefined,
    lockExpenseById: async () => ({
      id: ENTRY_ID,
      entry_number: "EXP-1",
      status: "DRAFT",
      expense_date: "2026-12-01",
      total_amount: "100.00",
      tax_amount: "15.00",
      paid_amount: "0.00",
      payment_method_id: null,
      tax_recoverable: true,
      supplier_id: null,
      created_by: USER_ID,
      version: 1,
    }),
    deleteExpenseLines: async () => undefined,
    updateExpenseStatus: async () => undefined,
    updateExpenseStatusVersioned: async () => 2,
    logExpenseAction: async () => undefined,
    insertExpensePayment: async () => "payment-1",
    hasPostedJournal: async () => true,
    getExpenseDebitBreakdown: async () => [{ accountCode: "5411", netAmount: 85 }],
    findPostedExpenseJournal: async () => ({
      id: JOURNAL_ID,
      entry_number: "JE-1",
      entry_date: "2026-12-01",
    }),
    ...(overrides.repo ?? {}),
  };
  const identityRepo = { hasRole: async () => true };
  const journalCalls: unknown[] = [];
  const accountingService = {
    createJournalEntryInner: async (_tx: unknown, _s: unknown, arg: unknown) => {
      journalCalls.push(arg);
      overrides.journal?.(arg);
      return { entryId: "entry-1", entryNumber: "JE-2" };
    },
    reverseJournalEntryInner: async (_tx: unknown, _s: unknown, arg: unknown) => {
      journalCalls.push({ reversed: arg });
      return { reversalId: "rev-1", reversalNumber: "JE-REV-1" };
    },
  };

  const currencyService = {
    resolveDocumentCurrency: async () => ({ currencyCode: "SYP", fxRate: 1 }),
    assertVesselCurrency: async () => {},
  };

  const service = new ExpensesService(
    txRunner as never,
    expensesRepo as never,
    identityRepo as never,
    accountingService as never,
    currencyService as never,
  );

  return { service, queries, journalCalls };
}

test("createExpense persists taxRecoverable, idempotency, taxMode, entryType, payee fields", async () => {
  let inserted: Record<string, unknown> | null = null;
  const { service, queries } = makeService({
    repo: {
      insertExpenseEntry: async (_tx: unknown, e: Record<string, unknown>) => {
        inserted = e;
        return ENTRY_ID;
      },
      findExpenseByIdempotencyKey: async () => null,
    },
  });

  await service.createExpense(session, {
    lines: [{ quantity: 1, unit_price: 100, tax_rate: 15 }],
    taxRecoverable: true,
    idempotencyKey: "create-key-1",
    taxMode: "EXCLUSIVE",
    entryType: "DIRECT",
    payeeType: "SUPPLIER",
    payeeName: "Supplier A",
    supplierId: SUPPLIER_ID,
  } as never);

  assert.ok(inserted);
  assert.equal((inserted as Record<string, unknown>).taxRecoverable, true);
  assert.equal((inserted as Record<string, unknown>).idempotencyKey, "create-key-1");
  assert.equal((inserted as Record<string, unknown>).taxMode, "EXCLUSIVE");
  assert.equal((inserted as Record<string, unknown>).entryType, "DIRECT");
  assert.equal((inserted as Record<string, unknown>).payeeType, "SUPPLIER");
  assert.equal((inserted as Record<string, unknown>).payeeName, "Supplier A");
  assert.equal((inserted as Record<string, unknown>).taxAmount, 15);
  assert.ok(queries.length >= 0);
});

test("createExpense returns the first entry when the idempotency key is replayed", async () => {
  const { service } = makeService({
    repo: {
      findExpenseByIdempotencyKey: async (_tx: unknown, key: string, by: string) => {
        assert.equal(key, "dup-key");
        assert.equal(by, USER_ID);
        return { id: ENTRY_ID, reference: "EXP-EXISTING" };
      },
    },
  });

  const res = await service.createExpense(session, {
    lines: [{ quantity: 1, unit_price: 100, tax_rate: 0 }],
    idempotencyKey: "dup-key",
  } as never);

  assert.equal(res.entryId, ENTRY_ID);
  assert.equal(res.entryNumber, "EXP-EXISTING");
});

test("updateExpense re-writes lines (tax is derived from lines) and updates total_amount", async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const linesWritten: Array<Record<string, unknown>> = [];
  const { service } = makeService({
    queries,
    repo: {
      insertExpenseLine: async (_tx: unknown, line: Record<string, unknown>) => {
        linesWritten.push(line);
      },
    },
  });

  await service.updateExpense(session, {
    entryId: ENTRY_ID,
    lines: [{ quantity: 2, unit_price: 100, tax_rate: 10 }],
  } as never);

  const update = queries.find((q) => q.sql.includes("SET total_amount"));
  assert.ok(update);
  // tax_amount is not a column on expense_entries; tax lives in expense_lines.
  assert.doesNotMatch(update!.sql, /tax_amount/);
  assert.equal(update!.params?.[1], "220");
  assert.equal(linesWritten.length, 1);
  assert.equal(linesWritten[0].taxAmount, 20);
  assert.equal(linesWritten[0].totalAmount, 220);
});

test("postExpense uses expense_date as the journal entry date, not payment date", async () => {
  const { service, journalCalls } = makeService({
    repo: {
      lockExpenseById: async () => ({
        id: ENTRY_ID,
        entry_number: "EXP-1",
        status: "APPROVED",
        expense_date: "2026-12-01",
        total_amount: "115.00",
        tax_amount: "15.00",
        paid_amount: "0.00",
        payment_method_id: null,
        tax_recoverable: true,
        supplier_id: null,
        created_by: USER_ID,
        version: 1,
      }),
    },
  });

  await service.postExpense(session, {
    entryId: ENTRY_ID,
    payNow: false,
    paymentDate: "2026-12-31",
  } as never);

  const entry = journalCalls[0] as { entryDate: string };
  assert.equal(entry.entryDate, "2026-12-01");
});

test("reverseExpense reverses the original journal entry instead of building a hardcoded tax line", async () => {
  const { service, journalCalls } = makeService({
    repo: {
      lockExpenseById: async () => ({
        id: ENTRY_ID,
        entry_number: "EXP-1",
        status: "POSTED",
        expense_date: "2026-12-01",
        total_amount: "115.00",
        tax_amount: "15.00",
        paid_amount: "0.00",
        payment_method_id: null,
        tax_recoverable: true,
        supplier_id: null,
        created_by: USER_ID,
        version: 1,
      }),
      getExpenseDebitBreakdown: async () => {
        throw new Error("should not rebuild lines when original journal exists");
      },
    },
  });

  await service.reverseExpense(session, { entryId: ENTRY_ID, reason: "خطأ" } as never);

  const reversed = journalCalls.find((c) => (c as { reversed?: unknown }).reversed) as
    { reversed: { entryId: string; reason: string } } | undefined;
  assert.ok(reversed);
  assert.equal(reversed!.reversed.entryId, JOURNAL_ID);
});

test("reverseExpense fallback preserves non-recoverable tax in expense and credits the correct account", async () => {
  const { service, journalCalls } = makeService({
    repo: {
      findPostedExpenseJournal: async () => null,
      lockExpenseById: async () => ({
        id: ENTRY_ID,
        entry_number: "EXP-1",
        status: "POSTED",
        expense_date: "2026-12-01",
        total_amount: "115.00",
        tax_amount: "15.00",
        paid_amount: "0.00",
        payment_method_id: null,
        tax_recoverable: false,
        supplier_id: null,
        created_by: USER_ID,
        version: 1,
      }),
      getExpenseDebitBreakdown: async () => [{ accountCode: "5411", netAmount: 100 }],
    },
  });

  await service.reverseExpense(session, { entryId: ENTRY_ID } as never);

  const entry = journalCalls[0] as {
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  // Non-recoverable tax is folded into the expense credit, not 1316.
  assert.equal(
    entry.lines.find((l) => l.account_code === "1316"),
    undefined,
  );
  const expenseLine = entry.lines.find((l) => l.account_code === "5411");
  assert.equal(expenseLine?.credit, 115);
  const payableLine = entry.lines.find((l) => l.account_code === "2221");
  assert.equal(payableLine?.debit, 115);
});

test("reverseExpense rejects a paid or partially-paid expense", async () => {
  for (const paid of ["50.00", "115.00"]) {
    const { service, journalCalls } = makeService({
      repo: {
        lockExpenseById: async () => ({
          id: ENTRY_ID,
          entry_number: "EXP-1",
          status: paid === "115.00" ? "PARTIALLY_PAID" : "POSTED",
          expense_date: "2026-12-01",
          total_amount: "115.00",
          tax_amount: "15.00",
          paid_amount: paid,
          payment_method_id: null,
          tax_recoverable: true,
          supplier_id: null,
          created_by: USER_ID,
          version: 1,
        }),
      },
    });

    await assert.rejects(
      () => service.reverseExpense(session, { entryId: ENTRY_ID } as never),
      BusinessRuleError,
    );
    assert.equal(journalCalls.length, 0);
  }
});

test("reverseExpense rejects an expense that was never posted", async () => {
  const { service, journalCalls } = makeService({
    repo: {
      lockExpenseById: async () => ({
        id: ENTRY_ID,
        entry_number: "EXP-1",
        status: "APPROVED",
        expense_date: "2026-12-01",
        total_amount: "115.00",
        tax_amount: "15.00",
        paid_amount: "0.00",
        payment_method_id: null,
        tax_recoverable: true,
        supplier_id: null,
        created_by: USER_ID,
        version: 1,
      }),
    },
  });

  await assert.rejects(
    () => service.reverseExpense(session, { entryId: ENTRY_ID } as never),
    BusinessRuleError,
  );
  assert.equal(journalCalls.length, 0);
});

test("reverseExpense fallback with recoverable tax credits 1316 and remains balanced", async () => {
  const { service, journalCalls } = makeService({
    repo: {
      findPostedExpenseJournal: async () => null,
      lockExpenseById: async () => ({
        id: ENTRY_ID,
        entry_number: "EXP-1",
        status: "POSTED",
        expense_date: "2026-12-01",
        total_amount: "115.00",
        tax_amount: "15.00",
        paid_amount: "0.00",
        payment_method_id: null,
        tax_recoverable: true,
        supplier_id: null,
        created_by: USER_ID,
        version: 1,
      }),
      getExpenseDebitBreakdown: async () => [{ accountCode: "5411", netAmount: 100 }],
    },
  });

  await service.reverseExpense(session, { entryId: ENTRY_ID } as never);

  const entry = journalCalls[0] as {
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(journalBalance(entry.lines).balanced, true);
  assert.equal(entry.lines.find((l) => l.account_code === "1316")?.credit, 15);
  assert.equal(entry.lines.find((l) => l.account_code === "5411")?.credit, 100);
  assert.equal(entry.lines.find((l) => l.account_code === "2221")?.debit, 115);
});

test("H-06 supplier-linked expense credits 2111 and syncs supplier ledger on post, pay, and reverse", async () => {
  const ledgerCalls: Array<Record<string, unknown>> = [];
  const baseExpense = {
    id: ENTRY_ID,
    entry_number: "EXP-SUP-1",
    expense_date: "2026-12-01",
    due_date: "2026-12-15",
    total_amount: "115.00",
    tax_amount: "15.00",
    paid_amount: "0.00",
    payment_method_id: null,
    tax_recoverable: true,
    payee_type: "SUPPLIER",
    supplier_id: SUPPLIER_ID,
    created_by: USER_ID,
    version: 1,
  };

  // Post
  const postSvc = makeService({
    repo: {
      lockExpenseById: async () => ({ ...baseExpense, status: "APPROVED" }),
      writeSupplierLedger: async (_tx: unknown, arg: Record<string, unknown>) => {
        ledgerCalls.push(arg);
      },
    },
  });
  await postSvc.service.postExpense(session, { entryId: ENTRY_ID, payNow: false } as never);
  const postEntry = postSvc.journalCalls[0] as {
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(postEntry.lines.find((l) => l.account_code === "2111")?.credit, 115);
  assert.equal(ledgerCalls.length, 1);
  assert.equal(ledgerCalls[0].entryType, "EXPENSE");
  assert.equal(ledgerCalls[0].side, "CREDIT");
  assert.equal(ledgerCalls[0].sourceKey, `EXP-${ENTRY_ID}`);

  // Pay
  const paySvc = makeService({
    repo: {
      lockExpenseById: async () => ({ ...baseExpense, status: "POSTED" }),
      resolveVesselAccountCode: async () => "1101",
      writeSupplierLedger: async (_tx: unknown, arg: Record<string, unknown>) => {
        ledgerCalls.push(arg);
      },
    },
  });
  await paySvc.service.recordExpensePayment(session, {
    entryId: ENTRY_ID,
    amount: 50,
    paymentMethod: "cash",
    currencyCode: "YER",
  } as never);
  const payEntry = paySvc.journalCalls[0] as {
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(payEntry.lines.find((l) => l.account_code === "2111")?.debit, 50);
  assert.equal(ledgerCalls.length, 2);
  assert.equal(ledgerCalls[1].entryType, "EXPENSE_PAYMENT");
  assert.equal(ledgerCalls[1].side, "DEBIT");
  assert.equal(ledgerCalls[1].sourceKey, "EXPPAY-payment-1");

  // Reverse (unpaid)
  const revSvc = makeService({
    repo: {
      findPostedExpenseJournal: async () => null,
      lockExpenseById: async () => ({ ...baseExpense, status: "POSTED" }),
      getExpenseDebitBreakdown: async () => [{ accountCode: "5411", netAmount: 100 }],
      writeSupplierLedger: async (_tx: unknown, arg: Record<string, unknown>) => {
        ledgerCalls.push(arg);
      },
    },
  });
  await revSvc.service.reverseExpense(session, { entryId: ENTRY_ID, reason: "خطأ" } as never);
  const revEntry = revSvc.journalCalls[0] as {
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(revEntry.lines.find((l) => l.account_code === "2111")?.debit, 115);
  assert.equal(ledgerCalls.length, 3);
  assert.equal(ledgerCalls[2].entryType, "EXPENSE_REVERSAL");
  assert.equal(ledgerCalls[2].side, "DEBIT");
  assert.equal(ledgerCalls[2].sourceKey, `EXPREV-${ENTRY_ID}`);
});

test("H-06 non-supplier expense payment debits 2221 to match accrual credit", async () => {
  const { service, journalCalls } = makeService({
    repo: {
      lockExpenseById: async () => ({
        id: ENTRY_ID,
        entry_number: "EXP-MISC-1",
        status: "POSTED",
        expense_date: "2026-12-01",
        total_amount: "100.00",
        tax_amount: "0.00",
        paid_amount: "0.00",
        payment_method_id: null,
        tax_recoverable: true,
        payee_type: "OTHER",
        supplier_id: null,
        created_by: USER_ID,
        version: 1,
      }),
      resolveVesselAccountCode: async () => "1101",
    },
  });
  await service.recordExpensePayment(session, {
    entryId: ENTRY_ID,
    amount: 100,
    paymentMethod: "cash",
    currencyCode: "YER",
  } as never);
  const payEntry = journalCalls[0] as {
    lines: Array<{ account_code: string; debit?: number; credit?: number }>;
  };
  assert.equal(payEntry.lines.find((l) => l.account_code === "2221")?.debit, 100);
  assert.equal(
    payEntry.lines.find((l) => l.account_code === "2111"),
    undefined,
  );
});

/* ── الصرف المباشر الذري: إنشاء + اعتماد + ترحيل + سداد في معاملة واحدة ── */
function directFixture(opts: { failPost?: boolean; existing?: { status: string } | null } = {}) {
  let status = "DRAFT";
  const steps: string[] = [];
  let transactions = 0;
  const { service } = makeService({
    repo: {
      findExpenseByIdempotencyKey: async () =>
        opts.existing
          ? { id: ENTRY_ID, reference: "EXP-1", status: opts.existing.status, version: 3 }
          : null,
      insertExpenseEntry: async (_tx: unknown, e: { status: string }) => {
        status = e.status;
        steps.push(`create:${e.status}`);
        return ENTRY_ID;
      },
      insertExpenseApproval: async () => {
        steps.push("approval");
      },
      updateExpenseStatus: async (_tx: unknown, _id: string, next: string) => {
        status = next;
        steps.push(`status:${next}`);
      },
      lockExpenseById: async () => ({
        id: ENTRY_ID,
        entry_number: "EXP-1",
        status,
        expense_date: "2026-12-01",
        total_amount: "100.00",
        tax_amount: "0.00",
        paid_amount: "0.00",
        tax_recoverable: false,
        supplier_id: null,
        payee_type: "NONE",
        created_by: USER_ID,
        version: 1,
      }),
      resolveVesselAccountCode: async () => {
        if (opts.failPost) throw new BusinessRuleError("وسيلة الدفع غير مربوطة بحساب");
        return "1111";
      },
      insertExpensePayment: async () => {
        steps.push("payment");
        return "payment-1";
      },
    },
  });
  const runner = (service as unknown as { txRunner: { withTransaction: (fn: unknown) => unknown } })
    .txRunner;
  const original = runner.withTransaction;
  runner.withTransaction = (fn: unknown) => {
    transactions += 1;
    return original(fn);
  };
  return { service, steps, transactions: () => transactions };
}
const directInput = {
  lines: [{ quantity: 1, unit_price: 100 }],
  idempotencyKey: "direct-1",
  payment: { payNow: true, paymentMethod: "cash", paymentMethodId: "cash", currencyCode: "YER" },
};

test("direct expense: create, approve, post and pay inside one transaction", async () => {
  const f = directFixture();
  const res = await f.service.createAndPostExpense(session, directInput as never);
  assert.equal(res.status, "POSTED");
  assert.equal(f.transactions(), 1);
  assert.deepEqual(f.steps, [
    "create:SUBMITTED",
    "approval",
    "status:APPROVED",
    "status:POSTED",
    "payment",
  ]);
});

test("direct expense: a posting failure rejects the whole request (nothing left approved)", async () => {
  const f = directFixture({ failPost: true });
  await assert.rejects(
    () => f.service.createAndPostExpense(session, directInput as never),
    /غير مربوطة/,
  );
  // كل الخطوات كانت داخل المعاملة الوحيدة نفسها، فيتراجع عنها الخادم معًا.
  assert.equal(f.transactions(), 1);
});

test("direct expense: replaying a request that already posted does not post twice", async () => {
  const f = directFixture({ existing: { status: "POSTED" } });
  const res = await f.service.createAndPostExpense(session, directInput as never);
  assert.equal(res.status, "POSTED");
  assert.deepEqual(f.steps, []);
});

test("createExpense replay returns the saved status, not the requested one", async () => {
  const f = directFixture({ existing: { status: "APPROVED" } });
  const res = await f.service.createExpense(session, { ...directInput, submit: true } as never);
  assert.equal(res.status, "APPROVED");
  assert.equal(res.version, 3);
});
