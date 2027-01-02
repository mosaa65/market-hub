import { formatQuantity, money, signedMoney, stripBidiMarks } from "../format";
import {
  formatFormalDateTime,
  formatRevisionVersion,
  setDigitPreference,
  toSystemDigits,
} from "../format-preferences";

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

let failures = 0;

function check(name: string, actual: unknown, expected: unknown) {
  if (actual === expected) {
    console.log(`  PASS  ${name}`);
    return;
  }
  failures++;
  console.error(`  FAIL  ${name}\n        expected ${expected}\n        actual   ${actual}`);
}

setDigitPreference("latin");
check("Latin quantity honours the preference", formatQuantity(1234.5), "1,234.5");
check(
  "Latin money does not inherit Arabic browser digits",
  /[0-9,]+(?:\.[0-9]+)?\u2069?$/.test(money(1234.5)) && !/[٠-٩]/.test(money(1234.5)),
  true,
);
const signedAmount = stripBidiMarks(signedMoney(1009, "YER", "+"));
check(
  "Arabic mode: currency precedes amount and the plus sign stays beside the number",
  signedAmount,
  "ر.ي\u00a0+1,009",
);
check(
  "Arabic mode: minus sign remains inside the isolated money value",
  stripBidiMarks(signedMoney(1009, "YER", "−")),
  "ر.ي\u00a0−1,009",
);
check(
  "Arabic mode: LRM isolates prevent Unicode Bidi from flipping Arabic currency right",
  signedMoney(1009, "YER"),
  "\u2066\u200eر.ي\u200e\u00a01,009\u2069",
);
values.set("lang_v2", "en");
check(
  "English mode: number precedes currency symbol with LRM isolation",
  signedMoney(1009, "USD"),
  "\u2066\u200e1,009\u00a0\u200e$\u200e\u2069",
);
check(
  "English mode: stripped string shows amount before currency and keeps sign on number",
  stripBidiMarks(signedMoney(1009, "YER", "−")),
  "−1,009\u00a0ر.ي",
);
values.delete("lang_v2");
check(
  "Latin date/time honours the preference",
  /[٠-٩]/.test(formatFormalDateTime("2026-11-04T13:05:00Z", { isRtl: true }).full),
  false,
);
check(
  "Date-only string renders YYYY/MM/DD with no time component",
  formatFormalDateTime("2026-11-17", { isRtl: true }).full,
  "2026/11/17",
);
check(
  "Date-only string omits time field",
  formatFormalDateTime("2026-11-17", { isRtl: true }).time,
  "",
);

setDigitPreference("arabic");
check("Arabic digits are applied only by the preference", toSystemDigits("1,234.5"), "١,٢٣٤.٥");
check("Arabic quantity honours the preference", formatQuantity(1234.5), "١,٢٣٤.٥");

// رقم النسخة: 1 هو الأصل، وكل تعديل/عكس يرفع الرقم ولا ينقص أبداً.
setDigitPreference("latin");
check("Original document version is v1", formatRevisionVersion(1), "v1");
check("Missing revision counts as v1", formatRevisionVersion(undefined), "v1");
check("Edited document shows v2", formatRevisionVersion(2), "v2");
check("Higher revisions keep counting", formatRevisionVersion("7"), "v7");
check("Invalid revision falls back to v1", formatRevisionVersion(0), "v1");

setDigitPreference("arabic");
check("Arabic digits apply to the version label", formatRevisionVersion(3), "v٣");

if (failures > 0) process.exit(1);
console.log("\n✅ format-preferences: all checks passed");
