import { describe, expect, it } from "vitest";
import { itemRoleLabel, itemRoleStyle, resolveItemClass } from "./item-role-badge";

describe("item role presentation", () => {
  it("uses the stored role for each product class", () => {
    expect(resolveItemClass("RAW_MATERIAL", "GOOD", "TRACKED")).toBe("RAW_MATERIAL");
    expect(resolveItemClass("FINISHED_GOOD", "GOOD", "TRACKED")).toBe("FINISHED_GOOD");
    expect(resolveItemClass("PACKAGING", "GOOD", "TRACKED")).toBe("PACKAGING");
  });

  it("infers legacy services and customer-owned items", () => {
    expect(resolveItemClass(null, "SERVICE", "UNTRACKED")).toBe("SERVICE");
    expect(resolveItemClass(null, "GOOD", "CUSTOMER_OWNED")).toBe("RAW_MATERIAL");
  });

  it("does not label missing or unknown classes as finished goods", () => {
    expect(resolveItemClass(null, null, null)).toBeNull();
    expect(resolveItemClass("UNKNOWN_CLASS", "GOOD", "TRACKED")).toBeNull();
    expect(itemRoleLabel(null, null, null, true)).toBe("غير مصنف");
    expect(itemRoleLabel(null, null, null, false)).toBe("Unclassified");
    expect(itemRoleStyle(null, null, null).labelAr).not.toBe("منتج تام");
  });
});
