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

test("M-8: decimalPlaces=3 keeps three-decimal currency amounts unrounded (KWD/BHD/OMR)", () => {
  // سطر بعملة 3 منازل: 10.555 وعليه ضريبة 10% = 1.0555 → يُقرّب إلى 1.056 بدقة 3
  // (قبل M-8 كان يُقرّب لـ2 فيعطي 1.06 ويضيع 0.004).
  const { results, totalTax } = computeDiscountedLineTaxes(
    [{ lineSubtotal: 10.555, taxRate: 10 }],
    0,
    3,
  );
  assert.equal(results[0].taxableAmount, 10.555);
  assert.equal(results[0].taxAmount, 1.056);
  assert.equal(totalTax, 1.056);
  assert.equal(results[0].total, 11.611);
});
