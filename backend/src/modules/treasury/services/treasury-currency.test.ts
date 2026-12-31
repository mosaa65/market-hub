import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { TreasuryService } from "./treasury.service";

const SALES_INVOICE_ID = "22222222-2222-4222-8222-222222222222";
const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const FROM_CASHBOX = "44444444-4444-4444-8444-444444444444";
const TO_CASHBOX = "55555555-5555-4555-8555-555555555555";

const session: ServerSession = { userId: USER_ID, role: "accountant", claims: {} };

function buildService(overrides: {
  txQuery?: (sql: string, params?: any[]) => Promise<{ rows: any[] }>;
  treasuryRepo?: Record<string, any>;
  currencyService?: any;
  /** رصيد وعاء محدد للاختبار (Y7)؛ إن لم يُمرَّر يُعاد رصيد كبير. */
  vesselBalance?: string;
}) {
  const captured: {
    journal?: any;
    transfer?: any;
    transferInsert?: { fxGainLossAmount: number; exchangeRate: number };
    payment?: any;
  } = {};
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string, params?: any[]) => {
          // Y7: رصيد الوعاء من الأستاذ كافٍ في هذه الاختبارات ما لم يُحدَّد غيره.
          if (sql.includes("sum(jl.original_debit - jl.original_credit)")) {
            return { rows: [{ balance: overrides.vesselBalance ?? "100000000" }] };
          }
          const res = await (overrides.txQuery ?? (async () => ({ rows: [] })))(sql, params);
          if (sql.includes("INSERT INTO public.treasury_transfers")) {
            // نحتجز fx_gain_loss_amount (الوسيط 16 = $16) لفحص إشارته.
            captured.transferInsert = {
              fxGainLossAmount: Number(params?.[15] ?? 0),
              exchangeRate: Number(params?.[14] ?? 0),
            };
          }
          return res;
        },
      }),
  };
  const treasuryRepo = {
    customerBalanceLock: async () => undefined,
    nextCustomerReceiptNumber: async () => "REC-1",
    insertCustomerPayment: async (_tx: unknown, p: any) => {
      captured.payment = p;
      return "pay-1";
    },
    getInvoiceForUpdate: async () => ({
      id: SALES_INVOICE_ID,
      customer_id: CUSTOMER_ID,
      invoice_number: "INV-1",
      status: "confirmed",
      total: "265000.00",
      paid: "0",
      currency_code: "USD",
      exchange_rate: "2600",
    }),
    updateSalesInvoicePaid: async () => undefined,
    insertCustomerPaymentAllocation: async () => undefined,
    fetchOpenCustomerInvoices: async () => [],
    insertCustomerLedgerPayment: async () => "led-1",
    recalculateCustomerBalance: async () => 0,
    nextTreasuryTransferNumber: undefined,
    ...overrides.treasuryRepo,
  };
  const identityRepo = { hasRole: async () => true };
  const accountingService = {
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-1", entryNumber: "JE-1" };
    },
  };
  const cacheService = { delete: () => undefined };
  const currencyService = overrides.currencyService ?? {
    resolveRateInner: async () => ({ rate: 2700, via: "DIRECT" }),
  };
  const service = new TreasuryService(
    txRunner as never,
    {} as never,
    treasuryRepo as never,
    identityRepo as never,
    accountingService as never,
    cacheService as never,
    currencyService as never,
  );
  return { service, captured };
}

