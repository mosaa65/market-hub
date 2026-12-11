/**
 * How to run:
 *   npx tsx src/lib/returns/__tests__/return-draft-validation.test.ts
 *
 * يثبّت قواعد التحقق في شاشة المرتجع: الفاتورة أولاً، التاريخ بين تاريخ
 * الفاتورة واليوم، والكميات ضمن المتاح وخطوة الوحدة.
 */
import assert from "node:assert/strict";
import { validateReturnDraft, type ReturnDraftLine } from "../return-draft-validation";

const invoice = { id: "inv-1", created_at: "2026-12-01T10:00:00Z", party_id: "sup-1" };
const line = (patch: Partial<ReturnDraftLine> = {}): ReturnDraftLine => ({
  invoice_item_id: "item-1",
  quantity: 2,
  available: 5,
  step: 1,
  ...patch,
});
const base = {
  kind: "purchase" as const,
  isRtl: false,
  invoice,
  partyId: "",
  warehouseId: "wh-1",
  returnDate: "2026-12-05",
  today: "2026-12-10",
  lines: [line()],
};

// 1) مسودة سليمة؛ المورد يُؤخذ من الفاتورة حتى لو لم يُختر يدوياً.
assert.equal(validateReturnDraft(base).valid, true);

// 2) بلا فاتورة.
{
  const r = validateReturnDraft({ ...base, invoice: null });
  assert.equal(r.valid, false);
  assert.ok(r.errors.invoice);
}

// 3) التاريخ قبل الفاتورة أو في المستقبل.
assert.ok(validateReturnDraft({ ...base, returnDate: "2026-11-30" }).errors.returnDate);
assert.ok(validateReturnDraft({ ...base, returnDate: "2026-12-11" }).errors.returnDate);
assert.equal(validateReturnDraft({ ...base, returnDate: "2026-12-01" }).valid, true);

// 4) لا كميات / تجاوز المتاح / خطوة غير صحيحة.
assert.ok(validateReturnDraft({ ...base, lines: [line({ quantity: 0 })] }).errors.lines);
assert.ok(validateReturnDraft({ ...base, lines: [line({ quantity: 6 })] }).errors.lines);
assert.ok(validateReturnDraft({ ...base, lines: [line({ quantity: 1.5 })] }).errors.lines);
assert.equal(
  validateReturnDraft({ ...base, lines: [line({ quantity: 2.5, available: 2.5 })] }).valid,
  true,
  "returning the exact available remainder is allowed even off-step",
);

// 5) أسطر بكمية صفر تُتجاهل ولا تمنع الحفظ.
assert.equal(
  validateReturnDraft({ ...base, lines: [line(), line({ quantity: 0, invoice_item_id: null })] })
    .valid,
  true,
);

// 6) مرتجع مشتريات لفاتورة بلا مورد.
assert.ok(validateReturnDraft({ ...base, invoice: { ...invoice, party_id: null } }).errors.party);
// مرتجع مبيعات يقبل عميلاً نقدياً (بلا طرف).
assert.equal(
  validateReturnDraft({ ...base, kind: "sales", invoice: { ...invoice, party_id: null } }).valid,
  true,
);

// 7) ترتيب الخطأ الأول.
assert.equal(
  validateReturnDraft({ ...base, returnDate: "2026-11-01", lines: [line({ quantity: 0 })] })
    .firstError,
  validateReturnDraft({ ...base, returnDate: "2026-11-01" }).errors.returnDate,
);

console.log("return-draft-validation: all assertions passed");
