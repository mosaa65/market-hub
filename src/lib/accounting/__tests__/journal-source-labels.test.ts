import { describe, expect, it } from "vitest";
import { journalSourceLabel } from "../journal-source-labels";

describe("journalSourceLabel", () => {
  it("labels opening balance variants as opening balance, never manual", () => {
    for (const s of ["opening_balance", "opening_cutover", "it_opening"]) {
      const label = journalSourceLabel(s, "ar");
      expect(label).toContain("افتتاحي");
      expect(label).not.toContain("يدوي");
    }
  });

  it("names known operations", () => {
    expect(journalSourceLabel("purchase_invoice", "ar")).toBe("فاتورة مشتريات");
    expect(journalSourceLabel("journal_entry", "ar")).not.toContain("يدوي");
  });

  it("falls back to the memo then a neutral label instead of «قيد يدوي»", () => {
    expect(journalSourceLabel(null, "ar", "تسوية فرق صندوق")).toBe("تسوية فرق صندوق");
    expect(journalSourceLabel(null, "ar")).not.toContain("يدوي");
    expect(journalSourceLabel("unknown_kind", "ar")).not.toContain("يدوي");
  });
});
