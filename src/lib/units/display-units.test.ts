import { describe, expect, it } from "vitest";
import { buildStockDisplayUnits } from "./display-units";

describe("buildStockDisplayUnits", () => {
  it("does not repeat the base unit that product_uoms also lists", () => {
    const units = buildStockDisplayUnits(
      [
        { unit_id: "piece", label: "قطمة", factor_to_base: 1 },
        { unit_id: "bag", label: "كيس", factor_to_base: 10 },
      ],
      "قطمة",
      "piece",
    );
    expect(units.map((u) => u.label)).toEqual(["قطمة", "كيس"]);
    expect(units[0]).toMatchObject({ id: "", isBase: true, factor: 1 });
  });

  it("drops the base row even when the product unit id is unknown", () => {
    const units = buildStockDisplayUnits(
      [{ unit_id: "piece", label: "قطمة", factor_to_base: 1 }],
      "قطمة",
    );
    expect(units).toHaveLength(1);
  });

  it("removes repeated units and sorts packaging by factor", () => {
    const units = buildStockDisplayUnits(
      [
        { unit_id: "carton", label: "كرتون", factor_to_base: 24 },
        { unit_id: "box", label: "علبة", factor_to_base: 6 },
        { unit_id: "carton", label: "كرتون", factor_to_base: 24 },
        { unit_id: "carton2", label: " كرتون ", factor_to_base: 24 },
      ],
      "حبة",
      "piece",
    );
    expect(units.map((u) => `${u.label}:${u.factor}`)).toEqual(["حبة:1", "علبة:6", "كرتون:24"]);
  });

  it("uses the base uom label when the product has no unit label", () => {
    const units = buildStockDisplayUnits([{ unit_id: "kg", label: "كيلو", factor_to_base: 1 }], "");
    expect(units).toEqual([{ id: "", label: "كيلو", factor: 1, isBase: true }]);
  });

  it("ignores invalid factors", () => {
    const units = buildStockDisplayUnits([{ unit_id: "x", label: "س", factor_to_base: 0 }], "حبة");
    expect(units).toHaveLength(1);
  });
});