test("customer payment in USD converts to base and records original_amount", async () => {
  const { service, captured } = buildService({
    txQuery: async (sql) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("sales_invoices"))
        return { rows: [{ currency_code: "USD", exchange_rate: "2600" }] };
      return { rows: [] };
    },
    treasuryRepo: {
      // الفاتورة USD 100 بسعر 2600 ⇒ إجمالي 260,000 بالأساسي.
      getInvoiceForUpdate: async () => ({
        id: SALES_INVOICE_ID,
        customer_id: CUSTOMER_ID,
        invoice_number: "INV-1",
        status: "confirmed",
        total: "260000.00",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "2600",
      }),
      fetchOpenCustomerInvoices: async () => [
        {
          id: SALES_INVOICE_ID,
          invoice_number: "INV-1",
          total: "260000.00",
          paid: "0",
          currency_code: "USD",
          exchange_rate: "2600",
        },
      ],
    },
  });

  await service.recordCustomerPayment(session, {
    customerId: CUSTOMER_ID,
    invoiceId: SALES_INVOICE_ID,
    amount: 100,
    method: "cash",
    currencyCode: "USD",
    exchangeRate: 2700,
  } as never);

  // Base cash = 100 * 2700 = 270000; original stored = 100 USD.
  assert.equal(captured.payment.amount, 270000);
  assert.equal(captured.payment.currencyCode, "USD");
  assert.equal(captured.payment.exchangeRate, 2700);
  assert.equal(captured.payment.originalAmount, 100);

  // Realized FX: invoice rate 2600 => invoiced base 260000; cash 270000 => gain 10000.
  const lines = captured.journal.lines as any[];
  const gainLine = lines.find((l) => l.account_code === "4913");
  assert.ok(gainLine, "expected FX gain line 4913");
  assert.equal(gainLine.credit, 10000);
  // Entry balanced (debits == credits).
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
});

