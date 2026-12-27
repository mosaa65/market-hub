import { describe, expect, it } from "vitest";
import { cashSourceLabel, summarizeCashSources } from "./cash-source-health";

const ok = { error: null };
const fail = (message: string) => ({ error: { message } });

describe("summarizeCashSources — تحذير فشل مصادر الخزينة (E2-أ)", () => {
  it("لا تحذير عند نجاح كل المصادر", () => {
    const health = summarizeCashSources([
      { key: "customer_payments", result: ok, core: true },
      { key: "treasury_transfers", result: ok, core: false },
    ]);
    expect(health.failures).toEqual([]);
    expect(health.balancesIncomplete).toBe(false);
    expect(health.allCoreFailed).toBe(false);
    expect(health.warnings).toEqual([]);
  });

  it("فشل مصدر حركات يجعل الأرصدة ناقصة بدل قائمة فارغة صامتة", () => {
    const health = summarizeCashSources([
      { key: "customer_payments", result: ok, core: true },
      { key: "treasury_transfers", result: fail("permission denied"), core: false },
    ]);
    expect(health.balancesIncomplete).toBe(true);
    expect(health.allCoreFailed).toBe(false);
    expect(health.failures).toEqual([
      expect.objectContaining({
        key: "treasury_transfers",
        label: "التحويلات بين الأوعية",
        message: "permission denied",
        affectsBalances: true,
      }),
    ]);
    expect(health.warnings[0]).toContain("الأرصدة قد تكون ناقصة");
  });

  it("فشل مصدر مرجعي (أسماء) لا يُعد نقصاً في المبالغ", () => {
    const health = summarizeCashSources([
      { key: "customer_payments", result: ok, core: true },
      { key: "expense_categories", result: fail("timeout"), core: false },
    ]);
    expect(health.failures).toHaveLength(1);
    expect(health.balancesIncomplete).toBe(false);
  });

  it("فشل كل المصادر الأساسية يُبلَّغ كخطأ كامل", () => {
    const health = summarizeCashSources([
      { key: "customer_payments", result: fail("x"), core: true },
      { key: "supplier_payments", result: fail("y"), core: true },
      { key: "cashboxes", result: ok, core: false },
    ]);
    expect(health.allCoreFailed).toBe(true);
  });

  it("رسالة افتراضية عند خطأ بلا نص، وأسماء إنجليزية عند الطلب", () => {
    const health = summarizeCashSources(
      [{ key: "supplier_payments", result: { error: {} }, core: true }],
      "en",
    );
    expect(health.failures[0].message).toBe("Unknown error");
    expect(health.failures[0].label).toBe("Supplier payments");
    expect(cashSourceLabel("unknown_table")).toBe("unknown_table");
  });
});
