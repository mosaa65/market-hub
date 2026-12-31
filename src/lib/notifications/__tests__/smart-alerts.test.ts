import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBatchExpiryAlerts,
  buildCashAlerts,
  buildSensitiveInvoiceAuditAlerts,
  buildStagnantProductAlerts,
} from "../smart-alerts";

test("builds batch expiry alerts for expired and soon-to-expire batches only", () => {
  const products = new Map([["p1", { id: "p1", name: "Milk", name_ar: "حليب" }]]);
  const alerts = buildBatchExpiryAlerts(
    [
      { id: "b1", product_id: "p1", batch_number: "A1", expiry_date: "2026-12-20", quantity: 5 },
      { id: "b2", product_id: "p1", batch_number: "A2", expiry_date: "2027-01-03", quantity: 10 },
      { id: "b3", product_id: "p1", batch_number: "A3", expiry_date: "2027-01-20", quantity: 8 },
      { id: "b4", product_id: "p1", batch_number: "A4", expiry_date: "2027-06-01", quantity: 20 },
      { id: "b5", product_id: "p1", batch_number: "A5", expiry_date: "2026-12-20", quantity: 0 },
    ],
    products,
    { today: "2026-12-29", warningDays: 30, isAr: true },
  );

  assert.equal(alerts.length, 3);
  assert.equal(alerts[0].severity, "danger");
  assert.equal(alerts[1].severity, "danger");
  assert.equal(alerts[2].severity, "warn");
  assert.equal(alerts[0].date, "2026-12-20");
});

test("builds stagnant product alerts only for positive stock beyond threshold", () => {
  const alerts = buildStagnantProductAlerts(
    [
      { id: "p1", name: "Old Item", name_ar: "صنف راكد", created_at: "2026-01-01T00:00:00Z" },
      { id: "p2", name: "Active Item", name_ar: "صنف نشط", created_at: "2026-01-01T00:00:00Z" },
      { id: "p3", name: "Zero Stock", name_ar: "صنف صفر", created_at: "2026-01-01T00:00:00Z" },
    ],
    new Map([
      ["p1", 12],
      ["p2", 5],
      ["p3", 0],
    ]),
    new Map([
      ["p1", "2026-09-01"],
      ["p2", "2026-12-20"],
    ]),
    { today: "2026-12-29", stagnantDays: 60, isAr: true },
  );

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].id, "stagnant-p1");
  assert.equal(alerts[0].severity, "warn");
  assert.equal(alerts[0].kind, "stagnant");
});

test("builds cash variance alerts without summing currencies and flags low/negative cashboxes", () => {
  const alerts = buildCashAlerts(
    [
      {
        id: "s1",
        session_number: "CS-10",
        closed_at: "2026-12-28T18:00:00Z",
        cashbox: { name_ar: "الصندوق الرئيسي" },
        variances: [
          { currency_code: "YER", expected: 10000, counted: 9500, variance: -500 },
          { currency_code: "SAR", expected: 200, counted: 210, variance: 10 },
        ],
      },
      {
        id: "s2",
        session_number: "CS-11",
        closed_at: "2026-12-28T19:00:00Z",
        variances: [{ currency_code: "YER", expected: 1000, counted: 1000, variance: 0 }],
      },
    ],
    [
      { id: "c1", name_ar: "خزينة الفرع", account_id: "acc1", is_active: true },
      { id: "c2", name_ar: "خزينة احتياطية", account_id: "acc2", is_active: true },
      { id: "c3", name_ar: "خزينة قوية", account_id: "acc3", is_active: true },
    ],
    new Map([
      ["acc1", -50],
      ["acc2", 300],
      ["acc3", 5000],
    ]),
    { lowBalanceThreshold: 500, isAr: true, today: "2026-12-29" },
  );

  assert.equal(alerts.length, 3);
  assert.equal(alerts[0].kind, "cash_variance");
  assert.equal(alerts[0].severity, "danger");
  assert.match(alerts[0].sub, /YER/);
  assert.match(alerts[0].sub, /SAR/);
  assert.equal(alerts[1].id, "cash-low-c1");
  assert.equal(alerts[1].severity, "danger");
  assert.equal(alerts[2].id, "cash-low-c2");
  assert.equal(alerts[2].severity, "warn");
});

test("builds sensitive invoice audit alerts and ignores routine creations or non-invoice entities", () => {
  const alerts = buildSensitiveInvoiceAuditAlerts(
    [
      {
        id: "l1",
        action: "cancel",
        entity_type: "sales_invoices",
        entity_id: "inv-1",
        created_at: "2026-12-28T10:00:00Z",
        payload: { invoice_number: "S-105", reason: "خطأ تسعير" },
      },
      {
        id: "l2",
        action: "update",
        entity_type: "purchase_invoice",
        entity_id: "pinv-2",
        created_at: "2026-12-28T11:00:00Z",
        payload: { invoice_number: "P-202" },
      },
      {
        id: "l3",
        action: "create",
        entity_type: "sales_invoices",
        created_at: "2026-12-28T12:00:00Z",
      },
      {
        id: "l4",
        action: "delete",
        entity_type: "brands",
        created_at: "2026-12-28T13:00:00Z",
      },
    ],
    { isAr: true },
  );

  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].severity, "danger");
  assert.match(alerts[0].title, /S-105/);
  assert.match(alerts[0].sub, /خطأ تسعير/);
  assert.equal(alerts[1].severity, "warn");
});
