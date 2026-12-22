import assert from "node:assert/strict";
import test from "node:test";
import { computeDiscountedLineTaxes } from "./tax-discount";

test("tax is computed on the taxable base after header discount is allocated proportionally", () => {
  // subtotal 100 + 200 = 300, discount 30 → taxable 90 + 180 = 270, VAT 10% = 27
  const { results, totalTax } = computeDiscountedLineTaxes(
    [
      { lineSubtotal: 100, taxRate: 10 },
      { lineSubtotal: 200, taxRate: 10 },
    ],
    30,
  );

  assert.equal(totalTax, 27);
  assert.equal(results[0].taxableAmount, 90);
  assert.equal(results[0].taxAmount, 9);
  assert.equal(results[1].taxableAmount, 180);
  assert.equal(results[1].taxAmount, 18);
  assert.equal(results[0].total, 99);
  assert.equal(results[1].total, 198);
});

test("without discount the tax equals the plain rate on each line", () => {
  const { results, totalTax } = computeDiscountedLineTaxes([{ lineSubtotal: 250, taxRate: 15 }], 0);
  assert.equal(totalTax, 37.5);
  assert.equal(results[0].taxableAmount, 250);
  assert.equal(results[0].total, 287.5);
});

test("rounding remainder is absorbed by the last line so allocations sum exactly to the discount", () => {
  const { results } = computeDiscountedLineTaxes(
    [
      { lineSubtotal: 100, taxRate: 0 },
      { lineSubtotal: 100, taxRate: 0 },
      { lineSubtotal: 100, taxRate: 0 },
    ],
    10,
  );
  const allocated = results.reduce((sum, r) => sum + r.discountAllocated, 0);
  assert.equal(allocated, 10);
  const taxable = results.reduce((sum, r) => sum + r.taxableAmount, 0);
  assert.equal(Math.round(taxable * 100) / 100, 290);
});

test("discount larger than subtotal is clamped to subtotal (no negative taxable base)", () => {
  const { results, totalTax } = computeDiscountedLineTaxes([{ lineSubtotal: 50, taxRate: 10 }], 80);
  assert.equal(results[0].discountAllocated, 50);
  assert.equal(results[0].taxableAmount, 0);
  assert.equal(totalTax, 0);
});
