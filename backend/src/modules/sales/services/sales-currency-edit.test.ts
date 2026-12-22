import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { SalesService } from "./sales.service";

function makeSession(): ServerSession {
  return {
    userId: "u-owner",
    role: "owner",
    email: "owner@example.com",
    claims: { sub: "u-owner" },
  } as unknown as ServerSession;
}

function buildService() {
  const captured: {
    headerUpdate?: any;
    item?: any;
    journal?: any;
    header?: any;
  } = {};
  const header = {
    id: "inv-1",
    invoice_number: "INV-2026-0001",
    customer_id: "cust-1",
    warehouse_id: "wh-1",
    status: "confirmed",
    payment_status: "unpaid",
    subtotal: "265000",
    discount: "0",
    tax: "0",
    total: "265000",
    paid: "0",
    advance_applied: "0",
    payment_method: "cash",
    cashbox_id: null,
    bank_account_id: null,
    payment_method_id: null,
    payment_reference: null,
    note: null,
    created_at: "2026-12-20T00:00:00Z",
    sale_date: "2026-12-20",
    currency_code: "USD",
    exchange_rate: "2650",
    revision_count: 1,
    last_edited_at: null,
    last_edited_by: null,
    last_edit_reason: null,
    walk_in_name: null,
  };
  captured.header = header;
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        query: async () => ({ rows: [] }),
      }),
  };
  const salesRepo = {
    lockSalesInvoiceForEdit: async () => header,
    checkSalesInvoiceBlockers: async () => [],
    getSalesInvoiceItemsSnapshot: async () => [],
    getSalesPaymentSplitsSnapshot: async () => [],
    getActiveSalesMovementsToReverse: async () => [],
    markSalesMovementsSuperseded: async () => undefined,
    restoreSalesBatchesAndDeleteItems: async () => undefined,
    reverseSalesCustomerLedger: async () => undefined,
    deleteSalesPaymentSplits: async () => undefined,
    getCustomerBalance: async () => 0,
    customerBalanceLock: async () => undefined,
    customerCreditLimitAllows: async () => ({
      allowed: true,
      creditLimit: 0,
      projectedBalance: 0,
    }),
    getLineUomSnapshot: async () => null,
    resolveSaleLine: async () => ({ lineType: "AD_HOC_SERVICE", stockEffect: "NONE" }),
    revenueAccountCodeForProduct: async () => "4111",
    resolveVesselAccountCode: async () => "1101",
    insertSalesInvoiceItem: async (_tx: unknown, args: any) => {
      captured.item = args;
      return "item-1";
    },
    getSalesCogsByInventoryAccount: async () => [],
    insertCustomerLedgerEntry: async () => undefined,
    recalculateCustomerBalance: async () => 0,
    insertCustomerPaymentSplit: async () => undefined,
    updateSalesInvoiceHeader: async (_tx: unknown, args: any) => {
      captured.headerUpdate = args;
    },
    insertInvoiceRevision: async () => undefined,
    insertLoyaltyTransaction: async () => "lt-1",
    applyLoyaltyPoints: async () => undefined,
    findZeroCostProducts: async () => [],
    applyAdvanceToSalesInvoice: async () => undefined,
    getBaseCurrency: async () => "YER",
  };
  const identityRepo = { hasRole: async () => true };
  const accountingService = {
    assertPeriodOpen: async () => undefined,
    findActiveEntryBySource: async () => null,
    reverseJournalEntryInner: async () => ({ reversalId: "rev-1" }),
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-2", entryNumber: "JE-2" };
    },
  };
  const service = new SalesService(
    txRunner as never,
    salesRepo as never,
    { postStockDelta: async () => ({ layerDelta: 0 }) } as never,
    identityRepo as never,
    accountingService as never,
    { delete: () => undefined } as never,
    { resolveRateInner: async () => ({ rate: 2650, via: "DIRECT" }) } as never,
  );
  return { service, captured };
}

test("updateSale of a USD invoice converts discount & unit price from invoice currency to base", async () => {
  const { service, captured } = buildService();

  await service.updateSale(makeSession(), "inv-1", {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    customerId: "cust-1",
    paymentMethod: "cash",
    // الفاتورة الأصلية USD بسعر 2650؛ الواجهة ترسل بعملة الفاتورة (USD)
    discount: 10,
    paid: 238500,
    editReason: "تصحيح الخصم",
    items: [{ quantity: 1, unitPrice: 100, taxRate: 0, name: "خدمة" }],
  } as never);

  // الرأس: الإجمالي بالعملة الأساسية، والخصم محوّل بـ 2650
  assert.equal(captured.headerUpdate.subtotal, 265000);
  assert.equal(captured.headerUpdate.discount, 26500);
  assert.equal(captured.headerUpdate.total, 238500);

  // السطر: unitPrice بالأساسي، والأصل محفوظ بعملة الفاتورة
  assert.equal(captured.item.unitPrice, 265000);
  assert.equal(captured.item.currencyCode, "USD");
  assert.equal(captured.item.exchangeRate, 2650);
  assert.equal(captured.item.originalUnitPrice, 100);
  assert.equal(captured.item.originalTotal, 100);

  // القيد يحمل عملة الفاتورة وسعرها
  assert.equal(captured.journal.currencyCode, "USD");
  assert.equal(captured.journal.exchangeRate, 2650);
});
