import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import {
  allocateMillingServiceCost,
  buildInvoiceProfitAnalysis,
} from "@/lib/pricing/sales-invoice-profit";

const costs = [
  {
    operation_id: "op1",
    operation_number: "MO-1",
    diesel_total_cost: 700,
    direct_labor_cost: 1000,
  },
];

describe("milling fee invoice profit", () => {
  it("charges diesel, labor and included packaging to the operation invoice", () => {
    const milling = allocateMillingServiceCost({
      stage: "operation",
      costs,
      operationInvoices: [
        {
          operation_id: "op1",
          sales_invoice_id: "inv",
          milled_quantity: 10,
          prepaid_quantity_applied: 0,
          fee_quantity: 10,
        },
      ],
      includedPackaging: [{ operation_id: "op1", total_cost: 300 }],
    });
    expect(milling).toMatchObject({ diesel: 700, labor: 1000, packaging: 300, total: 2000 });

    const analysis = buildInvoiceProfitAnalysis(
      [{ id: "l1", product_id: "svc", quantity: 10, total: 5000, tax: 0, line_type: "SERVICE" }],
      0,
      new Map(),
      new Map([["svc", 0]]),
      milling,
    );
    expect(analysis.summary.cost).toBe(2000);
    expect(analysis.summary.profit).toBe(3000);
    expect(analysis.summary.marginPct).toBeCloseTo(60);
    expect(analysis.lines.l1.source).toBe("milling");
    expect(analysis.lines.l1.cost).toBe(2000);
  });

  it("keeps billed packaging actual cost and adds operating cost on top", () => {
    const milling = allocateMillingServiceCost({
      stage: "operation",
      costs,
      operationInvoices: [
        {
          operation_id: "op1",
          sales_invoice_id: "inv",
          milled_quantity: 10,
          prepaid_quantity_applied: 0,
          fee_quantity: 10,
        },
      ],
      includedPackaging: [],
    });
    const analysis = buildInvoiceProfitAnalysis(
      [
        { id: "svc", product_id: "s", quantity: 10, total: 5000, tax: 0, line_type: "SERVICE" },
        {
          id: "bag",
          product_id: "b",
          quantity: 10,
          total: 1000,
          tax: 0,
          line_type: "STOCKED_GOOD",
        },
      ],
      500,
      new Map([["b", { qty: 10, cost: 600 }]]),
      new Map(),
      milling,
    );
    expect(analysis.summary.revenue).toBe(5500);
    expect(analysis.summary.cost).toBe(2300);
    expect(analysis.lines.bag.cost).toBe(600);
    expect(analysis.lines.svc.cost).toBe(1700);
  });

  it("charges only the billed share when part of the milling was prepaid", () => {
    const op = allocateMillingServiceCost({
      stage: "operation",
      costs,
      operationInvoices: [
        {
          operation_id: "op1",
          sales_invoice_id: "inv",
          milled_quantity: 10,
          prepaid_quantity_applied: 4,
          fee_quantity: 6,
        },
      ],
      includedPackaging: [],
    });
    const intake = allocateMillingServiceCost({
      stage: "intake",
      costs,
      operationInvoices: [
        {
          operation_id: "op1",
          sales_invoice_id: "inv",
          milled_quantity: 10,
          prepaid_quantity_applied: 4,
          fee_quantity: 6,
        },
      ],
      includedPackaging: [],
    });
    expect(op?.total).toBe(1020);
    expect(intake?.total).toBe(680);
    expect((op?.total ?? 0) + (intake?.total ?? 0)).toBe(1700);
  });

  it("charges the whole operation to an intake invoice when the operation has no fee invoice", () => {
    const intake = allocateMillingServiceCost({
      stage: "intake",
      costs,
      operationInvoices: [],
      includedPackaging: [],
    });
    expect(intake?.total).toBe(1700);
  });

  it("leaves ordinary invoices unchanged", () => {
    const analysis = buildInvoiceProfitAnalysis(
      [{ id: "l1", product_id: "p", quantity: 2, total: 200, tax: 0, line_type: "STOCKED_GOOD" }],
      0,
      new Map([["p", { qty: 2, cost: 120 }]]),
      new Map(),
      null,
    );
    expect(analysis.milling).toBeNull();
    expect(analysis.summary.cost).toBe(120);
    expect(analysis.estimatedSummary).toBeNull();
  });

  it("M4: separates estimated-cost and unknown-cost lines from confirmed profit summary", () => {
    const analysis = buildInvoiceProfitAnalysis(
      [
        {
          id: "actual-1",
          product_id: "p-actual",
          quantity: 1,
          total: 1000,
          tax: 0,
          line_type: "STOCKED_GOOD",
        },
        {
          id: "est-1",
          product_id: "p-est",
          quantity: 1,
          total: 500,
          tax: 0,
          line_type: "UNTRACKED_GOOD",
        },
        {
          id: "unk-1",
          product_id: "p-unk",
          quantity: 1,
          total: 200,
          tax: 0,
          line_type: "UNTRACKED_GOOD",
        },
      ],
      0,
      new Map([["p-actual", { qty: 1, cost: 700 }]]),
      new Map([["p-est", 400]]),
      null,
    );

    expect(analysis.hasEstimates).toBe(true);
    expect(analysis.hasUnknown).toBe(true);
    // Confirmed summary contains ONLY the actual line (1000 - 700 = 300)
    expect(analysis.confirmedSummary.revenue).toBe(1000);
    expect(analysis.confirmedSummary.cost).toBe(700);
    expect(analysis.confirmedSummary.profit).toBe(300);
    expect(analysis.summary).toEqual(analysis.confirmedSummary);
    // Estimated summary is isolated (500 - 400 = 100)
    expect(analysis.estimatedSummary).toMatchObject({
      revenue: 500,
      cost: 400,
      profit: 100,
    });
    expect(analysis.unknownRevenue).toBe(200);
  });
});
