import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { SalesService } from "./sales.service";

const USER_ID = "33333333-3333-4333-8333-333333333333";
const INVOICE_ID = "22222222-2222-4222-8222-222222222222";
const ITEM_ID = "44444444-4444-4444-8444-444444444444";
const PRODUCT_ID = "55555555-5555-4555-8555-555555555555";
const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";

const session: ServerSession = { userId: USER_ID, role: "owner", claims: {} };

test("sales return inherits the original invoice currency and rate", async () => {
  const captured: { ret?: any; item?: any; journal?: any } = {};

  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string) => {
          // original invoice header (with currency)
          if (sql.includes("FROM public.sales_invoices WHERE id = $1::uuid FOR UPDATE")) {
            return {
              rows: [
                {
                  customer_id: CUSTOMER_ID,
                  warehouse_id: "wh-1",
                  status: "confirmed",
                  subtotal: "265000",
                  discount: "0",
                  total: "265000",
                  paid: "0",
                  invoice_date: "2026-01-01",
                  currency_code: "USD",
                  exchange_rate: "2650",
                },
              ],
            };
          }
          // original invoice item
          if (sql.includes("FROM public.sales_invoice_items sii")) {
            return {
              rows: [
                {
                  quantity: "1",
                  factor: "1",
                  unit_price: "265000",
                  entered_unit_price: null,
                  tax: "0",
                  product_id: PRODUCT_ID,
                  item_class: "SERVICE",
                },
              ],
            };
          }
          // already-returned quantity
          if (sql.includes("FROM public.sales_return_items ri")) {
            return { rows: [{ quantity: "0" }] };
          }
          // customer ledger balance / invoice paid etc. — generic empty
          return { rows: [] };
        },
      }),
  };

  const salesRepo = {
    nextSalesReturnNumber: async () => "SR-1",
    insertSalesReturn: async (_tx: unknown, args: any) => {
      captured.ret = args;
      return "ret-1";
    },
    insertSalesReturnItem: async (_tx: unknown, args: any) => {
      captured.item = args;
      return undefined;
    },
    insertCustomerLedgerEntry: async () => "led-1",
    recalculateCustomerBalance: async () => 0,
  };

  const stockEngine = {
    itemStockEffect: async () => "NONE",
    postStockDelta: async () => ({ layerDelta: 0 }),
  };
  const identityRepo = { hasRole: async () => true };
  const accountingService = {
    assertPeriodOpen: async () => undefined,
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-1", entryNumber: "JE-1" };
    },
  };
  const cacheService = { delete: () => undefined };

  const service = new SalesService(
    txRunner as never,
    salesRepo as never,
    stockEngine as never,
    identityRepo as never,
    accountingService as never,
    cacheService as never,
  );

  await service.createSalesReturn(session, {
    invoiceId: INVOICE_ID,
    warehouseId: "wh-1",
    customerId: CUSTOMER_ID,
    refundMethod: "credit",
    items: [{ invoiceItemId: ITEM_ID, productId: PRODUCT_ID, quantity: 1 }],
  } as never);

  // Return header inherits USD + 2650 from the invoice.
  assert.equal(captured.ret.currencyCode, "USD");
  assert.equal(captured.ret.exchangeRate, 2650);
  // Item also carries currency/rate.
  assert.equal(captured.item.currencyCode, "USD");
  assert.equal(captured.item.exchangeRate, 2650);
  // Journal is tagged with the invoice currency/rate.
  assert.equal(captured.journal.currencyCode, "USD");
  assert.equal(captured.journal.exchangeRate, 2650);
});

test("H3: sales return classifies item_nature=SERVICE onto revenue account 4311 even when item_class is not SERVICE", async () => {
  const captured: { journal?: any } = {};

  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes("FROM public.sales_invoices WHERE id = $1::uuid FOR UPDATE")) {
            return {
              rows: [
                {
                  customer_id: CUSTOMER_ID,
                  warehouse_id: "wh-1",
                  status: "confirmed",
                  subtotal: "500",
                  discount: "0",
                  total: "500",
                  paid: "0",
                  invoice_date: "2026-01-01",
                  currency_code: "YER",
                  exchange_rate: "1",
                },
              ],
            };
          }
          if (sql.includes("FROM public.sales_invoice_items sii")) {
            return {
              rows: [
                {
                  quantity: "1",
                  factor: "1",
                  unit_price: "500",
                  entered_unit_price: null,
                  tax: "0",
                  product_id: PRODUCT_ID,
                  item_class: "FINISHED_GOOD",
                  item_nature: "SERVICE",
                },
              ],
            };
          }
          if (sql.includes("FROM public.sales_return_items ri")) {
            return { rows: [{ quantity: "0" }] };
          }
          return { rows: [] };
        },
      }),
  };

  const service = new SalesService(
    txRunner as never,
    {
      nextSalesReturnNumber: async () => "SR-2",
      insertSalesReturn: async () => "ret-2",
      insertSalesReturnItem: async () => undefined,
      insertCustomerLedgerEntry: async () => "led-2",
      recalculateCustomerBalance: async () => 0,
    } as never,
    {
      itemStockEffect: async () => "NONE",
      postStockDelta: async () => ({ layerDelta: 0 }),
    } as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
        captured.journal = input;
        return { entryId: "je-2", entryNumber: "JE-2" };
      },
    } as never,
    { delete: () => undefined } as never,
  );

  await service.createSalesReturn(session, {
    invoiceId: INVOICE_ID,
    warehouseId: "wh-1",
    customerId: CUSTOMER_ID,
    refundMethod: "credit",
    items: [{ invoiceItemId: ITEM_ID, productId: PRODUCT_ID, quantity: 1 }],
  } as never);

  const serviceRevLine = captured.journal.lines.find((l: any) => l.account_code === "4311");
  const goodsRevLine = captured.journal.lines.find((l: any) => l.account_code === "4111");
  assert.equal(serviceRevLine?.debit, 500);
  assert.equal(goodsRevLine, undefined);
});
