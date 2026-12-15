import { describe, expect, it, vi } from "vitest";
import {
  movementDocumentTarget,
  resolveMovementDocumentNumbers,
  type MovementDocumentSource,
} from "./stock-movement-documents";

type Row = MovementDocumentSource & { id: string };

describe("movementDocumentTarget", () => {
  it("maps source types to the document table that holds the engine number", () => {
    expect(movementDocumentTarget({ source_type: "sales_invoice", source_id: "s1" })).toEqual({
      table: "sales_invoices",
      numberColumn: "invoice_number",
      id: "s1",
    });
    expect(movementDocumentTarget({ source_type: "purchase_return", source_id: "p1" })?.table).toBe(
      "purchase_returns",
    );
    expect(movementDocumentTarget({ source_type: "stock_adjustment", source_id: "a1" })).toEqual({
      table: "stock_adjustments",
      numberColumn: "document_number",
      id: "a1",
    });
    expect(movementDocumentTarget({ source_type: "opening_balance", source_id: "o1" })?.table).toBe(
      "opening_balance_documents",
    );
  });

  it("uses the production order for production movements", () => {
    expect(
      movementDocumentTarget({
        source_type: "production_material",
        source_id: "material-1",
        production_order_id: "order-1",
      }),
    ).toEqual({ table: "production_orders", numberColumn: "order_number", id: "order-1" });
  });

  it("falls back to reference_type/reference_id for legacy rows", () => {
    expect(
      movementDocumentTarget({
        source_type: null,
        source_id: null,
        reference_type: "sales_invoice",
        reference_id: "legacy",
      })?.id,
    ).toBe("legacy");
  });

  it("returns null when the movement has no source document", () => {
    expect(movementDocumentTarget({ source_type: "direct_stock_in", source_id: null })).toBeNull();
    expect(movementDocumentTarget({ source_type: "batch_adjustment", source_id: "b1" })).toBeNull();
  });
});

describe("resolveMovementDocumentNumbers", () => {
  it("fetches once per table and maps every movement to its document number", async () => {
    const rows: Row[] = [
      { id: "m1", source_type: "sales_invoice", source_id: "inv-1" },
      { id: "m2", source_type: "sales_invoice", source_id: "inv-1" },
      { id: "m3", source_type: "stock_transfer", source_id: "tr-1" },
      { id: "m4", source_type: "direct_stock_in", source_id: null },
    ];
    const fetcher = vi.fn(async (table: string, _column: string, ids: string[]) =>
      ids.map((id) => ({ id, number: table === "sales_invoices" ? "INV-7" : "TRF-3" })),
    );

    const result = await resolveMovementDocumentNumbers(rows, (r) => r.id, fetcher);

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledWith("sales_invoices", "invoice_number", ["inv-1"]);
    expect(result.get("m1")).toBe("INV-7");
    expect(result.get("m2")).toBe("INV-7");
    expect(result.get("m3")).toBe("TRF-3");
    expect(result.has("m4")).toBe(false);
  });

  it("keeps the other numbers when one table fails", async () => {
    const rows: Row[] = [
      { id: "m1", source_type: "sales_invoice", source_id: "inv-1" },
      { id: "m2", source_type: "stock_adjustment", source_id: "adj-1" },
    ];
    const fetcher = vi.fn(async (table: string, _column: string, ids: string[]) => {
      if (table === "stock_adjustments") throw new Error("denied");
      return ids.map((id) => ({ id, number: "INV-1" }));
    });

    const result = await resolveMovementDocumentNumbers(rows, (r) => r.id, fetcher);
    expect(result.get("m1")).toBe("INV-1");
    expect(result.has("m2")).toBe(false);
  });
});
