import assert from "node:assert/strict";
import {
  computeInvoiceFinancialBreakdown,
  computeInvoiceReturnQuantitiesSummary,
  formatReturnSummaryLine,
  getDocumentStatusMeta,
  getPaymentStatusMeta,
  resolveInvoiceStatusBreakdown,
} from "../invoice-status";

// 1. Matrix coverage: No return -> confirmed + paid/partial/unpaid
{
  const paid = resolveInvoiceStatusBreakdown({ status: "confirmed", total: 500, paid: 500 });
  assert.equal(paid.documentStatus, "confirmed");
  assert.equal(paid.paymentStatus, "paid");
  assert.equal(paid.canCollect, false);
  assert.equal(paid.canEdit, true);
  assert.equal(paid.canReturn, true);

  const partial = resolveInvoiceStatusBreakdown({ status: "confirmed", total: 500, paid: 150 });
  assert.equal(partial.documentStatus, "confirmed");
  assert.equal(partial.paymentStatus, "partial");
  assert.equal(partial.financials.remainingDue, 350);
  assert.equal(partial.canCollect, true);

  const unpaid = resolveInvoiceStatusBreakdown({ status: "confirmed", total: 500, paid: 0 });
  assert.equal(unpaid.documentStatus, "confirmed");
  assert.equal(unpaid.paymentStatus, "unpaid");
  assert.equal(unpaid.financials.remainingDue, 500);
  assert.equal(unpaid.canCollect, true);
}

// 2. Partial return stays independent of payment status across unpaid / partial / paid
{
  // Credit invoice (total 500, cashPaid 0) + partial return 200 (backend added 200 to db.paid)
  const partialReturnUnpaid = resolveInvoiceStatusBreakdown({
    status: "confirmed",
    payment_status: "partial",
    total: 500,
    paid: 200,
    returns: [{ id: "r1", total: 200 }],
  });
  assert.equal(partialReturnUnpaid.documentStatus, "partial_return");
  assert.equal(
    partialReturnUnpaid.paymentStatus,
    "unpaid",
    "return debt reduction alone must not mark remaining net balance as paid or partial cash payment",
  );
  assert.equal(partialReturnUnpaid.financials.originalTotal, 500);
  assert.equal(partialReturnUnpaid.financials.returnsTotal, 200);
  assert.equal(partialReturnUnpaid.financials.netAfterReturn, 300);
  assert.equal(partialReturnUnpaid.financials.netSettled, 0);
  assert.equal(partialReturnUnpaid.financials.remainingDue, 300);
  assert.equal(partialReturnUnpaid.canCollect, true);
  assert.equal(partialReturnUnpaid.canReturn, true);

  // Partial payment (100 cash) + partial return 200 -> db.paid = 300
  const partialReturnPartialPay = resolveInvoiceStatusBreakdown({
    status: "confirmed",
    total: 500,
    paid: 300,
    returns: [{ id: "r1", total: 200 }],
  });
  assert.equal(partialReturnPartialPay.documentStatus, "partial_return");
  assert.equal(partialReturnPartialPay.paymentStatus, "partial");
  assert.equal(partialReturnPartialPay.financials.netAfterReturn, 300);
  assert.equal(partialReturnPartialPay.financials.netSettled, 100);
  assert.equal(partialReturnPartialPay.financials.remainingDue, 200);

  // Paid invoice (500 cash) + partial return 200 -> db.paid = 500
  const partialReturnPaid = resolveInvoiceStatusBreakdown({
    status: "confirmed",
    total: 500,
    paid: 500,
    returns: [{ id: "r1", total: 200 }],
  });
  assert.equal(partialReturnPaid.documentStatus, "partial_return");
  assert.equal(partialReturnPaid.paymentStatus, "paid");
  assert.equal(partialReturnPaid.financials.netAfterReturn, 300);
  assert.equal(partialReturnPaid.financials.netSettled, 300);
  assert.equal(partialReturnPaid.financials.remainingDue, 0);
  assert.equal(partialReturnPaid.canCollect, false);
}

