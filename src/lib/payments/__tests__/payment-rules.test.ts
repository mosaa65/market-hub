/**
 * How to run:
 *   npx tsx src/lib/payments/__tests__/payment-rules.test.ts
 *
 * The payment rules used to be written three times: once in the POS, once in
 * the sales invoice form, once in the milling counter. This test pins the ONE
 * implementation (`resolvePayment`) so the three screens cannot drift apart
 * again — the delivery audit's P1-4 finding.
 *
 * No DOM, no React: the rules are plain arithmetic, so they are testable here
 * and identical to what the panel renders.
 */
import assert from "node:assert/strict";
import { resolvePaidAmount, resolvePayment, type PaymentCustomer } from "../payment-rules";

const cashCustomer: PaymentCustomer = {
  id: "cash",
  name: "عميل نقدي",
  balance: 0,
  credit_limit: 0,
  is_system: true,
};
const realCustomer: PaymentCustomer = {
  id: "c1",
  name: "أحمد",
  balance: 400,
  credit_limit: 1000,
};
const customers = [cashCustomer, realCustomer];

function resolve(input: {
  total: number;
  method: string;
  paid: string;
  customerId?: string | null;
}) {
  return resolvePayment({
    total: input.total,
    method: input.method,
    paidRaw: input.paid,
    customerId: input.customerId ?? null,
    customers,
  });
}

/* ── 0. POS paid amount defaults must match the payment validation ── */
{
  assert.equal(resolvePaidAmount(500, "credit", "", false), 0);
  assert.equal(resolvePaidAmount(500, "credit", "200", true), 0);
  assert.equal(resolvePaidAmount(500, "cash", "", false), 500);
  assert.equal(resolvePaidAmount(500, "cash", "200", true), 200);
  assert.equal(resolvePaidAmount(500, "cash", "invalid", true), 0);
}

/* ── 1. Empty paid field means "settled in full" for anything but credit ── */
{
  const r = resolve({ total: 1000, method: "cash", paid: "" });
  assert.equal(r.paid, 1000);
  assert.equal(r.remaining, 0);
  assert.equal(r.payable, true);
}

/* ── 2. Credit is a zero-payment tender; a paid part needs a real method ── */
{
  const r = resolve({ total: 500, method: "credit", paid: "0", customerId: "c1" });
  assert.equal(r.paid, 0);
  assert.equal(r.remaining, 500);
  assert.equal(r.isCredit, true);
  assert.equal(r.payable, true);
}

/* ── 2b. Credit plus a partial payment is rejected before ledger posting ── */
{
  const r = resolve({ total: 500, method: "credit", paid: "200", customerId: "c1" });
  assert.equal(r.payable, false);
  assert.equal(r.blockingReason, "credit_method_requires_zero_paid");
  assert.equal(r.paid, 0);
}

/* ── 2c. A partial cash payment may leave an affordable customer debt ── */
{
  const r = resolve({ total: 500, method: "cash", paid: "200", customerId: "c1" });
  assert.equal(r.paid, 200);
  assert.equal(r.remaining, 300);
  assert.equal(r.projectedBalance, 700);
  assert.equal(r.payable, true);
}

/* ── 3. Debt needs a customer that can carry it ── */
{
  const r = resolve({ total: 1000, method: "cash", paid: "400", customerId: null });
  assert.equal(r.remaining, 600);
  assert.equal(r.debtWithoutCustomer, true);
  assert.equal(r.payable, false);
  assert.ok(r.blockingReason);
}

/* ── 4. The system cash customer must never owe (P1-6) ── */
{
  const r = resolve({ total: 1000, method: "cash", paid: "400", customerId: "cash" });
  assert.equal(r.debtOnSystemCustomer, true);
  assert.equal(r.payable, false);
  assert.equal(r.booksAsDebt, false);
}

/* ── 5. The same sale is ALLOWED on a real customer ── */
{
  const r = resolve({ total: 1000, method: "cash", paid: "400", customerId: "c1" });
  assert.equal(r.remaining, 600);
  assert.equal(r.booksAsDebt, true);
  assert.equal(r.payable, true); // 400 + 600 = 1000 <= limit 1000
  assert.equal(r.projectedBalance, 1000);
}

/* ── 6. Credit limit is checked on the PROJECTED balance ── */
{
  const r = resolve({ total: 1000, method: "credit", paid: "", customerId: "c1" });
  assert.equal(r.exceedsCreditLimit, true);
  assert.equal(r.payable, false);
  assert.equal(r.projectedBalance, 1400);
}

