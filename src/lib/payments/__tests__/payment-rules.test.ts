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

/* ── 14. Editing a credit invoice of a customer already at the credit limit ── */
{
  // Balance 1000 already includes the invoice being edited (600 on credit).
  const atLimit: PaymentCustomer = { id: "c9", name: "موسى", balance: 1000, credit_limit: 1000 };
  const baseline = { customerId: "c9", ledgerDebit: 600 };
  const edit = (total: number, customerId = "c9") =>
    resolvePayment({
      total,
      method: "credit",
      paidRaw: "0",
      customerId,
      customers: [atLimit, realCustomer],
      editBaseline: baseline,
    });

  // Reducing the credit invoice: 400 + 500 = 900 — allowed.
  const reduced = edit(500);
  assert.equal(reduced.projectedBalance, 900);
  assert.equal(reduced.payable, true, "reducing a credit edit must be allowed");

  // Same amount: back to 1000 — allowed (the old version is not counted twice).
  assert.equal(edit(600).payable, true, "an unchanged credit edit must be allowed");

  // Raising it above the limit: 400 + 700 = 1100 — blocked.
  const raised = edit(700);
  assert.equal(raised.blockingReason, "credit_limit");

  // Customer already OVER the limit (other invoices raised it to 1300):
  // lowering this invoice still lowers the debt, so it must be allowed…
  const over: PaymentCustomer = { ...atLimit, balance: 1300 };
  const lowerWhileOver = resolvePayment({
    total: 400,
    method: "credit",
    paidRaw: "0",
    customerId: "c9",
    customers: [over],
    editBaseline: baseline,
  });
  assert.equal(lowerWhileOver.projectedBalance, 1100);
  assert.equal(lowerWhileOver.payable, true, "an edit that lowers debt is allowed over the limit");
  // …while raising it is blocked.
  const raiseWhileOver = resolvePayment({
    total: 650,
    method: "credit",
    paidRaw: "0",
    customerId: "c9",
    customers: [over],
    editBaseline: baseline,
  });
  assert.equal(raiseWhileOver.blockingReason, "credit_limit");

  // Moving the invoice to ANOTHER customer: the normal limit applies to them.
  const moved = edit(700, "c1"); // 400 + 700 > 1000
  assert.equal(moved.blockingReason, "credit_limit");
}

/* ── 15. Explicit split allocation uses only the customer credit selected ── */
{
  const customer = {
    id: "credit-50",
    name: "عميل برصيد دائن",
    balance: -50_000,
    credit_limit: 50_000,
  };
  const result = resolvePayment({
    total: 100_000,
    method: "split",
    paidRaw: "0",
    customerId: customer.id,
    customers: [customer],
    splitLines: [
      { methodId: "customer_credit", legacyValue: "customer_credit", amount: 50_000 },
      { methodId: "credit", legacyValue: "credit", amount: 50_000 },
    ],
  });
  assert.equal(result.tenderPaid, 0);
  assert.equal(result.advanceApplied, 50_000);
  assert.equal(result.deferred, 50_000);
  assert.equal(result.remaining, 50_000);
  assert.equal(result.projectedBalance, 50_000);
  assert.equal(result.exceedsCreditLimit, false);
  assert.equal(
    result.payable,
    true,
    "net deferred amount, not the gross invoice, is tested against the limit",
  );
}

/* ── 16. Split rows never invent a cash amount or an implicit deferred row ── */
{
  const customer = { id: "explicit", name: "عميل", balance: 0, credit_limit: 1000 };
  const blank = resolvePayment({
    total: 500,
    method: "split",
    paidRaw: "",
    customerId: customer.id,
    customers: [customer],
    splitLines: [{ methodId: "cash", legacyValue: "cash", amount: 0 }],
  });
  assert.equal(blank.paid, 0);
  assert.equal(blank.blockingReason, "split_invalid_amount");

  const unallocated = resolvePayment({
    total: 500,
    method: "split",
    paidRaw: "200",
    customerId: customer.id,
    customers: [customer],
    splitLines: [
      { methodId: "cash", legacyValue: "cash", amount: 200 },
      { methodId: "bank", legacyValue: "bank_transfer", amount: 100 },
    ],
  });
  assert.equal(unallocated.unallocated, 200);
  assert.equal(unallocated.deferred, 0);
  assert.equal(unallocated.blockingReason, "split_unallocated");
  assert.equal(unallocated.payable, false);
}

/* ── 17. Customer credit is capped and all visible rows must balance ── */
{
  const customer = { id: "cap", name: "عميل", balance: -40, credit_limit: 1000 };
  const resolveSplit = (amount: number) =>
    resolvePayment({
      total: 100,
      method: "split",
      paidRaw: "60",
      customerId: customer.id,
      customers: [customer],
      splitLines: [
        { methodId: "customer_credit", legacyValue: "customer_credit", amount },
        { methodId: "cash", legacyValue: "cash", amount: 100 - amount },
      ],
    });
  assert.equal(resolveSplit(40).payable, true);
  assert.equal(resolveSplit(40.01).blockingReason, "customer_credit_exceeded");
  assert.equal(
    resolveSplit(20).payable,
    true,
    "using only part of the held credit is a valid explicit choice",
  );
}

/* ── 18. Two banks sharing a legacy enum remain distinct split methods ── */
{
  const result = resolvePayment({
    total: 100,
    method: "split",
    paidRaw: "100",
    customerId: null,
    splitLines: [
      { methodId: "bank-a", legacyValue: "bank_transfer", amount: 60 },
      { methodId: "bank-b", legacyValue: "bank_transfer", amount: 40 },
    ],
  });
  assert.equal(result.splitMethodCount, 2);
  assert.equal(result.payable, true);
}

/* ── 19. Purchases may defer to a supplier without inventing a customer ── */
{
  const result = resolvePayment({
    total: 100,
    method: "split",
    paidRaw: "40",
    customerId: null,
    allowDeferredWithoutCustomer: true,
    splitLines: [
      { methodId: "cash", legacyValue: "cash", amount: 40 },
      { methodId: "credit", legacyValue: "credit", amount: 60 },
    ],
  });
  assert.equal(result.tenderPaid, 40);
  assert.equal(result.deferred, 60);
  assert.equal(result.payable, true);
}

console.log("payment-rules: all assertions passed");
