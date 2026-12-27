/**
 * اختبارات صياغة سطر المتبقي في نافذة نجاح العملية.
 * التشغيل: npx tsx src/components/communication/__tests__/operation-success-summary.test.ts
 */
import assert from "node:assert/strict";
import {
  heroLabelFor,
  invoiceSettlementLine,
  partyBalanceLine,
  resolveDocumentKind,
  resolvePartyRole,
} from "../operation-success-summary";

// فاتورة بيع آجل جزئياً: المتبقي على العميل لا «على الفاتورة».
const sale = invoiceSettlementLine({
  total: 1000,
  paid: 400,
  remaining: 600,
  role: "customer",
  isAr: true,
});
assert.equal(sale.label, "المتبقي على العميل");
assert.equal(sale.value, 600);
assert.equal(sale.badge, "سداد جزئي");

// فاتورة مشتريات آجلة كاملاً: باقي للمورد.
const purchase = invoiceSettlementLine({
  total: 500,
  paid: 0,
  remaining: 500,
  role: "supplier",
  isAr: true,
});
assert.equal(purchase.label, "المتبقي للمورد");
assert.equal(purchase.badge, "آجل");

// فاتورة مسددة.
const paid = invoiceSettlementLine({
  total: 500,
  paid: 500,
  remaining: 0,
  role: "customer",
  isAr: true,
});
assert.equal(paid.value, null);
assert.equal(paid.badge, "مسددة بالكامل");

// سند قبض: رصيد العميل بعد السند.
assert.equal(
  partyBalanceLine({ balance: 250, role: "customer", isAr: true }).label,
  "المتبقي على العميل",
);
const credit = partyBalanceLine({ balance: -80, role: "customer", isAr: true });
assert.equal(credit.label, "رصيد دائن للعميل");
assert.equal(credit.badge, "له");

// سند صرف: رصيد المورد الموجب مستحق له وليس «عليه».
const supplierOwed = partyBalanceLine({ balance: 300, role: "supplier", isAr: true });
assert.equal(supplierOwed.label, "المتبقي للمورد");
assert.equal(supplierOwed.badge, "له");
const supplierOwes = partyBalanceLine({ balance: -120, role: "supplier", isAr: true });
assert.equal(supplierOwes.label, "المتبقي على المورد");
assert.equal(supplierOwes.badge, "عليه");

// الاستنتاج من نوع الحدث.
assert.equal(resolvePartyRole("supplier_payment_voucher"), "supplier");
assert.equal(resolvePartyRole("invoice_created"), "customer");
assert.equal(
  resolveDocumentKind({ event: "purchase_invoice_share", hasInvoice: true, hasPayment: true }),
  "purchase",
);
assert.equal(
  resolveDocumentKind({ event: "payment_received", hasInvoice: false, hasPayment: true }),
  "receipt",
);
assert.equal(heroLabelFor("supplier_payment", "out", true), "المبلغ المصروف");

console.log("operation-success-summary: all assertions passed");
