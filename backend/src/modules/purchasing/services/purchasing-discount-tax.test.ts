import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { journalBalance } from "../../../core/database/journal-balance.test-helper";
import { PurchasingService } from "./purchasing.service";

const session = {
  userId: "u-owner",
  role: "owner",
  claims: { sub: "u-owner" },
} as unknown as ServerSession;

function buildService() {
  const captured: { invoice?: any; items?: any[]; journal?: any } = { items: [] };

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
      captured.items!.push(args);
      return `pitem-${captured.items!.length}`;
    },
    purchaseDebitAccountForProduct: async () => "1311",
    resolveVesselAccountCode: async () => "1101",
    insertSupplierLedgerEntry: async () => "sl-1",
    addSupplierBalance: async () => undefined,
    assertCashSupplierPurchaseRules: async () => undefined,
    getSupplierBalanceForUpdate: async () => 0,
    insertPaymentSplit: async () => "split-1",
    resolveVesselCurrency: async () => null,
  };
  const identityRepo = { hasRole: async () => true };
  const stockEngine = {
    postStockDelta: async (_tx: unknown, arg: any) => ({
      layerDelta: Math.round(arg.signedQty * arg.unitCost * 100) / 100,
    }),
  };
  const accountingService = {
    assertPeriodOpen: async () => undefined,
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-1", entryNumber: "JE-1" };
    },
  };
  const currencyService = {
    resolveRateInner: async () => ({ rate: 1, via: "DIRECT" }),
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

test("purchase invoice tax is computed after header discount and the journal stays balanced", async () => {
  const { service, captured } = buildService();

  // subtotal 300, discount 30 → taxable 270, VAT 10% = 27, total = 297
  await service.createPurchase(session, {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    supplierId: "33333333-3333-4333-8333-333333333333",
    paymentMethod: "cash",
    paid: 297,
    items: [
      {
        productId: "22222222-2222-4222-8222-222222222222",
        quantity: 1,
        unitCost: 100,
        taxRate: 10,
      },
      {
        productId: "22222222-2222-4222-8222-222222222223",
        quantity: 2,
        unitCost: 100,
        taxRate: 10,
      },
    ],
    discount: 30,
  } as never);

  assert.equal(captured.invoice.subtotal, 300);
  assert.equal(captured.invoice.tax, 27);
  assert.equal(captured.invoice.total, 297);

  const lines = captured.journal.lines as Array<{
    account_code: string;
    debit?: number;
    credit?: number;
  }>;
  assert.equal(journalBalance(lines).balanced, true);
  assert.equal(lines.find((l) => l.account_code === "1316")?.debit, 27);
  // C-05: خصم المشتريات التجاري يُخفّض تكلفة المخزون مباشرة بدل 4911
  assert.equal(
    lines.find((l) => l.account_code === "4911"),
    undefined,
  );
  const invDebit = lines
    .filter((l) => l.account_code === "1311")
    .reduce((s, l) => s + (Number(l.debit) || 0), 0);
  assert.equal(Math.round(invDebit * 100) / 100, 270);
  assert.equal(lines.find((l) => l.account_code === "1101")?.credit, 297);
});

test("purchase invoice with non-recoverable tax capitalizes tax directly into stock cost (H-02)", async () => {
  const { service, captured } = buildService();

  // subtotal 300, discount 30 → net 270, non-recoverable VAT 10% = 27 → inventory cost = 297
  await service.createPurchase(session, {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    supplierId: "33333333-3333-4333-8333-333333333333",
    paymentMethod: "cash",
    taxRecoverable: false,
    paid: 297,
    items: [
      {
        productId: "22222222-2222-4222-8222-222222222222",
        quantity: 1,
        unitCost: 100,
        taxRate: 10,
      },
      {
        productId: "22222222-2222-4222-8222-222222222223",
        quantity: 2,
        unitCost: 100,
        taxRate: 10,
      },
    ],
    discount: 30,
  } as never);

  const lines = captured.journal.lines as Array<{
    account_code: string;
    debit?: number;
    credit?: number;
  }>;
  assert.equal(journalBalance(lines).balanced, true);
  assert.equal(
    lines.find((l) => l.account_code === "1316"),
    undefined,
  );
  assert.equal(
    lines.find((l) => l.account_code === "4911"),
    undefined,
  );
  const invDebit = lines
    .filter((l) => l.account_code === "1311")
    .reduce((s, l) => s + (Number(l.debit) || 0), 0);
  assert.equal(Math.round(invDebit * 100) / 100, 297);
  assert.equal(lines.find((l) => l.account_code === "1101")?.credit, 297);
});

test("purchase invoice rejects a discount larger than the subtotal", async () => {
  const { service, captured } = buildService();

  await assert.rejects(
    () =>
      service.createPurchase(session, {
        warehouseId: "11111111-1111-4111-8111-111111111111",
        supplierId: "33333333-3333-4333-8333-333333333333",
        paymentMethod: "cash",
        paid: 0,
        items: [
          {
            productId: "22222222-2222-4222-8222-222222222222",
            quantity: 1,
            unitCost: 100,
            taxRate: 10,
          },
        ],
        discount: 150,
      } as never),
    (err: Error) => /الخصم/.test(err.message),
  );
  assert.equal(captured.invoice, undefined);
});
