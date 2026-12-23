import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bagExchangeValue,
  normalizePackagingLines,
  packagingBilledTotal,
} from "./milling-packaging";

test("packaging lines merge duplicates and keep included lines unpriced", () => {
  const lines = normalizePackagingLines([
    { productId: "bag25", quantity: 120, billing: "BILLED", unitPrice: 50 },
    { productId: "bag25", quantity: 80, billing: "BILLED", unitPrice: 50 },
    { productId: "thread", quantity: 2, billing: "INCLUDED", unitPrice: 999 },
  ]);
  assert.equal(lines.length, 2);
  assert.equal(lines.find((l) => l.productId === "bag25")?.quantity, 200);
  assert.equal(lines.find((l) => l.productId === "thread")?.unitPrice, 0);
  assert.equal(packagingBilledTotal(lines), 10000);
});

test("billed packaging needs a positive price", () => {
  assert.throws(() =>
    normalizePackagingLines([{ productId: "bag", quantity: 1, billing: "BILLED", unitPrice: 0 }]),
  );
});

test("customer bag exchange: 200 bags billed 10000, 100 bags received at 50 leave 5000 due", () => {
  const billed = packagingBilledTotal(
    normalizePackagingLines([{ productId: "bag", quantity: 200, billing: "BILLED", unitPrice: 50 }]),
  );
  const credit = bagExchangeValue({ productId: "bag", quantity: 100, unitValue: 50 });
  assert.equal(billed, 10000);
  assert.equal(credit, 5000);
  assert.equal(billed - credit, 5000);
});
