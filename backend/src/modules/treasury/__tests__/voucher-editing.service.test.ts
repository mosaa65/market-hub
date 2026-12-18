import assert from "node:assert/strict";
import { VoucherEditingService } from "../services/voucher-editing.service";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";

const VALID_INVOICE_STATUSES = new Set(["draft", "confirmed", "cancelled", "returned"]);

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CUST_ID = "22222222-2222-4222-8222-222222222222";
const SUPP_ID = "33333333-3333-4333-8333-333333333333";
const PAY_ID = "44444444-4444-4444-8444-444444444444";
const INV_ID = "55555555-5555-4555-8555-555555555555";
const CASHBOX_ID = "66666666-6666-4666-8666-666666666666";
const OLD_JE_ID = "77777777-7777-4777-8777-777777777777";
const REV_JE_ID = "88888888-8888-4888-8888-888888888888";
const NEW_JE_ID = "99999999-9999-4999-8999-999999999999";

const session: ServerSession = {
  userId: USER_ID,
  role: "accountant",
  claims: {},
};

function assertNoInvalidInvoiceStatusEnumLiteral(sql: string) {
  if (
    /status\s+(?:IN|NOT\s+IN|=|<>|!=)\s*/i.test(sql) &&
    /sales_invoices|purchase_invoices/i.test(sql)
  ) {
    const matches = sql.matchAll(/'([a-z_]+)'(?:::(?:public\.)?invoice_status)?/gi);
    for (const m of matches) {
      const lit = m[1].toLowerCase();
      if (lit === "reversed") {
        assert.fail(`SQL query sent invalid invoice_status enum value "reversed": ${sql}`);
      }
      if (
        [
          "draft",
          "confirmed",
          "cancelled",
          "returned",
          "reversed",
          "paid",
          "partial",
          "unpaid",
        ].includes(lit)
      ) {
        assert.ok(
          VALID_INVOICE_STATUSES.has(lit),
          `Invalid invoice_status literal "${lit}" in SQL: ${sql}`,
        );
      }
    }
  }
}

