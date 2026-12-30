import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCustomerReminderMessage,
  isSelectableStockAlert,
  parseProductIdsParam,
  serializeProductIdsParam,
} from "../alert-actions";

test("builds Arabic and English WhatsApp reminder messages with credit limit warning", () => {
  const arOver = buildCustomerReminderMessage({
    customerName: "أحمد علي",
    balanceText: "25,000 ر.ي",
    creditLimitText: "20,000 ر.ي",
    overLimit: true,
    isAr: true,
  });
  assert.match(arOver, /أحمد علي/);
  assert.match(arOver, /25,000 ر\.ي/);
  assert.match(arOver, /20,000 ر\.ي/);

  const enNormal = buildCustomerReminderMessage({
    customerName: "Acme Corp",
    balanceText: "$1,200",
    overLimit: false,
    isAr: false,
  });
  assert.match(enNormal, /Acme Corp/);
  assert.match(enNormal, /\$1,200/);
  assert.doesNotMatch(enNormal, /credit limit/i);
});

test("parses and serializes productIds cleanly without duplicates", () => {
  assert.deepEqual(parseProductIdsParam(" p1, p2 ,p1,,p3 "), ["p1", "p2", "p3"]);
  assert.deepEqual(parseProductIdsParam(["a,b", "b", "c"]), ["a", "b", "c"]);
  assert.deepEqual(parseProductIdsParam(""), []);
  assert.equal(serializeProductIdsParam(["p1", "p2", "p1", " "]), "p1,p2");
});

test("identifies selectable stock alerts correctly", () => {
  assert.equal(isSelectableStockAlert({ kind: "negative", productId: "p1" }), true);
  assert.equal(isSelectableStockAlert({ kind: "out", productId: "p2" }), true);
  assert.equal(isSelectableStockAlert({ kind: "low", productId: "p3" }), true);
  assert.equal(isSelectableStockAlert({ kind: "out" }), false);
  assert.equal(isSelectableStockAlert({ kind: "debt_c", productId: "p1" }), false);
  assert.equal(isSelectableStockAlert({ kind: "backup_due" }), false);
});
