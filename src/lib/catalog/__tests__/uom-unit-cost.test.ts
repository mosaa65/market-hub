import { describe, expect, it } from "vitest";
import { resolveUomUnitCost } from "@/lib/catalog/uom-unit-cost";

describe("resolveUomUnitCost", () => {
  it("derives an alternate unit cost from the live base cost", () => {
    // تكلفة الحبة 2.5 بعد الشراء، وسعر الكرتون المخزّن قديم (24): الكرتون = 12 × 2.5.
    expect(resolveUomUnitCost(2.5, 12, 24)).toBe(30);
  });

  it("uses the stored unit price only when no base cost exists yet", () => {
    expect(resolveUomUnitCost(0, 12, 24)).toBe(24);
    expect(resolveUomUnitCost(null, 12, 24)).toBe(24);
  });

  it("treats a missing or invalid factor as the base unit", () => {
    expect(resolveUomUnitCost(3, 0, null)).toBe(3);
    expect(resolveUomUnitCost(3, null, null)).toBe(3);
  });

  it("returns zero when nothing is known", () => {
    expect(resolveUomUnitCost(0, 6, null)).toBe(0);
  });
});
