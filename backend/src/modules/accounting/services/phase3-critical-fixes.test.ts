import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { ExpensesService } from "../../expenses/services/expenses.service";
import { TreasuryService } from "../../treasury/services/treasury.service";
import { OwnerDrawingsService } from "../../treasury/services/owner-drawings.service";
import { StockService } from "../../stock/services/stock.service";
import { reversePackaging } from "../../milling/services/milling-packaging";

const session: ServerSession = {
  userId: "u-owner",
  role: "owner",
  email: "owner@example.com",
  claims: { sub: "u-owner" },
} as unknown as ServerSession;

const SUP_ID = "11111111-1111-4111-8111-111111111111";
const EXP_ID = "22222222-2222-4222-8222-222222222222";
const VOUCH_ID = "33333333-3333-4333-8333-333333333333";
const DRAW_ID = "44444444-4444-4444-8444-444444444444";
const DOC_ID = "55555555-5555-4555-8555-555555555555";
const REV_ID = "66666666-6666-4666-8666-666666666666";
const JE_ID = "77777777-7777-4777-8777-777777777777";
const OP_ID = "88888888-8888-4888-8888-888888888888";
const PROD_ID = "99999999-9999-4999-8999-999999999999";
const WH_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const baseCurrencyMock = {
  getBaseCurrency: async () => "YER",
  getExchangeRate: async () => 1,
};

function makeTx() {
  return {
    query: async (sql: string) => {
      if (sql.includes("public.company_settings")) {
        return { rows: [{ currency: "YER" }] };
      }
      if (sql.includes("FROM public.currencies")) {
        return { rows: [{ code: "YER", decimal_places: 2, is_base: true }] };
      }
      if (sql.includes("SELECT code")) {
        return { rows: [{ code: "YER" }] };
      }
      return { rows: [] };
    },
  };
}

test("E-1: postExpense accrual tags 2111 with supplier partner_type and partner_id", async () => {
  let capturedJournal: any;
  const tx = makeTx();
  const service = new ExpensesService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) } as never,
    {
      lockExpenseById: async () => ({
        id: EXP_ID,
        entry_number: "EXP-1",
        status: "APPROVED",
        total_amount: "500",
        tax_amount: "0",
        paid_amount: "0",
        payee_type: "SUPPLIER",
        supplier_id: SUP_ID,
        tax_recoverable: false,
        expense_date: "2026-02-10",
        currency_code: "YER",
        exchange_rate: "1",
        original_total: "500",
      }),
      updateExpenseStatus: async () => undefined,
      getExpenseDebitBreakdown: async () => [{ accountCode: "5411", netAmount: 500 }],
      writeSupplierLedger: async () => undefined,
      logExpenseAction: async () => undefined,
    } as never,
    { hasRole: async () => true } as never,
    {
      createJournalEntryInner: async (_t: unknown, _s: unknown, je: any) => {
        capturedJournal = je;
        return { entryId: JE_ID, entryNumber: "JE-1" };
      },
    } as never,
    baseCurrencyMock as never,
  );

  await service.postExpense(session, { entryId: EXP_ID, payNow: false } as never);
  const apLine = capturedJournal.lines.find((l: any) => l.account_code === "2111");
  assert.ok(apLine);
  assert.equal(apLine.partner_type, "supplier");
  assert.equal(apLine.partner_id, SUP_ID);
});

test("E-1: payExpense tags 2111 debit line with supplier partner_type and partner_id", async () => {
  let capturedJournal: any;
  const tx = makeTx();
  const service = new ExpensesService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) } as never,
    {
      lockExpenseById: async () => ({
        id: EXP_ID,
        entry_number: "EXP-2",
        status: "POSTED",
        total_amount: "500",
        tax_amount: "0",
        paid_amount: "0",
        payee_type: "SUPPLIER",
        supplier_id: SUP_ID,
        expense_date: "2026-02-10",
        currency_code: "YER",
        exchange_rate: "1",
      }),
      insertExpensePayment: async () => "pay-1",
      writeSupplierLedger: async () => undefined,
      logExpenseAction: async () => undefined,
      resolveVesselAccountCode: async () => "1101",
      updateExpensePaymentTotals: async () => undefined,
      syncExpenseStatusAfterPayment: async () => undefined,
      assertVesselCurrency: async () => undefined,
      getVesselBalance: async () => 10000,
    } as never,
    { hasRole: async () => true } as never,
    {
      createJournalEntryInner: async (_t: unknown, _s: unknown, je: any) => {
        capturedJournal = je;
        return { entryId: JE_ID, entryNumber: "JE-2" };
      },
    } as never,
    baseCurrencyMock as never,
  );
  // Avoid real DB lookup for vessel currency check and balance check
  (service as any).assertVesselCurrency = async () => undefined;
  (service as any).assertExpenseVesselBalance = async () => undefined;

  await service.recordExpensePayment(session, {
    entryId: EXP_ID,
    amount: 200,
    paymentMethod: "cash",
    currencyCode: "YER",
    exchangeRate: 1,
    paymentDate: "2026-02-12",
  } as never);
  const apLine = capturedJournal.lines.find((l: any) => l.account_code === "2111");
  assert.ok(apLine);
  assert.equal(apLine.partner_type, "supplier");
  assert.equal(apLine.partner_id, SUP_ID);
});

