import { describe, expect, it } from "vitest";
import {
  availableInUnit,
  defaultQuantityForUnit,
  fitsAvailableStock,
  lineBaseQuantity,
  safeFactor,
} from "./unit-switch";

describe("defaultQuantityForUnit", () => {
  it("starts every unit switch at one unit", () => {
    expect(defaultQuantityForUnit(1)).toBe(1);
    expect(defaultQuantityForUnit(undefined)).toBe(1);
    expect(defaultQuantityForUnit(null)).toBe(1);
    expect(defaultQuantityForUnit(0)).toBe(1);
    expect(defaultQuantityForUnit(0.25)).toBe(1);
    expect(defaultQuantityForUnit(0.001)).toBe(1);
  });

  it("respects a unit step larger than one or not dividing one", () => {
    expect(defaultQuantityForUnit(5)).toBe(5);
    expect(defaultQuantityForUnit(0.3)).toBe(1.2);
  });
});

describe("stock checks with unit factors", () => {
  const check = (available: number, reserved: number, quantity: number, factor: number) =>
    fitsAvailableStock({ available, reservedByOtherLines: reserved, quantity, factor });

  it("converts line quantity to base quantity", () => {
    expect(lineBaseQuantity(1, 12)).toBe(12);
    expect(lineBaseQuantity("2", 0.5)).toBe(1);
    expect(lineBaseQuantity("", 12)).toBe(0);
    expect(safeFactor(0)).toBe(1);
  });

  it("carton → box → carton never reports false shortage", () => {
    expect(check(24, 0, 1, 12)).toBe(true);
    expect(check(24, 0, 1, 1)).toBe(true);
    expect(check(24, 0, 1, 12)).toBe(true);
  });

  it("re-adding the item after a switch still fits", () => {
    expect(check(12, 1, 1, 1)).toBe(true);
    expect(check(12, 1, 1, 12)).toBe(false);
  });

  it("tolerates floating point residue", () => {
    expect(check(0.3, 0.1, 0.2, 1)).toBe(true);
  });

  it("expresses what is left in the line unit", () => {
    expect(availableInUnit({ available: 30, reservedByOtherLines: 6, factor: 12 })).toBe(2);
    expect(availableInUnit({ available: 5, reservedByOtherLines: 6, factor: 1 })).toBe(0);
  });
});
