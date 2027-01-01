import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { PurchasingService } from "../../purchasing/services/purchasing.service";
import { SalesService } from "../../sales/services/sales.service";
import { ProductionService, SmartManufactureService } from "../../production/services/production.service";
import { MillingService } from "../../milling/services/milling.service";

const session: ServerSession = {
  userId: "u-owner",
  role: "owner",
  email: "owner@example.com",
  claims: { sub: "u-owner" },
} as unknown as ServerSession;

const SUP_ID = "11111111-1111-4111-8111-111111111111";
const COST_SUP_ID = "22222222-2222-4222-8222-222222222222";
const CUST_ID = "33333333-3333-4333-8333-333333333333";
const WH_ID = "44444444-4444-4444-8444-444444444444";
const PROD_ID = "55555555-5555-4555-8555-555555555555";
const INV_ID = "66666666-6666-4666-8666-666666666666";
const INV_ITEM_ID = "77777777-7777-4777-8777-777777777777";
const CB_ID = "88888888-8888-4888-8888-888888888888";

test("P-3: createPurchase tags main and landed-cost 2111 lines with supplier partner_id", async () => {
  let capturedJournal: any;
  const tx = {
    query: async (sql: string) => {
      if (sql.includes("fn_next_document_number")) return { rows: [{ num: "LCV-1" }] };
      if (sql.includes("INSERT INTO public.landed_cost_vouchers")) return { rows: [{ id: "lcv-1" }] };
      return { rows: [] };
    },
  };
  const service = new PurchasingService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) } as never,
    {
      getBaseCurrency: async () => "YER",
      nextPurchaseNumber: async () => "PUR-1",
      getLineUomSnapshot: async () => null,
      findCashSupplierIds: async () => new Set(),
      getSupplierBalanceForUpdate: async () => 0,
      insertPurchaseInvoice: async () => INV_ID,
      insertPurchaseInvoiceItem: async () => INV_ITEM_ID,
      purchaseDebitAccountForProduct: async () => "1311",
      insertSupplierLedgerEntry: async () => "sl-1",
      addSupplierBalance: async () => undefined,
      resolveVesselAccountCode: async () => "1101",
    } as never,
    {
      postStockDelta: async (_t: unknown, args: any) => ({ layerDelta: args.exactValue ?? 1000 }),
    } as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      createJournalEntryInner: async (_t: unknown, _s: unknown, je: any) => {
        capturedJournal = je;
        return { entryId: "je-1", entryNumber: "JE-1" };
      },
    } as never,
  );

  await service.createPurchase(session, {
    supplierId: SUP_ID,
    warehouseId: WH_ID,
    paymentMethod: "credit",
    paid: 0,
    discount: 0,
    items: [{ productId: PROD_ID, quantity: 1, unitCost: 1000, taxRate: 0 }],
    inlineLandedCosts: {
      splitMethod: "BY_VALUE",
      costItems: [
        { description: "شحن", amount: 200, paymentMethod: "credit", supplierId: COST_SUP_ID },
      ],
    },
  } as never);

  const apLines = capturedJournal.lines.filter((l: any) => l.account_code === "2111");
  assert.equal(apLines.length, 2);
  assert.equal(apLines[0].partner_type, "supplier");
  assert.equal(apLines[0].partner_id, SUP_ID);
  assert.equal(apLines[1].partner_type, "supplier");
  assert.equal(apLines[1].partner_id, COST_SUP_ID);
});

test("P-3: createPurchaseReturn tags 2111 line with supplier partner_id", async () => {
  let capturedJournal: any;
  const tx = {
    query: async (sql: string) => {
      if (sql.includes("FROM public.purchase_invoices")) {
        return {
          rows: [
            {
              supplier_id: SUP_ID,
              warehouse_id: WH_ID,
              status: "confirmed",
              subtotal: "1000",
              discount: "0",
              total: "1000",
              paid: "0",
              tax_recoverable: true,
              invoice_date: "2026-01-10",
              currency_code: "YER",
              exchange_rate: "1",
              base_currency_code: "YER",
            },
          ],
        };
      }
      if (sql.includes("FROM public.purchase_invoice_items")) {
        return {
          rows: [
            {
              quantity: "1",
              factor: "1",
              base_unit_cost: "1000",
              entered_unit_cost: null,
              tax: "0",
              allocated: "0",
              item_class: "RAW_MATERIAL",
            },
          ],
        };
      }
      if (sql.includes("FROM public.purchase_return_items")) return { rows: [{ quantity: "0" }] };
      if (sql.includes("UPDATE public.purchase_invoices")) return { rows: [] };
      return { rows: [] };
    },
  };
  const service = new PurchasingService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) } as never,
    {
      getBaseCurrency: async () => "YER",
      nextPurchaseReturnNumber: async () => "PR-1",
      insertPurchaseReturn: async () => "pret-1",
      insertPurchaseReturnItem: async () => undefined,
      findCashSupplierIds: async () => new Set(),
    } as never,
    {
      itemStockEffect: async () => "STOCK_ISSUE",
      postStockDelta: async () => ({ totalCost: 1000 }),
    } as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      createJournalEntryInner: async (_t: unknown, _s: unknown, je: any) => {
        capturedJournal = je;
        return { entryId: "je-ret", entryNumber: "JE-RET" };
      },
    } as never,
  );

  await service.createPurchaseReturn(session, {
    invoiceId: INV_ID,
    supplierId: SUP_ID,
    warehouseId: WH_ID,
    refundMethod: "credit",
    returnDate: "2026-01-11",
    items: [{ invoiceItemId: INV_ITEM_ID, productId: PROD_ID, quantity: 1 }],
  } as never);

  const apLine = capturedJournal.lines.find((l: any) => l.account_code === "2111");
  assert.equal(apLine.partner_type, "supplier");
  assert.equal(apLine.partner_id, SUP_ID);
});

