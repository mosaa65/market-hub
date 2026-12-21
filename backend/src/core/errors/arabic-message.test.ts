import { test } from "node:test";
import assert from "node:assert/strict";
import { toArabicMessage } from "./arabic-message";

const hasLatinWords = (text: string) => /[A-Za-z]{3,}/.test(text.replace(/\(NestJS\)/g, ""));

test("translates known split-payment database errors to Arabic", () => {
  for (const raw of [
    "A split payment document requires at least two tender rows",
    "Split tender total (900.00) must equal document paid amount (1000.00)",
  ]) {
    const out = toArabicMessage(raw, "CONFLICT").message;
    assert.ok(!hasLatinWords(out), `still English: ${out}`);
  }
});

test("never returns an English sentence for an unknown error", () => {
  const out = toArabicMessage("Something unexpected happened in the ledger", "INTERNAL").message;
  assert.ok(!hasLatinWords(out), `still English: ${out}`);
});

test("keeps Arabic messages unchanged", () => {
  const msg = "المبلغ من حساب العميل (50.00) يتجاوز الرصيد الدائن المتاح (0.00)";
  assert.equal(toArabicMessage(msg, "BUSINESS_RULE").message, msg);
});
