import { describe, expect, it } from "vitest";
import {
  FALLBACK_BASE_CURRENCY,
  displayBaseCurrency,
  normalizeCurrencyCode,
  pickCurrencyForWrite,
} from "../base-currency";

describe("العملة الأساسية (E3)", () => {
  it("ينظف الرمز ويعيد null للفارغ", () => {
    expect(normalizeCurrencyCode(" sar ")).toBe("SAR");
    expect(normalizeCurrencyCode("")).toBeNull();
    expect(normalizeCurrencyCode(null)).toBeNull();
  });

  it("العرض يستخدم عملة الإعدادات، والقيمة المؤقتة قبل التحميل فقط", () => {
    expect(displayBaseCurrency("SAR")).toBe("SAR");
    expect(displayBaseCurrency(undefined)).toBe(FALLBACK_BASE_CURRENCY);
  });

  it("الحفظ بلا عملة يأخذ العملة الأساسية من الإعدادات لا YER ثابتة", async () => {
    await expect(pickCurrencyForWrite(undefined, async () => "SAR")).resolves.toBe("SAR");
    await expect(pickCurrencyForWrite("usd", async () => "SAR")).resolves.toBe("USD");
  });

  it("يرفض الحفظ إذا لم تُحدَّد العملة الأساسية", async () => {
    await expect(
      pickCurrencyForWrite(null, async () => {
        throw new Error("missing base currency");
      }),
    ).rejects.toThrow("missing base currency");
  });
});