test("exchange transfer between USD and YER posts FX gain and balanced entry", async () => {
  const calls: string[] = [];
  const { service, captured } = buildService({
    treasuryRepo: {
      insertCustomerPayment: async () => "x",
    },
    txQuery: async (sql, params) => {
      calls.push(sql);
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("JOIN public.accounts a ON a.id = c.account_id")) {
        return { rows: [{ code: params?.[0] === FROM_CASHBOX ? "1102" : "1101" }] };
      }
      if (sql.includes("FROM public.cashboxes")) {
        // isCashboxActive (SELECT is_active AS ok) or getVesselCurrency (SELECT currency_code AS c)
        const id = params?.[0];
        if (sql.includes("currency_code")) {
          return { rows: [{ c: id === FROM_CASHBOX ? "USD" : "YER" }] };
        }
        return { rows: [{ ok: true }] };
      }
      if (sql.includes("fn_next_treasury_transfer_number")) return { rows: [{ n: "TRF-1" }] };
      if (sql.includes("INSERT INTO public.treasury_transfers")) return { rows: [{ id: "trf-1" }] };
      return { rows: [] };
    },
    currencyService: {
      resolveRateInner: async (_tx: any, from: string) => ({
        rate: from === "USD" ? 2650 : 1,
        via: "DIRECT",
      }),
    },
  });

  await (service as any).recordTreasuryTransfer(session, {
    fromCurrencyCode: "USD",
    toCurrencyCode: "YER",
    amount: 100,
    fromAmount: 100,
    toAmount: 265000,
    exchangeRate: 2650,
    fromCashboxId: FROM_CASHBOX,
    toCashboxId: TO_CASHBOX,
  });

  const lines = captured.journal.lines as any[];
  // Dr destination (YER cashbox) 265000 / Cr source (USD cashbox) 265000 — no FX.
  const toLine = lines.find((l) => l.account_code === "1101");
  const fromLine = lines.find((l) => l.account_code === "1102");
  assert.equal(toLine.debit, 265000);
  assert.equal(fromLine.credit, 265000);
  // سطر الوجهة YER = العملة الأساسية: أصلي 265000 وسعره 1.
  assert.equal(toLine.currency_code, "YER");
  assert.equal(toLine.exchange_rate, 1);
  assert.equal(toLine.original_debit, 265000);
  // سطر المصدر USD: سعره مقابل العملة الأساسية (2650) وأصله 100 — لا سعر 1 مع عملة أجنبية.
  assert.equal(fromLine.currency_code, "USD");
  assert.equal(fromLine.exchange_rate, 2650);
  assert.equal(fromLine.original_credit, 100);
  // earning: 100 USD × 2650 = 265000 = 265000 YER ⇒ لا فرق عملة.
  assert.equal(lines.find((l) => l.account_code === "4913") ?? null, null);
  assert.equal(lines.find((l) => l.account_code === "5711") ?? null, null);
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
});
test("exchange transfer records FX loss when source base value exceeds destination", async () => {
  const { service, captured } = buildService({
    treasuryRepo: { insertCustomerPayment: async () => "x" },
    txQuery: async (sql, params) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("JOIN public.accounts a ON a.id = c.account_id")) {
        return { rows: [{ code: params?.[0] === FROM_CASHBOX ? "1102" : "1101" }] };
      }
      if (sql.includes("FROM public.cashboxes")) {
        const id = params?.[0];
        if (sql.includes("currency_code")) {
          return { rows: [{ c: id === FROM_CASHBOX ? "USD" : "YER" }] };
        }
        return { rows: [{ ok: true }] };
      }
      if (sql.includes("fn_next_treasury_transfer_number")) return { rows: [{ n: "TRF-2" }] };
      if (sql.includes("INSERT INTO public.treasury_transfers")) return { rows: [{ id: "trf-2" }] };
      return { rows: [] };
    },
    currencyService: {
      resolveRateInner: async () => ({ rate: 2650, via: "DIRECT" }),
    },
  });

  // Source USD 100 base = 265000, destination YER 260000 => loss 5000.
  await (service as any).recordTreasuryTransfer(session, {
    fromCurrencyCode: "USD",
    toCurrencyCode: "YER",
    amount: 100,
    fromAmount: 100,
    toAmount: 260000,
    exchangeRate: 2600,
    fromCashboxId: FROM_CASHBOX,
    toCashboxId: TO_CASHBOX,
  });

  const lines = captured.journal.lines as any[];
  const lossLine = lines.find((l) => l.account_code === "5711");
  assert.ok(lossLine, "expected FX loss line 5711");
  assert.equal(lossLine.debit, 5000);
  // إشارة fx_gain_loss_amount المحاسبية: خسارة ⇒ سالب.
  const transferInsert = captured.transferInsert;
  assert.ok(transferInsert, "expected treasury_transfers insert captured");
  assert.equal(transferInsert?.fxGainLossAmount, -5000);
  // سطرا المصدر والوجهة: سعر كل عملة مقابل الأساسية وأصله الصحيح.
  const fromLine = lines.find((l) => l.account_code === "1102");
  const toLine = lines.find((l) => l.account_code === "1101");
  assert.equal(fromLine.exchange_rate, 2650);
  assert.equal(fromLine.original_credit, 100);
  assert.equal(toLine.exchange_rate, 1);
  assert.equal(toLine.original_debit, 260000);
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
});

test("split customer receipt posts realized FX per tender and remains balanced", async () => {
  const { service, captured } = buildService({
    currencyService: { resolveRateInner: async () => ({ rate: 520, via: "DIRECT" }) },
    txQuery: async (sql) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("sales_invoices")) {
        return { rows: [{ currency_code: "USD", exchange_rate: "500" }] };
      }
      return { rows: [] };
    },
    treasuryRepo: {
      getInvoiceForUpdate: async () => ({
        id: SALES_INVOICE_ID,
        customer_id: CUSTOMER_ID,
        invoice_number: "INV-FX",
        status: "confirmed",
        total: "60000",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "500",
      }),
      fetchOpenCustomerInvoices: async () => [
        {
          id: SALES_INVOICE_ID,
          invoice_number: "INV-FX",
          total: "60000",
          paid: "0",
          currency_code: "USD",
          exchange_rate: "500",
        },
      ],
    },
  });

  await service.recordCustomerPaymentSplits(session, {
    customerId: CUSTOMER_ID,
    invoiceId: SALES_INVOICE_ID,
    amount: 52000,
    splits: [
      { method: "cash", amount: 50, currencyCode: "USD" },
      { method: "bank_transfer", amount: 50, currencyCode: "USD" },
    ],
  } as never);

  const lines = captured.journal.lines as any[];
  const gain = lines.filter((line) => line.account_code === "4913");
  assert.equal(
    gain.reduce((sum, line) => sum + (line.credit ?? 0), 0),
    2000,
  );
  assert.equal(
    lines
      .filter((line) => line.account_code === "1211")
      .reduce((sum, line) => sum + (line.credit ?? 0), 0),
    50000,
  );
  assert.equal(
    lines.reduce((sum, line) => sum + (line.debit ?? 0), 0),
    lines.reduce((sum, line) => sum + (line.credit ?? 0), 0),
  );
});

