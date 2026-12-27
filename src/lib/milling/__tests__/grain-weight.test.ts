import { describe, expect, it } from "vitest";
import { deriveGrainKgFromBags } from "../grain-weight";

const base = { previousBags: 0, previousKg: "", balanceBags: 10, balanceKg: 500, capacityKg: 50 };

describe("deriveGrainKgFromBags", () => {
  it("uses the average bag weight for part of the balance", () => {
    expect(deriveGrainKgFromBags({ ...base, bags: 3 })).toBe("150");
  });
  it("takes the exact balance weight for all bags (no rounding over balance)", () => {
    expect(deriveGrainKgFromBags({ ...base, bags: 3, balanceBags: 3, balanceKg: 150.125 })).toBe(
      "150.125",
    );
  });
  it("falls back to bag capacity when the balance has no weight", () => {
    expect(deriveGrainKgFromBags({ ...base, bags: 2, balanceKg: 0 })).toBe("100");
  });
  it("clears the derived weight when bags are cleared", () => {
    expect(deriveGrainKgFromBags({ ...base, bags: 0, previousBags: 4, previousKg: "200" })).toBe(
      "",
    );
  });
  it("keeps a weight-only entry when there were no bags", () => {
    expect(deriveGrainKgFromBags({ ...base, bags: 0, previousKg: "75" })).toBe("75");
  });
});
