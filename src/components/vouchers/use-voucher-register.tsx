"use client";

import { useMemo, useState } from "react";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import type { FilterDefinition, FilterValues, SortOption } from "@/components/ui/table-toolbar";
import type { DataTableSort } from "@/components/ui/data-table";
import {
  enrichPaymentMethodOptions,
  partyFilterOptions,
  partyPicker,
  paymentMethodPicker,
} from "@/components/ui/filter-option-presets";
import {
  compareVoucherRows,
  matchesVoucherFilters,
  type VoucherRegisterRow,
} from "@/lib/treasury/voucher-register";

export interface VoucherPartyFilterOption {
  id: string;
  name: string;
  phone?: string | null;
  is_system?: boolean | null;
}

export interface VoucherMethodFilterOption {
  value: string;
  label: string;
}

export interface UseVoucherRegisterOptions<T> {
  items: T[];
  toRow: (item: T) => VoucherRegisterRow;
  isAr: boolean;
  partyLabel: string;
  /** نوع الجهة: يحدد أيقونة القائمة وعناوينها (عملاء لسندات القبض، موردون للصرف). */
  partyKind: "customer" | "supplier";
  parties: VoucherPartyFilterOption[];
  paymentMethods: VoucherMethodFilterOption[];
  activeTab: string;
  searchQuery: string;
  tableSort: DataTableSort | null;
  onTableSortChange: (sort: DataTableSort | null) => void;
}

export function useVoucherRegister<T>({
  items,
  toRow,
  isAr,
  partyLabel,
  partyKind,
  parties,
  paymentMethods,
  activeTab,
  searchQuery,
  tableSort,
  onTableSortChange,
}: UseVoucherRegisterOptions<T>) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortPreset, setSortPreset] = useState<string>("newest");

  const filterDefinitions = useMemo<FilterDefinition[]>(
    () => [
      {
        key: "party",
        label: partyLabel,
        type: "select",
        options: partyFilterOptions(parties, partyKind, isAr),
        picker: { ...partyPicker(partyKind, isAr), title: partyLabel },
      },
      {
        key: "paymentMethod",
        label: isAr ? "طريقة الدفع" : "Payment Method",
        type: "select",
        options: enrichPaymentMethodOptions(
          Array.from(new Map(paymentMethods.map((m) => [m.value, m])).values()),
          isAr,
          partyKind,
        ),
        picker: paymentMethodPicker(isAr, isAr ? "طريقة الدفع" : "Payment method"),
      },
      {
        key: "dateRange",
        label: isAr ? "الفترة الزمنية" : "Date Range",
        type: "date-range",
      },
    ],
    [partyLabel, partyKind, parties, paymentMethods, isAr],
  );

  const sortOptions = useMemo<SortOption[]>(
    () => [
      { value: "newest", label: isAr ? "الأحدث أولاً" : "Newest first" },
      { value: "oldest", label: isAr ? "الأقدم أولاً" : "Oldest first" },
      { value: "amount_desc", label: isAr ? "الأعلى مبلغًا" : "Highest amount" },
      { value: "amount_asc", label: isAr ? "الأقل مبلغًا" : "Lowest amount" },
      {
        value: "party_asc",
        label: isAr ? `حسب ${partyLabel} (أ - ي)` : `By ${partyLabel} (A-Z)`,
      },
      { value: "voucher_asc", label: isAr ? "حسب رقم السند" : "By voucher #" },
    ],
    [isAr, partyLabel],
  );

  const activeFilterCount = useMemo(() => {
    return Object.values(filters).filter((val) => {
      if (val == null) return false;
      if (typeof val === "string") return val !== "";
      return Boolean(val.from || val.to);
    }).length;
  }, [filters]);

  const filteredAndSortedItems = useMemo(() => {
    const entries = items
      .map((item) => ({ item, row: toRow(item) }))
      .filter(({ row }) =>
        matchesVoucherFilters(row, {
          searchQuery,
          activeTab,
          filters,
        }),
      );

    entries.sort((a, b) => compareVoucherRows(a.row, b.row, sortPreset, tableSort));
    return entries.map((e) => e.item);
  }, [items, toRow, searchQuery, activeTab, filters, sortPreset, tableSort]);

  const clearFilters = () => setFilters({});

  const panels = (
    <>
      <RecordsFilterPanel
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        definitions={filterDefinitions}
        values={filters}
        onSubmit={(next) => {
          setFilters(next);
          setFilterOpen(false);
        }}
        title={isAr ? "فلترة السندات" : "Filter Vouchers"}
      />
      <RecordsSortPanel
        open={sortOpen}
        onClose={() => setSortOpen(false)}
        options={sortOptions}
        value={sortPreset}
        onSubmit={(next) => {
          setSortPreset(next);
          onTableSortChange(null);
          setSortOpen(false);
        }}
        title={isAr ? "ترتيب وفرز السندات" : "Sort Vouchers"}
      />
    </>
  );

  return {
    items: filteredAndSortedItems,
    activeFilterCount,
    sortActive: sortPreset !== "newest" || tableSort !== null,
    openFilter: () => setFilterOpen(true),
    openSort: () => setSortOpen(true),
    clearFilters,
    panels,
  };
}