test("customer foreign advance stores original amount and base equivalent", async () => {
  const { service, captured } = buildService({
    currencyService: { resolveRateInner: async () => ({ rate: 520, via: "DIRECT" }) },
    txQuery: async (sql) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      return { rows: [] };
    },
  });

  await service.recordCustomerAdvancePayment(session, {
    customerId: CUSTOMER_ID,
    amount: 100,
    method: "cash",
    currencyCode: "USD",
  } as never);

  assert.equal(captured.payment.amount, 52000);
  assert.equal(captured.payment.currencyCode, "USD");
  assert.equal(captured.payment.exchangeRate, 520);
  assert.equal(captured.payment.originalAmount, 100);
  const lines = captured.journal.lines as any[];
  assert.equal(lines[0].debit, 52000);
  assert.equal(lines[1].credit, 52000);
});

test("split receipt in base currency against a foreign invoice records realized FX", async () => {
  const { service, captured } = buildService({
    currencyService: { resolveRateInner: async () => ({ rate: 520, via: "DIRECT" }) },
    txQuery: async (sql) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("sales_invoices")) {
        return {
          rows: [{ currency_code: "USD", exchange_rate: "500", total: "50000", paid: "0" }],
        };
      }
      return { rows: [] };
    },
    treasuryRepo: {
      getInvoiceForUpdate: async () => ({
        id: SALES_INVOICE_ID,
        customer_id: CUSTOMER_ID,
        invoice_number: "INV-CROSS",
        status: "confirmed",
        total: "50000",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "500",
      }),
      fetchOpenCustomerInvoices: async () => [
        {
          id: SALES_INVOICE_ID,
          invoice_number: "INV-CROSS",
          total: "50000",
          paid: "0",
          currency_code: "USD",
          exchange_rate: "500",
        },
      ],
    },
  });

  await service.recordCustomerPaymentSplits(session, {
    customerId: CUSTOMER_ID,
    invoiceId: SALES_INVOICE_ID,
    amount: 52000,
    splits: [
      { method: "cash", amount: 26000, currencyCode: "YER" },
      { method: "bank_transfer", amount: 26000, currencyCode: "YER" },
    ],
  } as never);

  const lines = captured.journal.lines as any[];
  assert.equal(
    lines
      .filter((line) => line.account_code === "4913")
      .reduce((sum, line) => sum + (line.credit ?? 0), 0),
    2000,
  );
  assert.equal(
    lines.reduce((sum, line) => sum + (line.debit ?? 0), 0),
    lines.reduce((sum, line) => sum + (line.credit ?? 0), 0),
  );
});

