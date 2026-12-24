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

function buildService(overrides: { vesselCurrency?: string | null } = {}) {
  const captured: {
    invoice?: any;
    item?: any;
    journal?: any;
    stockCalls?: any[];
    additionalCostsTotal?: string | number;
  } = {};
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        query: async (sql: string, params?: unknown[]) => {
          if (/fn_next_document_number/.test(sql)) return { rows: [{ num: "LC-0001" }] };
          if (/INSERT INTO public\.landed_cost_vouchers/.test(sql)) {
            return { rows: [{ id: "lcv-1" }] };
          }
          if (/UPDATE public\.purchase_invoices/.test(sql) && /additional_costs_total/.test(sql)) {
            captured.additionalCostsTotal = (params?.[1] ?? "") as string;
          }
          return { rows: [] };
        },
      }),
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
    resolveVesselCurrency: async () => overrides.vesselCurrency ?? null,
    insertSupplierLedgerEntry: async () => "sl-1",
    addSupplierBalance: async () => undefined,
    getSupplierBalanceForUpdate: async () => 0,
    insertPaymentSplit: async () => undefined,
  };
  const identityRepo = { hasRole: async () => true };
  const stockEngine = {
    postStockDelta: async (_tx: unknown, args: any) => {
      captured.stockCalls = captured.stockCalls ?? [];
      captured.stockCalls.push(args);
      return { layerDelta: Math.round(args.signedQty * args.unitCost * 100) / 100 };
    },
  };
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

test("createPurchase in USD converts discount and landed costs from invoice currency to base (item 1.1)", async () => {
  const { service, captured } = buildService();

  await service.createPurchase(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    supplierId: "33333333-3333-4333-8333-333333333333",
    paymentMethod: "cash",
    currencyCode: "USD",
    exchangeRate: 2650,
    // السداد بالأساسية: المجموع (100 USD − 10 USD خصم) * 2650 = 238,500 (لا متبقي آجل)
    paid: 238500,
    // الخصم 10 USD → 26,500 YER
    discount: 10,
    // تكلفة وصول 5 USD → 13,250 YER، سداد نقدي (تخصم من الصندوق)
    inlineLandedCosts: {
      splitMethod: "BY_VALUE",
      costItems: [
        {
          description: "شحن",
          amount: 5,
          paymentMethod: "cash",
          targetLineIndex: null,
        },
      ],
    },
    items: [
      {
        productId: "22222222-2222-4222-8222-222222222222",
        quantity: 1,
        unitCost: 100,
        taxRate: 0,
      },
    ],
  } as never);

  // الرأس: المجموع قبل الخصم 265,000؛ الخصم 26,500؛ الصافي 238,500
  assert.equal(captured.invoice.currencyCode, "USD");
  assert.equal(captured.invoice.exchangeRate, 2650);
  assert.equal(captured.invoice.discount, 26500);
  assert.equal(captured.invoice.total, 238500);
  // إجمالي تكاليف الوصول المخزّن بالأساسي = 13,250
  assert.equal(Number(captured.additionalCostsTotal), 13250);

  // القيد متوازن بالأساسي (المدين = الدائن)
  const debit = captured.journal.lines.reduce((s: number, l: any) => s + (Number(l.debit) || 0), 0);
  const credit = captured.journal.lines.reduce((s: number, l: any) => s + (Number(l.credit) || 0), 0);
  assert.equal(Math.round(debit * 100) / 100, Math.round(credit * 100) / 100);

  // C-05: لا يُقيّد خصم المشتريات التجاري في 4911، بل يُخفِّض تكلفة المخزون مباشرة:
  // (100 - 10) × 2650 = 238,500 + تكلفة وصول 5 × 2650 = 13,250 ⇒ مدين المخزون = 251,750
  const discountLine = captured.journal.lines.find((l: any) => l.account_code === "4911");
  assert.equal(discountLine, undefined);
  const invDebit = captured.journal.lines
    .filter((l: any) => l.account_code === "1311")
    .reduce((s: number, l: any) => s + (Number(l.debit) || 0), 0);
  assert.equal(Math.round(invDebit * 100) / 100, 251750);
  const landedCashLine = captured.journal.lines.filter(
    (l: any) => l.account_code === "1101" && l.credit === 13250,
  );
  assert.equal(landedCashLine.length, 1);
});

