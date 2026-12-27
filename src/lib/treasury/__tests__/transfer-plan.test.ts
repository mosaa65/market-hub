import { describe, expect, it } from "vitest";
import { planTransfer } from "../transfer-plan";

const base = {
  fromKey: "cashbox:1",
  toKey: "account:2",
  fromCurrency: "YER",
  toCurrency: "YER",
  amount: 1000,
  toAmount: null,
  feeAmount: null,
  feeBorneBy: "sender" as const,
};

describe("planTransfer", () => {
  it("تحويل عادي صالح", () => {
    const p = planTransfer(base);
    expect(p.valid).toBe(true);
    expect(p.isExchange).toBe(false);
    expect(p.sourceOutflow.get("YER")).toBe(1000);
  });

  it("Y2: الوعاء نفسه بنفس العملة مرفوض، وبعملتين صرافة مقبولة", () => {
    expect(planTransfer({ ...base, toKey: "cashbox:1" }).issues).toContain(
      "same-vessel-same-currency",
    );
    const fx = planTransfer({ ...base, toKey: "cashbox:1", toCurrency: "USD", toAmount: 2 });
    expect(fx.valid).toBe(true);
    expect(fx.sameVessel).toBe(true);
    expect(fx.isExchange).toBe(true);
  });

  it("الصرافة تتطلب مبلغ الوجهة", () => {
    expect(planTransfer({ ...base, toCurrency: "USD" }).issues).toContain("to-amount-required");
  });

  it("Y9: عمولة المرسل تُضاف للخارج من المصدر بعملته", () => {
    const p = planTransfer({ ...base, feeAmount: 50 });
    expect(p.feeCurrency).toBe("YER");
    expect(p.sourceOutflow.get("YER")).toBe(1050);
  });

  it("Y9: عمولة المستلم بعملة الوجهة ولا تتجاوز الوارد", () => {
    const p = planTransfer({
      ...base,
      toCurrency: "USD",
      toAmount: 2,
      feeAmount: 2,
      feeBorneBy: "receiver",
    });
    expect(p.feeCurrency).toBe("USD");
    expect(p.issues).toContain("receiver-fee-exceeds-amount");
    expect(p.sourceOutflow.get("USD")).toBeUndefined();
  });

  it("Y9: عمولة طرف ثالث بلا أثر على الأوعية", () => {
    const p = planTransfer({ ...base, feeAmount: 30, feeBorneBy: "third_party" });
    expect(p.feeCurrency).toBeNull();
    expect(p.sourceOutflow.get("YER")).toBe(1000);
  });

  it("Y7: تنبيه عند تجاوز الرصيد المتاح بالعملة دون منع الإرسال", () => {
    const p = planTransfer({ ...base, feeAmount: 50, sourceAvailable: new Map([["YER", 1020]]) });
    expect(p.valid).toBe(true);
    expect(p.shortfalls).toEqual([
      { side: "source", currencyCode: "YER", required: 1050, available: 1020 },
    ]);
  });

  it("Y7: رصيد عملة أخرى لا يغطي عملة المصدر", () => {
    const p = planTransfer({
      ...base,
      fromCurrency: "USD",
      toCurrency: "YER",
      toAmount: 530,
      amount: 1,
      sourceAvailable: new Map([["YER", 999999]]),
    });
    expect(p.shortfalls[0]).toMatchObject({ currencyCode: "USD", available: 0 });
  });
});
