/**
 * How to run:
 *   npx tsx src/lib/returns/__tests__/return-settlement-options.test.ts
 *
 * يثبّت قاعدة التسوية في شاشة المرتجع لتطابق الخادم:
 * ذمة الطرف على الفاتورة أولاً، والزائد فقط يُصرف أو يبقى رصيداً.
 */
import assert from "node:assert/strict";
import { deriveReturnSettlement, refundMethodForRequest } from "../return-settlement-options";
import { invoicePaymentState, previewReturnSettlement } from "../create-return";

// 1) فاتورة آجل غير مسددة: المرتجع كله يُخصم من الحساب، بلا صرف ولا اختيار.
{
  const v = deriveReturnSettlement({
    returnTotal: 400,
    invoiceTotal: 1000,
    invoicePaid: 0,
    excessMode: "refund",
  });
  assert.equal(v.reduce, 400);
  assert.equal(v.excess, 0);
  assert.equal(v.needsExcessChoice, false);
  assert.equal(v.cashRefund, 0);
  assert.equal(v.requiresPaymentRouting, false);
  assert.equal(refundMethodForRequest(v, "cash"), "credit");
}

// 2) فاتورة مسددة بالكامل + صرف: كل المرتجع نقدي.
{
  const v = deriveReturnSettlement({
    returnTotal: 400,
    invoiceTotal: 1000,
    invoicePaid: 1000,
    excessMode: "refund",
  });
  assert.equal(v.reduce, 0);
  assert.equal(v.cashRefund, 400);
  assert.equal(v.requiresPaymentRouting, true);
  assert.equal(refundMethodForRequest(v, "bank_transfer"), "bank_transfer");
}

// 3) مسددة جزئياً: الجزء المفتوح من الحساب والزائد فقط نقداً.
{
  const v = deriveReturnSettlement({
    returnTotal: 700,
    invoiceTotal: 1000,
    invoicePaid: 600,
    excessMode: "refund",
  });
  assert.equal(v.open, 400);
  assert.equal(v.reduce, 400);
  assert.equal(v.excess, 300);
  assert.equal(v.cashRefund, 300);
  assert.equal(v.partyCredit, 0);
}

// 4) الزائد كرصيد دائن: لا صرف، ويُرسل «credit».
{
  const v = deriveReturnSettlement({
    returnTotal: 700,
    invoiceTotal: 1000,
    invoicePaid: 600,
    excessMode: "credit",
  });
  assert.equal(v.cashRefund, 0);
  assert.equal(v.partyCredit, 300);
  assert.equal(v.requiresPaymentRouting, false);
  assert.equal(refundMethodForRequest(v, "cash"), "credit");
}

// 5) التطابق مع معاينة الخادم.
for (const [ret, tot, paid] of [
  [250, 1000, 0],
  [250, 1000, 900],
  [1000, 1000, 1000],
  [0.1 + 0.2, 1, 0.5],
] as const) {
  const v = deriveReturnSettlement({
    returnTotal: ret,
    invoiceTotal: tot,
    invoicePaid: paid,
    excessMode: "refund",
  });
  const s = previewReturnSettlement({
    returnTotal: ret,
    invoiceTotal: tot,
    invoicePaid: paid,
    toPartyCredit: false,
  });
  assert.equal(v.reduce, s.partySettled);
  assert.equal(v.cashRefund, s.cashRefund);
}

// 6) شارة حالة السداد.
assert.equal(invoicePaymentState(1000, 0), "unpaid");
assert.equal(invoicePaymentState(1000, 400), "partial");
assert.equal(invoicePaymentState(1000, 1000), "paid");

console.log("return-settlement-options: all assertions passed");