test("createPurchase rejects a payment currency that differs from its vessel currency (item 1.5)", async () => {
  // الصندوق بعملة USD؛ محاولة الدفع بعملة YER عبر نفس الصندوق ⇒ رفض واضح.
  const { service, captured } = buildService({ vesselCurrency: "USD" });
  const cashboxId = "44444444-4444-4444-8444-444444444444";
  let message = "";
  try {
    await service.createPurchase(makeSession(), {
      warehouseId: "11111111-1111-4111-8111-111111111111",
      supplierId: "33333333-3333-4333-8333-333333333333",
      paymentMethod: "cash",
      cashboxId,
      currencyCode: "USD",
      exchangeRate: 2650,
      paid: 265000,
      paymentCurrencyCode: "YER",
      paymentExchangeRate: 1,
      paymentOriginalAmount: 265000,
      items: [
        {
          productId: "22222222-2222-4222-8222-222222222222",
          quantity: 1,
          unitCost: 100,
          taxRate: 0,
        },
      ],
    } as never);
  } catch (e: any) {
    message = String(e?.message ?? "");
  }
  assert.match(message, /لا تطابق عملة الدفع/);
  assert.equal(captured.invoice, undefined);
});

test("createPurchase supports independent USD landed cost on YER invoice (item 2.6)", async () => {
  const landedInserts: unknown[][] = [];
  const captured: {
    invoice?: any;
    item?: any;
    journal?: any;
    additionalCostsTotal?: string | number;
  } = {};
  const txRunner = {
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        query: async (sql: string, params?: unknown[]) => {
          if (/fn_next_document_number/.test(sql)) return { rows: [{ num: "LC-0002" }] };
          if (/INSERT INTO public\.landed_cost_vouchers/.test(sql)) {
            return { rows: [{ id: "lcv-2" }] };
          }
          if (/INSERT INTO public\.landed_cost_items/.test(sql) && params) {
            landedInserts.push(params);
          }
          if (/UPDATE public\.purchase_invoices/.test(sql) && /additional_costs_total/.test(sql)) {
            captured.additionalCostsTotal = (params?.[1] ?? "") as string;
          }
          return { rows: [] };
        },
      }),
  };
  const usdCashbox = "55555555-5555-4555-8555-555555555555";
  const yerCashbox = "66666666-6666-4666-8666-666666666666";
  const purchasingRepo = {
    getBaseCurrency: async () => "YER",
    getLineUomSnapshot: async () => null,
    nextPurchaseNumber: async () => "PO-2026-0002",
    insertPurchaseInvoice: async (_tx: unknown, args: any) => {
      captured.invoice = args;
      return "pinv-2";
    },
    insertPurchaseInvoiceItem: async (_tx: unknown, args: any) => {
      captured.item = args;
      return "pitem-2";
    },
    purchaseDebitAccountForProduct: async () => "1311",
    resolveVesselAccountCode: async () => "1101",
    resolveVesselCurrency: async (_tx: unknown, opts: { cashboxId?: string | null }) =>
      opts.cashboxId === usdCashbox ? "USD" : opts.cashboxId === yerCashbox ? "YER" : null,
    insertSupplierLedgerEntry: async () => "sl-2",
    addSupplierBalance: async () => undefined,
    getSupplierBalanceForUpdate: async () => 0,
    insertPaymentSplit: async () => undefined,
  };
  const service = new PurchasingService(
    txRunner as never,
    purchasingRepo as never,
    {
      postStockDelta: async (_tx: unknown, args: any) => ({
        layerDelta: Math.round(args.signedQty * args.unitCost * 100) / 100,
      }),
    } as never,
    { hasRole: async () => true } as never,
    {
      assertPeriodOpen: async () => undefined,
      createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
        captured.journal = input;
        return { entryId: "je-2", entryNumber: "JE-2" };
      },
    } as never,
    { resolveRateInner: async () => ({ rate: 2650, via: "DIRECT" }) } as never,
  );

  await service.createPurchase(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    supplierId: "33333333-3333-4333-8333-333333333333",
    paymentMethod: "cash",
    cashboxId: yerCashbox,
    currencyCode: "YER",
    paid: 100000,
    inlineLandedCosts: {
      splitMethod: "BY_VALUE",
      costItems: [
        {
          description: "شحن دولي بالدولار",
          amount: 10,
          currencyCode: "USD",
          exchangeRate: 2650,
          paymentMethod: "cash",
          cashboxId: usdCashbox,
          targetLineIndex: null,
        },
      ],
    },
    items: [
      {
        productId: "22222222-2222-4222-8222-222222222222",
        quantity: 1,
        unitCost: 100000,
        taxRate: 0,
      },
    ],
  } as never);

  // التكلفة حُوّلت بسعرها الخاص (10 USD * 2650 = 26,500 YER) رغم أن الفاتورة بالأساسية.
  assert.equal(Number(captured.additionalCostsTotal), 26500);
  const lcCreditLine = captured.journal.lines.find(
    (l: any) => l.account_code === "1101" && l.credit === 26500,
  );
  assert.ok(lcCreditLine, "landed cost credit line missing");
  assert.equal(lcCreditLine.currency_code, "USD");
  assert.equal(lcCreditLine.exchange_rate, 2650);
  assert.equal(lcCreditLine.original_credit, 10);

  // القيم محفوظة في جدول landed_cost_items
  assert.equal(landedInserts.length, 1);
  assert.equal(landedInserts[0][4], "26500"); // amount (base)
  assert.equal(landedInserts[0][13], "USD"); // currency_code
  assert.equal(landedInserts[0][14], "2650"); // exchange_rate
  assert.equal(landedInserts[0][15], "10"); // original_amount
});

