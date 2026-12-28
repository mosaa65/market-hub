import { test } from "node:test";
import assert from "node:assert/strict";
import { equivalentFeeBags, packKgOfProduct } from "./milling-fee-units";

test("سعة كيس الصنف من بطاقته ثم من اسمه", () => {
  assert.equal(packKgOfProduct({ package_weight_kg: "25" }), 25);
  assert.equal(packKgOfProduct({ package_weight_kg: null, name_ar: "قمح بلدي 25 كجم" }), 25);
  assert.equal(packKgOfProduct({ package_weight_kg: null, name_ar: "قمح" }), null);
});

test("أجور الطحن على أكياس 50 كجم المكافئة", () => {
  assert.equal(equivalentFeeBags(50, 50), 50);
  assert.equal(equivalentFeeBags(50, 25), 25);
  assert.equal(equivalentFeeBags(3, 10), 0.6);
  assert.equal(equivalentFeeBags(4, null), 4);
});