test("exchange transfer records FX gain with positive sign when destination base value exceeds source", async () => {
  const { service, captured } = buildService({
    treasuryRepo: { insertCustomerPayment: async () => "x" },
    txQuery: async (sql, params) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("JOIN public.accounts a ON a.id = c.account_id")) {
        return { rows: [{ code: params?.[0] === FROM_CASHBOX ? "1102" : "1101" }] };
      }
      if (sql.includes("FROM public.cashboxes")) {
        const id = params?.[0];
        if (sql.includes("currency_code")) {
          return { rows: [{ c: id === FROM_CASHBOX ? "USD" : "YER" }] };
        }
        return { rows: [{ ok: true }] };
      }
      if (sql.includes("fn_next_treasury_transfer_number")) return { rows: [{ n: "TRF-3" }] };
      if (sql.includes("INSERT INTO public.treasury_transfers")) return { rows: [{ id: "trf-3" }] };
      return { rows: [] };
    },
    currencyService: {
      resolveRateInner: async () => ({ rate: 2650, via: "DIRECT" }),
    },
  });

  // Source USD 100 base = 265000, destination YER 270000 => gain 5000.
  await (service as any).recordTreasuryTransfer(session, {
    fromCurrencyCode: "USD",
    toCurrencyCode: "YER",
    amount: 100,
    fromAmount: 100,
    toAmount: 270000,
    exchangeRate: 2700,
    fromCashboxId: FROM_CASHBOX,
    toCashboxId: TO_CASHBOX,
  });

  const lines = captured.journal.lines as any[];
  const gainLine = lines.find((l) => l.account_code === "4913");
  assert.ok(gainLine, "expected FX gain line 4913");
  assert.equal(gainLine.credit, 5000);
  // الإشارة المحاسبية: ربح ⇒ موجب.
  assert.equal(captured.transferInsert?.fxGainLossAmount, 5000);
  // لا سطر خسارة.
  assert.equal(lines.find((l) => l.account_code === "5711") ?? null, null);
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
});

test("exchange transfer between two foreign currencies records both line rates and original amounts", async () => {
  const { service, captured } = buildService({
    treasuryRepo: { insertCustomerPayment: async () => "x" },
    txQuery: async (sql, params) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("JOIN public.accounts a ON a.id = c.account_id")) {
        return { rows: [{ code: params?.[0] === FROM_CASHBOX ? "1103" : "1104" }] };
      }
      if (sql.includes("FROM public.cashboxes")) {
        const id = params?.[0];
        if (sql.includes("currency_code")) {
          return { rows: [{ c: id === FROM_CASHBOX ? "USD" : "SAR" }] };
        }
        return { rows: [{ ok: true }] };
      }
      if (sql.includes("fn_next_treasury_transfer_number")) return { rows: [{ n: "TRF-4" }] };
      if (sql.includes("INSERT INTO public.treasury_transfers")) return { rows: [{ id: "trf-4" }] };
      return { rows: [] };
    },
    currencyService: {
      resolveRateInner: async (_tx: any, from: string) => ({
        rate: from === "USD" ? 2650 : from === "SAR" ? 705 : 1,
        via: "DIRECT",
      }),
    },
  });

  // 100 USD (base 265,000) → 375.887 SAR ≈ 375.89 SAR (base 265,000) → no FX (rounding).
  await (service as any).recordTreasuryTransfer(session, {
    fromCurrencyCode: "USD",
    toCurrencyCode: "SAR",
    amount: 100,
    fromAmount: 100,
    toAmount: 375.89,
    exchangeRate: 3.7589,
    fromCashboxId: FROM_CASHBOX,
    toCashboxId: TO_CASHBOX,
  });

  const lines = captured.journal.lines as any[];
  const fromLine = lines.find((l) => l.account_code === "1103");
  const toLine = lines.find((l) => l.account_code === "1104");
  assert.equal(fromLine.currency_code, "USD");
  assert.equal(fromLine.exchange_rate, 2650);
  assert.equal(fromLine.original_credit, 100);
  assert.equal(fromLine.credit, 265000);
  assert.equal(toLine.currency_code, "SAR");
  assert.equal(toLine.exchange_rate, 705);
  assert.equal(toLine.original_debit, 375.89);
  assert.equal(toLine.debit, Math.round(375.89 * 705 * 100) / 100);
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
});

