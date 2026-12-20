import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import {
  describeUnitAgainstReference,
  findDuplicateUnitIds,
  findUnitConflicts,
  referenceUnitOf,
  selectableUnits,
  unitRole,
  type UnitRecord,
} from "./unit-registry";

const u = (over: Partial<UnitRecord>): UnitRecord => ({
  id: over.id ?? Math.random().toString(36).slice(2),
  name: over.name ?? "x",
  name_ar: over.name_ar ?? null,
  short_name: over.short_name ?? null,
  dimension_code: over.dimension_code ?? "MASS",
  factor_to_reference: over.factor_to_reference ?? null,
  is_active: over.is_active ?? true,
  is_system: over.is_system ?? true,
  ...over,
});

const gram = u({ id: "g", name: "Gram", name_ar: "جرام", short_name: "g", factor_to_reference: 1 });
const kilo = u({
  id: "kg",
  name: "Kilogram",
  name_ar: "كيلوجرام",
  short_name: "kg",
  factor_to_reference: 1000,
});
const sack = u({
  id: "sack",
  name: "Sack 50",
  name_ar: "شوال 50 كجم",
  short_name: "شوال",
  factor_to_reference: 50000,
  is_system: false,
});
const carton = u({ id: "ctn", name: "Carton", name_ar: "كرتون", dimension_code: "PACKAGING" });
const all = [gram, kilo, sack, carton];

describe("unit registry", () => {
  it("classifies reference, standard, built and packaging units", () => {
    expect(unitRole(gram)).toBe("reference");
    expect(unitRole(kilo)).toBe("standard");
    expect(unitRole(sack)).toBe("derived");
    expect(unitRole(carton)).toBe("packaging");
  });

  it("uses the factor-1 unit as the reference and describes conversions against it", () => {
    expect(referenceUnitOf("MASS", all)?.id).toBe("g");
    expect(describeUnitAgainstReference(sack, all)).toContain("50000");
    expect(describeUnitAgainstReference(carton, all)).toBeNull();
  });

  it("detects duplicates by normalised name, code and equivalent factor", () => {
    const c = findUnitConflicts(
      { name_ar: "كيلو جرام", short_name: "KG", dimension_code: "MASS", factor_to_reference: 1000 },
      all,
    );
    expect(c.sameName?.id).toBe("kg");
    expect(c.sameShort?.id).toBe("kg");
    expect(c.equivalent?.id).toBe("kg");
    const twin = u({
      id: "kilo2",
      name: "Kilo",
      name_ar: "كيلو",
      short_name: "ك",
      factor_to_reference: 1000,
      is_system: false,
    });
    expect(findDuplicateUnitIds([...all, twin]).get("kilo2")?.id).toBe("kg");
  });

  it("keeps only active units in pickers unless a saved value needs one", () => {
    const off = u({ id: "off", is_active: false });
    expect(selectableUnits([gram, off]).map((x) => x.id)).toEqual(["g"]);
    expect(selectableUnits([gram, off], ["off"]).map((x) => x.id)).toEqual(["g", "off"]);
  });
});