test("createPurchase rejects landed cost whose currency differs from its vessel (item 2.6)", async () => {
  const { service, captured } = buildService({ vesselCurrency: "YER" });
  let message = "";
  try {
    await service.createPurchase(makeSession(), {
      warehouseId: "11111111-1111-4111-8111-111111111111",
      supplierId: "33333333-3333-4333-8333-333333333333",
      paymentMethod: "credit",
      currencyCode: "YER",
      paid: 0,
      inlineLandedCosts: {
        splitMethod: "BY_VALUE",
        costItems: [
          {
            description: "شحن بالدولار عبر صندوق بالريال",
            amount: 10,
            currencyCode: "USD",
            exchangeRate: 2650,
            paymentMethod: "cash",
            cashboxId: "44444444-4444-4444-8444-444444444444",
            targetLineIndex: null,
          },
        ],
      },
      items: [
        {
          productId: "22222222-2222-4222-8222-222222222222",
          quantity: 1,
          unitCost: 100000,
          taxRate: 0,
        },
      ],
    } as never);
  } catch (e: any) {
    message = String(e?.message ?? "");
  }
  assert.match(message, /لا تطابق عملة الدفع/);
  assert.equal(captured.journal, undefined);
});

test("createPurchase rejects direct paid > 0 without paymentCurrencyCode when vessel differs from invoice currency (item 2.9)", async () => {
  const { service, captured } = buildService({ vesselCurrency: "YER" });
  let message = "";
  try {
    await service.createPurchase(makeSession(), {
      warehouseId: "11111111-1111-4111-8111-111111111111",
      supplierId: "33333333-3333-4333-8333-333333333333",
      paymentMethod: "cash",
      cashboxId: "44444444-4444-4444-8444-444444444444",
      currencyCode: "USD",
      exchangeRate: 2650,
      paid: 265000,
      // paymentCurrencyCode omitted intentionally
      items: [
        {
          productId: "22222222-2222-4222-8222-222222222222",
          quantity: 1,
          unitCost: 100,
          taxRate: 0,
        },
      ],
    } as never);
  } catch (e: any) {
    message = String(e?.message ?? "");
  }
  assert.match(message, /لا تطابق عملة الدفع/);
  assert.equal(captured.invoice, undefined);
});

