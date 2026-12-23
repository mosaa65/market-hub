import assert from "node:assert/strict";
import {
  fillSplitAllocationAmount,
  splitAllocationBaseAmount,
  splitAvailableCustomerCredit,
} from "../split-allocation-amount";
import { resolveSplitPayment } from "../payment-rules";

// No automatic amount: these functions only compute when a quick action is requested.
assert.equal(splitAllocationBaseAmount({ amount: "" }), 0);
assert.equal(fillSplitAllocationAmount({ amount: "20" }, 30), "50");

// Existing foreign-currency customer-credit/deferred rows retain their currency.
const foreign = { amount: "10", currencyCode: "USD", exchangeRate: 1000 };
assert.equal(fillSplitAllocationAmount(foreign, 40_000), "50");
assert.equal(splitAllocationBaseAmount({ ...foreign, amount: "50" }), 50_000);

// A rate still loading, zero, negative or non-finite cannot imply a 1:1 conversion.
for (const rate of [null, 0, -1, Infinity, NaN]) {
  const pending = { ...foreign, exchangeRate: rate };
  assert.equal(fillSplitAllocationAmount(pending, 40_000), null);
  assert.equal(splitAllocationBaseAmount(pending), 0);
}
assert.equal(fillSplitAllocationAmount(foreign, 0), null);
assert.equal(fillSplitAllocationAmount(foreign, NaN), null);

// Rounded foreign cents never exceed the available customer credit/remainder.
const fractional = { amount: "1", currencyCode: "USD", exchangeRate: 3 };
const filled = fillSplitAllocationAmount(fractional, 1);
assert.equal(filled, "1.33");
assert.ok(splitAllocationBaseAmount({ ...fractional, amount: filled! }) <= 4);

// User's case, plus cash and banking: 100,000 total, 50,000 credit, 10,000 deferred.
const customer = { id: "credit-test", name: "عميل", balance: -50_000, credit_limit: 50_000 };
const resolution = resolveSplitPayment({
  total: 100_000, method: "split", paidRaw: "", customerId: customer.id, customers: [customer],
  splitLines: [
    { methodId: "cash", legacyValue: "cash", amount: 20_000 },
    { methodId: "bank_transfer", legacyValue: "bank_transfer", amount: 20_000 },
    { methodId: "customer_credit", legacyValue: "customer_credit", amount: splitAllocationBaseAmount({ ...foreign, amount: "50" }) },
    { methodId: "credit", legacyValue: "credit", amount: 10_000 },
  ],
});
assert.equal(resolution.payable, true);
assert.equal(resolution.advanceApplied, 50_000);
assert.equal(resolution.deferred, 10_000);
assert.equal(resolution.projectedBalance, 10_000);
// Editing restores credit consumed by the old invoice; never use another party's baseline.
const consumed = { ...customer, balance: 50_000 };
assert.equal(splitAvailableCustomerCredit(consumed), 0);
assert.equal(splitAvailableCustomerCredit(consumed, { customerId: customer.id, ledgerDebit: 100_000 }), 50_000);
assert.equal(splitAvailableCustomerCredit(consumed, { customerId: "other", ledgerDebit: 100_000 }), 0);
assert.equal(splitAvailableCustomerCredit({ ...customer, is_system: true }), 0);
assert.equal(splitAvailableCustomerCredit(null), 0);
const pendingResolution = resolveSplitPayment({
  total: 100, method: "split", paidRaw: "", customerId: customer.id, customers: [customer],
  splitLines: [
    { methodId: "cash", legacyValue: "cash", amount: splitAllocationBaseAmount({ amount: "50", currencyCode: "USD", exchangeRate: null }) },
    { methodId: "credit", legacyValue: "credit", amount: 50 },
  ],
});
assert.equal(pendingResolution.payable, false);
assert.equal(pendingResolution.blockingReason, "split_invalid_amount");
console.log("split-allocation-amount: all checks passed");