test("P-4: updatePurchase resolves FX rate for foreign direct payment instead of defaulting to 1", async () => {
  let capturedJournal: any;
  let rateResolved = 0;
  const service = new PurchasingService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn({ query: async () => ({ rows: [] }) }) } as never,
    {
      getBaseCurrency: async () => "YER",
      lockPurchaseInvoiceForEdit: async () => ({
        id: INV_ID,
        invoice_number: "PUR-1",
        supplier_id: SUP_ID,
        warehouse_id: WH_ID,
        status: "confirmed",
        invoice_date: "2026-01-10",
        total: "53000",
        paid: "0",
        currency_code: "YER",
        exchange_rate: "1",
        revision_count: 1,
      }),
      getPurchaseInvoiceItemsSnapshot: async () => [],
      getPurchasePaymentSplitsSnapshot: async () => [],
      getInlineLandedCostSnapshot: async () => null,
      checkPurchaseInvoiceBlockers: async () => [],
      findCashSupplierIds: async () => new Set(),
      getLineUomSnapshot: async () => null,
      getActivePurchaseMovementsToReverse: async () => [],
      markPurchaseMovementsSuperseded: async () => undefined,
      reversePurchaseBatchesAndLandedCostsAndDeleteItems: async () => undefined,
      reversePurchaseSupplierLedger: async () => undefined,
      deletePurchasePaymentSplits: async () => undefined,
      updatePurchaseInvoiceHeader: async () => undefined,
      insertPaymentSplit: async () => undefined,
      insertPurchaseInvoiceItem: async () => INV_ITEM_ID,
      purchaseDebitAccountForProduct: async () => "1311",
      insertPurchaseRevisionSupplierLedger: async () => undefined,
      resolveVesselAccountCode: async () => "1101",
      insertInvoiceRevision: async () => "rev-1",
    } as never,
    { postStockDelta: async (_t: unknown, args: any) => ({ layerDelta: args.exactValue ?? 53000 }) } as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      findActiveEntryBySource: async () => null,
      createJournalEntryInner: async (_t: unknown, _s: unknown, je: any) => {
        capturedJournal = je;
        return { entryId: "je-2", entryNumber: "JE-2" };
      },
    } as never,
    {
      resolveRateInner: async (_t: unknown, from: string, to: string) => {
        rateResolved++;
        assert.equal(from, "USD");
        assert.equal(to, "YER");
        return { rate: 530, via: "DIRECT" };
      },
    } as never,
  );

  await service.updatePurchase(session, INV_ID, {
    supplierId: SUP_ID,
    warehouseId: WH_ID,
    paymentMethod: "cash",
    cashboxId: CB_ID,
    paid: 53000,
    paymentCurrencyCode: "USD",
    discount: 0,
    editReason: "تغيير عملة السداد",
    items: [{ productId: PROD_ID, quantity: 1, unitCost: 53000, taxRate: 0 }],
  } as never);

  assert.equal(rateResolved, 1);
  const cashLine = capturedJournal.lines.find((l: any) => l.account_code === "1101");
  assert.equal(cashLine.currency_code, "USD");
  assert.equal(cashLine.exchange_rate, 530);
  assert.equal(cashLine.original_credit, 100);
});