/* ── 6b. A customer advance offsets a credit sale before testing the limit ── */
{
  const customerWithAdvance = {
    id: "advance-customer",
    name: "عميل له دفعة مقدمة",
    balance: -85,
    credit_limit: 100,
  };
  const fullyCovered = resolvePayment({
    total: 50,
    method: "credit",
    paidRaw: "0",
    customerId: customerWithAdvance.id,
    customers: [customerWithAdvance],
  });
  assert.equal(fullyCovered.advanceApplied, 50);
  assert.equal(fullyCovered.paid, 50);
  assert.equal(fullyCovered.remaining, 0);
  assert.equal(fullyCovered.projectedBalance, -35);
  assert.equal(fullyCovered.payable, true);

  const partlyCovered = resolvePayment({
    total: 100,
    method: "credit",
    paidRaw: "0",
    customerId: customerWithAdvance.id,
    customers: [customerWithAdvance],
  });
  assert.equal(partlyCovered.advanceApplied, 85);
  assert.equal(partlyCovered.remaining, 15);
  assert.equal(partlyCovered.projectedBalance, 15);
  assert.equal(partlyCovered.payable, true);
}

/* ── 6c. Split tenders use the same projected credit-limit rules ── */
{
  const unlimitedCustomer = {
    id: "unlimited-customer",
    name: "عميل بلا حد ائتماني محدد",
    balance: 300,
    credit_limit: 0,
  };
  const unlimitedSplit = resolvePayment({
    total: 500,
    method: "split",
    paidRaw: "200",
    customerId: unlimitedCustomer.id,
    customers: [unlimitedCustomer],
  });
  assert.equal(unlimitedSplit.remaining, 300);
  assert.equal(unlimitedSplit.projectedBalance, 600);
  assert.equal(unlimitedSplit.creditLimit, null);
  assert.equal(unlimitedSplit.payable, true);

  const limitedCustomer = {
    id: "limited-customer",
    name: "عميل بحد ائتماني",
    balance: 950,
    credit_limit: 1000,
  };
  const overLimitSplit = resolvePayment({
    total: 100,
    method: "split",
    paidRaw: "25",
    customerId: limitedCustomer.id,
    customers: [limitedCustomer],
  });
  assert.equal(overLimitSplit.remaining, 75);
  assert.equal(overLimitSplit.projectedBalance, 1025);
  assert.equal(overLimitSplit.blockingReason, "credit_limit");
  assert.equal(overLimitSplit.payable, false);
}

/* ── 7. Cash tender above the total is CHANGE, not an error ── */
{
  const r = resolve({ total: 1000, method: "cash", paid: "1500" });
  assert.equal(r.paid, 1000);
  assert.equal(r.change, 500);
  assert.equal(r.isOverpaid, false);
  assert.equal(r.remaining, 0);
  assert.equal(r.payable, true);
}

/* ── 8. Overpayment on a NON-cash method is an error ── */
{
  const r = resolve({ total: 1000, method: "card", paid: "1500" });
  assert.equal(r.isOverpaid, true);
  assert.equal(r.change, 0);
  assert.equal(r.payable, false);
}

/* ── 9. Negative or garbage input never becomes a negative payment ── */
{
  assert.equal(resolve({ total: 500, method: "cash", paid: "-200" }).paid, 0);
  assert.equal(resolve({ total: 500, method: "cash", paid: "abc" }).paid, 0);
}

/* ── 10. Transfer / wallet methods ask for a reference ── */
{
  assert.equal(resolve({ total: 100, method: "bank_transfer", paid: "" }).needsReference, true);
  assert.equal(resolve({ total: 100, method: "jawali", paid: "" }).needsReference, true);
  assert.equal(resolve({ total: 100, method: "cash", paid: "" }).needsReference, false);
}

/* ── 11. A zero total has nothing to block ── */
{
  const r = resolve({ total: 0, method: "cash", paid: "" });
  assert.equal(r.paid, 0);
  assert.equal(r.remaining, 0);
  assert.equal(r.payable, true);
}

/* ── 12. Rounding matches the ledger: two decimals, half-up on 2dp ── */
{
  const r = resolve({ total: 0.1 + 0.2, method: "cash", paid: "" });
  assert.equal(r.total, 0.3);
  assert.equal(r.paid, 0.3);
  assert.equal(r.remaining, 0);
}

/* ── 13. Snapshot-ish: the shared rule rejects nothing it should accept ── */
{
  for (const method of ["cash", "card", "bank_transfer", "kuraimi_bank", "jawali"]) {
    const r = resolve({ total: 250, method, paid: "250" });
    assert.equal(r.payable, true, `${method} fully paid must be payable`);
  }
}

console.log("payment-rules: all assertions passed");
