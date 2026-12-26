import { describe, expect, it } from "vitest";
import {
  expenseCategoryScope,
  expenseDescriptionHint,
  isCommonExpenseCategory,
} from "../category-catalog";

describe("expense category catalogue", () => {
  it("keeps common day-to-day items shown", () => {
    for (const [name_ar, account_code] of [
      ["إيجارات", "5313"],
      ["كهرباء ومياه", "5311"],
      ["اتصالات وإنترنت", "5312"],
      ["مواصلات ونقل", "5315"],
      ["صيانة وإصلاح", "5314"],
      ["مصروفات عمومية", "5411"],
    ]) {
      expect(isCommonExpenseCategory({ name_ar, account_code })).toBe(true);
    }
  });

  it("hides production, milling and payroll items without deleting them", () => {
    expect(expenseCategoryScope({ name_ar: "أجور مباشرة", account_code: "5251" })).toBe(
      "production",
    );
    expect(expenseCategoryScope({ name_ar: "وقود", account_costing_scope: "MANUFACTURING" })).toBe(
      "production",
    );
    expect(expenseCategoryScope({ name_ar: "مواد تعبئة وتغليف", account_code: "5316" })).toBe(
      "production",
    );
    expect(expenseCategoryScope({ name_ar: "طاقة الطحن", account_code: "5352" })).toBe("milling");
    expect(
      expenseCategoryScope({ name_ar: "صيانة", account_costing_scope: "MILLING_SERVICE" }),
    ).toBe("milling");
    expect(expenseCategoryScope({ name_ar: "رواتب", account_code: "5221" })).toBe("payroll");
    expect(expenseCategoryScope({ name_ar: "أجور تشغيل عامة", account_code: "5211" })).toBe(
      "payroll",
    );
  });

  it("suggests a matching description hint", () => {
    expect(expenseDescriptionHint({ name_ar: "ضيافة وأكل" }, true)).toContain("وجبة غداء");
    expect(
      expenseDescriptionHint({ name_ar: "اتصالات وإنترنت", account_code: "5312" }, true),
    ).toContain("رصيد");
    expect(expenseDescriptionHint({ name_ar: "بند خاص", account_code: "5313" }, true)).toContain(
      "إيجار",
    );
    expect(expenseDescriptionHint(null, true)).toBe("بيان المصروف...");
  });
});
