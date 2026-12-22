import { ModuleGuard } from "@/lib/modules";
import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { formatFormalDate, formatFormalDateTime } from "@/lib/format-preferences";
import { printReport } from "@/lib/pdf";
import { exportToCSV } from "@/lib/excel-export";
import { todayKey } from "@/lib/time/business-date";
import { useJournalRealtime } from "@/domains/accounting/realtime/accounting-realtime";
import { cn } from "@/lib/utils";
import {
  MANUAL_SOURCE,
  buildJournalRows,
  filterJournalRows,
  journalSortValue,
  journalTotals,
  sortJournalRows,
  sourceKey,
  summarizeAccounts,
  type JournalEntry,
  type JournalLine,
  type JournalRow,
} from "@/lib/accounting/daily-journal";
import { DAILY_JOURNAL_COLUMNS } from "@/lib/records/registries";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { RecordsColumnPicker } from "@/components/ui/records-column-picker";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
import { ReportActions } from "@/components/ui/report-actions";
import { DayNavigator } from "@/components/ui/day-navigator";
import { StatusBadge } from "@/components/ui/status-badge";
import { IconButton } from "@/components/ui/icon-button";
import { quietChipClass } from "@/components/ui/action-button";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { VortexDateBadge } from "@/components/vortex-ui/display/vortex-date-badge";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Eye,
  Printer,
  Scale,
} from "lucide-react";
import type { Tone } from "@/design/styles";

