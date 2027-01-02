import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { checkLineCurrencyConsistency } from "./accounting.service";
import { SalesService } from "../../sales/services/sales.service";
import { PurchasingService } from "../../purchasing/services/purchasing.service";
import { ProductionService } from "../../production/services/production.service";

const USER_ID = "33333333-3333-4333-8333-333333333333";
const WH_ID = "11111111-1111-4111-8111-111111111111";
const CUST_ID = "22222222-2222-4222-8222-222222222222";
const SUP_ID = "44444444-4444-4444-8444-444444444444";
const PROD_ID = "55555555-5555-4555-8555-555555555555";
const INV_ID = "66666666-6666-4666-8666-666666666666";
const ITEM_ID = "77777777-7777-4777-8777-777777777777";
const ORDER_ID = "88888888-8888-4888-8888-888888888888";

const session: ServerSession = { userId: USER_ID, role: "owner", claims: {} };

function assertNoCurrencyViolations(
  entry: { currencyCode?: string; exchangeRate?: number; lines: any[] },
  baseCurrency = "YER",
) {
  const entryCurrency = (entry.currencyCode ?? baseCurrency).toUpperCase();
  const entryRate = entry.exchangeRate ?? 1;
  const allViolations = entry.lines.flatMap((l: any, index: number) =>
    checkLineCurrencyConsistency({
      index,
      accountCode: l.account_code,
      baseCurrency,
      lineCurrency: (l.currency_code ?? entryCurrency).toUpperCase(),
      lineRate: l.exchange_rate ?? entryRate,
      debit: Number(l.debit ?? 0),
      credit: Number(l.credit ?? 0),
      originalDebit: l.original_debit ?? null,
      originalCredit: l.original_credit ?? null,
    }),
  );
  assert.deepEqual(allViolations, []);
}

test("A-1 + S-2: createSale in USD passes line consistency and debits 2121 for advanceApplied", async () => {
  let capturedJournal: any;
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async () => ({ rows: [] }),
      }),
  };
  const salesRepo = {
    getBaseCurrency: async () => "YER",
    resolveSaleLine: async () => ({
      productId: PROD_ID,
      quantity: 1,
      lineType: "STOCKED_GOOD",
      stockEffect: "STOCK_ISSUE",
      serviceName: null,
    }),
    findZeroCostProducts: async () => [],
    getLineUomSnapshot: async () => null,
    customerBalanceLock: async () => undefined,
    getCustomerBalance: async () => -100000, // رصيد دائن للعميل 100,000
    customerCreditLimitAllows: async () => ({
      allowed: true,
      currentBalance: -100000,
      creditLimit: 0,
      projectedBalance: 165000,
    }),
    nextInvoiceNumber: async () => "INV-USD-1",
    insertSalesInvoice: async () => INV_ID,
    applyAdvanceToSalesInvoice: async () => undefined,
    insertSalesInvoiceItem: async () => ITEM_ID,
    insertCustomerLedgerEntry: async () => "led-1",
    recalculateCustomerBalance: async () => 165000,
    revenueAccountCodeForProduct: async () => "4111",
    getSalesCogsByInventoryAccount: async () => [{ accountCode: "1313", cost: 200000 }],
    resolveVesselAccountCode: async () => "1101",
  };
  const stockEngine = {
    itemStockEffect: async () => "STOCK_ISSUE",
    postStockDelta: async () => ({ layerDelta: -200000 }),
  };
  const service = new SalesService(
    txRunner as never,
    salesRepo as never,
    stockEngine as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
        capturedJournal = input;
        return { entryId: "je-1", entryNumber: "JE-1" };
      },
    } as never,
    { delete: () => undefined } as never,
    { resolveRateInner: async () => ({ rate: 2650, via: "DIRECT" }) } as never,
  );

  await service.createSale(session, {
    warehouseId: WH_ID,
    customerId: CUST_ID,
    paymentMethod: "credit",
    currencyCode: "USD",
    exchangeRate: 2650,
    paid: 0,
    discount: 0,
    items: [{ productId: PROD_ID, quantity: 1, unitPrice: 100, taxRate: 0 }],
  } as never);

  assert.ok(capturedJournal);
  assertNoCurrencyViolations(capturedJournal, "YER");

  const advLine = capturedJournal.lines.find((l: any) => l.account_code === "2121");
  const arLine = capturedJournal.lines.find((l: any) => l.account_code === "1211");
  assert.equal(advLine?.debit, 100000);
  assert.equal(arLine?.debit, 165000);

  // COGS lines must be tagged in base currency at rate 1
  const cogsLine = capturedJournal.lines.find((l: any) => l.account_code === "5111");
  assert.equal(cogsLine.currency_code, "YER");
  assert.equal(cogsLine.exchange_rate, 1);
});

