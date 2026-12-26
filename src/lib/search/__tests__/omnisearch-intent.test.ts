import { describe, expect, it } from "vitest";
import {
  EMPTY_FRECENCY,
  OmniResultCache,
  detectOmniIntent,
  matchQuality,
  moveInGrid,
  rankResults,
  recordFrecency,
} from "../omnisearch-intent";

describe("detectOmniIntent", () => {
  it("treats INV- numbers as sales/purchase documents and skips name tables", () => {
    const i = detectOmniIntent("INV-2026-0012");
    expect(i.signal).toBe("document-number");
    expect(i.likely[0]).toBe("invoice");
    expect(i.fetch).not.toContain("customer");
    expect(i.fetch).not.toContain("product");
  });
  it("routes PINV-/PO numbers to purchases first", () => {
    expect(detectOmniIntent("PINV-77").likely).toEqual(["purchase"]);
    expect(detectOmniIntent("po-12").likely).toEqual(["purchase"]);
  });
  it("detects Yemeni phone numbers, also with Arabic digits", () => {
    const i = detectOmniIntent("٧٧١٢٣٤٥٦٧");
    expect(i.signal).toBe("phone");
    expect(i.digits).toBe("771234567");
    expect(i.likely[0]).toBe("customer");
    expect(i.fetch).not.toContain("product");
  });
  it("detects EAN-13 barcodes as products", () => {
    const i = detectOmniIntent("6281000000001");
    expect(i.signal).toBe("barcode");
    expect(i.likely[0]).toBe("product");
  });
  it("short numbers look like invoice numbers", () => {
    const i = detectOmniIntent("120");
    expect(i.signal).toBe("short-number");
    expect(i.fetch).toEqual(["invoice", "purchase", "product"]);
  });
  it("keyword prefixes boost a category but keep pages visible", () => {
    const i = detectOmniIntent("عميل أحمد");
    expect(i.term).toBe("أحمد");
    expect(i.navTerm).toBe("عميل أحمد");
    expect(i.likely).toEqual(["customer"]);
    expect(i.fetch).toEqual(["customer", "nav"]);
    expect(i.scope).toBeNull();
  });
  it("a bare keyword is a normal text search (it is usually a page name)", () => {
    const i = detectOmniIntent("فاتورة");
    expect(i.term).toBe("فاتورة");
    expect(i.fetch).toContain("nav");
    expect(i.fetch).toContain("customer");
    expect(i.likely[0]).toBe("invoice");
  });
  it("symbol prefixes restrict the scope", () => {
    expect(detectOmniIntent("#15").scope).toBe("invoices");
    expect(detectOmniIntent("#15").fetch).not.toContain("nav");
    const nav = detectOmniIntent(">طباعة");
    expect(nav.fetch).toEqual(["nav"]);
    expect(nav.navTerm).toBe("طباعة");
    expect(detectOmniIntent("c: ali").fetch).toEqual(["customer", "supplier"]);
  });
  it("respects a user-chosen scope", () => {
    expect(detectOmniIntent("ali", "employees").fetch).toEqual(["employee"]);
  });
});

describe("ranking", () => {
  it("scores exact > prefix > contains with Arabic-tolerant matching", () => {
    expect(matchQuality("احمد", "أحمد")).toBe(100);
    expect(matchQuality("احم", "أحمد علي")).toBe(80);
    expect(matchQuality("علي", "أحمد علي")).toBe(65);
    expect(matchQuality("xyz", "أحمد")).toBe(0);
  });
  it("puts the likely category first and learns from past picks", () => {
    const intent = detectOmniIntent("120");
    const items = [
      { id: "prod-1", category: "product" as const, fields: ["120 ml"] },
      { id: "inv-1", category: "invoice" as const, fields: ["INV-120"] },
    ];
    expect(rankResults(items, intent, EMPTY_FRECENCY)[0].id).toBe("inv-1");
    let store = EMPTY_FRECENCY;
    for (let k = 0; k < 6; k++) store = recordFrecency(store, "prod-1", "product");
    expect(rankResults(items, intent, store)[0].id).toBe("prod-1");
  });
});

describe("moveInGrid", () => {
  // قسمان: 3 بطاقات ثم 4، بعمودين
  const sections = [3, 4];
  it("moves down by column and across section boundaries", () => {
    expect(moveInGrid(sections, 2, 0, "ArrowDown", true)).toBe(2);
    expect(moveInGrid(sections, 2, 2, "ArrowDown", true)).toBe(3);
    expect(moveInGrid(sections, 2, 1, "ArrowDown", true)).toBe(2);
    expect(moveInGrid(sections, 2, 6, "ArrowDown", true)).toBe(1);
    expect(moveInGrid(sections, 2, 0, "ArrowUp", true)).toBe(5);
  });
  it("left is forward in RTL and backward in LTR", () => {
    expect(moveInGrid(sections, 2, 0, "ArrowLeft", true)).toBe(1);
    expect(moveInGrid(sections, 2, 0, "ArrowLeft", false)).toBe(6);
    expect(moveInGrid(sections, 2, 0, "ArrowRight", false)).toBe(1);
  });
});

describe("OmniResultCache", () => {
  it("expires and evicts", () => {
    const c = new OmniResultCache<number>(2, 1000);
    c.set("a", 1, 0);
    c.set("b", 2, 0);
    c.set("c", 3, 0);
    expect(c.get("a", 10)).toBeUndefined();
    expect(c.get("b", 10)).toBe(2);
    expect(c.get("b", 5000)).toBeUndefined();
  });
});