export const Route = createFileRoute("/_app/daily-journal")({
  head: () => ({ meta: [{ title: "دفتر اليومية — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <DailyJournalPage />
    </ModuleGuard>
  ),
});

const JOURNAL_QUERY_KEY = ["daily-journal"] as const;
const DEFAULT_SORT: DataTableSort = { key: "entry", direction: "desc" };

const SOURCE_LABELS: Record<string, [string, string]> = {
  sales_invoice: ["فاتورة مبيعات", "Sales invoice"],
  purchase_invoice: ["فاتورة مشتريات", "Purchase invoice"],
  purchase: ["فاتورة مشتريات", "Purchase invoice"],
  purchases: ["فاتورة مشتريات", "Purchase invoice"],
  expense: ["مصروف", "Expense"],
  expense_payment: ["سداد مصروف", "Expense payment"],
  production_material_issue: ["صرف مواد للإنتاج", "Production material issue"],
  production_expense_allocation: ["تكلفة مباشرة للإنتاج", "Direct production cost"],
  production_completion: ["إقفال تشغيلة الإنتاج", "Production completion"],
  smart_manufacture: ["أمر تصنيع ذكي", "Smart manufacture"],
  stock_conversion: ["تحويل مخزني", "Stock conversion"],
  sales_return: ["مرتجع مبيعات", "Sales return"],
  purchase_return: ["مرتجع مشتريات", "Purchase return"],
  stock_adjustment: ["تسوية مخزون", "Stock adjustment"],
  customer_payment: ["تحصيل عميل", "Customer receipt"],
  customer_advance_payment: ["دفعة مقدمة من عميل", "Customer advance"],
  supplier_payment: ["سداد مورد", "Supplier payment"],
  supplier_refund: ["استرداد من مورد", "Supplier refund"],
  purchase_landed_cost: ["تكاليف مشتريات إضافية", "Purchase landed cost"],
  opening_balance: ["رصيد افتتاحي", "Opening balance"],
  journal_reversal: ["عكس قيد", "Journal reversal"],
};

function sourceTone(source: string | null): Tone {
  const key = (source ?? "").toLowerCase().trim();
  if (
    ["sales_invoice", "customer_payment", "customer_advance_payment", "sale", "sales"].includes(key)
  )
    return "success";
  if (
    [
      "purchase_invoice",
      "supplier_payment",
      "purchase",
      "purchases",
      "purchase_landed_cost",
    ].includes(key)
  )
    return "info";
  if (["expense", "expense_payment"].includes(key)) return "warning";
  if (key.startsWith("production_") || key === "smart_manufacture" || key === "stock_conversion")
    return "primary";
  if (["sales_return", "purchase_return", "journal_reversal", "reversal"].includes(key))
    return "danger";
  return "neutral";
}

async function fetchJournal(date: string): Promise<JournalEntry[]> {
  const { data, error } = await supabase
    .from("journal_entries" as never)
    .select(
      "id,entry_number,entry_date,created_at,memo,status,source_type,journal_lines(debit,credit,memo,partner_type,partner_id,accounts(code,name_ar))",
    )
    .eq("entry_date", date)
    .neq("status", "REVERSED")
    .order("created_at");
  if (error) throw new Error(error.message);
  const entries = (data ?? []) as unknown as JournalEntry[];
  const partnerIds = new Set<string>();
  for (const entry of entries) {
    for (const line of entry.journal_lines ?? []) {
      if (line.partner_id && ["customer", "supplier"].includes(String(line.partner_type))) {
        partnerIds.add(line.partner_id);
      }
    }
  }
  if (partnerIds.size === 0) return entries;

  const ids = [...partnerIds];
  const [{ data: customers, error: customersError }, { data: suppliers, error: suppliersError }] =
    await Promise.all([
      supabase
        .from("customers" as never)
        .select("id,name")
        .in("id", ids),
      supabase
        .from("suppliers" as never)
        .select("id,name")
        .in("id", ids),
    ]);
  if (customersError) throw new Error(customersError.message);
  if (suppliersError) throw new Error(suppliersError.message);

  const names = new Map<string, string>();
  for (const row of [...((customers ?? []) as any[]), ...((suppliers ?? []) as any[])]) {
    if (row.id && row.name) names.set(String(row.id), String(row.name));
  }

  return entries.map((entry) => {
    const partyLine = (entry.journal_lines ?? []).find(
      (line) => line.partner_id && names.has(line.partner_id),
    );
    const partyName = partyLine?.partner_id ? names.get(partyLine.partner_id) : null;
    return {
      ...entry,
      source_party_name: partyName ?? null,
      memo:
        partyName && entry.memo && !entry.memo.includes(partyName)
          ? `${entry.memo} — ${partyName}`
          : entry.memo,
    };
  });
}

/** First account of a side, with a "+N" chip listing the rest on hover. */
function AccountsCell({ lines, side }: { lines: JournalLine[]; side: "debit" | "credit" }) {
  if (!lines.length) return <span className="text-muted-foreground">—</span>;
  const [first, ...rest] = lines;
  return (
    <div className="flex min-w-0 items-center gap-1.5" title={summarizeAccounts(lines, "\n")}>
      <span
        className={cn(
          "truncate text-xs font-semibold",
          side === "debit" ? "text-destructive" : "text-success",
        )}
      >
        {first?.accounts?.name_ar ?? "—"}
      </span>
      <span className="shrink-0 font-mono text-[10px] text-muted-foreground" dir="ltr">
        {first?.accounts?.code ?? "—"}
      </span>
      {rest.length > 0 ? (
        <span
          dir="ltr"
          className="shrink-0 rounded-full bg-surface-3 px-1.5 font-mono text-[10px] font-bold text-muted-foreground"
        >
          +{rest.length}
        </span>
      ) : null}
    </div>
  );
}

function DailyJournalPage() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const currency = getCompanyCurrencySymbol();
  const queryClient = useQueryClient();

  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sort, setSort] = useState<DataTableSort | null>(DEFAULT_SORT);
  const [selectedRow, setSelectedRow] = useState<JournalRow | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("daily-journal", "table");
  const colVis = useColumnVisibility("daily-journal", DAILY_JOURNAL_COLUMNS);

  const journalQuery = useQuery({
    queryKey: [...JOURNAL_QUERY_KEY, selectedDate],
    queryFn: () => fetchJournal(selectedDate),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
  // Centralized Journal Realtime subscription via RealtimeManager (strictly invalidates/refetches server truth)
  useJournalRealtime({
    dateRange: selectedDate,
    queryKey: JOURNAL_QUERY_KEY,
  });

  const loading = journalQuery.isLoading;
  const refreshing = journalQuery.isFetching && !journalQuery.isLoading;

  const sourceLabel = useCallback(
    (source: string | null, partyName?: string | null) => {
      const norm = (source ?? "").toLowerCase().trim();
      const label = SOURCE_LABELS[norm]?.[ar ? 0 : 1] ?? (ar ? "قيد يدوي" : "Manual entry");
      return partyName ? `${label} — ${partyName}` : label;
    },
    [ar],
  );

  const rows = useMemo(() => buildJournalRows(journalQuery.data ?? []), [journalQuery.data]);
  const dayTotals = useMemo(() => journalTotals(rows), [rows]);

  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows)
      counts.set(sourceKey(row.entry), (counts.get(sourceKey(row.entry)) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const activeSource = typeof filters.source === "string" ? filters.source : "";
  const visibleRows = useMemo(() => {
    const filtered = filterJournalRows(
      rows,
      {
        query: search,
        source: activeSource,
        status: typeof filters.status === "string" ? filters.status : "",
        balance: typeof filters.balance === "string" ? filters.balance : "",
      },
      sourceLabel,
    );
    return sortJournalRows(filtered, sort, sourceLabel);
  }, [rows, search, activeSource, filters.status, filters.balance, sort, sourceLabel]);
  const visibleTotals = useMemo(() => journalTotals(visibleRows), [visibleRows]);
  const isFiltered = visibleRows.length !== rows.length;

  const dateLabel = formatFormalDate(selectedDate, { isRtl: ar });

  /* ---------------- toolbar ---------------- */

  const filterDefinitions = useMemo<FilterDefinition[]>(
    () => [
      {
        key: "source",
        label: ar ? "المصدر" : "Source",
        type: "select",
        options: sourceCounts.map(([key]) => ({
          value: key,
          label: key === MANUAL_SOURCE ? sourceLabel(null) : sourceLabel(key),
        })),
      },
      {
        key: "status",
        label: ar ? "الحالة" : "Status",
        type: "select",
        options: [
          { value: "POSTED", label: ar ? "مرحّل" : "Posted" },
          { value: "DRAFT", label: ar ? "مسودة" : "Draft" },
        ],
      },
      {
        key: "balance",
        label: ar ? "التوازن" : "Balance",
        type: "select",
        options: [
          { value: "balanced", label: ar ? "متوازن" : "Balanced" },
          { value: "unbalanced", label: ar ? "غير متوازن" : "Unbalanced" },
        ],
      },
    ],
    [ar, sourceCounts, sourceLabel],
  );

  const sortOptions = useMemo<SortOption[]>(
    () => [
      { value: "entry:desc", label: ar ? "الأحدث أولاً" : "Newest first" },
      { value: "entry:asc", label: ar ? "الأقدم أولاً" : "Oldest first" },
      { value: "amount:desc", label: ar ? "المبلغ الأعلى" : "Highest amount" },
      { value: "amount:asc", label: ar ? "المبلغ الأقل" : "Lowest amount" },
      { value: "source:asc", label: ar ? "حسب المصدر" : "By source" },
    ],
    [ar],
  );
  // The default order reads as "no sort chosen", so the sort control is not lit up permanently.
  const isDefaultSort = sort?.key === DEFAULT_SORT.key && sort.direction === DEFAULT_SORT.direction;
  const sortValue = sort && !isDefaultSort ? `${sort.key}:${sort.direction}` : "";
  const onToolbarSort = (value: string) => {
    if (!value) return setSort(DEFAULT_SORT);
    const [key, direction] = value.split(":");
    setSort({ key: key ?? "entry", direction: direction === "asc" ? "asc" : "desc" });
  };

  /* ---------------- columns ---------------- */

  const columns = useMemo<DataTableColumn<JournalRow>[]>(() => {
    const hidden = (key: string) => !colVis.visibility[key];
    return [
      {
        key: "entry",
        header: ar ? "القيد / التاريخ والوقت" : "Entry / date & time",
        sortable: true,
        sortValue: (row) => journalSortValue(row, "entry"),
        width: "w-48",
        cell: (row) => (
          <RecordIdentityCell
            number={row.entry.entry_number}
            date={row.entry.entry_date}
            timestamp={row.entry.created_at}
            isRtl={ar}
            badge={
              row.entry.status === "DRAFT" ? (
                <StatusBadge tone="warning">{ar ? "مسودة" : "Draft"}</StatusBadge>
              ) : null
            }
          />
        ),
      },
      {
        key: "source",
        header: ar ? "المصدر" : "Source",
        sortable: true,
        sortValue: (row) => journalSortValue(row, "source", sourceLabel),
        hidden: hidden("source"),
        hideBelow: "md",
        cell: (row) => (
          <StatusBadge tone={sourceTone(row.entry.source_type)}>
            {sourceLabel(row.entry.source_type, row.entry.source_party_name)}
          </StatusBadge>
        ),
      },
      {
        key: "debit",
        header: ar ? "الحساب المدين" : "Debit account",
        sortable: true,
        sortValue: (row) => journalSortValue(row, "debit"),
        hidden: hidden("debit"),
        className: "max-w-56",
        cell: (row) => <AccountsCell lines={row.debitLines} side="debit" />,
      },
      {
        key: "credit",
        header: ar ? "الحساب الدائن" : "Credit account",
        sortable: true,
        sortValue: (row) => journalSortValue(row, "credit"),
        hidden: hidden("credit"),
        className: "max-w-56",
        cell: (row) => <AccountsCell lines={row.creditLines} side="credit" />,
      },
      {
        key: "amount",
        header: ar ? "المبلغ" : "Amount",
        align: "end",
        sortable: true,
        sortValue: (row) => row.debit,
        cell: (row) => (
          <div className="flex items-center justify-end gap-1.5">
            {!row.balanced ? (
              <span
                className="text-warning"
                title={`${ar ? "فرق غير متوازن" : "Unbalanced by"} ${money(row.difference)}`}
              >
                <AlertTriangle
                  className="size-3.5"
                  aria-label={ar ? "قيد غير متوازن" : "Unbalanced entry"}
                />
              </span>
            ) : null}
            <span className="font-mono text-xs font-bold tabular-nums">{money(row.debit)}</span>
          </div>
        ),
      },
      {
        key: "memo",
        header: ar ? "البيان" : "Memo",
        sortable: true,
        sortValue: (row) => row.entry.memo ?? "",
        hidden: hidden("memo"),
        hideBelow: "lg",
        className: "max-w-72",
        cell: (row) => (
          <span
            className="block truncate text-xs text-muted-foreground"
            title={row.entry.memo ?? undefined}
          >
            {row.entry.memo || (ar ? "بدون بيان" : "No memo")}
          </span>
        ),
      },
      {
        key: "actions",
        header: <span className="sr-only">{ar ? "الإجراءات" : "Actions"}</span>,
        align: "center",
        width: "w-12",
        cell: (row) => (
          <IconButton
            size="sm"
            round
            icon={<Eye />}
            ariaLabel={
              ar ? `عرض القيد ${row.entry.entry_number}` : `View entry ${row.entry.entry_number}`
            }
            onClick={(event) => {
              event.stopPropagation();
              setSelectedRow(row);
            }}
          />
        ),
      },
    ];
  }, [ar, colVis.visibility, sourceLabel]);

  /* ---------------- output ---------------- */

  const outputColumns = [
    { key: "entry_number", header: ar ? "رقم القيد" : "Entry #" },
    { key: "date", header: ar ? "التاريخ" : "Date" },
    { key: "time", header: ar ? "الوقت" : "Time" },
    { key: "source", header: ar ? "المصدر" : "Source" },
    { key: "debit", header: ar ? "الحساب المدين" : "Debit account" },
    { key: "credit", header: ar ? "الحساب الدائن" : "Credit account" },
    { key: "amount", header: ar ? "المبلغ" : "Amount", format: "money" as const },
    { key: "memo", header: ar ? "البيان" : "Memo" },
  ];
  const outputRows = () =>
    visibleRows.map((row) => ({
      entry_number: row.entry.entry_number,
      date: formatFormalDate(row.entry.entry_date, { isRtl: ar }),
      time: formatFormalDateTime(row.entry.created_at, { showTime: true, isRtl: ar }).time,
      source: sourceLabel(row.entry.source_type, row.entry.source_party_name),
      debit: summarizeAccounts(row.debitLines),
      credit: summarizeAccounts(row.creditLines),
      amount: row.debit,
      memo: row.entry.memo ?? "",
    }));
  const outputTotals = {
    entry_number: ar ? "الإجمالي" : "Total",
    amount: visibleTotals.debit,
  };

  const handlePrint = () =>
    printReport({
      title: ar ? "دفتر اليومية العامة" : "Daily General Journal",
      subtitle: `${ar ? "التاريخ" : "Date"}: ${dateLabel}${isFiltered ? (ar ? " — نتائج مصفّاة" : " — filtered") : ""}`,
      date: selectedDate,
      currency,
      summaryCards: [
        { label: ar ? "عدد القيود" : "Entries", value: String(visibleTotals.count) },
        { label: ar ? "إجمالي المدين" : "Total debit", value: money(visibleTotals.debit) },
        { label: ar ? "إجمالي الدائن" : "Total credit", value: money(visibleTotals.credit) },
        { label: ar ? "الفرق" : "Difference", value: money(visibleTotals.difference) },
      ],
      columns: outputColumns,
      rows: outputRows(),
      totalsRow: outputTotals,
      rtl: ar,
    });

  const handleExport = () =>
    exportToCSV({
      filename: `daily_journal_${selectedDate}`,
      title: `${ar ? "دفتر اليومية" : "Daily journal"} - ${dateLabel}`,
      currency,
      columns: outputColumns,
      rows: outputRows(),
      totalsRow: outputTotals,
      rtl: ar,
    });

  const printEntry = (row: JournalRow) =>
    printReport({
      title: `${ar ? "قيد يومية" : "Journal entry"} ${row.entry.entry_number}`,
      subtitle: row.entry.memo || undefined,
      date: row.entry.entry_date,
      currency,
      summaryCards: [
        {
          label: ar ? "المصدر" : "Source",
          value: sourceLabel(row.entry.source_type, row.entry.source_party_name),
        },
        {
          label: ar ? "التاريخ" : "Date",
          value: formatFormalDate(row.entry.entry_date, { isRtl: ar }),
        },
        {
          label: ar ? "وقت التسجيل" : "Recorded at",
          value: formatFormalDateTime(row.entry.created_at, { showTime: true, isRtl: ar }).time,
        },
      ],
      columns: [
        { key: "account", header: ar ? "الحساب" : "Account" },
        { key: "code", header: ar ? "الكود" : "Code" },
        { key: "debit", header: ar ? "مدين" : "Debit", format: "money" },
        { key: "credit", header: ar ? "دائن" : "Credit", format: "money" },
        { key: "memo", header: ar ? "البيان" : "Memo" },
      ],
      rows: (row.entry.journal_lines ?? []).map((line) => ({
        account: line.accounts?.name_ar ?? "—",
        code: line.accounts?.code ?? "—",
        debit: Number(line.debit ?? 0),
        credit: Number(line.credit ?? 0),
        memo: line.memo ?? "",
      })),
      totalsRow: { account: ar ? "الإجمالي" : "Total", debit: row.debit, credit: row.credit },
      rtl: ar,
    });

  /* ---------------- render ---------------- */

  return (
    <>
      <PageHeader
        title={ar ? "دفتر اليومية العامة" : "Daily General Journal"}
        subtitle={
          ar
            ? "القيود المحاسبية اليومية مع مراجعة فورية لتوازن المدين والدائن"
            : "Daily journal entries with an instant debit/credit balance check"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DayNavigator
              value={selectedDate}
              onChange={setSelectedDate}
              lang={lang}
              label={ar ? "تاريخ القيود" : "Journal date"}
            />
            <span className="hidden h-6 w-px bg-border sm:block" aria-hidden />
            <ReportActions
              isRtl={ar}
              onExport={handleExport}
              onPrint={handlePrint}
              empty={visibleRows.length === 0}
            />
          </div>
        }
      />

      <div className="space-y-4">
        <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <VortexMetricCard
            title={ar ? "إجمالي المدين" : "Total debit"}
            value={dayTotals.debit}
            type="currency"
            currency={currency}
            tone="danger"
            icon={<ArrowDownLeft />}
            subtitle={ar ? "مجموع أطراف المدين لليوم" : "Day's debit lines"}
          />
          <VortexMetricCard
            title={ar ? "إجمالي الدائن" : "Total credit"}
            value={dayTotals.credit}
            type="currency"
            currency={currency}
            tone="success"
            icon={<ArrowUpRight />}
            subtitle={ar ? "مجموع أطراف الدائن لليوم" : "Day's credit lines"}
          />
          <VortexMetricCard
            title={ar ? "عدد القيود" : "Journal entries"}
            value={dayTotals.count}
            type="count"
            tone="info"
            icon={<CalendarDays />}
            subtitle={dateLabel}
          />
          <VortexMetricCard
            title={ar ? "مطابقة اليومية" : "Journal balance"}
            value={
              dayTotals.balanced
                ? ar
                  ? "متوازن"
                  : "Balanced"
                : ar
                  ? "يحتاج مراجعة"
                  : "Review needed"
            }
            type="text"
            tone={dayTotals.balanced ? "success" : "danger"}
            icon={dayTotals.balanced ? <CheckCircle2 /> : <AlertCircle />}
            subtitle={
              dayTotals.balanced
                ? ar
                  ? "المدين يساوي الدائن"
                  : "Debits equal credits"
                : ar
                  ? `${dayTotals.unbalancedCount} قيد غير متوازن · فرق ${money(dayTotals.difference)}`
                  : `${dayTotals.unbalancedCount} unbalanced · ${money(dayTotals.difference)} difference`
            }
          />
        </section>

        <RecordsView<JournalRow>
          toolbar={
            <TableToolbar
              sticky={false}
              lang={lang}
              search={{
                value: search,
                onValueChange: setSearch,
                placeholder: ar
                  ? "ابحث برقم القيد أو البيان أو اسم/كود الحساب أو المبلغ…"
                  : "Search entry #, memo, account name/code or amount…",
                resultCount: visibleRows.length,
              }}
              filters={{
                definitions: filterDefinitions,
                values: filters,
                onValueChange: setFilters,
              }}
              sort={{ options: sortOptions, value: sortValue, onValueChange: onToolbarSort }}
              viewToggle={
                <RecordsViewToggle
                  value={viewMode}
                  onChange={setViewMode}
                  modes={["table", "cards"]}
                />
              }
              end={
                <RecordsColumnPicker
                  columns={DAILY_JOURNAL_COLUMNS.columns}
                  visibility={colVis.visibility}
                  onToggle={colVis.toggle}
                  onReset={colVis.reset}
                />
              }
            >
              {sourceCounts.length > 1 ? (
                <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
                  <button
                    type="button"
                    onClick={() => setFilters(({ source: _source, ...rest }) => rest)}
                    className={quietChipClass(!activeSource)}
                    aria-pressed={!activeSource}
                  >
                    {ar ? "الكل" : "All"}
                    <span className="font-mono opacity-70">{rows.length}</span>
                  </button>
                  {sourceCounts.map(([key, count]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setFilters((prev) => ({
                          ...prev,
                          source: activeSource === key ? undefined : key,
                        }))
                      }
                      className={quietChipClass(activeSource === key)}
                      aria-pressed={activeSource === key}
                    >
                      {key === MANUAL_SOURCE ? sourceLabel(null) : sourceLabel(key)}
                      <span className="font-mono opacity-70">{count}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </TableToolbar>
          }
          viewMode={viewMode}
          rows={visibleRows}
          getRowId={(row) => row.id}
          columns={columns}
          sort={sort}
          onSortChange={setSort}
          loading={loading}
          refreshing={refreshing}
          error={journalQuery.error}
          onRetry={() => void journalQuery.refetch()}
          onRowClick={setSelectedRow}
          empty={{
            icon: <BookOpen />,
            title: rows.length
              ? ar
                ? "لا توجد قيود مطابقة"
                : "No matching entries"
              : ar
                ? `لا توجد قيود بتاريخ ${dateLabel}`
                : `No entries on ${dateLabel}`,
            description: rows.length
              ? ar
                ? "جرّب مسح البحث أو التصفية."
                : "Try clearing the search or filters."
              : ar
                ? "استخدم أسهم التنقل للانتقال إلى يوم آخر."
                : "Use the arrows to move to another day.",
          }}
          renderCard={(row) => (
            <div className="flex h-full flex-col gap-3 rounded-2xl border border-border/80 bg-card p-4 shadow-sm transition-all hover:border-primary/40 hover:shadow-md">
              <div className="flex items-start justify-between gap-2">
                <RecordIdentityCell
                  number={row.entry.entry_number}
                  date={row.entry.entry_date}
                  timestamp={row.entry.created_at}
                  isRtl={ar}
                />
                <StatusBadge tone={sourceTone(row.entry.source_type)}>
                  {sourceLabel(row.entry.source_type, row.entry.source_party_name)}
                </StatusBadge>
              </div>
              <div className="space-y-1.5">
                <AccountsCell lines={row.debitLines} side="debit" />
                <AccountsCell lines={row.creditLines} side="credit" />
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground">
                {row.entry.memo || (ar ? "بدون بيان" : "No memo")}
              </p>
              <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2">
                {row.balanced ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-success">
                    <CheckCircle2 className="size-3.5" /> {ar ? "متوازن" : "Balanced"}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] text-warning">
                    <AlertTriangle className="size-3.5" /> {money(row.difference)}
                  </span>
                )}
                <span className="font-mono text-sm font-black tabular-nums">
                  {money(row.debit)}{" "}
                  <span className="text-[10px] font-normal text-muted-foreground">{currency}</span>
                </span>
              </div>
            </div>
          )}
        />

        {visibleRows.length > 0 ? (
          <section
            aria-label={ar ? "إجماليات النتائج المعروضة" : "Totals of shown results"}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-surface-2/40 px-4 py-3 text-xs"
          >
            <div className="flex items-center gap-2 text-muted-foreground">
              {visibleTotals.balanced ? (
                <CheckCircle2 className="size-4 text-success" />
              ) : (
                <AlertCircle className="size-4 text-warning" />
              )}
              <span>
                {ar ? `${visibleTotals.count} قيد معروض` : `${visibleTotals.count} entries shown`}
                {isFiltered ? (ar ? ` من ${rows.length}` : ` of ${rows.length}`) : null}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 font-medium">
              <span className="text-destructive">
                {ar ? "المدين" : "Debit"}:{" "}
                <strong className="font-mono tabular-nums">{money(visibleTotals.debit)}</strong>
              </span>
              <span className="text-success">
                {ar ? "الدائن" : "Credit"}:{" "}
                <strong className="font-mono tabular-nums">{money(visibleTotals.credit)}</strong>
              </span>
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <Scale className="size-3.5" />
                {ar ? "الفرق" : "Difference"}:{" "}
                <strong
                  className={cn(
                    "font-mono tabular-nums",
                    visibleTotals.difference ? "text-warning" : "text-foreground",
                  )}
                >
                  {money(visibleTotals.difference)}
                </strong>
              </span>
            </div>
          </section>
        ) : null}
      </div>

      <Sheet open={Boolean(selectedRow)} onOpenChange={(open) => !open && setSelectedRow(null)}>
        <SheetContent
          side="left"
          className="h-full w-full overflow-hidden border-s border-border/80 bg-background/95 p-0 shadow-2xl backdrop-blur-xl sm:max-w-xl md:max-w-2xl"
          dir={ar ? "rtl" : "ltr"}
        >
          {selectedRow ? (
            <div className="flex h-full flex-col">
              <div className="shrink-0 border-b border-border/60 bg-muted/20 p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-primary/30 bg-primary/10 text-primary shadow-xs">
                      <BookOpen className="size-6 stroke-[2.2]" />
                    </div>
                    <div className="min-w-0">
                      <SheetTitle className="truncate font-mono text-lg font-black tracking-tight text-foreground sm:text-xl">
                        {selectedRow.entry.entry_number}
                      </SheetTitle>
                      <SheetDescription className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">
                          {ar ? "قيد يومية" : "Journal entry"}
                        </span>
                        <span>•</span>
                        <VortexDateBadge
                          date={selectedRow.entry.created_at}
                          variant="formal"
                          showTime
                        />
                      </SheetDescription>
                    </div>
                  </div>
                </div>
              </div>

              <div className="custom-scrollbar flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border/70 bg-card/80 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={sourceTone(selectedRow.entry.source_type)}>
                      {sourceLabel(
                        selectedRow.entry.source_type,
                        selectedRow.entry.source_party_name,
                      )}
                    </StatusBadge>
                    <StatusBadge
                      tone={selectedRow.entry.status === "DRAFT" ? "warning" : "success"}
                      dot
                    >
                      {selectedRow.entry.status === "DRAFT"
                        ? ar
                          ? "مسودة"
                          : "Draft"
                        : ar
                          ? "مرحّل"
                          : "Posted"}
                    </StatusBadge>
                    <StatusBadge tone={selectedRow.balanced ? "success" : "danger"}>
                      {selectedRow.balanced
                        ? ar
                          ? "متوازن"
                          : "Balanced"
                        : `${ar ? "فرق" : "Diff"} ${money(selectedRow.difference)}`}
                    </StatusBadge>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <div className="rounded-2xl border border-destructive/25 bg-card p-3.5">
                    <span className="block text-[11px] font-bold text-muted-foreground">
                      {ar ? "إجمالي المدين" : "Total debit"}
                    </span>
                    <p className="mt-0.5 font-mono text-lg font-black text-destructive sm:text-xl">
                      {money(selectedRow.debit)}{" "}
                      <span className="text-xs font-normal">{currency}</span>
                    </p>
                  </div>
                  <div className="rounded-2xl border border-emerald-500/25 bg-card p-3.5">
                    <span className="block text-[11px] font-bold text-muted-foreground">
                      {ar ? "إجمالي الدائن" : "Total credit"}
                    </span>
                    <p className="mt-0.5 font-mono text-lg font-black text-emerald-500 sm:text-xl">
                      {money(selectedRow.credit)}{" "}
                      <span className="text-xs font-normal">{currency}</span>
                    </p>
                  </div>
                  <div
                    className={cn(
                      "col-span-2 rounded-2xl border p-3.5 sm:col-span-1",
                      selectedRow.balanced
                        ? "border-emerald-500/25 bg-card"
                        : "border-amber-500/25 bg-amber-500/5",
                    )}
                  >
                    <span className="block text-[11px] font-bold text-muted-foreground">
                      {ar ? "حالة التوازن" : "Balance status"}
                    </span>
                    <p
                      className={cn(
                        "mt-1 flex items-center gap-1.5 font-bold",
                        selectedRow.balanced ? "text-emerald-500" : "text-amber-500",
                      )}
                    >
                      {selectedRow.balanced ? (
                        <CheckCircle2 className="size-4" />
                      ) : (
                        <AlertTriangle className="size-4" />
                      )}
                      {selectedRow.balanced
                        ? ar
                          ? "متوازن"
                          : "Balanced"
                        : money(selectedRow.difference)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <CalendarDays className="size-4 text-primary" />
                      {ar ? "تاريخ القيد" : "Entry date"}
                    </span>
                    <p className="text-sm font-bold text-foreground">
                      {formatFormalDate(selectedRow.entry.entry_date, { isRtl: ar })}
                    </p>
                    <p className="border-t border-border/40 pt-2 font-mono text-xs text-muted-foreground">
                      {
                        formatFormalDateTime(selectedRow.entry.created_at, {
                          showTime: true,
                          isRtl: ar,
                        }).time
                      }
                    </p>
                  </div>
                  <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
                    <span className="text-xs font-bold text-foreground">
                      {ar ? "مصدر القيد" : "Entry source"}
                    </span>
                    <p className="text-sm font-bold text-foreground">
                      {sourceLabel(
                        selectedRow.entry.source_type,
                        selectedRow.entry.source_party_name,
                      )}
                    </p>
                    <p
                      className="border-t border-border/40 pt-2 font-mono text-xs text-muted-foreground"
                      dir="ltr"
                    >
                      #{selectedRow.entry.entry_number}
                    </p>
                  </div>
                </div>

                <div className="space-y-1 rounded-2xl border border-border/70 bg-card p-4 text-xs">
                  <span className="font-bold text-foreground">{ar ? "البيان" : "Memo"}</span>
                  <p className="leading-relaxed text-muted-foreground">
                    {selectedRow.entry.memo || (ar ? "بدون بيان" : "No memo")}
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <Scale className="size-4 text-primary" />
                      {ar ? "بنود القيد" : "Journal lines"}
                    </span>
                    <span className="rounded-md border border-border/50 bg-muted/50 px-2 py-0.5 font-mono text-[11px] font-bold text-muted-foreground">
                      {(selectedRow.entry.journal_lines ?? []).length} {ar ? "بنود" : "lines"}
                    </span>
                  </div>

                  <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="border-b border-border/60 bg-muted/40 text-muted-foreground">
                          <tr>
                            <th className="w-8 px-3.5 py-2.5 text-start font-semibold">م</th>
                            <th className="px-3.5 py-2.5 text-start font-semibold">
                              {ar ? "الحساب" : "Account"}
                            </th>
                            <th className="px-3.5 py-2.5 text-start font-semibold">
                              {ar ? "الكود" : "Code"}
                            </th>
                            <th className="px-3.5 py-2.5 text-end font-semibold text-destructive">
                              {ar ? "مدين" : "Debit"}
                            </th>
                            <th className="px-3.5 py-2.5 text-end font-semibold text-emerald-500">
                              {ar ? "دائن" : "Credit"}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/40">
                          {(selectedRow.entry.journal_lines ?? []).map((line, index) => (
                            <tr
                              key={`${selectedRow.id}-${index}`}
                              className="transition-colors hover:bg-muted/20"
                            >
                              <td className="px-3.5 py-3 font-mono text-muted-foreground">
                                {index + 1}
                              </td>
                              <td className="px-3.5 py-3">
                                <span className="block font-bold text-foreground">
                                  {line.accounts?.name_ar ?? "—"}
                                </span>
                                {line.memo && (
                                  <span className="mt-0.5 block text-[10px] text-muted-foreground">
                                    {line.memo}
                                  </span>
                                )}
                              </td>
                              <td className="px-3.5 py-3 font-mono text-muted-foreground" dir="ltr">
                                {line.accounts?.code ?? "—"}
                              </td>
                              <td className="px-3.5 py-3 text-end font-mono font-bold tabular-nums text-destructive">
                                {Number(line.debit ?? 0) > 0 ? money(Number(line.debit)) : "—"}
                              </td>
                              <td className="px-3.5 py-3 text-end font-mono font-bold tabular-nums text-emerald-500">
                                {Number(line.credit ?? 0) > 0 ? money(Number(line.credit)) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="border-t border-border/60 bg-muted/30">
                          <tr className="text-xs font-bold">
                            <td colSpan={3} className="px-3.5 py-3">
                              {ar ? "الإجمالي" : "Total"}
                            </td>
                            <td className="px-3.5 py-3 text-end font-mono text-destructive">
                              {money(selectedRow.debit)}
                            </td>
                            <td className="px-3.5 py-3 text-end font-mono text-emerald-500">
                              {money(selectedRow.credit)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                </div>
              </div>

              <div className="shrink-0 border-t border-border/60 bg-muted/20 p-4">
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    size="sm"
                    onClick={() => printEntry(selectedRow)}
                    className="h-9 flex-1 rounded-xl gap-1.5 text-xs font-bold sm:flex-initial"
                  >
                    <Printer className="size-3.5 shrink-0" />
                    {ar ? "طباعة القيد" : "Print entry"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedRow(null)}
                    className="h-9 rounded-xl text-xs"
                  >
                    {ar ? "إغلاق" : "Close"}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
