import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { SalesService } from "./sales.service";

const session = {
  userId: "u-owner",
  role: "owner",
  claims: { sub: "u-owner" },
} as unknown as ServerSession;

function buildService() {
  const captured: { invoice?: any; item?: any; journal?: any } = {};

  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  };
  const salesRepo = {
    getBaseCurrency: async () => "YER",
    nextInvoiceNumber: async () => "INV-2026-0001",
    insertSalesInvoice: async (_tx: unknown, args: any) => {
      captured.invoice = args;
      return "inv-1";
    },
    getLineUomSnapshot: async () => null,
    insertSalesInvoiceItem: async (_tx: unknown, args: any) => {
      captured.item = args;
      return "item-1";
    },
    revenueAccountCodeForProduct: async () => "4111",
    resolveVesselAccountCode: async () => "1101",
    getSalesCogsByInventoryAccount: async () => [],
    recalculateCustomerBalance: async () => 0,
    findZeroCostProducts: async () => [],
  };
  const identityRepo = { hasRole: async () => true };
  const accountingService = {
    assertPeriodOpen: async () => undefined,
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-1", entryNumber: "JE-1" };
    },
  };

  const service = new SalesService(
    txRunner as never,
    salesRepo as never,
    { postStockDelta: async () => ({ layerDelta: 0 }) } as never,
    identityRepo as never,
    accountingService as never,
    { delete: () => undefined } as never,
  );

  return { service, captured };
}

test("sales invoice tax is computed after allocating the header discount (avoids inflated VAT)", async () => {
  const { service, captured } = buildService();

  // subtotal 300, discount 30 → taxable 270, VAT 10% = 27, total = 297
  await service.createSale(session, {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    paymentMethod: "cash",
    items: [
      { quantity: 1, unitPrice: 100, taxRate: 10, name: "A" },
      { quantity: 2, unitPrice: 100, taxRate: 10, name: "B" },
    ],
    discount: 30,
  } as never);

  assert.equal(captured.invoice.subtotal, 300);
  assert.equal(captured.invoice.tax, 27);
  assert.equal(captured.invoice.total, 297);

  const taxLine = captured.journal.lines.find((l: any) => l.account_code === "2311");
  assert.equal(taxLine.credit, 27);
  const revenue = captured.journal.lines
    .filter((l: any) => ["4111"].includes(l.account_code))
    .reduce((sum: number, l: any) => sum + (l.credit ?? 0), 0);
  assert.equal(revenue, 270);

  // Balance: debit cash 297 = credit revenue 270 + VAT 27.
  const debit = captured.journal.lines.reduce((s: number, l: any) => s + (l.debit ?? 0), 0);
  const credit = captured.journal.lines.reduce((s: number, l: any) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
});

test("sales invoice rejects a discount larger than the subtotal", async () => {
  const { service, captured } = buildService();

  await assert.rejects(
    () =>
      service.createSale(session, {
        warehouseId: "11111111-1111-4111-8111-111111111111",
        paymentMethod: "cash",
        items: [{ quantity: 1, unitPrice: 100, taxRate: 10, name: "A" }],
        discount: 150,
      } as never),
    (err: Error) => /الخصم/.test(err.message),
  );
  assert.equal(captured.invoice, undefined);
});