test("P-1 + P-2 + A-1: purchase return on USD non-recoverable tax invoice inherits currency and avoids double-crediting 13xx", async () => {
  const captured: { ret?: any; item?: any; journal?: any } = {};
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes("FROM public.purchase_invoices WHERE id = $1::uuid FOR UPDATE")) {
            return {
              rows: [
                {
                  supplier_id: SUP_ID,
                  warehouse_id: WH_ID,
                  status: "confirmed",
                  subtotal: "265000",
                  discount: "0",
                  total: "304750",
                  paid: "0",
                  tax_recoverable: false,
                  invoice_date: "2026-01-01",
                  currency_code: "USD",
                  exchange_rate: "2650",
                  base_currency_code: "YER",
                },
              ],
            };
          }
          if (sql.includes("FROM public.purchase_invoice_items pii")) {
            return {
              rows: [
                {
                  quantity: "10",
                  factor: "1",
                  base_unit_cost: "26500",
                  entered_unit_cost: null,
                  tax: "39750",
                  allocated: "0",
                  item_class: "RAW_MATERIAL",
                },
              ],
            };
          }
          if (sql.includes("FROM public.purchase_return_items pri")) {
            return { rows: [{ quantity: "0" }] };
          }
          return { rows: [] };
        },
      }),
  };
  const purchasingRepo = {
    getBaseCurrency: async () => "YER",
    nextPurchaseReturnNumber: async () => "PR-1",
    insertPurchaseReturn: async (_tx: unknown, args: any) => {
      captured.ret = args;
      return "pr-id-1";
    },
    insertPurchaseReturnItem: async (_tx: unknown, args: any) => {
      captured.item = args;
    },
  };
  const stockEngine = {
    itemStockEffect: async () => "STOCK_ISSUE",
    // WAC already includes the capitalized non-recoverable tax (265,000 + 39,750 = 304,750)
    postStockDelta: async () => ({ totalCost: 304750, layerDelta: -304750 }),
  };
  const service = new PurchasingService(
    txRunner as never,
    purchasingRepo as never,
    stockEngine as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
        captured.journal = input;
        return { entryId: "je-pr-1", entryNumber: "JE-PR-1" };
      },
    } as never,
    { delete: () => undefined } as never,
  );

  await service.createPurchaseReturn(session, {
    invoiceId: INV_ID,
    supplierId: SUP_ID,
    warehouseId: WH_ID,
    refundMethod: "credit",
    items: [{ invoiceItemId: ITEM_ID, productId: PROD_ID, quantity: 10 }],
  } as never);

  // P-2: header and item inherit USD + 2650 + YER
  assert.equal(captured.ret.currencyCode, "USD");
  assert.equal(captured.ret.exchangeRate, 2650);
  assert.equal(captured.ret.baseCurrencyCode, "YER");
  assert.equal(captured.item.currencyCode, "USD");
  assert.equal(captured.item.exchangeRate, 2650);

  // P-1: inventory credited ONCE for 304,750 (no fake +39,750 and no 5112 loss)
  const invLine = captured.journal.lines.find((l: any) => l.account_code === "1311");
  const varLine = captured.journal.lines.find((l: any) => l.account_code === "5112");
  assert.equal(invLine.credit, 304750);
  assert.equal(varLine, undefined);

  // A-1: passes strict line consistency check
  assertNoCurrencyViolations(captured.journal, "YER");
});

test("P-5: createPurchase rejects credit landed cost without supplierId", async () => {
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) => fn({ query: async () => ({ rows: [] }) }),
  };
  const purchasingRepo = {
    getBaseCurrency: async () => "YER",
    getLineUomSnapshot: async () => null,
    getSupplierBalanceForUpdate: async () => 0,
    findCashSupplierIds: async () => new Set(),
    nextPurchaseNumber: async () => "PINV-1",
    insertPurchaseInvoice: async () => INV_ID,
    insertPurchaseInvoiceItem: async () => ITEM_ID,
    purchaseDebitAccountForProduct: async () => "1311",
    resolveVesselAccountCode: async () => "1101",
    insertSupplierLedgerEntry: async () => "sl-1",
    addSupplierBalance: async () => undefined,
  };
  const service = new PurchasingService(
    txRunner as never,
    purchasingRepo as never,
    {
      itemStockEffect: async () => "STOCK_RECEIPT",
      postStockDelta: async () => ({ layerDelta: 1000 }),
    } as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      createJournalEntryInner: async () => ({ entryId: "je-1", entryNumber: "JE-1" }),
    } as never,
    { delete: () => undefined } as never,
  );

  await assert.rejects(
    () =>
      service.createPurchase(session, {
        supplierId: SUP_ID,
        warehouseId: WH_ID,
        paymentMethod: "credit",
        paid: 0,
        discount: 0,
        items: [{ productId: PROD_ID, quantity: 1, unitCost: 1000, taxRate: 0 }],
        inlineLandedCosts: {
          splitMethod: "BY_VALUE",
          costItems: [
            {
              description: "شحن آجل بلا مورد",
              amount: 200,
              paymentMethod: "credit",
              supplierId: null,
            },
          ],
        },
      } as never),
    /يتطلب تحديد مورد/,
  );
});

