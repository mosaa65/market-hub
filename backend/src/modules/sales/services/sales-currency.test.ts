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

function buildService(overrides: { vesselCurrency?: string | null } = {}) {
  const captured: {
    invoice?: any;
    item?: any;
    journal?: any;
    paymentSplit?: any;
  } = {};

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
    resolveVesselCurrency: async () => overrides.vesselCurrency ?? null,
    insertCustomerPaymentSplit: async (_tx: unknown, args: any) => {
      captured.paymentSplit = args;
      return "split-1";
    },
    getSalesCogsByInventoryAccount: async () => [],
    recalculateCustomerBalance: async () => 0,
    customerBalanceLock: async () => undefined,
    getCustomerBalance: async () => 0,
    customerCreditLimitAllows: async () => ({
      allowed: true,
      creditLimit: 0,
      projectedBalance: 0,
    }),
    insertCustomerLedgerEntry: async () => "led-1",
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
  const currencyService = {
    resolveRateInner: async () => ({ rate: 2650, via: "DIRECT" }),
  };

  const service = new SalesService(
    txRunner as never,
    salesRepo as never,
    { postStockDelta: async () => ({ layerDelta: 0 }) } as never,
    identityRepo as never,
    accountingService as never,
    { delete: () => undefined } as never,
    currencyService as never,
  );

  return { service, captured };
}

test("createSale in USD converts totals to base and preserves original amounts", async () => {
  const { service, captured } = buildService();

  await service.createSale(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    paymentMethod: "cash",
    currencyCode: "USD",
    exchangeRate: 2650,
    items: [{ quantity: 1, unitPrice: 100, taxRate: 0, name: "خدمة" }],
  } as never);

  // Header: currency stored, totals expressed in base (100 USD * 2650)
  assert.equal(captured.invoice.currencyCode, "USD");
  assert.equal(captured.invoice.exchangeRate, 2650);
  assert.equal(captured.invoice.baseCurrencyCode, "YER");
  assert.equal(captured.invoice.total, 265000);
  assert.equal(captured.invoice.subtotal, 265000);

  // Item: base unit price = 265000, original preserved = 100
  assert.equal(captured.item.unitPrice, 265000);
  assert.equal(captured.item.originalUnitPrice, 100);
  assert.equal(captured.item.originalTotal, 100);
  assert.equal(captured.item.currencyCode, "USD");
  assert.equal(captured.item.exchangeRate, 2650);

  // Journal: entry carries invoice currency/rate; sale lines tagged USD
  assert.equal(captured.journal.currencyCode, "USD");
  assert.equal(captured.journal.exchangeRate, 2650);
  const cashLine = captured.journal.lines.find((l: any) => l.account_code === "1101");
  const revLine = captured.journal.lines.find((l: any) => l.account_code === "4111");
  assert.equal(cashLine.currency_code, "USD");
  assert.equal(cashLine.exchange_rate, 2650);
  assert.equal(cashLine.debit, 265000);
  assert.equal(revLine.currency_code, "USD");
  assert.equal(revLine.credit, 265000);
});

test("createSale in base currency keeps rate 1 and original equals base", async () => {
  const { service, captured } = buildService();

  await service.createSale(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    paymentMethod: "cash",
    items: [{ quantity: 2, unitPrice: 50, taxRate: 0, name: "خدمة" }],
  } as never);

  assert.equal(captured.invoice.currencyCode, "YER");
  assert.equal(captured.invoice.exchangeRate, 1);
  assert.equal(captured.invoice.total, 100);
  assert.equal(captured.item.unitPrice, 50);
  assert.equal(captured.item.originalUnitPrice, 50);
  assert.equal(captured.item.originalTotal, 100);
  assert.equal(captured.journal.currencyCode, "YER");
  assert.equal(captured.journal.exchangeRate, 1);
});

