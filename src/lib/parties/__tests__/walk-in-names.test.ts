import { describe, expect, it } from "vitest";
import {
  aggregateWalkInNames,
  documentPartyName,
  findRegisteredMatch,
  normalizeWalkInName,
} from "../walk-in-names";

describe("walk-in names", () => {
  it("normalizes spacing and length", () => {
    expect(normalizeWalkInName("  أبو   أحمد ")).toBe("أبو أحمد");
    expect(normalizeWalkInName("x".repeat(100))).toHaveLength(80);
  });

  it("merges spelling variants and counts uses, newest spelling wins", () => {
    const list = aggregateWalkInNames([
      { walk_in_name: "أحمد علي", created_at: "2026-12-01T10:00:00Z" },
      { walk_in_name: "احمد  علي", created_at: "2026-12-03T10:00:00Z" },
      { walk_in_name: "سالم", created_at: "2026-12-02T10:00:00Z" },
      { walk_in_name: "  ", created_at: "2026-12-04T10:00:00Z" },
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ name: "احمد علي", uses: 2 });
    expect(list[1]).toMatchObject({ name: "سالم", uses: 1 });
  });

  it("prefers the walk-in name on documents", () => {
    expect(documentPartyName("أبو سالم", "عميل نقدي")).toBe("أبو سالم");
    expect(documentPartyName(null, "عميل نقدي")).toBe("عميل نقدي");
    expect(documentPartyName("", null, "—")).toBe("—");
  });

  it("detects a registered party with the same name", () => {
    const options = [
      { id: "1", name: "عميل نقدي", is_system: true },
      { id: "2", name: "أحمد علي" },
    ];
    expect(findRegisteredMatch("احمد علي", options)?.id).toBe("2");
    expect(findRegisteredMatch("عميل نقدي", options)).toBeUndefined();
  });
});
