import assert from "node:assert/strict";
import test from "node:test";
import {
  convertBaseToDisplay,
  convertForeignToBase,
  formatCurrencyPair,
  round2,
} from "../display-currency";

test("convertBaseToDisplay returns the same amount for the base currency", () => {
  assert.equal(convertBaseToDisplay(265000, 1, true), 265000);
  assert.equal(convertBaseToDisplay(265000.555, 2650, true), 265000.56);
});

test("convertBaseToDisplay divides by the rate for a foreign presentation currency", () => {
  // 265,000 YER / 2650 (USD->YER) = 100 USD
  assert.equal(convertBaseToDisplay(265000, 2650, false), 100);
  // 265,000 / 2700 ≈ 98.15 USD
  assert.equal(convertBaseToDisplay(265000, 2700, false), 98.15);
});

test("convertBaseToDisplay returns NaN for an invalid rate", () => {
  assert.ok(Number.isNaN(convertBaseToDisplay(1000, 0, false)));
  assert.ok(Number.isNaN(convertBaseToDisplay(1000, -5, false)));
});

test("convertForeignToBase multiplies by the rate", () => {
  assert.equal(convertForeignToBase(100, 2650), 265000);
  assert.equal(convertForeignToBase(3.5, 705.25), 2468.38);
});

test("formatCurrencyPair shows a single amount for the same currency", () => {
  const s = formatCurrencyPair({
    original: 100,
    currencyCode: "YER",
    baseEquivalent: 100,
    baseCurrency: "YER",
    isSameCurrency: true,
  });
  assert.equal(s, "100 YER");
});

test("formatCurrencyPair shows original ≈ base for a foreign currency", () => {
  const s = formatCurrencyPair({
    original: 100,
    currencyCode: "USD",
    baseEquivalent: 265000,
    baseCurrency: "YER",
    isSameCurrency: false,
  });
  assert.equal(s, "100 USD ≈ 265,000 YER");
});

test("round2 rounds half up with float tolerance", () => {
  assert.equal(round2(2468.375), 2468.38);
});
