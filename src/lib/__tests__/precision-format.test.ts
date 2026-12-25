import { describe, it, expect, beforeEach } from "vitest";
import { formatAmountNumber, formatSystemNumber, hasRealFraction } from "@/lib/format-preferences";
import { moneyCell } from "@/lib/format";
import {
  __resetNumberFormatForTests,
  applyNumberFormatSettings,
  currencyMinorUnits,
  getDisplayDecimals,
  normalizeNumberFormat,
  registerCurrencyDecimals,
  syncNumberFormatFromCompanyRow,
} from "@/lib/number-format-settings";

describe("display precision — max places, never padding zeros", () => {
  beforeEach(() => {
    __resetNumberFormatForTests();
    applyNumberFormatSettings({ maxDecimals: 2, source: "fixed" });
  });

  it("2 places (spec table)", () => {
    expect(formatAmountNumber(1500)).toBe("1,500");
    expect(formatAmountNumber("1500.00")).toBe("1,500");
    expect(formatAmountNumber(1500.5)).toBe("1,500.5");
    expect(formatAmountNumber(1500.75)).toBe("1,500.75");
    expect(formatAmountNumber(1500.5678)).toBe("1,500.57");
    expect(formatAmountNumber(12.5)).toBe("12.5");
    expect(formatAmountNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatAmountNumber(1.005)).toBe("1.01");
    expect(formatAmountNumber(-0.001)).toBe("0");
    expect(moneyCell(1234567.5)).toBe("1,234,567.5");
    expect(formatSystemNumber(2000.34568)).toBe("2,000.35");
  });

  it("4 places", () => {
    applyNumberFormatSettings({ maxDecimals: 4, source: "fixed" });
    expect(formatAmountNumber(1500)).toBe("1,500");
    expect(formatAmountNumber(1500.5)).toBe("1,500.5");
    expect(formatAmountNumber(1500.5678)).toBe("1,500.5678");
    expect(formatAmountNumber(43000 / 24)).toBe("1,791.6667");
  });

  it("0 places", () => {
    applyNumberFormatSettings({ maxDecimals: 0, source: "fixed" });
    expect(formatAmountNumber(1500.5)).toBe("1,501");
    expect(formatAmountNumber(1500.49)).toBe("1,500");
  });

  it("explicit override keeps storage precision available", () => {
    expect(formatAmountNumber(0.000333333, { maxDecimals: 9 })).toBe("0.000333333");
    expect(formatAmountNumber(-1234.123456789, { maxDecimals: 9 })).toBe("-1,234.123456789");
    expect(hasRealFraction(5000)).toBe(false);
  });

  it("currency mode follows the decimals set in the currency catalogue", () => {
    applyNumberFormatSettings({ maxDecimals: 2, source: "currency" });
    // المستخدم ضبط الريال اليمني بلا كسور والدولار بثلاث منازل في كتالوج العملات.
    registerCurrencyDecimals([
      { code: "YER", decimal_places: 0 },
      { code: "usd", decimal_places: 3 },
    ]);
    expect(getDisplayDecimals("YER")).toBe(0);
    expect(formatAmountNumber(1500.6, { currency: "YER" })).toBe("1,501");
    expect(formatAmountNumber(10.12345, { currency: "USD" })).toBe("10.123");
    // عملة غير مسجّلة تعود إلى المعيار الدولي.
    expect(getDisplayDecimals("KWD")).toBe(3);
    // الوضع الثابت لا يتأثر بالكتالوج.
    applyNumberFormatSettings({ maxDecimals: 2, source: "fixed" });
    expect(getDisplayDecimals("USD")).toBe(2);
  });

  it("currency-aware places do not assume 2 for every currency", () => {
    applyNumberFormatSettings({ maxDecimals: 2, source: "currency" });
    expect(currencyMinorUnits("KWD")).toBe(3);
    expect(currencyMinorUnits("JPY")).toBe(0);
    expect(currencyMinorUnits("YER")).toBe(2);
    expect(getDisplayDecimals("KWD")).toBe(3);
    expect(formatAmountNumber(10.12345, { currency: "KWD" })).toBe("10.123");
    expect(formatAmountNumber(1500.6, { currency: "JPY" })).toBe("1,501");
  });

  it("settings are clamped and read from company_settings.catalog_modules", () => {
    expect(normalizeNumberFormat({ maxDecimals: 12 }).maxDecimals).toBe(6);
    expect(normalizeNumberFormat({ maxDecimals: -3 }).maxDecimals).toBe(0);
    expect(normalizeNumberFormat(null)).toEqual({ maxDecimals: 2, source: "fixed" });
    syncNumberFormatFromCompanyRow({ catalog_modules: { numberFormat: { maxDecimals: 3 } } });
    expect(formatAmountNumber(1.23456)).toBe("1.235");
    // صف بلا إعداد لا يمسح الإعداد الحالي
    syncNumberFormatFromCompanyRow({ catalog_modules: {} });
    expect(formatAmountNumber(1.23456)).toBe("1.235");
  });

  it("display never changes the value used by calculations", () => {
    const unit = 43000 / 24;
    const shown = formatAmountNumber(unit);
    expect(shown).toBe("1,791.67");
    // الحساب يستخدم القيمة الخام، لا المعروضة
    expect(Math.round(unit * 24 * 1e6) / 1e6).toBe(43000);
  });
});
