import type { DataTableSort } from "@/components/ui/data-table";
import type { FilterValues } from "@/components/ui/table-toolbar";

export interface VoucherRegisterRow {
  id: string;
  voucherNumber: string;
  partyId: string | null;
  partyName: string;
  partyPhone: string;
  paymentMethod: string;
  paymentDate: string;
  createdAt: string;
  amount: number;
  note: string;
  extraSearchText?: string;
}

export type VoucherSortPreset =
  "newest" | "oldest" | "amount_desc" | "amount_asc" | "party_asc" | "voucher_asc";

export function toVoucherDateKey(value: string | null | undefined): string {
  if (!value) return "";
  const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function classifyPaymentMethodGroup(method: string | null | undefined): string {
  const m = (method || "").toLowerCase().trim();
  if (m === "cash") return "cash";
  if (["bank", "bank_transfer", "transfer", "card"].includes(m)) return "bank";
  if (m.includes("wallet") || m === "mobile_money") return "wallet";
  if (m.includes("cheque") || m.includes("check")) return "cheque";
  return m || "other";
}

export function matchesVoucherFilters(
  row: VoucherRegisterRow,
  opts: {
    searchQuery: string;
    activeTab: string;
    filters: FilterValues;
  },
): boolean {
  const { searchQuery, activeTab, filters } = opts;

  if (activeTab && activeTab !== "all") {
    const group = classifyPaymentMethodGroup(row.paymentMethod);
    if (group !== activeTab) return false;
  }

  const partyFilter = filters["party"];
  if (typeof partyFilter === "string" && partyFilter !== "") {
    if (row.partyId !== partyFilter) return false;
  }

  const methodFilter = filters["paymentMethod"];
  if (typeof methodFilter === "string" && methodFilter !== "") {
    const m = (row.paymentMethod || "").toLowerCase();
    const group = classifyPaymentMethodGroup(row.paymentMethod);
    if (m !== methodFilter.toLowerCase() && group !== methodFilter.toLowerCase()) {
      return false;
    }
  }

  const dateFilter = filters["dateRange"];
  if (dateFilter && typeof dateFilter === "object") {
    const rowDate = toVoucherDateKey(row.paymentDate || row.createdAt);
    if (dateFilter.from && rowDate < dateFilter.from) return false;
    if (dateFilter.to && rowDate > dateFilter.to) return false;
  }

  const q = searchQuery.trim().toLowerCase();
  if (q) {
    const haystack = [
      row.voucherNumber,
      row.partyName,
      row.partyPhone,
      row.note,
      row.extraSearchText ?? "",
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  return true;
}

export function voucherPresetToDataTableSort(preset: string): DataTableSort | null {
  switch (preset) {
    case "newest":
      return { key: "date", direction: "desc" };
    case "oldest":
      return { key: "date", direction: "asc" };
    case "amount_desc":
      return { key: "amount", direction: "desc" };
    case "amount_asc":
      return { key: "amount", direction: "asc" };
    case "party_asc":
      return { key: "party", direction: "asc" };
    case "voucher_asc":
      return { key: "voucher_number", direction: "asc" };
    default:
      return null;
  }
}

export function compareVoucherRows(
  a: VoucherRegisterRow,
  b: VoucherRegisterRow,
  preset: string,
  tableSort?: DataTableSort | null,
): number {
  const effectiveSort = tableSort ?? voucherPresetToDataTableSort(preset);
  if (!effectiveSort) {
    return (b.createdAt || b.paymentDate).localeCompare(a.createdAt || a.paymentDate);
  }
  const dir = effectiveSort.direction === "asc" ? 1 : -1;
  switch (effectiveSort.key) {
    case "amount":
      return (a.amount - b.amount) * dir;
    case "party":
    case "customer":
    case "supplier":
      return a.partyName.localeCompare(b.partyName, "ar") * dir;
    case "voucher_number":
      return a.voucherNumber.localeCompare(b.voucherNumber, undefined, { numeric: true }) * dir;
    case "payment_method":
      return a.paymentMethod.localeCompare(b.paymentMethod) * dir;
    case "date":
    default: {
      const aDate = toVoucherDateKey(a.paymentDate || a.createdAt);
      const bDate = toVoucherDateKey(b.paymentDate || b.createdAt);
      if (aDate !== bDate) return aDate.localeCompare(bDate) * dir;
      return (a.createdAt || "").localeCompare(b.createdAt || "") * dir;
    }
  }
}
