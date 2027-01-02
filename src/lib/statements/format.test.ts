import { afterEach, describe, expect, it } from "vitest";
import { setDigitPreference } from "@/lib/format-preferences";
import { fmtAmount, fmtMoney } from "./format";

const originalLocalStorage = globalThis.localStorage;

function useDigitPreference(style: "latin" | "arabic") {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { dispatchEvent: () => true },
  });
  setDigitPreference(style);
}

afterEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: originalLocalStorage,
  });
  delete (globalThis as { window?: unknown }).window;
});

describe("statement amount formatting", () => {
  it("uses configured Latin digits in amounts without a currency symbol", () => {
    useDigitPreference("latin");
    expect(fmtAmount(1234.5)).toBe("1,234.5");
    expect(fmtAmount(-450.5)).toBe("-450.5");
  });

  it("uses configured Arabic digits in amounts and explicit-symbol money", () => {
    useDigitPreference("arabic");
    expect(fmtAmount(1234.5)).toBe("١,٢٣٤.٥");
    expect(fmtAmount(-450.5)).toBe("-٤٥٠.٥");
    expect(fmtMoney(1234.5, "ر.ي")).toBe("\u2066\u200eر.ي\u200e\u00a0١,٢٣٤.٥\u2069");
    localStorage.setItem("lang_v2", "en");
    expect(fmtMoney(1234.5, "ر.ي")).toBe("\u2066\u200e١,٢٣٤.٥\u00a0\u200eر.ي\u200e\u2069");
  });

  it("shows zero without padding decimals", () => {
    useDigitPreference("arabic");
    expect(fmtAmount(0)).toBe("٠");
  });
});