test("E-1 & E-2: reverseExpense passes postedJournal.entry_date and fallback tags 2111 with supplier", async () => {
  let capturedReversal: any;
  let capturedFallbackJournal: any;
  const tx = makeTx();

  const makeService = (postedJournal: any) =>
    new ExpensesService(
      { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) } as never,
      {
        lockExpenseById: async () => ({
          id: EXP_ID,
          entry_number: "EXP-3",
          status: "POSTED",
          total_amount: "300",
          tax_amount: "0",
          paid_amount: "0",
          payee_type: "SUPPLIER",
          supplier_id: SUP_ID,
          tax_recoverable: false,
          expense_date: "2026-01-15",
        }),
        findPostedExpenseJournal: async () => postedJournal,
        getExpenseDebitBreakdown: async () => [{ accountCode: "5411", netAmount: 300 }],
        writeSupplierLedger: async () => undefined,
        updateExpenseStatus: async () => undefined,
        logExpenseAction: async () => undefined,
      } as never,
      { hasRole: async () => true } as never,
      {
        reverseJournalEntryInner: async (_t: unknown, _s: unknown, arg: any) => {
          capturedReversal = arg;
          return { reversalId: "rev-1", reversalNumber: "REV-1" };
        },
        createJournalEntryInner: async (_t: unknown, _s: unknown, je: any) => {
          capturedFallbackJournal = je;
          return { entryId: "je-fb", entryNumber: "JE-FB" };
        },
      } as never,
      baseCurrencyMock as never,
    );

  // Case 1: posted journal exists -> uses postedJournal.entry_date
  await makeService({ id: JE_ID, entry_number: "JE-3", entry_date: "2026-01-15" }).reverseExpense(
    session,
    { entryId: EXP_ID, reason: "خطأ إدخال" } as never,
  );
  assert.equal(capturedReversal.reversalDate, "2026-01-15");

  // Case 2: fallback journal -> tags 2111 with supplier
  await makeService(null).reverseExpense(session, {
    entryId: EXP_ID,
    reason: "خطأ إدخال",
  } as never);
  const apLine = capturedFallbackJournal.lines.find((l: any) => l.account_code === "2111");
  assert.ok(apLine);
  assert.equal(apLine.partner_type, "supplier");
  assert.equal(apLine.partner_id, SUP_ID);
});