test("createSale in USD converts discount from invoice currency to base (item 1.1)", async () => {
  const { service, captured } = buildService();

  await service.createSale(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    paymentMethod: "cash",
    currencyCode: "USD",
    exchangeRate: 2650,
    // الخصم يُرسل بعملة الفاتورة (USD): 10 USD → 26,500 YER
    discount: 10,
    items: [{ quantity: 1, unitPrice: 100, taxRate: 0, name: "خدمة" }],
  } as never);

  assert.equal(captured.invoice.currencyCode, "USD");
  assert.equal(captured.invoice.exchangeRate, 2650);
  // الإجمالي = 100 USD * 2650 − 10 USD * 2650 = 265000 - 26500 = 238500
  assert.equal(captured.invoice.subtotal, 265000);
  assert.equal(captured.invoice.discount, 26500);
  assert.equal(captured.invoice.total, 238500);

  // القيد متوازن بالعملة الأساسية: المدين (النقد 238500) = الدائن (الإيراد 265000؟)
  // الإيراد الصافي بعد الخصم = 238500
  const cashLine = captured.journal.lines.find((l: any) => l.account_code === "1101");
  const revLine = captured.journal.lines.find((l: any) => l.account_code === "4111");
  assert.equal(cashLine.debit, 238500);
  assert.equal(revLine.credit, 238500);
});

test("createSale in base currency converts discount identically (no double conversion)", async () => {
  const { service, captured } = buildService();

  await service.createSale(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    paymentMethod: "cash",
    discount: 10,
    items: [{ quantity: 1, unitPrice: 100, taxRate: 0, name: "خدمة" }],
  } as never);

  assert.equal(captured.invoice.currencyCode, "YER");
  assert.equal(captured.invoice.discount, 10);
  assert.equal(captured.invoice.total, 90);
});

test("createSale in USD rejects a discount larger than the invoice subtotal", async () => {
  const { service, captured } = buildService();
  let threw = false;
  try {
    await service.createSale(makeSession(), {
      warehouseId: "11111111-1111-4111-8111-111111111111",
      paymentMethod: "cash",
      currencyCode: "USD",
      exchangeRate: 2650,
      // الخصم 200 USD أكبر من المجموع 100 USD
      discount: 200,
      items: [{ quantity: 1, unitPrice: 100, taxRate: 0, name: "خدمة" }],
    } as never);
  } catch (e: any) {
    threw = /يتجاوز الخصم/.test(String(e?.message ?? ""));
  }
  assert.equal(threw, true);
  assert.equal(captured.invoice, undefined);
});

test("createSale allows a payment currency that differs from its vessel default currency", async () => {
  // جميع الأوعية (صناديق، بنوك، محافظ) متعددة العملات وتقبل جميع العملات المفعّلة.
  const { service, captured } = buildService({ vesselCurrency: "USD" });
  const cashboxId = "44444444-4444-4444-8444-444444444444";
  const customerId = "11111111-1111-4111-8111-111111111111";
  await service.createSale(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    customerId,
    paymentMethod: "cash",
    cashboxId,
    currencyCode: "USD",
    exchangeRate: 2650,
    paid: 265000,
    paymentCurrencyCode: "YER",
    paymentExchangeRate: 1,
    paymentOriginalAmount: 265000,
    items: [{ quantity: 1, unitPrice: 100, taxRate: 0, name: "خدمة" }],
  } as never);
  assert.ok(captured.invoice, "invoice created with different vessel default currency");
  const cashLine = captured.journal.lines.find((l: any) => l.account_code === "1101");
  assert.equal(cashLine.currency_code, "YER");
});

// ─── M2 (إصلاح C2): سطر الدفع يحمل عملته الخاصة ولا تُستبدل بعملة الفاتورة ───

