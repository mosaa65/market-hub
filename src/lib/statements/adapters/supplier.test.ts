import assert from "node:assert/strict";
import test from "node:test";
import { supplierLedgerRowToEntry } from "./supplier";

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "ledger-1",
  entry_type: "PAYMENT",
  debit: "125.50",
  credit: "0",
  occurred_at: "2026-12-16T10:00:00+03:00",
  note: "سند صرف",
  reference_id: "payment-1",
  reference_type: "supplier_payment",
  source_key: "SPAY-payment-1",
  ...overrides,
});

test("maps supplier ledger payments with supplier-side debit direction", () => {
  const entry = supplierLedgerRowToEntry(row(), "PV-0001");

  assert.equal(entry.kind, "payment");
  assert.equal(entry.debit, 125.5);
  assert.equal(entry.credit, 0);
  assert.equal(entry.reference, "PV-0001");
  assert.equal(entry.meta?.entitySource, "supplier_ledger");
});

test("keeps purchase invoice credits and opening adjustments from the ledger", () => {
  const invoice = supplierLedgerRowToEntry(
    row({
      entry_type: "PURCHASE_INVOICE",
      credit: "800",
      debit: "0",
      reference_type: "purchase_invoice",
    }),
    "PINV-0001",
  );
  const opening = supplierLedgerRowToEntry(
    row({
      entry_type: "OPENING_BALANCE",
      credit: "300",
      debit: "0",
      reference_type: "opening_balance",
    }),
  );

  assert.equal(invoice.kind, "sale");
  assert.equal(invoice.credit, 800);
  assert.equal(opening.kind, "adjustment");
  assert.equal(opening.credit, 300);
});

test("carries the original currency fields from the supplier ledger (item 14.6)", () => {
  const entry = supplierLedgerRowToEntry(
    row({
      entry_type: "PURCHASE_INVOICE",
      credit: "265000",
      debit: "0",
      reference_type: "purchase_invoice",
      currency_code: "usd",
      exchange_rate: "2650",
      original_amount: "100",
    }),
    "PINV-0002",
  );

  assert.equal(entry.currencyCode, "USD");
  assert.equal(entry.exchangeRate, 2650);
  assert.equal(entry.originalAmount, 100);
  // المبلغ الأساسي يبقى بلا تغيير.
  assert.equal(entry.credit, 265000);
});

test("leaves original currency fields null for legacy base-currency rows", () => {
  const entry = supplierLedgerRowToEntry(row());
  assert.equal(entry.currencyCode, null);
  assert.equal(entry.exchangeRate, null);
  assert.equal(entry.originalAmount, null);
});
