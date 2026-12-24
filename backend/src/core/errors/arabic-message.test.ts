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

test("explains stock deletion failures with available and requested quantities", () => {
  assert.equal(
    toArabicMessage(
      "Insufficient stock for item 11111111-1111-4111-8111-111111111111 in warehouse 22222222-2222-4222-8222-222222222222: available 2.000, requested 5",
      "BUSINESS_RULE",
    ).message,
    "الكمية المتاحة (2.000) أقل من الكمية المطلوب خصمها (5) — لم يتم تنفيذ الحذف",
  );
  assert.equal(
    toArabicMessage("Batch 123 not found", "BUSINESS_RULE").message,
    "الدفعة غير موجودة أو سبق حذفها",
  );
});
