/**
 * اختبارات محاسبية لأرصدة وأعمار الأطراف (R4، R5).
 * التشغيل: npx tsx src/lib/reports/__tests__/party-ledger.test.ts
 */
import assert from "node:assert/strict";
import {
  agingBucketFor,
  classifyLedgerEntry,
  computePartyAging,
  computePartyBalances,
  invoiceRemaining,
  type PartyLedgerEntry,
} from "../execution/calculations/party-ledger";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const c = (
  type: string,
  debit: number,
  credit: number,
  at: string,
  party = "c1",
): PartyLedgerEntry => ({ party_id: party, entry_type: type, debit, credit, occurred_at: at });

const customerLedger: PartyLedgerEntry[] = [
  c("sale", 1000, 0, "2026-01-05T08:00:00+00:00"),
  c("payment", 0, 400, "2026-01-20T08:00:00+00:00"),
  c("sale", 500.1, 0, "2026-02-03T08:00:00+00:00"),
  c("return", 0, 100.05, "2026-02-04T08:00:00+00:00"),
  c("payment", 0, 300, "2026-02-10T08:00:00+00:00"),
  c("adjustment", 0.2, 0, "2026-02-11T08:00:00+00:00"),
  c("credit", 0, 50, "2026-02-12T08:00:00+00:00"),
  c("sale", 999, 0, "2026-03-01T08:00:00+00:00"), // بعد نهاية الفترة
  c("sale", 70, 0, "2026-02-01T08:00:00+00:00", "c2"),
];

test("تصنيف حركات العميل والمورد", () => {
  assert.equal(classifyLedgerEntry("sale"), "invoices");
  assert.equal(classifyLedgerEntry("payment"), "payments");
  assert.equal(classifyLedgerEntry("return"), "returns");
  assert.equal(classifyLedgerEntry("adjustment"), "adjustments");
  assert.equal(classifyLedgerEntry("credit"), "adjustments");
  assert.equal(classifyLedgerEntry("sale", "opening_balance"), "adjustments");
  assert.equal(classifyLedgerEntry("PURCHASE_INVOICE", null, "supplier"), "invoices");
  assert.equal(
    classifyLedgerEntry("adjustment", "purchase_invoice_payment", "supplier"),
    "payments",
  );
  assert.equal(classifyLedgerEntry("ADVANCE", null, "supplier"), "payments");
  assert.equal(classifyLedgerEntry("ADVANCE_SETTLEMENT", null, "supplier"), "adjustments");
  assert.equal(classifyLedgerEntry("PURCHASE_RETURN", null, "supplier"), "returns");
  assert.equal(classifyLedgerEntry("OPENING_BALANCE", null, "supplier"), "adjustments");
});

test("الافتتاحي + الحركات = الختامي لكل عميل", () => {
  const balances = computePartyBalances(
    customerLedger,
    { startIso: "2026-01-31T21:00:00.000Z", endIso: "2026-02-28T20:59:59.999Z" },
    "customer",
  );
  const c1 = balances.get("c1")!;
  assert.equal(c1.opening, 600);
  assert.equal(c1.invoices, 500.1);
  assert.equal(c1.returns, 100.05);
  assert.equal(c1.payments, 300);
  assert.equal(c1.adjustments, -49.8);
  assert.equal(c1.closing, 650.25);
  assert.equal(
    Math.round((c1.opening + c1.invoices - c1.returns - c1.payments + c1.adjustments) * 100),
    Math.round(c1.closing * 100),
  );
  assert.equal(c1.periodMovements, 5);
  assert.equal(c1.lastPaymentAt, "2026-02-10T08:00:00+00:00");
  assert.equal(balances.get("c2")!.closing, 70);
});

test("اتجاه رصيد المورد دائن − مدين", () => {
  const supplier: PartyLedgerEntry[] = [
    {
      party_id: "s1",
      entry_type: "PURCHASE_INVOICE",
      debit: 0,
      credit: 800,
      occurred_at: "2026-01-01T00:00:00Z",
    },
    {
      party_id: "s1",
      entry_type: "PAYMENT",
      debit: 300,
      credit: 0,
      occurred_at: "2026-01-02T00:00:00Z",
    },
    {
      party_id: "s1",
      entry_type: "PURCHASE_RETURN",
      debit: 50,
      credit: 0,
      occurred_at: "2026-01-03T00:00:00Z",
    },
  ];
  const s1 = computePartyBalances(supplier, {}, "supplier").get("s1")!;
  assert.deepEqual(
    [s1.opening, s1.invoices, s1.payments, s1.returns, s1.closing],
    [0, 800, 300, 50, 450],
  );
});

test("شرائح الأعمار", () => {
  assert.equal(agingBucketFor(0), "current");
  assert.equal(agingBucketFor(1), "d1_30");
  assert.equal(agingBucketFor(30), "d1_30");
  assert.equal(agingBucketFor(31), "d31_60");
  assert.equal(agingBucketFor(90), "d61_90");
  assert.equal(agingBucketFor(91), "d90_plus");
});

test("مجموع الأعمار = الرصيد، والسداد يغطي الأقدم أولاً", () => {
  const aging = computePartyAging(customerLedger, "2026-02-28", "customer");
  const c1 = aging.get("c1")!;
  assert.equal(c1.balance, 650.25);
  const sum = Object.values(c1.buckets).reduce((acc, v) => acc + Math.round(v * 100), 0);
  assert.equal(sum, Math.round(c1.balance * 100));
  // المتبقي 650.25: 0.20 تسوية (17 يوماً) + 500.10 بيع (25 يوماً) + 149.95 من بيع يناير (54 يوماً)
  assert.equal(c1.buckets.d1_30, 500.3);
  assert.equal(c1.buckets.d31_60, 149.95);
  assert.equal(c1.oldestOpenDate, "2026-01-05");
  assert.equal(c1.maxDaysOverdue, 54);
});

test("الأعمار من تاريخ الاستحقاق إن وُجد", () => {
  const entries: PartyLedgerEntry[] = [
    {
      party_id: "s1",
      entry_type: "PURCHASE_INVOICE",
      credit: 1000,
      occurred_at: "2026-01-01T00:00:00Z",
      due_date: "2026-03-01",
    },
  ];
  const s1 = computePartyAging(entries, "2026-02-15", "supplier").get("s1")!;
  assert.equal(s1.buckets.current, 1000);
});

test("الرصيد الدائن يبقى في «جارٍ» بإشارته", () => {
  const entries: PartyLedgerEntry[] = [
    c("sale", 100, 0, "2026-01-01T00:00:00Z"),
    c("payment", 0, 150, "2026-01-02T00:00:00Z"),
  ];
  const c1 = computePartyAging(entries, "2026-02-01", "customer").get("c1")!;
  assert.equal(c1.balance, -50);
  assert.equal(c1.buckets.current, -50);
});

test("المتبقي على الفاتورة", () => {
  assert.equal(invoiceRemaining({ total: 100.3, paid: 40.1 }), 60.2);
  assert.equal(invoiceRemaining({ total: 100, paid: 120 }), 0);
});

console.log(`\n${passed} اختبار ناجح`);