test("S-3 + S-4: createSale resolves foreign direct payment rate and defaults credit omitted paid to 0", async () => {
  let lastJournal: any;
  let capturedSplit: any;
  let rateResolved = 0;

  const service = new SalesService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn({ query: async () => ({ rows: [] }) }) } as never,
    {
      getBaseCurrency: async () => "YER",
      nextInvoiceNumber: async () => "INV-1",
      getLineUomSnapshot: async () => null,
      findZeroCostProducts: async () => [],
      insertSalesInvoice: async () => INV_ID,
      insertSalesInvoiceItem: async () => INV_ITEM_ID,
      revenueAccountCodeForProduct: async () => "4111",
      resolveVesselAccountCode: async () => "1101",
      insertCustomerPaymentSplit: async (_t: unknown, args: any) => {
        capturedSplit = args;
        return "split-1";
      },
      getSalesCogsByInventoryAccount: async () => [],
      customerBalanceLock: async () => undefined,
      getCustomerBalance: async () => 0,
      customerCreditLimitAllows: async () => ({ allowed: true, creditLimit: 0, projectedBalance: 0 }),
      insertCustomerLedgerEntry: async () => "cl-1",
      recalculateCustomerBalance: async () => 0,
    } as never,
    { postStockDelta: async () => ({ layerDelta: 0 }) } as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      createJournalEntryInner: async (_t: unknown, _s: unknown, je: any) => {
        lastJournal = je;
        return { entryId: "je-s", entryNumber: "JE-S" };
      },
    } as never,
    { delete: () => undefined } as never,
    {
      resolveRateInner: async () => {
        rateResolved++;
        return { rate: 530, via: "DIRECT" };
      },
    } as never,
  );

  // S-3: YER invoice paid in USD without explicit paymentExchangeRate
  await service.createSale(session, {
    warehouseId: WH_ID,
    customerId: CUST_ID,
    paymentMethod: "cash",
    cashboxId: CB_ID,
    paid: 53000,
    paymentCurrencyCode: "USD",
    items: [{ quantity: 1, unitPrice: 53000, taxRate: 0, name: "خدمة" }],
  } as never);

  assert.equal(rateResolved, 1);
  assert.equal(capturedSplit.exchangeRate, 530);
  assert.equal(capturedSplit.originalAmount, 100);
  const cashLine = lastJournal.lines.find((l: any) => l.account_code === "1101");
  assert.equal(cashLine.exchange_rate, 530);
  assert.equal(cashLine.original_debit, 100);

  // S-4: credit sale with omitted paid defaults to 0 instead of total
  const res = await service.createSale(session, {
    warehouseId: WH_ID,
    customerId: CUST_ID,
    paymentMethod: "credit",
    items: [{ quantity: 1, unitPrice: 1000, taxRate: 0, name: "خدمة" }],
  } as never);
  assert.equal(res.paid, 0);
  assert.equal(res.remaining, 1000);
  const arLine = lastJournal.lines.find((l: any) => l.account_code === "1211");
  assert.equal(arLine.debit, 1000);
});

test("PR-2 + PR-3: createAndPostProductionOrder and smartManufacture reject closed periods", async () => {
  const closedAccounting = {
    assertPeriodOpen: async () => {
      throw new Error("PERIOD_CLOSED");
    },
  };

  const prodService = new ProductionService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn({}) } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { hasRole: async () => true } as never,
    closedAccounting as never,
  );
  await assert.rejects(
    () =>
      prodService.createAndPostProductionOrder(session, {
        warehouseId: WH_ID,
        productionDate: "2025-01-01",
        materials: [{ product_id: PROD_ID, quantity: 1 }],
        outputs: [{ product_id: COST_SUP_ID, quantity: 1 }],
      } as never),
    /PERIOD_CLOSED/,
  );

  const smartService = new SmartManufactureService(
    { withTransaction: (fn: (t: any) => Promise<any>) => fn({}) } as never,
    {} as never,
    {} as never,
    {} as never,
    { hasRole: async () => true } as never,
    closedAccounting as never,
  );
  await assert.rejects(
    () =>
      smartService.smartManufacture(session, {
        warehouseId: WH_ID,
        grainItemId: PROD_ID,
        grainQty: 10,
        outputs: [{ item_id: COST_SUP_ID, qty: 8 }],
      } as never),
    /PERIOD_CLOSED/,
  );
});

test("M-2: MillingService.undoOperationCosts restocks fuel as RECEIPT and passes reversalDate", async () => {
  let capturedStock: any;
  let capturedReversal: any;
  const service = new MillingService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reverseJournalEntryInner: async (_t: unknown, _s: unknown, args: any) => {
        capturedReversal = args;
        return { reversalId: "rev-1" };
      },
    } as never,
    {} as never,
    {} as never,
    {
      postStockDelta: async (_t: unknown, args: any) => {
        capturedStock = args;
        return { totalCost: 500 };
      },
    } as never,
    {} as never,
    {} as never,
  );
  const tx = {
    query: async (sql: string) => {
      if (sql.includes("FROM public.journal_entries")) {
        return { rows: [{ id: "je-fuel-1", entry_date: "2026-01-12" }] };
      }
      if (sql.includes("FROM public.milling_operation_packaging")) return { rows: [] };
      return { rows: [] };
    },
  };

  await (service as any).undoOperationCosts(
    session,
    tx,
    {
      operation_id: "op-1",
      operation_number: "ML-1",
      warehouse_id: WH_ID,
      diesel_product_id: PROD_ID,
      diesel_quantity: "10",
      diesel_unit_cost: "50",
    },
    "اختبار",
  );

  assert.equal(capturedStock.movementKind, "RECEIPT");
  assert.equal(capturedReversal.entryId, "je-fuel-1");
  assert.equal(capturedReversal.reversalDate, "2026-01-12");
});
