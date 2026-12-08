/**
 * Expense register — the list.
 *
 * The toolbar is the whole interaction model: search, filter, quick status
 * chips, and New. Everything below it is one `DataTable` fed by the paginated
 * `list_expenses` RPC, so adding a column never means adding a query.
 *
 * Keyboard behaviour is deliberate: F2 edits, F3 records a payment, Enter opens
 * the detail, Escape closes. This screen is used dozens of times a day by the
 * same people, and reaching for the mouse each time is the difference between a
 * system that is tolerated and one that is used.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useI18n } from "@/lib/i18n";
import { moneyCell } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsView, type RecordsViewMode } from "@/components/ui/records-view";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { QuickFilterBar, type QuickFilterItem } from "@/components/ui/quick-filter-bar";
import { PageHeader } from "@/components/page-header";
import { formatFormalDate } from "@/lib/format-preferences";
import { VoucherDateStamp } from "@/components/vouchers/voucher-display";
import { ExpenseSummaryCards } from "./expense-summary-cards";
import { ExpenseFilterSheet } from "./expense-filter-sheet";
import { ExpenseStatusBadge, ExpensePaymentBadge } from "./expense-status-badge";
import {
  activeExpenseFilterCount,
  isOverdue,
  today,
  EMPTY_EXPENSE_FILTERS,
  type ExpenseListFilters,
} from "@/lib/expenses/query-keys";
import type { ExpenseListRow, ExpenseSummary } from "@/lib/expenses/types";
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CircleDollarSign,
  Copy,
  Filter,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  X,
} from "lucide-react";

export interface ExpenseRegisterProps {
  rows: ExpenseListRow[];
  summary: ExpenseSummary | undefined;
  summaryError?: Error | null;
  lookups: React.ComponentProps<typeof ExpenseFilterSheet>["lookups"];
  filters: ExpenseListFilters;
  onFiltersChange: (next: ExpenseListFilters) => void;
  onRefresh: () => void;
  isLoading: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  onLoadMore: () => void;
  error: Error | null;
  onCreate: () => void;
  onOpen: (row: ExpenseListRow) => void;
  onEdit: (row: ExpenseListRow) => void;
  onPay: (row: ExpenseListRow) => void;
  title?: string;
  subtitle?: string;
  showSummary?: boolean;
  totalCount?: number;
  mode?: "approvals" | "archive";
}

export function ExpenseRegister({
  mode,
  rows,
  summary,
  summaryError,
  lookups,
  filters,
  onFiltersChange,
  onRefresh,
  isLoading,
  isFetching,
  isFetchingNextPage,
  hasNextPage,
  onLoadMore,
  error,
  onCreate,
  onOpen,
  onEdit,
  onPay,
  title,
  subtitle,
  showSummary = true,
  totalCount,
}: ExpenseRegisterProps) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";

  const [filterOpen, setFilterOpen] = useState(false);
  const [searchText, setSearchText] = useState(filters.search);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  /* Unified records vocabulary: cards | list | table — persisted per screen (المحور 4). */
  const [viewMode, setViewMode] = usePersistedViewMode("expenses", "table");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyReference = useCallback(
    (row: ExpenseListRow) => {
      if (!navigator.clipboard?.writeText) {
        toast.error(ar ? "تعذر نسخ الرقم" : "Could not copy");
        return;
      }
      void navigator.clipboard.writeText(row.reference).then(
        () => {
          setCopiedId(row.id);
          window.setTimeout(() => setCopiedId((id) => (id === row.id ? null : id)), 1500);
        },
        () => toast.error(ar ? "تعذر نسخ الرقم" : "Could not copy"),
      );
    },
    [ar],
  );

  /* -------------------------------------------------- debounced search */
  // 300 ms: long enough that typing "electricity" is one request, short enough
  // that the list feels like it is following the keystrokes.
  useEffect(() => {
    if (searchText === filters.search) return;
    const handle = setTimeout(() => {
      onFiltersChange({ ...filters, search: searchText });
    }, 300);
    return () => clearTimeout(handle);
  }, [searchText, filters, onFiltersChange]);

  // Keep the local box in sync when the filters are changed from elsewhere
  // (a summary card click, a reset) without fighting the user mid-typing.
  useEffect(() => {
    setSearchText((current) => (current === filters.search ? current : filters.search));
  }, [filters.search]);

  /* -------------------------------------------------- quick filters */
  /* Unified QuickFilterBar items (المحور 8): tone-tinted chips, always visible in
   * all view modes. `value` is derived from the current filters so the bar stays
   * a radio group rather than five independent toggles. */
  const quickFilterItems = useMemo<QuickFilterItem[]>(
    () => [
      {
        id: "all",
        label: t("common.all"),
        tone: "primary",
      },
      {
        id: "pending",
        label: ar ? "بانتظار الاعتماد" : "Awaiting approval",
        count: summary?.pending_count ?? 0,
        tone: "warning",
      },
      {
        id: "unpaid",
        label: ar ? "مستحق غير مسدّد" : "Outstanding",
        count: summary?.unpaid_count ?? 0,
        tone: "danger",
      },
      {
        id: "overdue",
        label: ar ? "متأخر" : "Overdue",
        count: summary?.overdue_count ?? 0,
        tone: "danger",
      },
      {
        id: "drafts",
        label: ar ? "مسودات" : "Drafts",
        count: summary?.draft_count ?? 0,
        tone: "info",
      },
    ],
    [summary, ar, t],
  );

  const quickFilterValue = useMemo<string>(() => {
    if (filters.status.length === 1 && filters.status[0] === "SUBMITTED") return "pending";
    if (filters.status.length === 1 && filters.status[0] === "DRAFT") return "drafts";
    if (filters.paymentState === "unpaid" && filters.dateTo !== null && filters.dateTo <= today())
      return "overdue";
    if (filters.paymentState === "unpaid" || filters.paymentState === "partial") return "unpaid";
    return "all";
  }, [filters]);

  const applyQuickFilter = useCallback(
    (id: string) => {
      if (id === "all") {
        onFiltersChange({ ...filters, status: [], paymentState: null, dateTo: null });
      } else if (id === "pending") {
        onFiltersChange({ ...filters, status: ["SUBMITTED"], paymentState: null });
      } else if (id === "unpaid") {
        onFiltersChange({ ...filters, status: [], paymentState: "unpaid" });
      } else if (id === "overdue") {
        onFiltersChange({
          ...filters,
          paymentState: "unpaid",
          status: [],
          // Anything due after today cannot be overdue, so the upper bound is
          // today and the lower bound is left open.
          dateTo: today(),
        });
      } else if (id === "drafts") {
        onFiltersChange({ ...filters, status: ["DRAFT"], paymentState: null });
      }
    },
    [filters, onFiltersChange],
  );

  /* -------------------------------------------------- keyboard */
  const focusedRow = useMemo(
    () => rows.find((row) => row.id === hoveredId) ?? null,
    [rows, hoveredId],
  );

  useEffect(() => {
    function handler(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      // Never hijack a key while the operator is typing.
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      switch (event.key) {
        case "F2":
          if (focusedRow && (focusedRow.status === "DRAFT" || focusedRow.status === "REJECTED")) {
            event.preventDefault();
            onEdit(focusedRow);
          } else if (focusedRow) {
            toast.info(t("expenses.warn.immutable"));
          }
          break;
        case "F3":
          if (
            focusedRow &&
            (focusedRow.status === "APPROVED" ||
              focusedRow.status === "POSTED" ||
              focusedRow.status === "PARTIALLY_PAID")
          ) {
            event.preventDefault();
            onPay(focusedRow);
          } else if (focusedRow) {
            toast.info(
              ar
                ? "المصروف بحاجة للاعتماد أولاً لتسجيل السداد"
                : "Approval is required before recording payment",
            );
          }
          break;
        case "Enter":
          if (focusedRow) {
            event.preventDefault();
            onOpen(focusedRow);
          }
          break;
        case "Escape":
          setHoveredId(null);
          break;
      }
    }

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [focusedRow, onEdit, onPay, onOpen, ar, t]);

  /* -------------------------------------------------- columns */
  const columns = useMemo<DataTableColumn<ExpenseListRow>[]>(
    () => [
      {
        key: "reference",
        header: ar ? "رقم المصروف" : "Expense No.",
        width: "w-[190px]",
        sortable: true,
        sortValue: (row) => `${row.expense_date} ${row.created_at ?? ""} ${row.reference}`,
        cell: (row) => (
          <div className="flex flex-col gap-0.5 py-0.5">
            <div className="flex items-center gap-1">
              <span className="truncate font-mono text-xs font-bold text-primary">
                {row.reference}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  copyReference(row);
                }}
                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                aria-label={ar ? "نسخ رقم المصروف" : "Copy expense number"}
              >
                {copiedId === row.id ? (
                  <Check className="size-3 text-emerald-500" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            </div>
            <VoucherDateStamp
              businessDate={row.expense_date}
              createdAt={row.created_at}
              size="sm"
            />
            {row.due_date ? (
              <span className="text-[10px] text-muted-foreground">
                {ar ? "يستحق" : "due"} {formatFormalDate(row.due_date, { isRtl: ar })}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: "description",
        header: ar ? "البيان / التصنيف" : "Details",
        cell: (row) => (
          <div className="flex flex-col">
            <span className="truncate text-[13px] text-foreground">
              {row.description || row.primary_category_ar || row.primary_category || "—"}
            </span>
            <span className="truncate text-[11px] text-muted-foreground">
              {[
                ar
                  ? row.primary_category_ar || row.primary_category
                  : row.primary_category || row.primary_category_ar,
                row.cost_center_name,
              ]
                .filter(Boolean)
                .join(" · ") || "—"}
            </span>
          </div>
        ),
      },
      {
        key: "payee",
        header: ar ? "الجهة" : "Payee",
        hideBelow: "md",
        cell: (row) => (
          <span className="text-[12px] text-muted-foreground">
            {row.supplier_name ?? row.employee_name ?? row.payee_name ?? "—"}
          </span>
        ),
      },
      {
        key: "total",
        header: ar ? "المبلغ" : "Total",
        align: "end",
        width: "w-[120px]",
        sortable: true,
        sortValue: (row) => Number(row.total_amount),
        cell: (row) => (
          <span className="font-mono text-[13px] font-semibold tabular-nums text-foreground">
            {moneyCell(row.total_amount)}
          </span>
        ),
      },
      {
        key: "paid",
        header: ar ? "المدفوع" : "Paid",
        align: "end",
        width: "w-[110px]",
        hideBelow: "lg",
        sortable: true,
        sortValue: (row) => Number(row.paid_amount),
        cell: (row) => (
          <span className="font-mono text-[12px] tabular-nums text-emerald-600 dark:text-emerald-400">
            {moneyCell(row.paid_amount)}
          </span>
        ),
      },
      {
        key: "remaining",
        header: ar ? "المتبقي" : "Remaining",
        align: "end",
        width: "w-[110px]",
        hideBelow: "sm",
        sortable: true,
        sortValue: (row) => Number(row.remaining_amount),
        cell: (row) => {
          const overdue = isOverdue(row.due_date, Number(row.remaining_amount), row.status);
          return (
            <span
              className={cn(
                "font-mono text-[12px] tabular-nums",
                overdue ? "font-semibold text-destructive" : "text-muted-foreground",
              )}
            >
              {moneyCell(row.remaining_amount)}
            </span>
          );
        },
      },
      {
        key: "status",
        header: ar ? "الحالة" : "Status",
        width: "w-[150px]",
        cell: (row) => (
          <ExpenseStatusBadge
            status={row.status}
            paid={Number(row.paid_amount)}
            total={Number(row.total_amount)}
            showLock
          />
        ),
      },
      {
        key: "actions",
        header: "",
        align: "end",
        width: "w-[100px]",
        cell: (row) => {
          const canPay =
            (row.status === "APPROVED" ||
              row.status === "POSTED" ||
              row.status === "PARTIALLY_PAID") &&
            Number(row.remaining_amount) > 0;
          return (
            <div
              className="flex items-center justify-end gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              {canPay ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs font-medium text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 dark:text-emerald-400"
                  onClick={() => onPay(row)}
                  title={ar ? "سداد المصروف" : "Pay"}
                >
                  <CircleDollarSign className="me-1 size-3.5" />
                  <span>{ar ? "سداد" : "Pay"}</span>
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [t, ar, copiedId, copyReference],
  );

  const activeCount = activeExpenseFilterCount(filters);

  /* -------------------------------------------------- export */
  // Export is bounded to what is loaded, and says so. A "download everything"
  // button against a million-row register is a denial-of-service you inflict on
  // yourself, and the honest alternative is a server-side export job.
  const exportCsv = useCallback(() => {
    if (!rows.length) {
      toast.info(t("common.no_data"));
      return;
    }

    const header = [
      ar ? "رقم المصروف" : "Expense No.",
      ar ? "التاريخ" : "Date",
      ar ? "الجهة" : "Payee",
      ar ? "التصنيف" : "Category",
      ar ? "الحالة" : "Status",
      ar ? "الإجمالي" : "Total",
      ar ? "المدفوع" : "Paid",
      ar ? "المتبقي" : "Remaining",
    ];

    const body = rows.map((row) => [
      row.reference,
      row.expense_date,
      row.supplier_name ?? row.employee_name ?? row.payee_name ?? "",
      row.primary_category ?? "",
      row.status,
      Number(row.total_amount).toFixed(2),
      Number(row.paid_amount).toFixed(2),
      Number(row.remaining_amount).toFixed(2),
    ]);

    // BOM first: without it Excel renders Arabic columns as mojibake.
    const csv = [header, ...body]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");

    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `expenses-${today()}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    if (hasNextPage) {
      toast.info(
        ar
          ? "تم تصدير السجلات المحمّلة فقط — وسّع الفترة أو ضيّق الفلاتر للتصدير الكامل"
          : "Exported the loaded rows only — widen the period or narrow the filters for a full export",
      );
    }
  }, [rows, ar, t, hasNextPage]);

  return (
    <>
      <PageHeader
        title={title ?? t("expenses.title")}
        subtitle={subtitle ?? t("expenses.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            {mode === "approvals" ? (
              <Button variant="outline" size="sm" onClick={onRefresh} disabled={isFetching}>
                <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} />
                <span className="hidden sm:inline">{ar ? "تحديث الصندوق" : "Refresh"}</span>
              </Button>
            ) : (
              <>
                <Button variant="outline" size="sm" onClick={exportCsv}>
                  <ArrowDownToLine className="size-3.5" />
                  <span className="hidden sm:inline">{t("expenses.export")}</span>
                </Button>
                <Button size="sm" onClick={onCreate}>
                  <Plus className="size-4" />
                  {t("expenses.new")}
                </Button>
              </>
            )}
          </div>
        }
      />

      <div className="space-y-4">
        {showSummary ? (
          <ExpenseSummaryCards
            summary={summary}
            loading={isLoading && !summary}
            onSelect={(key) => {
              // The cards double as the fastest filter, so a click narrows the
              // register rather than doing nothing.
              if (key === "pending_total") {
                onFiltersChange({ ...filters, status: ["SUBMITTED"], paymentState: null });
              } else if (key === "outstanding_total") {
                onFiltersChange({ ...filters, status: [], paymentState: "unpaid" });
              } else if (key === "paid_total") {
                onFiltersChange({ ...filters, status: [], paymentState: "paid" });
              } else if (key === "period_total") {
                onFiltersChange({ ...filters, status: [], paymentState: null });
              }
            }}
          />
        ) : null}
        {showSummary && summaryError ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" />
              {ar
                ? "تعذر تحميل ملخص المصروفات؛ الأرقام المعروضة مؤقتة. أعد المحاولة."
                : "Expense summary failed to load; displayed figures are temporary. Retry."}
            </span>
            <Button variant="outline" size="sm" onClick={onRefresh}>
              {t("common.retry")}
            </Button>
          </div>
        ) : null}

        <RecordsView<ExpenseListRow>
          toolbar={
            <RecordsToolbar
              sticky={false}
              searchValue={searchText}
              onSearchChange={setSearchText}
              searchPlaceholder={t("expenses.search_placeholder")}
              resultCount={rows.length}
              activeFilterCount={activeCount}
              onFilterOpen={() => setFilterOpen(true)}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              viewModes={["table", "list", "cards"]}
              compactSearch
            >
              <QuickFilterBar
                items={quickFilterItems}
                value={quickFilterValue}
                onChange={applyQuickFilter}
                ariaLabel={t("common.filter")}
              />
            </RecordsToolbar>
          }
          rows={rows}
          getRowId={(row) => row.id}
          viewMode={viewMode}
          loading={isLoading && rows.length === 0}
          refreshing={isFetching && !isLoading && !isFetchingNextPage}
          error={error}
          onRetry={onRefresh}
          infinite={viewMode === "table"}
          hasMore={Boolean(hasNextPage)}
          onLoadMore={onLoadMore}
          loadingMore={isFetchingNextPage}
          totalCount={totalCount ?? summary?.total_count}
          columns={columns}
          minWidth={980}
          sort={sort}
          onSortChange={setSort}
          onRowClick={(row) => onOpen(row)}
          tableRowProps={(row) => ({
            onMouseEnter: () => setHoveredId(row.id),
          })}
          empty={{
            icon: <Receipt />,
            title: t("expenses.empty"),
            description: t("expenses.empty_hint"),
            action: (
              <Button size="sm" onClick={onCreate}>
                <Plus className="size-4" />
                {t("expenses.new")}
              </Button>
            ),
          }}
          renderCard={(row) => {
            /* تصميم بطاقات المنتجات الموحد (card-mullak): شريط جانبي ملوّن حسب
             * حالة السداد + شارات أعلى + عنوان + صف إجمالي سفلي. */
            const paid = Number(row.paid_amount);
            const total = Number(row.total_amount);
            const isSettled = row.status === "PAID" || paid >= total;
            const overdue = isOverdue(row.due_date, Number(row.remaining_amount), row.status);
            const accent = overdue
              ? "border-r-rose-500 hover:border-rose-500/60 shadow-rose-500/5"
              : isSettled
                ? "border-r-emerald-500 hover:border-emerald-500/60 shadow-emerald-500/5"
                : row.status === "DRAFT"
                  ? "border-r-muted-foreground/40"
                  : "border-r-amber-500 hover:border-amber-500/60 shadow-amber-500/5";
            return (
              <button
                type="button"
                onClick={() => onOpen(row)}
                className={cn(
                  "card-mullak group relative flex w-full flex-col rounded-2xl border border-r-4 p-3.5 text-start transition-all duration-200 hover:shadow-md",
                  accent,
                )}
              >
                {/* شارات أعلى: المرجع + الحالة */}
                <div className="mb-2 flex items-center justify-between gap-1.5">
                  <span className="inline-flex max-w-[120px] items-center gap-1 truncate rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-primary">
                    {row.reference}
                  </span>
                  <ExpenseStatusBadge status={row.status} paid={paid} total={total} showLock />
                </div>

                {/* العنوان: البيان */}
                <h4
                  className="mb-1.5 line-clamp-2 text-xs font-bold leading-snug text-foreground transition-colors group-hover:text-primary sm:text-sm"
                  dir="rtl"
                >
                  {row.description || row.primary_category_ar || row.primary_category || "—"}
                </h4>

                {/* حبيبات: التصنيف والجهة والتاريخ */}
                <div className="mb-2.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                  {(row.primary_category_ar || row.primary_category) && (
                    <span className="rounded-md border border-border/50 bg-surface-2/70 px-1.5 py-0.2">
                      {ar ? row.primary_category_ar || row.primary_category : row.primary_category}
                    </span>
                  )}
                  {(row.supplier_name ?? row.employee_name ?? row.payee_name) && (
                    <span className="rounded-md border border-border/50 bg-surface-2/70 px-1.5 py-0.2">
                      {row.supplier_name ?? row.employee_name ?? row.payee_name}
                    </span>
                  )}
                  <VoucherDateStamp
                    businessDate={row.expense_date}
                    createdAt={row.created_at}
                    size="sm"
                    className="rounded-md border border-border/50 bg-surface-2/70 px-1.5 py-0.5 text-[10px]"
                  />
                </div>

                {/* صف الإجماليات السفلي */}
                <div className="mt-auto flex items-center justify-between gap-1.5 border-t border-border/60 pt-2">
                  <div className="min-w-0">
                    <p className="text-[9px] font-medium text-muted-foreground sm:text-[10px]">
                      {ar ? "المتبقي" : "Remaining"}
                    </p>
                    <p
                      className={cn(
                        "font-mono text-[11px] font-semibold tabular-nums sm:text-xs",
                        overdue ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {moneyCell(row.remaining_amount)}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="text-[9px] font-medium text-muted-foreground sm:text-[10px]">
                      {ar ? "الإجمالي" : "Total"}
                    </p>
                    <p className="font-mono text-xs font-black tabular-nums text-foreground sm:text-sm">
                      {moneyCell(row.total_amount)}
                    </p>
                  </div>
                </div>
              </button>
            );
          }}
          renderListRow={(row) => (
            <button
              type="button"
              onClick={() => onOpen(row)}
              onMouseEnter={() => setHoveredId(row.id)}
              className="flex w-full items-center gap-3 rounded-2xl border border-border/50 bg-surface px-3.5 py-3 text-start transition hover:border-border"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-semibold text-foreground">
                  {row.description || row.primary_category_ar || row.primary_category || "—"}
                </span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-mono text-[11px] font-semibold text-primary">
                    {row.reference}
                  </span>
                  <VoucherDateStamp
                    businessDate={row.expense_date}
                    createdAt={row.created_at}
                    size="sm"
                  />
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <ExpenseStatusBadge
                  status={row.status}
                  paid={Number(row.paid_amount)}
                  total={Number(row.total_amount)}
                />
                <span className="font-mono text-[12px] font-semibold tabular-nums text-foreground">
                  {moneyCell(row.total_amount)}
                </span>
              </div>
            </button>
          )}
        />
      </div>

      <ExpenseFilterSheet
        open={filterOpen}
        onOpenChange={setFilterOpen}
        filters={filters}
        onApply={onFiltersChange}
        lookups={lookups}
      />
    </>
  );
}

export { EMPTY_EXPENSE_FILTERS };
export type { ExpenseListFilters };
