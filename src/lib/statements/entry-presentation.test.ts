import assert from "node:assert/strict";
import {
  documentStatusMeta,
  documentTypeLabel,
  fallbackPaymentMethodLabel,
  normalizePaymentMethodKey,
  resolveEntryDocumentLink,
  resolveLinkedInvoiceLink,
} from "./entry-presentation";

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
};

// 1. Payment method normalization & Arabic translation
test("normalizes uppercase and alias payment methods", () => {
  assert.equal(normalizePaymentMethodKey("CASH"), "cash");
  assert.equal(normalizePaymentMethodKey(" BANK_TRANSFER "), "bank_transfer");
  assert.equal(normalizePaymentMethodKey("bank"), "bank_transfer");
  assert.equal(normalizePaymentMethodKey("WALLET"), "mobile_money");
  assert.equal(normalizePaymentMethodKey("E_WALLET"), "mobile_money");
  assert.equal(normalizePaymentMethodKey("mobile_money"), "mobile_money");
  assert.equal(normalizePaymentMethodKey("account_credit"), "credit");
  assert.equal(normalizePaymentMethodKey("split"), "split");
  assert.equal(normalizePaymentMethodKey("CARD"), "card");
  assert.equal(normalizePaymentMethodKey("CHEQUE"), "cheque");
});

test("fallbackPaymentMethodLabel returns Arabic labels never raw English", () => {
  assert.equal(fallbackPaymentMethodLabel("CASH", "ar"), "نقداً (كاش)");
  assert.equal(fallbackPaymentMethodLabel("BANK_TRANSFER", "ar"), "تحويل بنكي");
  assert.equal(fallbackPaymentMethodLabel("wallet", "ar"), "محفظة إلكترونية");
  assert.equal(fallbackPaymentMethodLabel("credit", "ar"), "آجل (على الحساب)");
  assert.equal(fallbackPaymentMethodLabel("SPLIT", "ar"), "دفع مجزأ (متعدد الطرق)");
  assert.equal(fallbackPaymentMethodLabel("unknown_custom_id", "ar"), null);
});

// 2. Document statuses translated in Arabic and English
test("documentStatusMeta translates common statuses with tones", () => {
  assert.deepEqual(documentStatusMeta("POSTED", "ar"), { label: "مرحّل", tone: "success" });
  assert.deepEqual(documentStatusMeta("confirmed", "ar"), { label: "مؤكد", tone: "success" });
  assert.deepEqual(documentStatusMeta("partial", "ar"), { label: "مسدد جزئياً", tone: "warning" });
  assert.deepEqual(documentStatusMeta("draft", "ar"), { label: "مسودة", tone: "neutral" });
  assert.deepEqual(documentStatusMeta("cancelled", "ar"), { label: "ملغى", tone: "danger" });
  assert.deepEqual(documentStatusMeta("REVERSED", "ar"), { label: "معكوس", tone: "danger" });
  assert.deepEqual(documentStatusMeta("returned", "ar"), { label: "مرتجع بالكامل", tone: "info" });
  assert.equal(documentStatusMeta("POSTED", "en")?.label, "Posted");
  assert.equal(documentStatusMeta("", "ar"), null);
});

// 3. Document type labels
test("documentTypeLabel differentiates vouchers, refunds, splits, and transfer fees", () => {
  assert.equal(documentTypeLabel("sales_invoice", "ar"), "فاتورة مبيعات");
  assert.equal(documentTypeLabel("sales_invoice", "ar", { paymentSplit: true }), "دفعة مجزأة — فاتورة مبيعات");
  assert.equal(documentTypeLabel("customer_payment", "ar", { isRefund: true }), "سند رد مبلغ لعميل");
  assert.equal(documentTypeLabel("customer_payment", "ar"), "سند قبض من عميل");
  assert.equal(documentTypeLabel("treasury_voucher", "ar", { voucherType: "RECEIPT" }), "سند قبض خزينة عام");
  assert.equal(documentTypeLabel("treasury_voucher", "ar", { voucherType: "PAYMENT" }), "سند صرف خزينة عام");
  assert.equal(documentTypeLabel("treasury_transfer", "ar", { isTransferFee: true }), "عمولة تحويل مالي");
  assert.equal(documentTypeLabel("owner_drawing", "ar"), "سند مسحوبات المالك");
});

// 4. Route navigation links
test("resolveEntryDocumentLink maps every supported referenceType to a real route", () => {
  assert.deepEqual(
    resolveEntryDocumentLink({ referenceType: "sales_invoice", referenceId: "s-1" }, "ar")?.search,
    { invoiceId: "s-1" },
  );
  assert.equal(
    resolveEntryDocumentLink({ referenceType: "sales_invoice", referenceId: "s-1" }, "ar")?.to,
    "/sales",
  );
  assert.equal(
    resolveEntryDocumentLink({ referenceType: "purchase_invoice", referenceId: "p-1" }, "ar")?.to,
    "/purchases",
  );
  assert.deepEqual(
    resolveEntryDocumentLink({ referenceType: "sales_return", referenceId: "sr-1" }, "ar")?.search,
    { returnId: "sr-1" },
  );
  assert.equal(
    resolveEntryDocumentLink({ referenceType: "purchase_return", referenceId: "pr-1" }, "ar")?.to,
    "/purchase-returns",
  );
  assert.equal(resolveEntryDocumentLink({ referenceType: "customer_payment" }, "ar")?.to, "/payments");
  assert.equal(resolveEntryDocumentLink({ referenceType: "supplier_payment" }, "ar")?.to, "/payment-vouchers");
  assert.equal(resolveEntryDocumentLink({ referenceType: "supplier_refund" }, "ar")?.to, "/payment-vouchers");
  assert.equal(resolveEntryDocumentLink({ referenceType: "treasury_voucher" }, "ar")?.to, "/treasury");
  assert.equal(resolveEntryDocumentLink({ referenceType: "treasury_transfer" }, "ar")?.to, "/transfers");
  assert.equal(resolveEntryDocumentLink({ referenceType: "expense_payment" }, "ar")?.to, "/expenses");
  assert.equal(resolveEntryDocumentLink({ referenceType: "expense" }, "ar")?.to, "/expenses");
  assert.equal(resolveEntryDocumentLink({ referenceType: "owner_drawing" }, "ar")?.to, "/owner-drawings");
  assert.equal(resolveEntryDocumentLink({ referenceType: "unknown" }, "ar"), null);
});

// 5. Linked invoice link for returns/vouchers only
test("resolveLinkedInvoiceLink returns link for returns/vouchers and skips invoice entries", () => {
  const link = resolveLinkedInvoiceLink(
    {
      referenceType: "sales_return",
      referenceId: "sr-1",
      details: {
        linkedInvoiceId: "inv-99",
        linkedInvoiceNumber: "INV-0099",
        linkedInvoiceType: "sales",
      },
    },
    "ar",
  );
  assert.equal(link?.to, "/sales");
  assert.deepEqual(link?.search, { invoiceId: "inv-99" });
  assert.ok(link?.label.includes("INV-0099"));

  assert.equal(
    resolveLinkedInvoiceLink(
      {
        referenceType: "sales_invoice",
        referenceId: "inv-99",
        details: {
          linkedInvoiceId: "inv-99",
          linkedInvoiceNumber: "INV-0099",
          linkedInvoiceType: "sales",
        },
      },
      "ar",
    ),
    null,
  );
});

console.log(`entry-presentation.test.ts: ${passed}/${passed} passed`);
