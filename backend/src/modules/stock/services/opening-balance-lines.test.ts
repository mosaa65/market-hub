import assert from "node:assert/strict";
import { normalizeAndBalanceOpeningLines } from "./opening-balance-lines";

const receivable = normalizeAndBalanceOpeningLines([
  {
    section: "RECEIVABLE",
    side: "DEBIT",
    amount: 1250,
    description: "رصيد العميل",
    customer_id: "customer-1",
  },
]);
assert.equal(receivable[0].amount, 1250);
assert.equal(receivable[0].side, "DEBIT");
assert.equal(receivable[1].section, "CAPITAL");
assert.equal(receivable[1].side, "CREDIT");
assert.equal(receivable[1].amount, 1250);

const customerAdvance = normalizeAndBalanceOpeningLines([
  {
    section: "RECEIVABLE",
    side: "CREDIT",
    amount: 325.5,
    description: "دفعة مقدمة",
    customer_id: "customer-1",
  },
]);
assert.equal(customerAdvance[0].amount, 325.5);
assert.equal(customerAdvance[0].side, "CREDIT");
assert.equal(customerAdvance[1].side, "DEBIT");

const legacyLine = normalizeAndBalanceOpeningLines(
  [
    {
      section: "PAYABLE",
      credit: 900,
      description: "رصيد المورد",
      supplier_id: "supplier-1",
    },
    { section: "CASH", debit: 900, description: "صندوق", currency_code: "YER" },
  ],
  "YER",
);
assert.equal(legacyLine.length, 2);
assert.equal(legacyLine[0].amount, 900);
assert.equal(legacyLine[0].side, "CREDIT");
assert.equal(legacyLine[1].side, "DEBIT");

assert.throws(
  () => normalizeAndBalanceOpeningLines([{ section: "RECEIVABLE", amount: 0, customer_id: "c" }]),
  /greater than zero/,
);
assert.throws(
  () => normalizeAndBalanceOpeningLines([{ section: "CAPITAL", amount: 100, side: "CREDIT" }]),
  /at least one asset or liability/,
);

console.log("opening-balance-lines: all assertions passed");

// بند المخزون: المبلغ يجب أن يساوي الكمية × تكلفة الوحدة.
assert.throws(
  () =>
    normalizeAndBalanceOpeningLines([
      {
        section: "STOCK",
        side: "DEBIT",
        amount: 999,
        quantity: 10,
        unit_cost: 50,
        product_id: "p1",
        warehouse_id: "w1",
        description: "مخزون",
      },
    ]),
  /must equal quantity × unit cost/,
);
const stockOk = normalizeAndBalanceOpeningLines([
  {
    section: "STOCK",
    side: "DEBIT",
    amount: 500,
    quantity: 10,
    unit_cost: 50,
    product_id: "p1",
    warehouse_id: "w1",
    description: "مخزون",
  },
]);
assert.equal(stockOk[0].amount, 500);

// H-7 / M4: بنود الصندوق والبنك تتطلب عملة صريحة حتى بدون ربط بوعاء محدد.
assert.throws(
  () =>
    normalizeAndBalanceOpeningLines([
      { section: "CASH", side: "DEBIT", amount: 500, description: "صندوق بدون عملة" },
    ]),
  /require a currency/i,
);
assert.throws(
  () =>
    normalizeAndBalanceOpeningLines([
      { section: "BANK", side: "DEBIT", amount: 1200, description: "بنك بدون عملة" },
    ]),
  /require a currency/i,
);
