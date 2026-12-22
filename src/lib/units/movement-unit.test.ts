import { describe, expect, it } from "vitest";
import {
  formatMovementUnit,
  isMissingMovementUnitSchema,
  movementUnitInfo,
  resolveMovementUnit,
} from "./movement-unit";

const carton = { name: "Carton", name_ar: "كرتون", short_name: "ctn" };

describe("movementUnitInfo", () => {
  it("يعيد وحدة الحركة وكميتها المُدخلة ومعاملها", () => {
    const info = movementUnitInfo(
      { quantity: -24, entered_quantity: 2, uom_conversion_factor: 12, uom: carton },
      true,
    );
    expect(info).toEqual({ enteredQuantity: 2, unitName: "كرتون", factor: 12 });
    expect(formatMovementUnit(info)).toBe("2 كرتون × 12");
  });

  it("يستخدم الاسم الإنجليزي خارج العربية ويحذف المعامل 1", () => {
    const info = movementUnitInfo(
      { quantity: 3, entered_quantity: "3", uom_conversion_factor: "1", uom: carton },
      false,
    );
    expect(formatMovementUnit(info)).toBe("3 Carton");
  });

  it("يعيد null لحركة بلا لقطة وحدة (تسوية أو سابقة للترحيل)", () => {
    expect(movementUnitInfo({ quantity: 5 }, true)).toBeNull();
    expect(
      movementUnitInfo(
        { quantity: 5, entered_quantity: 0, uom_conversion_factor: 1, uom: carton },
        true,
      ),
    ).toBeNull();
    expect(
      movementUnitInfo(
        { quantity: 5, entered_quantity: 5, uom_conversion_factor: 1, uom: null },
        true,
      ),
    ).toBeNull();
    expect(formatMovementUnit(null)).toBeNull();
  });
});

describe("isMissingMovementUnitSchema", () => {
  it("يتعرّف على غياب الأعمدة أو العلاقة قبل الترحيل", () => {
    expect(isMissingMovementUnitSchema({ code: "42703", message: "column does not exist" })).toBe(
      true,
    );
    expect(
      isMissingMovementUnitSchema({
        code: "PGRST200",
        message: "Could not find a relationship between 'stock_movements' and 'units'",
      }),
    ).toBe(true);
    expect(
      isMissingMovementUnitSchema({ message: "column stock_movements.uom_id does not exist" }),
    ).toBe(true);
  });

  it("لا يبتلع أخطاء أخرى", () => {
    expect(isMissingMovementUnitSchema({ code: "42501", message: "permission denied" })).toBe(
      false,
    );
    expect(isMissingMovementUnitSchema(null)).toBe(false);
  });
});

describe("resolveMovementUnit", () => {
  const piece = { name: "Piece", name_ar: "حبة", short_name: "pc" };

  it("يعرض وحدة المستند وكميتها بالإشارة", () => {
    expect(
      resolveMovementUnit(
        { quantity: -24, entered_quantity: 2, uom_conversion_factor: 12, uom: carton },
        true,
        piece,
      ),
    ).toEqual({ unitName: "كرتون", enteredQuantity: -2, factor: 12, fromSnapshot: true });
  });

  it("لا يكرر الكمية عندما تكون الحركة بوحدة الأساس", () => {
    expect(
      resolveMovementUnit(
        { quantity: 5, entered_quantity: 5, uom_conversion_factor: 1, uom: piece },
        true,
        piece,
      ),
    ).toEqual({ unitName: "حبة", enteredQuantity: null, factor: null, fromSnapshot: true });
  });

  it("يرجع إلى وحدة الأساس للحركات القديمة بلا لقطة", () => {
    expect(resolveMovementUnit({ quantity: 7 }, false, piece)).toEqual({
      unitName: "Piece",
      enteredQuantity: null,
      factor: null,
      fromSnapshot: false,
    });
    expect(resolveMovementUnit({ quantity: 7 }, true, null)).toBeNull();
  });
});