test("PR-1: reverseProductionOrder enforces blockers, period, direct cost reversal, exact output sourceType, and batch restoration", async () => {
  const calls: string[] = [];
  const reversedEntries: any[] = [];
  const stockCalls: any[] = [];

  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) => fn({ query: async () => ({ rows: [] }) }),
  };
  const productionRepo = {
    lockProductionOrderForEdit: async () => ({
      id: ORDER_ID,
      order_number: "PO-10",
      status: "POSTED",
      warehouse_id: WH_ID,
      production_date: "2026-01-15",
      completed_at: "2026-01-15T10:00:00Z",
    }),
    checkProductionOrderBlockers: async () => {
      calls.push("blockers");
      return [];
    },
    getOrderMaterialsSnapshot: async () => [
      { product_id: PROD_ID, base_quantity: "10", unit_cost: "100" },
    ],
    getOrderOutputsSnapshot: async () => [
      {
        product_id: PROD_ID,
        base_quantity: "5",
        actual_stock_cost: "1200",
        allocated_cost: "1200",
        unit_cost: "240",
        output_role: "PRODUCT",
      },
    ],
    restoreBatchesForReversal: async () => {
      calls.push("restoreBatches");
    },
    findAllOrderJournalEntriesToReverse: async () => [{ id: "je-main", entry_date: "2026-01-15" }],
    findInlineDirectCostEntries: async () => [
      { expense_entry_id: "exp-1", je_id: "je-dc-1", je_date: "2026-01-15" },
    ],
    reverseOrderAudit: async () => {
      calls.push("reverseOrderAudit");
    },
    markDirectCostExpensesReversed: async (_tx: unknown, ids: string[]) => {
      calls.push(`markDirectCostReversed:${ids.join(",")}`);
    },
  };
  const service = new ProductionService(
    txRunner as never,
    productionRepo as never,
    {} as never,
    {} as never,
    {
      postStockDelta: async (_tx: unknown, args: any) => {
        stockCalls.push(args);
        return { totalCost: 1200 };
      },
    } as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async (_tx: unknown, d: string) => {
        calls.push(`period:${d}`);
      },
      reverseJournalEntryInner: async (_tx: unknown, _s: unknown, args: any) => {
        reversedEntries.push(args);
        return { reversalId: `rev-${args.entryId}` };
      },
    } as never,
  );

  await service.reverseProductionOrder(session, { orderId: ORDER_ID, reason: "خطأ إدخال" });

  assert.deepEqual(calls, [
    "blockers",
    "period:2026-01-15",
    "restoreBatches",
    "reverseOrderAudit",
    "markDirectCostReversed:exp-1",
  ]);
  assert.equal(stockCalls[1].sourceType, "production_reversal_output");
  assert.deepEqual(
    reversedEntries.map((r) => ({ id: r.entryId, date: r.reversalDate })),
    [
      { id: "je-main", date: "2026-01-15" },
      { id: "je-dc-1", date: "2026-01-15" },
    ],
  );
});

test("revaluation adjustment lines (reval_currency_code) pass the consistency check with zero original", () => {
  const base = {
    index: 0,
    accountCode: "1211",
    baseCurrency: "YER",
    lineCurrency: "YER",
    lineRate: 1,
    debit: 10000,
    credit: 0,
    originalDebit: 0,
    originalCredit: 0,
  };
  assert.deepEqual(checkLineCurrencyConsistency({ ...base, revaluationAdjustment: true }), []);
  // سطر عادي بالأساسي بمبلغ أصلي صفر يبقى مخالفاً.
  assert.equal(checkLineCurrencyConsistency(base)[0]?.code, "original_amount_mismatch");
});
