import { describe, expect, it } from "vitest";
import { expenseCategoryVisual } from "../category-visual";
import { lineAmount } from "@/components/expenses/expense-lines-grid";

describe("expenseCategoryVisual", () => {
  it("assigns a dedicated icon and colour by expense type", () => {
    expect(expenseCategoryVisual({ name_ar: "كهرباء المحل" }).key).toBe("utilities");
    expect(expenseCategoryVisual({ name_ar: "إيجار المستودع" }).key).toBe("rent");
    expect(expenseCategoryVisual({ name_ar: "وقود السيارة" }).key).toBe("fuel");
    expect(expenseCategoryVisual({ name_ar: "باقة إنترنت" }).key).toBe("telecom");
    expect(expenseCategoryVisual({ name_ar: "صيانة المعدات" }).key).toBe("maintenance");
  });

  it("falls back to the account code, then to a stable generic look", () => {
    expect(expenseCategoryVisual({ name_ar: "بند خاص", account_code: "5313" }).key).toBe("rent");
    const a = expenseCategoryVisual({ name_ar: "بند غريب" });
    const b = expenseCategoryVisual({ name_ar: "بند غريب" });
    expect(a.key).toBe("general");
    expect(a.gradient).toBe(b.gradient);
  });
});

describe("expense lineAmount", () => {
  it("treats an empty quantity as 1 and rounds to cents", () => {
    expect(lineAmount({ quantity: "", unit_price: "1500" })).toBe(1500);
    expect(lineAmount({ quantity: "3", unit_price: "33.335" })).toBe(100.01);
    expect(lineAmount({ quantity: "2", unit_price: "" })).toBe(0);
  });
});