test("M2: base-currency invoice paid in USD keeps the USD currency on the cash journal line", async () => {
  // فاتورة بالريال اليمني (الأساسية) دُفعت 100 دولار نقداً في صندوق —
  // قبل الإصلاح كان سطر الدفع يُوسم (YER، سعر 1، أصلي 100) فيختفي الدولار
  // من الأستاذ ومن إعادة التقييم.
  const { service, captured } = buildService();

  await service.createSale(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    customerId: "11111111-1111-4111-8111-111111111111",
    paymentMethod: "cash",
    // لا currencyCode ⇒ فاتورة بالأساسية YER
    paid: 265000,
    paymentCurrencyCode: "USD",
    paymentExchangeRate: 2650,
    paymentOriginalAmount: 100,
    items: [{ quantity: 1, unitPrice: 265000, taxRate: 0, name: "خدمة" }],
  } as never);

  assert.equal(captured.invoice.currencyCode, "YER");
  const cashLine = captured.journal.lines.find((l: any) => l.account_code === "1101");
  // سطر الدفع يحمل الدولار وسعره الفعلي، لا الريال بسعر 1.
  assert.equal(cashLine.currency_code, "USD");
  assert.equal(cashLine.exchange_rate, 2650);
  assert.equal(cashLine.original_debit, 100);
  assert.equal(cashLine.debit, 265000);
});

test("M2: explicit tender-split currency survives journal tagging untouched", async () => {
  const { service, captured } = buildService();

  await service.createSale(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    customerId: "11111111-1111-4111-8111-111111111111",
    paymentMethod: "split",
    paid: 132500,
    paymentSplits: [
      {
        method: "cash",
        amount: 132500,
        cashboxId: "44444444-4444-4444-8444-444444444444",
        currencyCode: "USD",
        exchangeRate: 2650,
        originalAmount: 50,
      },
      { method: "credit", amount: 132500 },
    ],
    items: [{ quantity: 1, unitPrice: 265000, taxRate: 0, name: "خدمة" }],
  } as never);

  const cashLine = captured.journal.lines.find((l: any) => l.account_code === "1101");
  assert.equal(cashLine.currency_code, "USD");
  assert.equal(cashLine.exchange_rate, 2650);
  assert.equal(cashLine.original_debit, 50);
});

// ─── M3: العملة إلزامية على كل tender نقدي (النموذج B) ───

test("M3: cash tender without explicit currency is rejected", async () => {
  const { service, captured } = buildService();
  let message = "";
  try {
    await service.createSale(makeSession(), {
      warehouseId: "11111111-1111-4111-8111-111111111111",
      customerId: "11111111-1111-4111-8111-111111111111",
      paymentMethod: "cash",
      cashboxId: "44444444-4444-4444-8444-444444444444",
      paid: 265000,
      // لا paymentCurrencyCode ولا currencyCode — بعد النموذج B هذا مرفوض
      items: [{ quantity: 1, unitPrice: 265000, taxRate: 0, name: "خدمة" }],
    } as never);
  } catch (e: any) {
    message = String(e?.message ?? "");
  }
  assert.match(message, /تحدد عملتها/);
  assert.equal(captured.invoice, undefined);
});

test("M3: cash tender with explicit paymentCurrencyCode is accepted", async () => {
  const { service, captured } = buildService();

  await service.createSale(makeSession(), {
    warehouseId: "11111111-1111-4111-8111-111111111111",
    customerId: "11111111-1111-4111-8111-111111111111",
    paymentMethod: "cash",
    cashboxId: "44444444-4444-4444-8444-444444444444",
    paid: 265000,
    paymentCurrencyCode: "USD",
    paymentExchangeRate: 2650,
    paymentOriginalAmount: 100,
    items: [{ quantity: 1, unitPrice: 265000, taxRate: 0, name: "خدمة" }],
  } as never);

  assert.equal(captured.invoice.paid, 265000);
  const cashLine = captured.journal.lines.find((l: any) => l.account_code === "1101");
  assert.equal(cashLine.currency_code, "USD");
});