test("T-1: TreasuryService.reverseVoucher passes voucher_date as reversalDate", async () => {
  let capturedReversal: any;
  const tx = {
    query: async (sql: string) => {
      if (sql.includes("FROM public.treasury_vouchers")) {
        return {
          rows: [
            {
              id: VOUCH_ID,
              voucher_number: "PV-1",
              voucher_date: "2026-01-20",
              status: "POSTED",
              journal_entry_id: JE_ID,
              revision_count: 1,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
  const service = new TreasuryService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) } as never,
    {} as never,
    {} as never,
    { hasRole: async () => true } as never,
    {
      reverseJournalEntryInner: async (_t: unknown, _s: unknown, arg: any) => {
        capturedReversal = arg;
        return { reversalId: "rev-1", reversalNumber: "REV-1" };
      },
    } as never,
    {} as never,
  );

  await service.reverseTreasuryVoucher(session, { voucherId: VOUCH_ID, reason: "إلغاء سند" });
  assert.equal(capturedReversal.reversalDate, "2026-01-20");
});

test("T-2: OwnerDrawingsService.reverse falls back to drawing_date when reversalDate omitted", async () => {
  let capturedReversal: any;
  const tx = {
    query: async (sql: string) => {
      if (sql.includes("FROM public.owner_drawings")) {
        return {
          rows: [
            {
              id: DRAW_ID,
              drawing_number: "OD-1",
              drawing_date: "2026-01-25",
              status: "POSTED",
              journal_entry_id: JE_ID,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
  const service = new OwnerDrawingsService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) } as never,
    { hasRole: async () => true } as never,
    {
      reverseJournalEntryInner: async (_t: unknown, _s: unknown, arg: any) => {
        capturedReversal = arg;
        return { reversalId: "rev-1", reversalNumber: "REV-1" };
      },
    } as never,
    {} as never,
  );

  await service.reverse(session, { drawingId: DRAW_ID, reason: "تصحيح" });
  assert.equal(capturedReversal.reversalDate, "2026-01-25");
});

test("ST-1 & ST-2: reverseOpeningBalance passes entry_date and fixes supplier_ledger balance_after sign", async () => {
  let capturedReversal: any;
  let capturedSupplierBalanceAfter: string | undefined;
  const tx = {
    query: async (sql: string, params?: any[]) => {
      if (sql.includes("FROM public.opening_balance_documents") && sql.includes("FOR UPDATE")) {
        return {
          rows: [
            {
              id: DOC_ID,
              document_number: "OB-1",
              status: "POSTED",
              effective_date: "2026-01-01",
            },
          ],
        };
      }
      if (sql.includes("INSERT INTO public.opening_balance_documents")) {
        return { rows: [{ id: REV_ID }] };
      }
      if (sql.includes("SELECT * FROM public.opening_balance_lines")) {
        return {
          rows: [
            {
              id: "line-1",
              section: "PAYABLE",
              side: "CREDIT",
              amount: "400",
              product_id: null,
              warehouse_id: null,
              quantity: null,
              unit_cost: null,
              customer_id: null,
              supplier_id: SUP_ID,
            },
          ],
        };
      }
      if (sql.includes("sum(credit - debit)")) {
        return { rows: [{ bal: "1000" }] };
      }
      if (sql.includes("INSERT INTO public.supplier_ledger")) {
        // debit = amt (400), credit = 0, balance_after should be 1000 - 400 = 600
        assert.equal(params?.[1], "400");
        assert.equal(params?.[2], "0");
        capturedSupplierBalanceAfter = params?.[3];
        return { rows: [] };
      }
      if (sql.includes("FROM public.journal_entries")) {
        return {
          rows: [
            { id: JE_ID, source_type: "opening_balance", entry_date: "2026-01-01" },
          ],
        };
      }
      return { rows: [] };
    },
  };
  const service = new StockService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) } as never,
    {} as never,
    {} as never,
    { hasRole: async () => true } as never,
    {
      reverseJournalEntryInner: async (_t: unknown, _s: unknown, arg: any) => {
        capturedReversal = arg;
        return { reversalId: "rev-1", reversalNumber: "REV-1" };
      },
    } as never,
  );

  await service.reverseOpeningBalance(session, { documentId: DOC_ID, reason: "عكس افتتاحي" });
  assert.equal(capturedReversal.reversalDate, "2026-01-01");
  assert.equal(capturedSupplierBalanceAfter, "600");
});

test("M-3: reversePackaging passes entry_date as reversalDate", async () => {
  let capturedReversal: any;
  const tx = {
    query: async (sql: string) => {
      if (sql.includes("to_regclass('public.milling_operation_packaging')")) {
        return { rows: [{ ok: true, in_kind: true }] };
      }
      if (sql.includes("FROM public.milling_operation_packaging")) {
        return {
          rows: [
            {
              id: "pkg-1",
              product_id: PROD_ID,
              warehouse_id: WH_ID,
              direction: "ISSUED",
              billing: "INCLUDED",
              quantity: "5",
              unit_cost: "10",
              total_cost: "50",
              unit_price: "0",
              line_total: "0",
              sales_invoice_id: null,
              product_name: "كيس",
            },
          ],
        };
      }
      if (sql.includes("FROM public.journal_entries")) {
        return { rows: [{ id: JE_ID, entry_date: "2026-01-18" }] };
      }
      return { rows: [] };
    },
  };
  await reversePackaging(
    {
      stockEngine: {
        postStockDelta: async () => ({ totalCost: 50 }),
      } as never,
      accountingService: {
        reverseJournalEntryInner: async (_t: unknown, _s: unknown, arg: any) => {
          capturedReversal = arg;
          return { reversalId: "rev-1", reversalNumber: "REV-1" };
        },
      } as never,
      markSalesMovementsSuperseded: async () => undefined,
    } as never,
    tx,
    session,
    { operation_id: OP_ID, operation_number: "ML-1" },
    "إلغاء",
  );
  assert.equal(capturedReversal.reversalDate, "2026-01-18");
});
