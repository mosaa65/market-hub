import test from "node:test";
import assert from "node:assert/strict";
import {
  formatStatementDescription,
  formatStatementDescriptionText,
  stripDocumentNumbers,
} from "../format-description";
import type { StatementTransaction } from "../types";

function makeRow(overrides: Partial<StatementTransaction> = {}): StatementTransaction {
  return {
    id: "e1",
    index: 1,
    occurredAt: "2026-12-01T10:00:00Z",
    kind: "sale",
    debit: 1000,
    credit: 0,
    reference: "INV-2026-00012",
    description: null,
    referenceId: "inv-1",
    referenceType: "sales_invoice",
    sourceKind: "ledger",
    runningBalance: 1000,
    ...overrides,
  };
}

test("strips invoice, voucher, return codes and UUIDs", () => {
  assert.equal(stripDocumentNumbers("فاتورة بيع رقم: INV-2026-00012", "INV-2026-00012"), "");
  assert.equal(stripDocumentNumbers("فاتورة INV-2026-00012", "INV-2026-00012"), "");
  assert.equal(stripDocumentNumbers("مرتجع مبيعات رقم: SR-0042", "SR-0042"), "مرتجع مبيعات");
  assert.equal(
    stripDocumentNumbers("سند قبض #RV-001 — دفعة أولى", "RV-001"),
    "سند قبض — دفعة أولى",
  );
  assert.equal(
    stripDocumentNumbers(
      "مرجع 550e8400-e29b-41d4-a716-446655440000 دفعة تحت الحساب",
      null,
    ),
    "مرجع دفعة تحت الحساب",
  );
});

test("keeps meaningful reversal/edit reason without raw voucher number", () => {
  const result = formatStatementDescription(
    makeRow({
      kind: "adjustment",
      reference: "RV-0088",
      description: "عكس سند قبض RV-0088 للتعديل (مراجعة 2): خطأ في المبلغ",
    }),
    "customer",
    "ar",
  );
  assert.equal(result.primary, "عكس سند قبض للتعديل (مراجعة 2): خطأ في المبلغ");
  assert.ok(!result.primary.includes("RV-0088"));
});

test("formats sales invoice cleanly without repeating document number", () => {
  const result = formatStatementDescription(
    makeRow({
      description: "فاتورة بيع رقم: INV-2026-00012",
      meta: { paymentMethod: "credit" },
      details: {
        documentTotal: 1000,
        subtotal: 1000,
        discount: 0,
        tax: 0,
        paidAmount: 400,
        remainingAmount: 600,
        settlementStatus: "partial",
        itemsCount: 2,
        itemsQuantity: 5,
        itemsSummary: null,
        warehouse: null,
        treasury: null,
        counterparty: null,
        paymentReference: null,
        notes: "توصيل سريع",
        createdBy: null,
        dueDate: null,
        ageDays: null,
        currency: null,
      },
    }),
    "customer",
    "ar",
  );
  assert.equal(result.primary, "فاتورة بيع آجلة");
  assert.ok(result.secondary?.includes("مسددة جزئياً"));
  assert.ok(!formatStatementDescriptionText(
    makeRow({ description: "فاتورة بيع رقم: INV-2026-00012" }),
    "customer",
    "ar",
  ).includes("INV-2026-00012"));
});

test("summarizes payment allocation count without leaking invoice numbers", () => {
  const result = formatStatementDescription(
    makeRow({
      kind: "payment",
      debit: 0,
      credit: 500,
      reference: "RV-0005",
      description: "RV-0005",
      meta: {
        paymentMethod: "cash",
        appliedTo: [
          { invoiceId: "1", reference: "INV-100", amount: 300 },
          { invoiceId: "2", reference: "INV-101", amount: 200 },
        ],
      },
    }),
    "customer",
    "ar",
  );
  assert.equal(result.primary, "تحصيل دفعة من العميل");
  assert.ok(result.secondary?.includes("مسددة على فاتورتين"));
  assert.ok(!result.secondary?.includes("INV-100"));
});

test("preserves walk-in customer name and user note cleanly", () => {
  const result = formatStatementDescription(
    makeRow({
      kind: "sale",
      sourceKind: "informational",
      reference: "INV-2026-0050",
      description: "فاتورة نقدية — أحمد علي",
      meta: { walkInName: "أحمد علي", paymentMethod: "cash" },
    }),
    "customer",
    "ar",
  );
  assert.equal(result.primary, "فاتورة نقدية — أحمد علي");
  assert.ok(result.secondary?.includes("نقد"));
});
