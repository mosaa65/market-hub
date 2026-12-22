import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { TreasuryService } from "./treasury.service";

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const SUPPLIER_ID = "55555555-5555-4555-8555-555555555555";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const INV_A = "22222222-2222-4222-8222-222222222222";
const INV_B = "33333333-3333-4333-8333-333333333333";

const session: ServerSession = { userId: USER_ID, role: "accountant", claims: {} };
const round2 = (n: number) => Math.round(n * 100) / 100;

type Inv = {
  id: string;
  invoice_number: string;
  customer_id?: string;
  supplier_id?: string;
  status: string;
  total: string;
  paid: string;
  currency_code: string;
  exchange_rate: string;
};

function buildHarness(opts: {
  invoices: Inv[];
  rates: Record<string, number>;
  kind: "sales" | "purchase";
}) {
  const captured: { journal?: any; allocations: any[] } = { allocations: [] };
  const byId = new Map(opts.invoices.map((i) => [i.id, { ...i }]));
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
          return { rows: [] };
        },
      }),
  };
  const update = async (id: string, amount: number) => {
    const inv = byId.get(id)!;
    inv.paid = String(round2(Number(inv.paid) + amount));
  };
  const repo: Record<string, any> = {
    customerBalanceLock: async () => undefined,
    nextCustomerReceiptNumber: async () => "REC-1",
    nextSupplierVoucherNumber: async () => "SPV-1",
    insertCustomerPayment: async () => "pay-1",
    insertSupplierPayment: async () => "spay-1",
    insertCustomerPaymentAllocation: async (_tx: unknown, a: any) => {
      captured.allocations.push({ invoiceId: a.invoiceId, amount: a.amount });
    },
    insertSupplierPaymentAllocation: async (_tx: unknown, a: any) => {
      captured.allocations.push({ invoiceId: a.invoiceId, amount: a.amount });
    },
    getInvoiceForUpdate: async (_tx: unknown, id: string) => byId.get(id) ?? null,
    getPurchaseInvoiceForUpdate: async (_tx: unknown, id: string) => byId.get(id) ?? null,
    fetchOpenCustomerInvoices: async (_tx: unknown, _c: string, exclude?: string) =>
      opts.invoices
        .filter((i) => i.id !== exclude && i.status === "confirmed")
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((i) => byId.get(i.id)!)
        .filter((i) => Number(i.total) > Number(i.paid)),
    fetchOpenPurchaseInvoices: async (_tx: unknown, _s: string, exclude?: string) =>
      opts.invoices
        .filter((i) => i.id !== exclude && i.status === "confirmed")
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((i) => byId.get(i.id)!)
        .filter((i) => Number(i.total) > Number(i.paid)),
    updateSalesInvoicePaid: async (_tx: unknown, id: string, amt: number) => update(id, amt),
    updatePurchaseInvoicePaid: async (_tx: unknown, id: string, amt: number) => update(id, amt),
    insertCustomerLedgerPayment: async () => "led-1",
    insertSupplierLedgerPayment: async () => "led-1",
    recalculateCustomerBalance: async () => 0,
    recalculateSupplierBalance: async () => 0,
    debitSupplierBalance: async () => 0,
    getSupplierForPayment: async () => ({
      id: SUPPLIER_ID,
      name: "مورد",
      is_system: false,
      system_key: null,
      balance: 0,
    }),
  };
  const currencyService = {
    resolveRateInner: async (_tx: unknown, from: string) => ({
      rate: opts.rates[from] ?? 1,
      via: "DIRECT",
    }),
  };
  const accountingService = {
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-1", entryNumber: "JE-1" };
    },
  };
  const service = new TreasuryService(
    txRunner as never,
    {} as never,
    repo as never,
    { hasRole: async () => true } as never,
    accountingService as never,
    { delete: () => undefined } as never,
    currencyService as never,
  );
  return { service, captured, byId };
}

function balanced(lines: any[]) {
  const debit = round2(lines.reduce((s, l) => s + (l.debit ?? 0), 0));
  const credit = round2(lines.reduce((s, l) => s + (l.credit ?? 0), 0));
  assert.equal(debit, credit, `unbalanced: Dr ${debit} != Cr ${credit}`);
}

test("overpayment across two foreign invoices computes FX per invoice at its own rate", async () => {
  // A: 100 USD @ 2600 => 260,000 YER
  // B: 50 USD @ 2550 => 127,500 YER
  const harness = buildHarness({
    kind: "sales",
    rates: { USD: 2700 },
    invoices: [
      {
        id: INV_A,
        invoice_number: "INV-A",
        customer_id: CUSTOMER_ID,
        status: "confirmed",
        total: "260000",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "2600",
      },
      {
        id: INV_B,
        invoice_number: "INV-B",
        customer_id: CUSTOMER_ID,
        status: "confirmed",
        total: "127500",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "2550",
      },
    ],
  });

  // Pay 150 USD at 2700 = 405,000 YER. No specific invoice -> FIFO.
  await harness.service.recordCustomerPayment(session, {
    customerId: CUSTOMER_ID,
    amount: 150,
    method: "cash",
    currencyCode: "USD",
    exchangeRate: 2700,
  } as never);

  const lines = harness.captured.journal.lines as any[];
  balanced(lines);
  // Allocations: A fully (260,000) + B 50 USD (127,500).
  assert.equal(round2(harness.captured.allocations[0].amount), 260000);
  assert.equal(round2(harness.captured.allocations[1].amount), 127500);

  // FX per invoice: A: 260000/2600=100 USD*2700=270,000 => gain 10,000.
  // B: 127500/2550=50 USD*2700=135,000 => gain 7,500.
  const gains = lines.filter((l) => l.account_code === "4913");
  assert.equal(gains.length, 2, "expected one FX gain line per allocated invoice");
  const totalGain = round2(gains.reduce((s, l) => s + (l.credit ?? 0), 0));
  assert.equal(totalGain, 17500);

  // Cash Dr = 405,000; AR Cr = 260,000 + 127,500 = 387,500.
  const cash = lines.find((l) => l.account_code === "1101" || l.debit === 405000);
  assert.ok(cash);
  const ar = lines.filter((l) => l.account_code === "1211");
  assert.equal(round2(ar.reduce((s, l) => s + (l.credit ?? 0), 0)), 387500);
});

