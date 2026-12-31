import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bagExchangeValue,
  loadPackagingProduct,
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
    normalizePackagingLines([
      { productId: "bag", quantity: 200, billing: "BILLED", unitPrice: 50 },
    ]),
  );
  const credit = bagExchangeValue({ productId: "bag", quantity: 100, unitValue: 50 });
  assert.equal(billed, 10000);
  assert.equal(credit, 5000);
  assert.equal(billed - credit, 5000);
});

const fakeTx = (row: Record<string, unknown>) => ({
  query: async () => ({
    rows: [
      {
        id: "p1",
        name: "صنف",
        item_nature: "GOOD",
        is_custody_item: false,
        inventory_account_code: "1315",
        stock_effect: "STOCK_ISSUE",
        line_type: "STOCKED_GOOD",
        ...row,
      },
    ],
  }),
});

test("packaging accepts only items whose role is PACKAGING", async () => {
  const ok = await loadPackagingProduct(fakeTx({ item_class: "PACKAGING" }), "p1");
  assert.equal(ok.id, "p1");
  await assert.rejects(
    () => loadPackagingProduct(fakeTx({ item_class: "RAW_MATERIAL" }), "p1"),
    /مواد تعبئة/,
  );
});
