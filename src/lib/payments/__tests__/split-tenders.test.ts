/** Run: npx tsx src/lib/payments/__tests__/split-tenders.test.ts */
import assert from "node:assert/strict";
import {
  buildSplitTenders,
  describeSplitTenders,
  isSplitTender,
  splitCashTenderTotal,
} from "../split-tenders";

const mixed = buildSplitTenders(
  { cash: 20_000, bank_transfer: 20_000, customer_credit: 30_000, credit: 30_000 },
  100_000,
);
assert.deepEqual(mixed.tenders, [
  { method: "cash", amount: 20_000 },
  { method: "bank_transfer", amount: 20_000 },
]);
assert.equal(mixed.paid, 40_000);
assert.equal(mixed.customerCredit, 30_000);
assert.equal(mixed.credit, 30_000);
assert.equal(mixed.allocated, 100_000);
assert.equal(mixed.remaining, 0);
assert.equal(mixed.balanced, true);
assert.equal(
  splitCashTenderTotal([
    { method: "cash", amount: 20_000 },
    { method: "custom_bank", amount: 20_000 },
    { method: "customer_credit", amount: 30_000 },
    { method: "credit", amount: 30_000 },
  ]),
  40_000,
);
assert.equal(isSplitTender("customer_credit"), false);
assert.equal(isSplitTender("credit"), false);

const description = describeSplitTenders(mixed, {
  cash: "نقدًا",
  bank_transfer: "تحويل بنكي",
});
assert.match(description, /من حساب العميل: 30000\.00/);
assert.match(description, /آجل على الحساب: 30000\.00/);

const creditOnly = buildSplitTenders({ customer_credit: 50_000, credit: 50_000 }, 100_000);
assert.equal(creditOnly.tenders.length, 0);
assert.equal(creditOnly.paid, 0);
assert.equal(creditOnly.balanced, true);

const incomplete = buildSplitTenders({ cash: 20_000, credit: 30_000 }, 100_000);
assert.equal(incomplete.remaining, 50_000);
assert.equal(incomplete.balanced, false);

console.log("split-tenders: all tests passed");