function buildFixture(opts?: {
  kind?: "customer" | "supplier";
  allocatedInvoiceStatus?: string | null;
  activeEntry?: { id: string; entryNumber: string; entryDate: string } | null;
  revisionCount?: number;
}) {
  const kind = opts?.kind ?? "customer";
  const calls: Array<{ op: string; args?: any }> = [];
  const sqlQueries: string[] = [];
  const reversedEntries: Array<{ entryId: string; reason: string; reversalDate: string }> = [];
  const createdEntries: Array<{
    sourceType: string;
    sourceId: string;
    entryDate: string;
    lines: any[];
  }> = [];
  const periodChecks: string[] = [];

  const customerRow = {
    id: PAY_ID,
    customer_id: CUST_ID,
    invoice_id: INV_ID,
    amount: "500.00",
    payment_method: "cash",
    payment_date: "2026-12-01",
    note: "دفعة أولى",
    cashbox_id: CASHBOX_ID,
    bank_account_id: null,
    payment_method_id: "cash",
    payment_reference: null,
    transaction_type: "receipt",
    allocation_tracking: true,
    receipt_number: "REC-2026-0001",
    revision_count: opts?.revisionCount ?? 1,
    created_at: "2026-12-01T10:00:00Z",
  };

  const supplierRow = {
    id: PAY_ID,
    supplier_id: SUPP_ID,
    amount: "400.00",
    payment_method: "cash",
    payment_date: "2026-12-01",
    notes: "صرف مورد",
    voucher_number: "PV-2026-0001",
    cashbox_id: CASHBOX_ID,
    bank_account_id: null,
    allocation_tracking: true,
    revision_count: opts?.revisionCount ?? 1,
    created_at: "2026-12-01T10:00:00Z",
  };

  const tx = {
    async query(sql: string, params?: unknown[]) {
      sqlQueries.push(sql);
      assertNoInvalidInvoiceStatusEnumLiteral(sql);

      if (
        sql.includes("FROM public.journal_entries") &&
        sql.includes("source_type = 'customer_refund'")
      ) {
        return { rows: [{ cnt: "0" }], rowCount: 1 };
      }
      if (sql.includes("FROM public.sales_invoices") && sql.includes("status IN")) {
        if (opts?.allocatedInvoiceStatus && opts.allocatedInvoiceStatus !== "confirmed") {
          return {
            rows: [{ invoice_number: "INV-001", status: opts.allocatedInvoiceStatus }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM public.purchase_invoices") && sql.includes("status IN")) {
        if (opts?.allocatedInvoiceStatus && opts.allocatedInvoiceStatus !== "confirmed") {
          return {
            rows: [{ invoice_number: "PINV-001", status: opts.allocatedInvoiceStatus }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM public.fiscal_periods")) {
        return { rows: [{ status: "OPEN" }], rowCount: 1 };
      }
      if (sql.includes("FROM public.customers WHERE id")) {
        return { rows: [{ id: CUST_ID, name: "عميل تجريبي" }], rowCount: 1 };
      }
      if (sql.includes("FROM public.suppliers WHERE id")) {
        return { rows: [{ id: SUPP_ID, name: "مورد تجريبي" }], rowCount: 1 };
      }
      if (sql.includes("resolve_writable_payment_method")) {
        return { rows: [{ m: String(params?.[0] ?? "cash") }], rowCount: 1 };
      }
      if (sql.includes("FROM public.payment_methods")) {
        return { rows: [{ id: "cash", is_active: true }], rowCount: 1 };
      }
      if (sql.includes("FROM public.payment_method_settings")) {
        return { rows: [{ is_enabled: true }], rowCount: 1 };
      }
      if (sql.includes("UPDATE public.customer_payments")) {
        calls.push({ op: "updateCustomerPayment", args: params });
        customerRow.amount = String(params?.[3] ?? customerRow.amount);
        customerRow.payment_date = String(params?.[4] ?? customerRow.payment_date);
        customerRow.revision_count = Number(params?.[12] ?? customerRow.revision_count);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE public.supplier_payments") && sql.includes("revision_count")) {
        calls.push({ op: "updateSupplierPayment", args: params });
        supplierRow.amount = String(params?.[2] ?? supplierRow.amount);
        supplierRow.payment_date = String(params?.[3] ?? supplierRow.payment_date);
        supplierRow.revision_count = Number(params?.[8] ?? supplierRow.revision_count);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE public.supplier_payments SET journal_entry_id")) {
        calls.push({ op: "updateSupplierPaymentJournal", args: params });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO public.audit_logs")) {
        calls.push({ op: "auditLog", args: params });
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const txRunner = {
    async withTransaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
      return fn(tx);
    },
  };

  const identityRepo = {
    async hasRole(_tx: any, _userId: string, role: string) {
      return role === "accountant";
    },
  };

  let activeEntry =
    opts?.activeEntry === undefined
      ? { id: OLD_JE_ID, entryNumber: "JE-0001", entryDate: "2026-12-01" }
      : opts.activeEntry;

  const accountingService = {
    async assertPeriodOpen(_tx: any, date: string) {
      periodChecks.push(date);
    },
    async findActiveEntryBySource(_tx: any, sourceType: string, _sourceId: string) {
      if (kind === "customer" && sourceType !== "customer_payment") return null;
      if (kind === "supplier" && sourceType !== "supplier_payment") return null;
      return activeEntry;
    },
    async reverseJournalEntryInner(_tx: any, _s: ServerSession, input: any) {
      assert.ok(activeEntry, "Cannot reverse when no active entry exists");
      reversedEntries.push(input);
      activeEntry = null; // prevents duplicate reversal
      return { reversalId: REV_JE_ID, reversalNumber: "JE-0002" };
    },
    async createJournalEntryInner(_tx: any, _s: ServerSession, input: any) {
      createdEntries.push(input);
      activeEntry = { id: NEW_JE_ID, entryNumber: "JE-0003", entryDate: input.entryDate };
      return { entryId: NEW_JE_ID, entryNumber: "JE-0003" };
    },
  };

  const treasuryRepo = {
    async lockCustomerPayment() {
      return { ...customerRow };
    },
    async lockSupplierPayment() {
      return { ...supplierRow };
    },
    async customerBalanceLock() {},
    async getSupplierForPayment(_tx: any, id: string) {
      return { id, name: "مورد تجريبي", is_system: false, system_key: null, balance: 1000 };
    },
    async listCustomerPaymentAllocations() {
      return [{ invoice_id: INV_ID, invoice_number: "INV-001", amount: "500.00" }];
    },
    async listSupplierPaymentAllocations() {
      return [{ invoice_id: INV_ID, invoice_number: "PINV-001", amount: "400.00" }];
    },
    async findChequeByPayment() {
      return null;
    },
    async lockAllocatedInvoices(_tx: any, k: string, id: string) {
      calls.push({ op: "lockAllocatedInvoices", args: { k, id } });
    },
    async reverseCustomerPaymentAllocations(_tx: any, id: string) {
      calls.push({ op: "reverseCustomerPaymentAllocations", args: { id } });
    },
    async reverseSupplierPaymentAllocations(_tx: any, id: string) {
      calls.push({ op: "reverseSupplierPaymentAllocations", args: { id } });
    },
    async reverseCustomerPaymentLedger(_tx: any, args: any) {
      calls.push({ op: "reverseCustomerPaymentLedger", args });
      return 500;
    },
    async reverseSupplierPaymentLedger(_tx: any, args: any) {
      calls.push({ op: "reverseSupplierPaymentLedger", args });
      return 400;
    },
    async insertCustomerLedgerPayment(_tx: any, args: any) {
      calls.push({ op: "insertCustomerLedgerPayment", args });
      return "led-1";
    },
    async insertSupplierLedgerPayment(_tx: any, args: any) {
      calls.push({ op: "insertSupplierLedgerPayment", args });
    },
    async recalculateCustomerBalance(_tx: any, id: string) {
      calls.push({ op: "recalculateCustomerBalance", args: { id } });
      return 0;
    },
    async recalculateSupplierBalance(_tx: any, id: string) {
      calls.push({ op: "recalculateSupplierBalance", args: { id } });
      return 0;
    },
    async insertVoucherRevision(_tx: any, args: any) {
      calls.push({ op: "insertVoucherRevision", args });
      return "rev-1";
    },
    async listVoucherRevisions() {
      return [];
    },
  };

  const treasuryService = {
    async allocateCustomerPayment(_tx: any, _s: ServerSession, args: any) {
      calls.push({ op: "allocateCustomerPayment", args });
      return {
        allocations: [{ invoiceId: INV_ID, invoiceNumber: "INV-001", amount: args.amount }],
        surplus: 0,
      };
    },
    async allocateSupplierPayment(_tx: any, _s: ServerSession, args: any) {
      calls.push({ op: "allocateSupplierPayment", args });
      return {
        allocations: [{ invoiceId: INV_ID, invoiceNumber: "PINV-001", amount: args.amount }],
        surplus: 0,
      };
    },
    async resolveVesselAccount() {
      return "1101";
    },
    async isCashboxActive() {
      return true;
    },
    async isBankAccountActive() {
      return true;
    },
  };

  const cacheService = { delete() {} };

  const service = new VoucherEditingService(
    txRunner as any,
    treasuryRepo as any,
    treasuryService as any,
    identityRepo as any,
    accountingService as any,
    cacheService as any,
  );

  return { service, calls, sqlQueries, reversedEntries, createdEntries, periodChecks };
}

async function run() {
  // 1. Customer payment edit-context succeeds when allocations exist (no enum "reversed" crash)
  {
    const { service, sqlQueries } = buildFixture({ kind: "customer" });
    const ctx = await service.getEditContext(session, {
      documentType: "customer_payment",
      documentId: PAY_ID,
    });
    assert.equal(ctx.canEdit, true);
    assert.equal(ctx.canEditFinancial, true);
    assert.deepEqual(ctx.financialBlockers, []);
    assert.ok(sqlQueries.some((q) => q.includes("FROM public.sales_invoices")));
  }

  // 2. Supplier payment edit-context succeeds when allocations exist (no enum "reversed" crash)
  {
    const { service, sqlQueries } = buildFixture({ kind: "supplier" });
    const ctx = await service.getEditContext(session, {
      documentType: "supplier_payment",
      documentId: PAY_ID,
    });
    assert.equal(ctx.canEdit, true);
    assert.equal(ctx.canEditFinancial, true);
    assert.deepEqual(ctx.financialBlockers, []);
    assert.ok(sqlQueries.some((q) => q.includes("FROM public.purchase_invoices")));
  }

  // 3. Blockers catch cancelled, returned, and draft invoices without invalid enum literals
  for (const badStatus of ["cancelled", "returned", "draft"]) {
    const cust = buildFixture({ kind: "customer", allocatedInvoiceStatus: badStatus });
    const custCtx = await cust.service.getEditContext(session, {
      documentType: "customer_payment",
      documentId: PAY_ID,
    });
    assert.equal(custCtx.canEditFinancial, false);
    assert.equal(custCtx.financialBlockers.length, 1);

    const supp = buildFixture({ kind: "supplier", allocatedInvoiceStatus: badStatus });
    const suppCtx = await supp.service.getEditContext(session, {
      documentType: "supplier_payment",
      documentId: PAY_ID,
    });
    assert.equal(suppCtx.canEditFinancial, false);
    assert.equal(suppCtx.financialBlockers.length, 1);
  }

  // 4. Full financial edit of customer_payment: reverse entry + reverse allocations + re-allocate + repost
  {
    const { service, calls, reversedEntries, createdEntries, periodChecks } = buildFixture({
      kind: "customer",
    });
    const res = await service.editCustomerPayment(session, {
      paymentId: PAY_ID,
      expectedRevision: 1,
      editReason: "تصحيح مبلغ سند القبض",
      amount: 650,
      paymentDate: "2026-12-02",
    });

    assert.equal(res.editKind, "financial");
    assert.equal(res.revision, 2);
    assert.equal(res.newJournalEntryId, NEW_JE_ID);
    assert.deepEqual(periodChecks, ["2026-12-01", "2026-12-02"]);
    assert.equal(reversedEntries.length, 1);
    assert.equal(reversedEntries[0].entryId, OLD_JE_ID);
    assert.equal(reversedEntries[0].reversalDate, "2026-12-01");
    assert.equal(createdEntries.length, 1);
    assert.equal(createdEntries[0].sourceType, "customer_payment");
    assert.equal(createdEntries[0].entryDate, "2026-12-02");
    assert.equal(createdEntries[0].lines[0].debit, 650);
    assert.equal(createdEntries[0].lines[1].credit, 650);

    const revAllocIdx = calls.findIndex((c) => c.op === "reverseCustomerPaymentAllocations");
    const reAllocIdx = calls.findIndex((c) => c.op === "allocateCustomerPayment");
    assert.ok(
      revAllocIdx >= 0 && reAllocIdx > revAllocIdx,
      "Allocations must reverse before reallocating",
    );
    assert.equal(calls[reAllocIdx].args.amount, 650);

    const revInsert = calls.find((c) => c.op === "insertVoucherRevision");
    assert.equal(revInsert?.args.reversedJournalEntryId, REV_JE_ID);
    assert.equal(revInsert?.args.newJournalEntryId, NEW_JE_ID);
  }

  // 5. Full financial edit of supplier_payment: reverse entry + reverse allocations + re-allocate + repost
  {
    const { service, calls, reversedEntries, createdEntries, periodChecks } = buildFixture({
      kind: "supplier",
    });
    const res = await service.editSupplierPayment(session, {
      paymentId: PAY_ID,
      expectedRevision: 1,
      editReason: "تصحيح مبلغ سند الصرف",
      amount: 450,
      paymentDate: "2026-12-03",
    });

    assert.equal(res.editKind, "financial");
    assert.equal(res.revision, 2);
    assert.equal(res.newJournalEntryId, NEW_JE_ID);
    assert.deepEqual(periodChecks, ["2026-12-01", "2026-12-03"]);
    assert.equal(reversedEntries.length, 1);
    assert.equal(reversedEntries[0].entryId, OLD_JE_ID);
    assert.equal(createdEntries.length, 1);
    assert.equal(createdEntries[0].sourceType, "supplier_payment");
    assert.equal(createdEntries[0].lines[0].debit, 450);
    assert.equal(createdEntries[0].lines[1].credit, 450);

    const revAllocIdx = calls.findIndex((c) => c.op === "reverseSupplierPaymentAllocations");
    const reAllocIdx = calls.findIndex((c) => c.op === "allocateSupplierPayment");
    assert.ok(
      revAllocIdx >= 0 && reAllocIdx > revAllocIdx,
      "Supplier allocations must reverse before reallocating",
    );
    assert.equal(calls[reAllocIdx].args.amount, 450);
  }

  // 6. Prevents duplicate reversal/reposting when revision is stale or active entry is already reversed
  {
    const stale = buildFixture({ kind: "customer", revisionCount: 2 });
    await assert.rejects(
      () =>
        stale.service.editCustomerPayment(session, {
          paymentId: PAY_ID,
          expectedRevision: 1,
          editReason: "تعديل مكرر",
          amount: 700,
        }),
      BusinessRuleError,
    );

    const alreadyReversed = buildFixture({ kind: "supplier", activeEntry: null });
    await assert.rejects(
      () =>
        alreadyReversed.service.editSupplierPayment(session, {
          paymentId: PAY_ID,
          expectedRevision: 1,
          editReason: "محاولة إعادة عكس",
          amount: 500,
        }),
      BusinessRuleError,
    );
  }

  // 7. Descriptive-only edit does not touch journal entries or invoice allocations
  {
    const { service, calls, reversedEntries, createdEntries } = buildFixture({ kind: "customer" });
    const res = await service.editCustomerPayment(session, {
      paymentId: PAY_ID,
      expectedRevision: 1,
      editReason: "تحديث البيان فقط",
      note: "بيان محدّث",
    });
    assert.equal(res.editKind, "descriptive");
    assert.equal(res.newJournalEntryId, null);
    assert.equal(reversedEntries.length, 0);
    assert.equal(createdEntries.length, 0);
    assert.equal(
      calls.some((c) => c.op.includes("Allocation")),
      false,
    );
  }

  console.log("All 7 voucher editing tests passed!");
}

void run();