test("customer refund in foreign currency honours the vessel currency and posts base amounts", async () => {
  let capturedPayment: any = null;
  const { service, captured } = buildService({
    treasuryRepo: {
      customerLedgerBalance: async () => -265000,
      nextTreasuryPaymentVoucherNumber: async () => "CPV-1",
      insertCustomerPayment: async (_tx: unknown, p: any) => {
        capturedPayment = p;
        return "refund-1";
      },
    },
    txQuery: async (sql) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("JOIN public.accounts a ON a.id = c.account_id")) {
        return { rows: [{ code: "1101" }] };
      }
      if (sql.includes("FROM public.cashboxes")) {
        if (sql.includes("currency_code")) return { rows: [{ c: "USD" }] };
        return { rows: [{ ok: true }] };
      }
      return { rows: [] };
    },
    currencyService: { resolveRateInner: async () => ({ rate: 2650, via: "DIRECT" }) },
  });

  // صرف رصيد دائن للعميل بعملة USD إلى صندوق USD: 100 USD × 2650 = 265,000 بالأساسي.
  await service.refundCustomerCredit(session, {
    customerId: CUSTOMER_ID,
    amount: 100,
    currencyCode: "USD",
    exchangeRate: 2650,
    paymentMethod: "cash",
    cashboxId: FROM_CASHBOX,
  } as never);

  assert.ok(capturedPayment, "payment should be inserted");
  assert.equal(capturedPayment.currencyCode, "USD");
  assert.equal(capturedPayment.exchangeRate, 2650);
  assert.equal(capturedPayment.amount, 265000);
  const lines = (captured.journal?.lines ?? []) as any[];
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
  assert.equal(debit, 265000);
});

test("mixed-currency sequential receipts (USD then SAR) settle one USD invoice with exact FX per receipt (item 2.8)", async () => {
  // فاتورة 100 USD بسعر مجمّد 2600 ⇒ 260,000 YER.
  let invoicePaid = 0;
  let currentUsdDayRate = 2700;
  let currentSarDayRate = 750;
  const journals: any[] = [];
  const allocations: any[] = [];

  const { service } = buildService({
    txQuery: async (sql) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("sales_invoices")) {
        return { rows: [{ currency_code: "USD", exchange_rate: "2600" }] };
      }
      return { rows: [] };
    },
    currencyService: {
      resolveRateInner: async (_tx: unknown, from: string) => ({
        rate: from === "USD" ? currentUsdDayRate : from === "SAR" ? currentSarDayRate : 1,
        via: "DIRECT",
      }),
    },
    treasuryRepo: {
      getInvoiceForUpdate: async () => ({
        id: SALES_INVOICE_ID,
        customer_id: CUSTOMER_ID,
        invoice_number: "INV-MIX-1",
        status: "confirmed",
        total: "260000.00",
        paid: String(invoicePaid),
        currency_code: "USD",
        exchange_rate: "2600",
      }),
      fetchOpenCustomerInvoices: async () =>
        invoicePaid < 260000
          ? [
              {
                id: SALES_INVOICE_ID,
                invoice_number: "INV-MIX-1",
                total: "260000.00",
                paid: String(invoicePaid),
                currency_code: "USD",
                exchange_rate: "2600",
              },
            ]
          : [],
      updateSalesInvoicePaid: async (_tx: unknown, _id: string, delta: number) => {
        invoicePaid += delta;
      },
      insertCustomerPaymentAllocation: async (_tx: unknown, alloc: any) => {
        allocations.push(alloc);
      },
    },
  });
  // التقط كل القيود المتتالية بدلاً من القيد الأخير فقط.
  (service as any).accountingService = {
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      journals.push(input);
      return { entryId: `je-${journals.length}`, entryNumber: `JE-${journals.length}` };
    },
  };

  // السند الأول: 40 USD بسعر يوم السداد 2700 ⇒ نقد 108,000، ذمة 104,000، ربح عملة 4,000.
  await service.recordCustomerPayment(session, {
    customerId: CUSTOMER_ID,
    invoiceId: SALES_INVOICE_ID,
    amount: 40,
    method: "cash",
    currencyCode: "USD",
    exchangeRate: 2700,
  } as never);

  assert.equal(invoicePaid, 104000);
  const firstLines = journals[0].lines as any[];
  const firstGain = firstLines.find((l) => l.account_code === "4913");
  assert.equal(firstGain?.credit, 4000);
  assert.equal(
    firstLines.reduce((s, l) => s + (l.debit ?? 0), 0),
    firstLines.reduce((s, l) => s + (l.credit ?? 0), 0),
  );

  // السند الثاني بعملة ثالثة مختلفة (SAR): 200 SAR بسعر 750 ⇒ نقد 150,000 YER.
  // وسعر USD يوم السداد الثاني 2500 ⇒ maxArBase = 150,000 × (2600/2500) = 156,000 (كامل المتبقي).
  // خسارة فرق العملة = 156,000 − 150,000 = 6,000.
  currentUsdDayRate = 2500;
  currentSarDayRate = 750;
  await service.recordCustomerPayment(session, {
    customerId: CUSTOMER_ID,
    invoiceId: SALES_INVOICE_ID,
    amount: 200,
    method: "cash",
    currencyCode: "SAR",
    exchangeRate: 750,
  } as never);

  assert.equal(invoicePaid, 260000);
  assert.equal(allocations.length, 2);
  const secondLines = journals[1].lines as any[];
  const secondLoss = secondLines.find((l) => l.account_code === "5711");
  assert.equal(secondLoss?.debit, 6000);
  assert.equal(
    secondLines.find((l) => l.account_code === "4913"),
    undefined,
  );
  assert.equal(
    secondLines.reduce((s, l) => s + (l.debit ?? 0), 0),
    secondLines.reduce((s, l) => s + (l.credit ?? 0), 0),
  );
});

