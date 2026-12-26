import { describe, expect, it } from "vitest";
import { compactPatch, normalizeIso, planVesselSteps } from "../vessel-mutations";

const active = { is_active: true, is_default: false };
const activeDefault = { is_active: true, is_default: true };
const inactive = { is_active: false, is_default: false };

describe("planVesselSteps (E4 — عقد Y10)", () => {
  it("تعديل بيانات فقط: خطوة update واحدة", () => {
    expect(planVesselSteps(active, { is_active: true, is_default: false }, true)).toEqual([
      { op: "update" },
    ]);
  });

  it("تعيين افتراضي: update ثم set-default", () => {
    expect(planVesselSteps(active, { is_active: true, is_default: true }, true)).toEqual([
      { op: "update" },
      { op: "set-default" },
    ]);
  });

  it("لا يعيد set-default لوعاء افتراضي أصلاً", () => {
    expect(planVesselSteps(activeDefault, { is_default: true }, false)).toEqual([]);
  });

  it("لا يوجد إلغاء افتراضي في العقد: is_default=false يُتجاهل", () => {
    expect(planVesselSteps(activeDefault, { is_default: false }, false)).toEqual([]);
  });

  it("التعطيل: البيانات أولاً ثم set-active(false) ويتجاهل طلب الافتراضي", () => {
    expect(planVesselSteps(active, { is_active: false, is_default: true }, true)).toEqual([
      { op: "update" },
      { op: "set-active", isActive: false },
    ]);
  });

  it("لا يعيد تعطيل وعاء معطّل (الخادم كان سيعيد فحص الرصيد)", () => {
    expect(planVesselSteps(inactive, { is_active: false }, false)).toEqual([]);
  });

  it("التفعيل ثم الافتراضي: set-active(true) قبل set-default", () => {
    expect(planVesselSteps(inactive, { is_active: true, is_default: true }, false)).toEqual([
      { op: "set-active", isActive: true },
      { op: "set-default" },
    ]);
  });

  it("وعاء غير موجود في الكاش: التعطيل يُرسل دائماً", () => {
    expect(planVesselSteps(null, { is_active: false }, false)).toEqual([
      { op: "set-active", isActive: false },
    ]);
  });
});

describe("compactPatch / normalizeIso", () => {
  it("يحذف undefined ويُبقي null (null = مسح الحقل)", () => {
    expect(compactPatch({ a: undefined, b: null, c: "x" })).toEqual({ b: null, c: "x" });
  });

  it("يقبل ISO من 3 أحرف فقط", () => {
    expect(normalizeIso(" usd ")).toBe("USD");
    expect(normalizeIso("ر.ي")).toBeUndefined();
    expect(normalizeIso(null)).toBeUndefined();
  });
});
