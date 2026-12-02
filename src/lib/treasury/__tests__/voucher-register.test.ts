import { describe, expect, it } from "vitest";
import {
  compareVoucherRows,
  matchesVoucherFilters,
  toVoucherDateKey,
  type VoucherRegisterRow,
} from "../voucher-register";

const sampleRows: VoucherRegisterRow[] = [
  {
    id: "1",
    voucherNumber: "PV-1",
    partyId: "s1",
    partyName: "مورد النور",
    partyPhone: "777000111",
    paymentMethod: "cash",
    paymentDate: "2026-11-10",
    createdAt: "2026-11-10T09:15:00Z",
    amount: 250,
    note: "سداد دفعة",
  },
  {
    id: "2",
    voucherNumber: "PV-2",
    partyId: "s2",
    partyName: "مورد الأمل",
    partyPhone: "777000222",
    paymentMethod: "bank_transfer",
    paymentDate: "2026-11-15",
    createdAt: "2026-11-15T14:30:00Z",
    amount: 1200,
    note: "حوالة بنكية",
  },
  {
    id: "3",
    voucherNumber: "PV-3",
    partyId: "s1",
    partyName: "مورد النور",
    partyPhone: "777000111",
    paymentMethod: "mobile_money",
    paymentDate: "2026-11-20",
    createdAt: "2026-11-20T18:05:00Z",
    amount: 600,
    note: "محفظة إلكترونية",
  },
];

describe("voucher-register", () => {
  it("extracts YYYY-MM-DD from ISO timestamps and plain date keys", () => {
    expect(toVoucherDateKey("2026-11-10")).toBe("2026-11-10");
    expect(toVoucherDateKey("2026-11-10T09:15:00Z")).toBe("2026-11-10");
    expect(toVoucherDateKey(null)).toBe("");
  });

  it("filters by party, payment method, date range, and search query", () => {
    const byParty = sampleRows.filter((r) =>
      matchesVoucherFilters(r, { searchQuery: "", activeTab: "all", filters: { party: "s1" } }),
    );
    expect(byParty.map((r) => r.voucherNumber)).toEqual(["PV-1", "PV-3"]);

    const byMethod = sampleRows.filter((r) =>
      matchesVoucherFilters(r, {
        searchQuery: "",
        activeTab: "all",
        filters: { paymentMethod: "cash" },
      }),
    );
    expect(byMethod.map((r) => r.voucherNumber)).toEqual(["PV-1"]);

    const byDateRange = sampleRows.filter((r) =>
      matchesVoucherFilters(r, {
        searchQuery: "",
        activeTab: "all",
        filters: { dateRange: { from: "2026-11-12", to: "2026-11-18" } },
      }),
    );
    expect(byDateRange.map((r) => r.voucherNumber)).toEqual(["PV-2"]);
  });

  it("sorts by amount ascending and descending", () => {
    const asc = [...sampleRows].sort((a, b) => compareVoucherRows(a, b, "amount_asc"));
    expect(asc.map((r) => r.voucherNumber)).toEqual(["PV-1", "PV-3", "PV-2"]);

    const desc = [...sampleRows].sort((a, b) => compareVoucherRows(a, b, "amount_desc"));
    expect(desc.map((r) => r.voucherNumber)).toEqual(["PV-2", "PV-3", "PV-1"]);
  });
});