// 3. Fully returned invoice: explicit 'مرتجعة بالكامل' + 'مغلقة بالمرتجع', actions blocked
{
  const fullyReturned = resolveInvoiceStatusBreakdown({
    status: "returned",
    payment_status: "paid",
    total: 500,
    paid: 500,
    returns: [{ id: "r1", total: 500 }],
  });
  assert.equal(fullyReturned.documentStatus, "fully_returned");
  assert.equal(fullyReturned.paymentStatus, "closed_by_return");
  assert.equal(fullyReturned.canCollect, false);
  assert.equal(fullyReturned.canEdit, false);
  assert.equal(fullyReturned.canReturn, false);
  assert.equal(getDocumentStatusMeta(fullyReturned.documentStatus, "ar").label, "مرتجعة بالكامل");
  assert.equal(getPaymentStatusMeta(fullyReturned.paymentStatus, "ar").label, "مغلقة بالمرتجع");
}

// 4. Exact return quantities computation and strict non-guessing fallback
{
  const exactSummary = computeInvoiceReturnQuantitiesSummary({
    invoiceItems: [
      {
        id: "line-1",
        product_id: "p1",
        quantity: 5,
        entered_quantity: 5,
        uom_conversion_factor: 1,
      },
    ],
    returns: [{ id: "ret-1", total: 120 }],
    returnItems: [{ return_id: "ret-1", invoice_item_id: "line-1", product_id: "p1", quantity: 2 }],
  });
  assert.equal(exactSummary.hasExactQuantities, true);
  assert.equal(exactSummary.originalQuantity, 5);
  assert.equal(exactSummary.returnedQuantity, 2);
  assert.equal(exactSummary.remainingReturnableQuantity, 3);
  assert.equal(exactSummary.returnsTotal, 120);
  assert.equal(exactSummary.isFullyReturned, false);

  const formatted = formatReturnSummaryLine({
    documentStatus: "partial_return",
    summary: exactSummary,
    lang: "ar",
    formatNumber: (n) => String(n),
    formatAmount: (n) => String(n),
  });
  assert.equal(
    formatted,
    "مرتجع جزئي — أُعيد 2 من 5 وحدات — قيمة المرتجعات 120 — المتبقي القابل للمرتجع 3 وحدات",
  );

  // Incomplete return items -> MUST NOT guess quantities!
  const missingItemsSummary = computeInvoiceReturnQuantitiesSummary({
    invoiceItems: [{ id: "line-1", product_id: "p1", quantity: 5 }],
    returns: [{ id: "ret-1", total: 120 }],
    returnItems: [],
  });
  assert.equal(missingItemsSummary.hasExactQuantities, false);
  assert.equal(missingItemsSummary.inexactReason, "missing_return_items");

  const fallbackText = formatReturnSummaryLine({
    documentStatus: "partial_return",
    summary: missingItemsSummary,
    lang: "ar",
    formatNumber: (n) => String(n),
    formatAmount: (n) => String(n),
  });
  assert.equal(fallbackText, "مرتجع جزئي");

  // Ambiguous legacy return item matching duplicate product lines -> MUST NOT guess!
  const ambiguousSummary = computeInvoiceReturnQuantitiesSummary({
    invoiceItems: [
      { id: "line-1", product_id: "p1", quantity: 2 },
      { id: "line-2", product_id: "p1", quantity: 3 },
    ],
    returns: [{ id: "ret-1", total: 60 }],
    returnItems: [{ return_id: "ret-1", invoice_item_id: null, product_id: "p1", quantity: 1 }],
  });
  assert.equal(ambiguousSummary.hasExactQuantities, false);
  assert.equal(ambiguousSummary.inexactReason, "unmatched_return_items");
}

// 5. Financial breakdown consistency for cancelled / draft
{
  const cancelled = computeInvoiceFinancialBreakdown({ status: "cancelled", total: 400, paid: 0 });
  assert.equal(cancelled.remainingDue, 0);
  assert.equal(cancelled.originalTotal, 400);
}

console.log("invoice-status.test.ts: all assertions passed");