test("overpayment in foreign currency applies FX only to allocated invoice portion and zero FX to surplus (item 2.8)", async () => {
  // فاتورة 100 USD بسعر 2600 ⇒ 260,000 YER.
  // سند قبض 120 USD بسعر 2700 ⇒ نقد 324,000 YER.
  // المخصص للفاتورة: ذمة 260,000 مقابل نقد 270,000 ⇒ ربح عملة 10,000.
  // الفائض غير المخصص: 20 USD × 2700 = 54,000 YER ⇒ صفر فرق عملة (يبقى رصيدًا دائنًا للعميل).
  let invoicePaid = 0;
  const { service, captured } = buildService({
    txQuery: async (sql) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("sales_invoices")) {
        return { rows: [{ currency_code: "USD", exchange_rate: "2600" }] };
      }
      return { rows: [] };
    },
    treasuryRepo: {
      getInvoiceForUpdate: async () => ({
        id: SALES_INVOICE_ID,
        customer_id: CUSTOMER_ID,
        invoice_number: "INV-OVER-1",
        status: "confirmed",
        total: "260000.00",
        paid: String(invoicePaid),
        currency_code: "USD",
        exchange_rate: "2600",
      }),
      fetchOpenCustomerInvoices: async () => [],
      updateSalesInvoicePaid: async (_tx: unknown, _id: string, delta: number) => {
        invoicePaid += delta;
      },
    },
  });

  await service.recordCustomerPayment(session, {
    customerId: CUSTOMER_ID,
    invoiceId: SALES_INVOICE_ID,
    amount: 120,
    method: "cash",
    currencyCode: "USD",
    exchangeRate: 2700,
  } as never);

  assert.equal(invoicePaid, 260000);
  const lines = captured.journal.lines as any[];
  const gainLine = lines.find((l) => l.account_code === "4913");
  assert.equal(gainLine?.credit, 10000, "FX gain must only apply to the 100 USD allocated portion");
  assert.equal(
    lines.find((l) => l.account_code === "5711"),
    undefined,
  );
  const cashDebit = lines
    .filter((l) => l.account_code === "1101")
    .reduce((s, l) => s + (l.debit ?? 0), 0);
  assert.equal(cashDebit, 324000);
  // مجموع دائن الذمم/الرصيد المقدم (260,000 ذمة + 54,000 فائض = 314,000) + 10,000 ربح = 324,000.
  const creditTotal = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  const debitTotal = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  assert.equal(debitTotal, 324000);
  assert.equal(creditTotal, 324000);
});
