/**
 * اختبارات تسوية المرتجعات (docs/returns/RETURNS_LOGIC_AUDIT.md — القسم 6).
 * التشغيل: npx tsx backend/src/core/database/__tests__/return-settlement.test.ts
 */
import { deepStrictEqual, throws, doesNotThrow } from "node:assert";
import { assertReturnDateNotBeforeInvoice, computeReturnSettlement } from "../return-settlement";

let failures = 0;
function check(label: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${label}`);
  } catch (error) {
    failures++;
    console.error(`✗ ${label}\n  ${(error as Error).message}`);
  }
}

check("T1 آجل غير مسدد: كل المرتجع يخفض الذمة ولا صرف نقدي", () =>
  deepStrictEqual(
    computeReturnSettlement({
      returnTotal: 300,
      invoiceTotal: 1000,
      invoicePaid: 0,
      toPartyCredit: false,
    }),
    { invoiceReduction: 300, partySettled: 300, cashRefund: 0 },
  ),
);

check("T2 مسدد بالكامل: المرتجع يُرد نقداً", () =>
  deepStrictEqual(
    computeReturnSettlement({
      returnTotal: 300,
      invoiceTotal: 1000,
      invoicePaid: 1000,
      toPartyCredit: false,
    }),
    { invoiceReduction: 0, partySettled: 0, cashRefund: 300 },
  ),
);

check("T3 مسدد جزئياً: الذمة أولاً ثم الزائد نقداً", () =>
  deepStrictEqual(
    computeReturnSettlement({
      returnTotal: 800,
      invoiceTotal: 1000,
      invoicePaid: 400,
      toPartyCredit: false,
    }),
    { invoiceReduction: 600, partySettled: 600, cashRefund: 200 },
  ),
);

check("رصيد دائن للطرف: لا شيء يمر بالصندوق", () =>
  deepStrictEqual(
    computeReturnSettlement({
      returnTotal: 800,
      invoiceTotal: 1000,
      invoicePaid: 400,
      toPartyCredit: true,
    }),
    { invoiceReduction: 600, partySettled: 800, cashRefund: 0 },
  ),
);

check("فاتورة مدفوعة بأكثر من إجماليها لا تعطي متبقياً سالباً", () =>
  deepStrictEqual(
    computeReturnSettlement({
      returnTotal: 100,
      invoiceTotal: 1000,
      invoicePaid: 1200,
      toPartyCredit: false,
    }),
    { invoiceReduction: 0, partySettled: 0, cashRefund: 100 },
  ),
);

check("مرتجع قبل تاريخ الفاتورة مرفوض", () =>
  throws(() => assertReturnDateNotBeforeInvoice("2026-01-01", "2026-01-05")),
);

check("نفس اليوم أو بعده مقبول", () => {
  doesNotThrow(() => assertReturnDateNotBeforeInvoice("2026-01-05", "2026-01-05"));
  doesNotThrow(() => assertReturnDateNotBeforeInvoice(null, "2026-01-05"));
});

if (failures > 0) {
  console.error(`\n${failures} test(s) failed`);
  process.exit(1);
}