test("overpayment with surplus leaves surplus without FX and balances the entry", async () => {
  // Single invoice 100 USD @ 2600 => 260,000 YER. Pay 120 USD @ 2700 = 324,000.
  const harness = buildHarness({
    kind: "sales",
    rates: { USD: 2700 },
    invoices: [
      {
        id: INV_A,
        invoice_number: "INV-A",
        customer_id: CUSTOMER_ID,
        status: "confirmed",
        total: "260000",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "2600",
      },
    ],
  });

  await harness.service.recordCustomerPayment(session, {
    customerId: CUSTOMER_ID,
    amount: 120,
    method: "cash",
    currencyCode: "USD",
    exchangeRate: 2700,
  } as never);

  const lines = harness.captured.journal.lines as any[];
  balanced(lines);
  // Invoice allocated in full: 260,000 (100 USD @ 2600), FX gain = 100*(2700-2600)=10,000.
  // Cash consumed = 270,000. Surplus = 324,000 - 270,000 = 54,000.
  const gains = lines.filter((l) => l.account_code === "4913");
  assert.equal(gains.length, 1);
  assert.equal(gains[0].credit, 10000);
  // Surplus is credited to AR (customer credit) as base.
  const arLines = lines.filter((l) => l.account_code === "1211");
  const arTotal = round2(arLines.reduce((s, l) => s + (l.credit ?? 0), 0));
  // AR = 260,000 (invoice) + 54,000 (surplus) = 314,000 = 324,000 - 10,000 FX gain.
  assert.equal(arTotal, 314000);
});

test("partial payment of one foreign invoice computes FX only on the amount paid", async () => {
  // Invoice 100 USD @ 2600 => 260,000. Pay 50 USD @ 2700 = 135,000.
  const harness = buildHarness({
    kind: "sales",
    rates: { USD: 2700 },
    invoices: [
      {
        id: INV_A,
        invoice_number: "INV-A",
        customer_id: CUSTOMER_ID,
        status: "confirmed",
        total: "260000",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "2600",
      },
    ],
  });

  await harness.service.recordCustomerPayment(session, {
    customerId: CUSTOMER_ID,
    amount: 50,
    method: "cash",
    currencyCode: "USD",
    exchangeRate: 2700,
  } as never);

  const lines = harness.captured.journal.lines as any[];
  balanced(lines);
  // 50 USD @ 2600 => AR 130,000; FX gain = 50*(2700-2600)=5,000; cash 135,000.
  const ar = lines.find((l) => l.account_code === "1211");
  assert.equal(ar.credit, 130000);
  const gain = lines.find((l) => l.account_code === "4913");
  assert.equal(gain.credit, 5000);
});

test("supplier payment in foreign currency over two purchase invoices computes FX per invoice", async () => {
  // Supplier invoices: A 100 USD @ 2600 => 260,000; B 50 USD @ 2550 => 127,500.
  const harness = buildHarness({
    kind: "purchase",
    rates: { USD: 2500 },
    invoices: [
      {
        id: INV_A,
        invoice_number: "PUR-A",
        supplier_id: SUPPLIER_ID,
        status: "confirmed",
        total: "260000",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "2600",
      },
      {
        id: INV_B,
        invoice_number: "PUR-B",
        supplier_id: SUPPLIER_ID,
        status: "confirmed",
        total: "127500",
        paid: "0",
        currency_code: "USD",
        exchange_rate: "2550",
      },
    ],
  });

  // Pay 150 USD @ 2500 = 375,000 YER.
  await harness.service.recordSupplierPayment(session, {
    supplierId: SUPPLIER_ID,
    amount: 150,
    paymentMethod: "cash",
    currencyCode: "USD",
    exchangeRate: 2500,
  } as never);

  const lines = harness.captured.journal.lines as any[];
  balanced(lines);
  // For supplier (buyer perspective): cash lower than book => gain.
  // A: AR(AP) 260,000; cash equivalent 100*2500=250,000 => gain 10,000.
  // B: 127,500; 50*2500=125,000 => gain 2,500.
  const gains = lines.filter((l) => l.account_code === "4913");
  assert.equal(gains.length, 2);
  assert.equal(round2(gains.reduce((s, l) => s + (l.credit ?? 0), 0)), 12500);
  const ap = lines.filter((l) => l.account_code === "2111");
  assert.equal(round2(ap.reduce((s, l) => s + (l.debit ?? 0), 0)), 387500);
});
