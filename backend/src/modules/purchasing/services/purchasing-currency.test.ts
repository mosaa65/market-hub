import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { PurchasingService } from "./purchasing.service";

function makeSession(): ServerSession {
  return {
    userId: "u-owner",
    role: "owner",
    email: "owner@example.com",
    claims: { sub: "u-owner" },
  } as unknown as ServerSession;
}

function buildService() {
  const captured: { invoice?: any; item?: any; journal?: any } = {};
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  };
  const purchasingRepo = {
    getBaseCurrency: async () => "YER",
    getLineUomSnapshot: async () => null,
    nextPurchaseNumber: async () => "PO-2026-0001",
    insertPurchaseInvoice: async (_tx: unknown, args: any) => {
      captured.invoice = args;
      return "pinv-1";
    },
    insertPurchaseInvoiceItem: async (_tx: unknown, args: any) => {
      captured.item = args;
      return "pitem-1";
    },
    purchaseDebitAccountForProduct: async () => "1311",
    resolveVesselAccountCode: async () => "1101",
    insertSupplierLedgerEntry: async () => "sl-1",
    addSupplierBalance: async () => undefined,
  };
  const identityRepo = { hasRole: async () => true };
  const stockEngine = { postStockDelta: async () => ({ layerDelta: 265000 }) };
  const accountingService = {
    assertPeriodOpen: async () => undefined,
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-1", entryNumber: "JE-1" };
    },
  };
  const currencyService = {
    resolveRateInner: async () => ({ rate: 2650, via: "DIRECT" }),
  };
  const service = new PurchasingService(
    txRunner as never,
    purchasingRepo as never,
    stockEngine as never,
    identityRepo as never,
    accountingService as never,
    currencyService as never,
  );
  return { service, captured };
}

test("createPurchase in USD converts unit cost to base and preserves original", async () => {
  const { service, captured } = buildService();

  await service.createPurchase(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    supplierId: "33333333-3333-4333-8333-333333333333",
    paymentMethod: "cash",
    currencyCode: "USD",
    exchangeRate: 2650,
    paid: 265000, // paid in base (100 USD * 2650)
    items: [
      {
        productId: "22222222-2222-4222-8222-222222222222",
        quantity: 1,
        unitCost: 100,
        taxRate: 0,
      },
    ],
  } as never);

  // Header: currency + base totals
  assert.equal(captured.invoice.currencyCode, "USD");
  assert.equal(captured.invoice.exchangeRate, 2650);
  assert.equal(captured.invoice.baseCurrencyCode, "YER");
  assert.equal(captured.invoice.total, 265000);

  // Item: base unit cost = 100 * 2650, original preserved = 100
  assert.equal(captured.item.unitCost, 265000);
  assert.equal(captured.item.originalUnitCost, 100);
  assert.equal(captured.item.originalTotal, 100);
  assert.equal(captured.item.currencyCode, "USD");
  assert.equal(captured.item.exchangeRate, 2650);

  // Journal carries invoice currency/rate
  assert.equal(captured.journal.currencyCode, "USD");
  assert.equal(captured.journal.exchangeRate, 2650);
});
