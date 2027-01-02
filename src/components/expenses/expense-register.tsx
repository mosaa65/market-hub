/**
 * Expense register & approval queue — unified records surface.
 *
 * Uses the system-wide RecordsToolbar + RecordsSortPanel + ExpenseFilterSheet +
 * RecordsView architecture so approvals and the expense register match Sales,
 * Products, and Inventory across table, list, and card views.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { moneyCell } from "@/lib/format";
import { formatFormalDate, toSystemDigits, formatAmountNumber } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsSortPanel } from "@/components/ui/records-panels";
import { RecordsView } from "@/components/ui/records-view";
import type { SortOption } from "@/components/ui/table-toolbar";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useBreakpoint } from "@/design/breakpoints";
import { QuickFilterBar, type QuickFilterItem } from "@/components/ui/quick-filter-bar";
import { PageHeader } from "@/components/page-header";
import { VoucherDateStamp } from "@/components/vouchers/voucher-display";
import { ExpenseSummaryCards } from "./expense-summary-cards";
import { CategoryAvatar } from "./expense-category-picker";
import { EXPENSE_DATE_PIN_KEY, ExpenseFilterSheet } from "./expense-filter-sheet";
import {
  dateFilterPinScope,
  readDatePin,
  resolvePin,
  sameDateRange,
} from "@/components/ui/records-date-range";
import { ExpenseStatusBadge } from "./expense-status-badge";
import {
  activeExpenseFilterCount,
  isOverdue,
  today,
  EMPTY_EXPENSE_FILTERS,
  type ExpenseListFilters,
} from "@/lib/expenses/query-keys";
import type { ExpenseListRow, ExpenseStatus, ExpenseSummary } from "@/lib/expenses/types";
import {
  ArrowDownToLine,
  Check,
  Copy,
  Eye,
  Plus,
  Receipt,
  RefreshCw,
  Wallet,
  X,
} from "lucide-react";
import { useToastMessage } from "@/hooks/use-toast-message";

export interface ExpenseRegisterProps {
  rows: ExpenseListRow[];
  summary: ExpenseSummary | undefined;
  summaryError?: Error | null;
  lookups: ComponentProps<typeof ExpenseFilterSheet>["lookups"];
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
  onApprove?: (row: ExpenseListRow) => void;
  onReject?: (row: ExpenseListRow) => void;
  actionBusyId?: string | null;
  title?: string;
  subtitle?: string;
  showSummary?: boolean;
  totalCount?: number;
  mode?: "approvals" | "archive";
}

function isDefaultApprovalsStatus(status: ExpenseStatus[]): boolean {
  return status.length === 1 && status[0] === "SUBMITTED";
}

function getStatusLabel(status: ExpenseStatus, ar: boolean): string {
  switch (status) {
    case "DRAFT":
      return ar ? "مسودة" : "Draft";
    case "SUBMITTED":
      return ar ? "بانتظار الاعتماد" : "Pending approval";
    case "APPROVED":
      return ar ? "معتمد" : "Approved";
    case "REJECTED":
      return ar ? "مرفوض" : "Rejected";
    case "POSTED":
      return ar ? "مرحّل" : "Posted";
    case "PARTIALLY_PAID":
      return ar ? "مسدد جزئياً" : "Partially paid";
    case "PAID":
      return ar ? "مسدد" : "Paid";
    case "CLOSED":
      return ar ? "مقفل" : "Closed";
    case "CANCELLED":
      return ar ? "ملغى" : "Cancelled";
    case "REVERSED":
      return ar ? "معكوس" : "Reversed";
    default:
      return status;
  }
}

function statusBarColor(row: ExpenseListRow): string {
  const paid = Number(row.paid_amount);
  const total = Number(row.total_amount);
  if (isOverdue(row.due_date, Number(row.remaining_amount), row.status)) {
    return "bg-rose-500";
  }
  if (row.status === "PAID" || row.status === "CLOSED" || (total > 0 && paid >= total - 0.005)) {
    return "bg-emerald-500";
  }
  if (row.status === "REJECTED" || row.status === "CANCELLED" || row.status === "REVERSED") {
    return "bg-rose-500";
  }
  if (row.status === "SUBMITTED" || row.status === "PARTIALLY_PAID") {
    return "bg-amber-500";
  }
  if (row.status === "APPROVED" || row.status === "POSTED") {
    return "bg-primary";
  }
  return "bg-muted-foreground/40";
}

export function ExpenseRegister({
  mode = "archive",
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
  onApprove,
  onReject,
  actionBusyId = null,
  title,
  subtitle,
  showSummary = true,
  totalCount,
}: ExpenseRegisterProps) {
  const { t, lang } = useI18n();
  const { hasRole } = useAuth();
  const ar = lang === "ar";
  const isApprovals = mode === "approvals";
  const approvalRank = hasRole("owner") ? 50 : hasRole("manager") ? 40 : 0;

  useToastMessage(
    showSummary && summaryError
      ? ar
        ? "تعذر تحميل ملخص المصروفات؛ الأرقام المعروضة مؤقتة."
        : "Expense summary failed to load; displayed figures are temporary."
      : null,
    "error",
    { action: { label: t("common.retry"), onClick: onRefresh } },
  );

  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [searchText, setSearchText] = useState(filters.search);
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode(
    isApprovals ? "expense-approvals" : "expenses",
    "table",
  );
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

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
  // Keep latest filters/callback in refs so filter changes never cancel or
  // re-fire a search debounce with stale values.
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const onFiltersChangeRef = useRef(onFiltersChange);
  onFiltersChangeRef.current = onFiltersChange;

  /* -------------------------------------------------- pinned date period */
  // يفتح السجل على الفترة التي ثبّتها المستخدم لهذه الواجهة (زر التثبيت في فلتر التاريخ).
  useEffect(() => {
    const pin = readDatePin(dateFilterPinScope(EXPENSE_DATE_PIN_KEY));
    if (!pin) return;
    const target = resolvePin(pin);
    const current = filtersRef.current;
    const currentRange = { from: current.dateFrom ?? undefined, to: current.dateTo ?? undefined };
    if (sameDateRange(target, currentRange)) return;
    onFiltersChangeRef.current({
      ...current,
      dateFrom: target?.from ?? null,
      dateTo: target?.to ?? null,
    });
  }, []);

  useEffect(() => {
    if (searchText === filtersRef.current.search) return;
    const handle = window.setTimeout(() => {
      onFiltersChangeRef.current({ ...filtersRef.current, search: searchText });
    }, 300);
    return () => window.clearTimeout(handle);
  }, [searchText]);

  useEffect(() => {
    setSearchText((current) => (current === filters.search ? current : filters.search));
  }, [filters.search]);

  /* -------------------------------------------------- quick filters */
  const quickFilterItems = useMemo<QuickFilterItem[]>(() => {
    if (isApprovals) {
      return [
        {
          id: "submitted",
          label: ar ? "بانتظار الاعتماد" : "Awaiting approval",
          count: summary?.pending_count,
          tone: "warning",
        },
        {
          id: "approved",
          label: ar ? "معتمد بانتظار الصرف" : "Approved",
          tone: "info",
        },
        {
          id: "rejected",
          label: ar ? "مرفوض" : "Rejected",
          tone: "danger",
        },
        {
          id: "drafts",
          label: ar ? "مسودات" : "Drafts",
          count: summary?.draft_count,
          tone: "info",
        },
        {
          id: "queue_all",
          label: ar ? "كل الطلبات" : "All requests",
          tone: "primary",
        },
      ];
    }

    return [
      {
        id: "all",
        label: ar ? "كل المصروفات" : "All expenses",
        count: summary?.total_count,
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
        count: (summary?.unpaid_count ?? 0) + (summary?.partial_count ?? 0),
        tone: "danger",
      },
      {
        id: "overdue",
        label: ar ? "متأخر" : "Overdue",
        count: summary?.overdue_count ?? 0,
        tone: "danger",
      },
      {
        id: "paid",
        label: ar ? "مسدّد" : "Settled",
        count: summary?.paid_count ?? 0,
        tone: "success",
      },
      {
        id: "drafts",
        label: ar ? "مسودات" : "Drafts",
        count: summary?.draft_count ?? 0,
        tone: "info",
      },
    ];
  }, [isApprovals, summary, ar]);

  const quickFilterValue = useMemo<string>(() => {
    if (isApprovals) {
      if (filters.status.length === 1 && filters.status[0] === "SUBMITTED") return "submitted";
      if (filters.status.length === 1 && filters.status[0] === "APPROVED") return "approved";
      if (filters.status.length === 1 && filters.status[0] === "REJECTED") return "rejected";
      if (filters.status.length === 1 && filters.status[0] === "DRAFT") return "drafts";
      return "queue_all";
    }

    if (onlyOverdue) return "overdue";
    if (filters.status.length === 1 && filters.status[0] === "SUBMITTED") return "pending";
    if (
      filters.status.length === 2 &&
      filters.status.includes("POSTED") &&
      filters.status.includes("PARTIALLY_PAID")
    ) {
      return "unpaid";
    }
    if (
      filters.status.length === 2 &&
      filters.status.includes("PAID") &&
      filters.status.includes("CLOSED")
    ) {
      return "paid";
    }
    if (filters.status.includes("DRAFT") && !filters.status.includes("POSTED")) return "drafts";
    if (filters.paymentState === "unpaid" || filters.paymentState === "partial") return "unpaid";
    if (filters.paymentState === "paid") return "paid";
    return "all";
  }, [isApprovals, filters, onlyOverdue]);

  const applyQuickFilter = useCallback(
    (id: string) => {
      if (isApprovals) {
        setOnlyOverdue(false);
        if (id === "submitted") {
          onFiltersChange({ ...filters, status: ["SUBMITTED"], paymentState: null });
        } else if (id === "approved") {
          onFiltersChange({ ...filters, status: ["APPROVED"], paymentState: null });
        } else if (id === "rejected") {
          onFiltersChange({ ...filters, status: ["REJECTED"], paymentState: null });
        } else if (id === "drafts") {
          onFiltersChange({ ...filters, status: ["DRAFT"], paymentState: null });
        } else {
          onFiltersChange({
            ...filters,
            status: ["SUBMITTED", "APPROVED", "REJECTED", "DRAFT"],
            paymentState: null,
          });
        }
        return;
      }

      if (id === "overdue") {
        setOnlyOverdue(true);
        onFiltersChange({
          ...filters,
          status: ["POSTED", "PARTIALLY_PAID"],
          paymentState: null,
        });
        return;
      }

      setOnlyOverdue(false);
      if (id === "all") {
        onFiltersChange({ ...filters, status: [], paymentState: null });
      } else if (id === "pending") {
        onFiltersChange({ ...filters, status: ["SUBMITTED"], paymentState: null });
      } else if (id === "unpaid") {
        onFiltersChange({
          ...filters,
          status: ["POSTED", "PARTIALLY_PAID"],
          paymentState: null,
        });
      } else if (id === "paid") {
        onFiltersChange({ ...filters, status: ["PAID", "CLOSED"], paymentState: null });
      } else if (id === "drafts") {
        onFiltersChange({ ...filters, status: ["DRAFT", "REJECTED"], paymentState: null });
      }
    },
    [isApprovals, filters, onFiltersChange],
  );

  /* -------------------------------------------------- sorting */
  const expenseSortOptions = useMemo<SortOption[]>(
    () => [
      { value: "date_desc", label: ar ? "الأحدث تاريخاً" : "Newest Date" },
      { value: "date_asc", label: ar ? "الأقدم تاريخاً" : "Oldest Date" },
      { value: "total_desc", label: ar ? "الأعلى قيمة (المبلغ)" : "Highest Amount" },
      { value: "total_asc", label: ar ? "الأقل قيمة (المبلغ)" : "Lowest Amount" },
      { value: "remaining_desc", label: ar ? "الأعلى متبقي" : "Highest Remaining" },
      { value: "reference_asc", label: ar ? "رقم المصروف" : "Expense No." },
    ],
    [ar],
  );

  const displayRows = useMemo(() => {
    const filtered = onlyOverdue
      ? rows.filter((row) => isOverdue(row.due_date, Number(row.remaining_amount), row.status))
      : rows;

    return [...filtered].sort((a, b) => {
      if (sort) {
        const dir = sort.direction === "asc" ? 1 : -1;
        switch (sort.key) {
          case "reference":
            return (
              `${a.expense_date} ${a.created_at ?? ""} ${a.reference}`.localeCompare(
                `${b.expense_date} ${b.created_at ?? ""} ${b.reference}`,
              ) * dir
            );
          case "description": {
            const aDesc = a.description || a.primary_category_ar || a.primary_category || "";
            const bDesc = b.description || b.primary_category_ar || b.primary_category || "";
            return aDesc.localeCompare(bDesc, ar ? "ar" : "en") * dir;
          }
          case "status":
            return a.status.localeCompare(b.status) * dir;
          case "total":
            return (Number(a.total_amount) - Number(b.total_amount)) * dir;
          case "paid":
            return (Number(a.paid_amount) - Number(b.paid_amount)) * dir;
          case "remaining":
            return (Number(a.remaining_amount) - Number(b.remaining_amount)) * dir;
          default:
            break;
        }
      }

      switch (sortKey) {
        case "date_asc":
          return `${a.expense_date} ${a.created_at ?? ""}`.localeCompare(
            `${b.expense_date} ${b.created_at ?? ""}`,
          );
        case "total_desc":
          return Number(b.total_amount) - Number(a.total_amount);
        case "total_asc":
          return Number(a.total_amount) - Number(b.total_amount);
        case "remaining_desc":
          return Number(b.remaining_amount) - Number(a.remaining_amount);
        case "reference_asc":
          return a.reference.localeCompare(b.reference);
        case "date_desc":
        default:
          return `${b.expense_date} ${b.created_at ?? ""}`.localeCompare(
            `${a.expense_date} ${a.created_at ?? ""}`,
          );
      }
    });
  }, [rows, onlyOverdue, sort, sortKey, ar]);

  /* -------------------------------------------------- keyboard */
  const focusedRow = useMemo(
    () => displayRows.find((row) => row.id === hoveredId) ?? null,
    [displayRows, hoveredId],
  );

  useEffect(() => {
    function handler(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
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

  /* -------------------------------------------------- row actions renderer */
  const renderRowActions = useCallback(
    (row: ExpenseListRow) => {
      const canApproveThis =
        isApprovals && row.status === "SUBMITTED" && approvalRank >= 40 && Boolean(onApprove);
      const canPay =
        (row.status === "APPROVED" || row.status === "POSTED" || row.status === "PARTIALLY_PAID") &&
        Number(row.remaining_amount) > 0;
      const busy = actionBusyId === row.id;

      return (
        <div
          className="inline-flex items-center justify-end gap-1.5 pe-1"
          onClick={(e) => e.stopPropagation()}
        >
          {canApproveThis ? (
            <>
              <IconButton
                size="sm"
                round
                tooltip
                variant="outline"
                loading={busy}
                ariaLabel={t("expenses.approve")}
                icon={<Check />}
                className="border-emerald-500/35 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
                onClick={() => onApprove?.(row)}
              />
              {onReject ? (
                <IconButton
                  size="sm"
                  round
                  tooltip
                  variant="danger"
                  disabled={busy}
                  ariaLabel={t("expenses.reject")}
                  icon={<X />}
                  onClick={() => onReject(row)}
                />
              ) : null}
            </>
          ) : null}
          {canPay ? (
            <IconButton
              size="sm"
              round
              tooltip
              variant="outline"
              ariaLabel={ar ? "سداد المصروف" : "Pay expense"}
              icon={<Wallet />}
              className="border-emerald-500/35 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
              onClick={() => onPay(row)}
            />
          ) : null}
          <IconButton
            size="sm"
            round
            tooltip
            variant="ghost"
            ariaLabel={ar ? "عرض التفاصيل" : "View details"}
            icon={<Eye />}
            onClick={() => onOpen(row)}
          />
        </div>
      );
    },
    [isApprovals, approvalRank, onApprove, onReject, onPay, onOpen, actionBusyId, ar, t],
  );

  const categoryLookupByName = useMemo(() => {
    const map = new Map<string, NonNullable<typeof lookups>["categories"][number]>();
    for (const c of lookups?.categories ?? []) {
      if (c.name_ar) map.set(c.name_ar.trim().toLowerCase(), c);
      if (c.name) map.set(c.name.trim().toLowerCase(), c);
    }
    return map;
  }, [lookups?.categories]);

  const resolveCategoryObj = useCallback(
    (row: ExpenseListRow) => {
      const arKey = (row.primary_category_ar ?? "").trim().toLowerCase();
      const enKey = (row.primary_category ?? "").trim().toLowerCase();
      return (
        (arKey ? categoryLookupByName.get(arKey) : undefined) ??
        (enKey ? categoryLookupByName.get(enKey) : undefined) ?? {
          name: row.primary_category,
          name_ar: row.primary_category_ar,
        }
      );
    },
    [categoryLookupByName],
  );

  /* -------------------------------------------------- columns */
  const columns = useMemo<DataTableColumn<ExpenseListRow>[]>(
    () => [
      {
        key: "reference",
        header: ar ? "رقم المصروف" : "Expense No.",
        width: "w-[180px]",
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
        key: "category",
        header: ar ? "التصنيف" : "Category",
        width: "w-[200px]",
        sortable: true,
        sortValue: (row) =>
          (ar
            ? row.primary_category_ar || row.primary_category
            : row.primary_category || row.primary_category_ar) ?? "",
        cell: (row) => {
          const catName =
            (ar
              ? row.primary_category_ar || row.primary_category
              : row.primary_category || row.primary_category_ar) ?? "";
          const catObj = resolveCategoryObj(row);
          const meta = [row.warehouse_name, row.cost_center_name].filter(Boolean).join(" · ");
          return (
            <div className="flex min-w-0 items-center gap-2.5">
              <CategoryAvatar name={catName || "م"} category={catObj} className="size-8" />
              <div className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-foreground">
                  {catName || "—"}
                </span>
                {meta ? (
                  <span className="block truncate text-[11px] text-muted-foreground">{meta}</span>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        key: "description",
        header: ar ? "البيان" : "Description",
        width: "w-[220px]",
        sortable: true,
        sortValue: (row) => row.description || "",
        cell: (row) => (
          <div className="flex min-w-0 flex-col">
            <span className="line-clamp-2 text-[13px] font-medium text-foreground">
              {row.description || "—"}
            </span>
            {row.line_count > 1 ? (
              <span className="text-[10px] text-muted-foreground">
                {toSystemDigits(row.line_count)} {ar ? "بنود" : "items"}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: "status",
        header: t("common.status"),
        /* عمود الحالة يبدأ من بداية السطر (اليمين في العربية) مثل بقية سجلات النظام. */
        align: "start",
        width: "w-[140px]",
        sortable: true,
        sortValue: (row) => row.status,
        cell: (row) => (
          <div className="flex items-center justify-start py-0.5">
            <ExpenseStatusBadge
              status={row.status}
              paid={Number(row.paid_amount)}
              total={Number(row.total_amount)}
              showLock
            />
          </div>
        ),
      },
      {
        key: "total",
        header: ar ? "المبلغ" : "Total",
        align: "start",
        width: "w-[130px]",
        sortable: true,
        sortValue: (row) => Number(row.total_amount),
        cell: (row) => (
          <span className="font-mono text-[13px] font-bold tabular-nums text-foreground">
            {moneyCell(row.total_amount)}
          </span>
        ),
      },
      {
        key: "paid",
        header: ar ? "المدفوع" : "Paid",
        align: "start",
        width: "w-[120px]",
        hideBelow: "lg",
        sortable: true,
        sortValue: (row) => Number(row.paid_amount),
        cell: (row) => (
          <span className="font-mono text-[12px] font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
            {moneyCell(row.paid_amount)}
          </span>
        ),
      },
      {
        key: "remaining",
        header: ar ? "المتبقي" : "Remaining",
        align: "start",
        width: "w-[120px]",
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
        key: "actions",
        header: t("common.actions"),
        align: "end",
        width: isApprovals ? "w-[150px]" : "w-[112px]",
        cell: (row) => renderRowActions(row),
      },
    ],
    [t, ar, copiedId, copyReference, isApprovals, renderRowActions],
  );

  /* -------------------------------------------------- filter counts & chips */
  const activeCount = useMemo(() => {
    const base = activeExpenseFilterCount(filters, {
      defaultStatuses: isApprovals ? ["SUBMITTED"] : undefined,
    });
    return base + (onlyOverdue ? 1 : 0);
  }, [filters, isApprovals, onlyOverdue]);

  const clearAllFilters = useCallback(() => {
    setOnlyOverdue(false);
    setSearchText("");
    onFiltersChange({
      ...EMPTY_EXPENSE_FILTERS,
      status: isApprovals ? ["SUBMITTED"] : [],
    });
  }, [isApprovals, onFiltersChange]);

  const filterChips = useMemo<ReactNode>(() => {
    const chips: { key: string; label: string; value: string; onRemove: () => void }[] = [];

    if (onlyOverdue) {
      chips.push({
        key: "overdue",
        label: ar ? "الحالة" : "Status",
        value: ar ? "متأخر عن السداد" : "Overdue",
        onRemove: () => {
          setOnlyOverdue(false);
          onFiltersChange({ ...filters, status: [], paymentState: null });
        },
      });
    } else if (
      filters.status.length > 0 &&
      !(isApprovals && isDefaultApprovalsStatus(filters.status))
    ) {
      chips.push({
        key: "status",
        label: t("common.status"),
        value: filters.status.map((s) => getStatusLabel(s, ar)).join("، "),
        onRemove: () =>
          onFiltersChange({
            ...filters,
            status: isApprovals ? ["SUBMITTED"] : [],
          }),
      });
    }

    if (filters.paymentState) {
      const paymentLabel =
        filters.paymentState === "unpaid"
          ? ar
            ? "غير مسدد"
            : "Unpaid"
          : filters.paymentState === "partial"
            ? ar
              ? "مسدد جزئياً"
              : "Partially paid"
            : ar
              ? "مسدد بالكامل"
              : "Paid";
      chips.push({
        key: "paymentState",
        label: ar ? "السداد" : "Settlement",
        value: paymentLabel,
        onRemove: () => onFiltersChange({ ...filters, paymentState: null }),
      });
    }

    if (filters.categoryId) {
      const cat = lookups?.categories.find((c) => c.id === filters.categoryId);
      chips.push({
        key: "categoryId",
        label: t("expenses.field.category"),
        value: cat ? (ar ? cat.name_ar || cat.name : cat.name) : filters.categoryId,
        onRemove: () => onFiltersChange({ ...filters, categoryId: null }),
      });
    }

    if (filters.warehouseId) {
      const wh = lookups?.warehouses.find((w) => w.id === filters.warehouseId);
      chips.push({
        key: "warehouseId",
        label: t("expenses.field.warehouse"),
        value: wh ? (ar ? wh.name_ar || wh.name : wh.name) : filters.warehouseId,
        onRemove: () => onFiltersChange({ ...filters, warehouseId: null }),
      });
    }

    if (filters.dateFrom || filters.dateTo) {
      const fromFmt = filters.dateFrom
        ? formatFormalDate(filters.dateFrom, { isRtl: ar })
        : ar
          ? "البداية"
          : "Start";
      const toFmt = filters.dateTo
        ? formatFormalDate(filters.dateTo, { isRtl: ar })
        : ar
          ? "الآن"
          : "Now";
      chips.push({
        key: "dateRange",
        label: t("common.date"),
        value: `${fromFmt} → ${toFmt}`,
        onRemove: () => onFiltersChange({ ...filters, dateFrom: null, dateTo: null }),
      });
    }

    if (chips.length === 0) return null;

    return chips.map((chip) => (
      <span
        key={chip.key}
        className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-surface-2/80 px-2.5 py-0.5 text-[11px] font-medium text-foreground"
      >
        <span className="text-muted-foreground">{chip.label}:</span>
        <span className="max-w-[180px] truncate">{chip.value}</span>
        <button
          type="button"
          onClick={chip.onRemove}
          aria-label={ar ? `إزالة ${chip.label}` : `Remove ${chip.label}`}
          className="ms-0.5 grid size-3.5 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-surface-3 hover:text-foreground"
        >
          <X className="size-2.5" aria-hidden />
        </button>
      </span>
    ));
  }, [onlyOverdue, filters, isApprovals, lookups, ar, t, onFiltersChange]);

  /* -------------------------------------------------- export */
  const exportCsv = useCallback(() => {
    if (!displayRows.length) {
      toast.info(t("common.no_data"));
      return;
    }

    const header = [
      ar ? "رقم المصروف" : "Expense No.",
      ar ? "التاريخ" : "Date",
      ar ? "البيان" : "Description",
      ar ? "التصنيف" : "Category",
      ar ? "الحالة" : "Status",
      ar ? "الإجمالي" : "Total",
      ar ? "المدفوع" : "Paid",
      ar ? "المتبقي" : "Remaining",
    ];

    const body = displayRows.map((row) => [
      row.reference,
      row.expense_date,
      row.description ?? "",
      (ar ? row.primary_category_ar || row.primary_category : row.primary_category) ?? "",
      getStatusLabel(row.status, ar),
      formatAmountNumber(Number(row.total_amount), { grouping: false }),
      formatAmountNumber(Number(row.paid_amount), { grouping: false }),
      formatAmountNumber(Number(row.remaining_amount), { grouping: false }),
    ]);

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
  }, [displayRows, ar, t, hasNextPage]);

  const sortActive = Boolean(sort || sortKey !== "date_desc");

  return (
    <>
      <PageHeader
        title={title ?? t("expenses.title")}
        subtitle={subtitle ?? t("expenses.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            {isApprovals ? (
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
              setOnlyOverdue(false);
              if (key === "pending_total") {
                onFiltersChange({ ...filters, status: ["SUBMITTED"], paymentState: null });
              } else if (key === "outstanding_total") {
                onFiltersChange({
                  ...filters,
                  status: ["POSTED", "PARTIALLY_PAID"],
                  paymentState: null,
                });
              } else if (key === "paid_total") {
                onFiltersChange({ ...filters, status: ["PAID", "CLOSED"], paymentState: null });
              } else if (key === "period_total") {
                onFiltersChange({ ...filters, status: [], paymentState: null });
              }
            }}
          />
        ) : null}

        <RecordsView<ExpenseListRow>
          toolbar={
            <RecordsToolbar
              sticky={false}
              searchValue={searchText}
              onSearchChange={setSearchText}
              searchPlaceholder={t("expenses.search_placeholder")}
              resultCount={displayRows.length}
              searchLoading={isFetching && !isLoading}
              activeFilterCount={activeCount}
              onFilterOpen={() => setFilterOpen(true)}
              filterChips={
                <>
                  <QuickFilterBar
                    items={quickFilterItems}
                    value={quickFilterValue}
                    onChange={applyQuickFilter}
                    ariaLabel={t("common.filter")}
                  />
                  {filterChips}
                </>
              }
              onClearFilters={activeCount > 0 ? clearAllFilters : undefined}
              onSortOpen={() => setSortOpen(true)}
              sortActive={sortActive}
              sortLabel={ar ? "ترتيب" : "Sort"}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              viewModes={["table", "list", "cards"]}
              compactSearch={false}
            />
          }
          rows={displayRows}
          getRowId={(row) => row.id}
          viewMode={viewMode}
          loading={isLoading && displayRows.length === 0}
          refreshing={isFetching && !isLoading && !isFetchingNextPage}
          error={error}
          onRetry={onRefresh}
          infinite={viewMode === "table"}
          cardsInfinite={viewMode !== "table"}
          hasMore={Boolean(hasNextPage)}
          onLoadMore={onLoadMore}
          loadingMore={isFetchingNextPage}
          totalCount={totalCount ?? summary?.total_count}
          columns={columns}
          minWidth={isApprovals ? 860 : 880}
          horizontalScroll={tableUsesHorizontalScroll}
          sort={sort}
          onSortChange={setSort}
          onRowClick={(row) => onOpen(row)}
          tableRowProps={(row) => ({
            onMouseEnter: () => setHoveredId(row.id),
          })}
          empty={
            isApprovals
              ? {
                  icon: <Receipt />,
                  title: ar ? "لا توجد طلبات اعتماد مطابقة" : "No matching approval requests",
                  description: ar
                    ? "ستظهر هنا المصروفات المرسلة للمراجعة والاعتماد."
                    : "Submitted expenses awaiting review will appear here.",
                  action:
                    activeCount > 0 || searchText ? (
                      <Button variant="outline" size="sm" onClick={clearAllFilters}>
                        {t("records.filters.clear_all")}
                      </Button>
                    ) : undefined,
                }
              : {
                  icon: <Receipt />,
                  title: t("expenses.empty"),
                  description: t("expenses.empty_hint"),
                  action:
                    activeCount > 0 || searchText ? (
                      <Button variant="outline" size="sm" onClick={clearAllFilters}>
                        {t("records.filters.clear_all")}
                      </Button>
                    ) : (
                      <Button size="sm" onClick={onCreate}>
                        <Plus className="size-4" />
                        {t("expenses.new")}
                      </Button>
                    ),
                }
          }
          renderCard={(row) => {
            const paid = Number(row.paid_amount);
            const total = Number(row.total_amount);
            const remaining = Number(row.remaining_amount);
            const overdue = isOverdue(row.due_date, remaining, row.status);
            const catName = ar
              ? row.primary_category_ar || row.primary_category
              : row.primary_category || row.primary_category_ar;

            return (
              <div
                onMouseEnter={() => setHoveredId(row.id)}
                className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-3.5 transition-all duration-200 hover:shadow-md sm:p-4"
              >
                <div>
                  {/* Header: reference, copy, date, status */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate font-mono text-sm font-bold text-foreground transition group-hover:text-primary">
                          {row.reference}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            copyReference(row);
                          }}
                          className="grid size-6 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                          aria-label={ar ? "نسخ رقم المصروف" : "Copy expense number"}
                        >
                          {copiedId === row.id ? (
                            <Check className="size-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                        </button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <VoucherDateStamp
                          businessDate={row.expense_date}
                          createdAt={row.created_at}
                          size="sm"
                        />
                        <ExpenseStatusBadge
                          status={row.status}
                          paid={paid}
                          total={total}
                          showLock
                        />
                      </div>
                    </div>
                  </div>

                  {/* Description & category */}
                  <div className="mt-3 flex items-start gap-2.5 border-t border-border/60 pt-2.5 text-xs">
                    <CategoryAvatar
                      name={catName || "م"}
                      category={resolveCategoryObj(row)}
                      className="mt-0.5 size-8"
                    />
                    <div className="min-w-0 flex-1">
                      <h4 className="line-clamp-2 text-xs font-bold leading-snug text-foreground sm:text-sm">
                        {row.description || catName || "—"}
                      </h4>
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                        {catName ? (
                          <span className="rounded-md border border-border/60 bg-surface-2/70 px-1.5 py-0.5 font-medium">
                            {catName}
                          </span>
                        ) : null}
                        {row.warehouse_name ? (
                          <span className="rounded-md border border-border/60 bg-surface-2/70 px-1.5 py-0.5">
                            {row.warehouse_name}
                          </span>
                        ) : null}
                        {row.created_by_name ? (
                          <span className="truncate text-[10px] text-muted-foreground/80">
                            · {row.created_by_name}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Financial summary box (Sales card style) */}
                  <div className="mt-3 space-y-1.5 rounded-xl border border-border/60 bg-surface-2/40 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {ar ? "إجمالي المصروف" : "Total"}
                      </span>
                      <span className="truncate font-mono text-sm font-bold text-foreground">
                        {moneyCell(total)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">{ar ? "المدفوع" : "Paid"}</span>
                      <span className="truncate font-mono font-medium text-emerald-500">
                        {moneyCell(paid)}
                      </span>
                    </div>
                    {remaining > 0 ? (
                      <div
                        className={cn(
                          "flex items-center justify-between gap-2 border-t border-border/40 pt-1.5 font-semibold",
                          overdue ? "text-rose-500" : "text-amber-600 dark:text-amber-400",
                        )}
                      >
                        <span>{ar ? "المتبقي" : "Remaining"}</span>
                        <span className="truncate font-mono">{moneyCell(remaining)}</span>
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Bottom actions */}
                <div
                  className="mt-3 flex items-center justify-end gap-1.5 border-t border-border/60 pt-2.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  {renderRowActions(row)}
                </div>
              </div>
            );
          }}
          renderListRow={(row) => {
            const paid = Number(row.paid_amount);
            const total = Number(row.total_amount);
            const remaining = Number(row.remaining_amount);
            const overdue = isOverdue(row.due_date, remaining, row.status);
            const catName = ar
              ? row.primary_category_ar || row.primary_category
              : row.primary_category || row.primary_category_ar;

            return (
              <div
                onMouseEnter={() => setHoveredId(row.id)}
                className="card-mullak group relative flex cursor-pointer flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:flex-row sm:items-center sm:p-4"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    aria-hidden
                    className={cn("h-11 w-1.5 shrink-0 rounded-full sm:h-12", statusBarColor(row))}
                  />
                  <CategoryAvatar
                    name={catName || "م"}
                    category={resolveCategoryObj(row)}
                    className="size-11"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-mono text-sm font-bold text-foreground transition-colors group-hover:text-primary">
                        {row.reference}
                      </span>
                      <ExpenseStatusBadge status={row.status} paid={paid} total={total} showLock />
                      {catName ? (
                        <span className="truncate rounded-md border border-border/60 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                          {catName}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 truncate text-xs font-semibold text-foreground/90">
                      {row.description || catName || "—"}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <VoucherDateStamp
                        businessDate={row.expense_date}
                        createdAt={row.created_at}
                        size="sm"
                      />
                      {row.warehouse_name ? <span>• {row.warehouse_name}</span> : null}
                      {row.created_by_name ? <span>• {row.created_by_name}</span> : null}
                      {row.due_date ? (
                        <span className={overdue ? "font-semibold text-rose-500" : undefined}>
                          • {ar ? "يستحق" : "due"}{" "}
                          {toSystemDigits(formatFormalDate(row.due_date, { isRtl: ar }))}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/50 pt-2 sm:border-t-0 sm:pt-0">
                  <div className="text-start sm:text-end">
                    <div className="font-mono text-sm font-black tabular-nums text-foreground">
                      {moneyCell(total)}
                    </div>
                    {remaining > 0 ? (
                      <div
                        className={cn(
                          "font-mono text-[11px] font-semibold tabular-nums",
                          overdue ? "text-rose-500" : "text-amber-600 dark:text-amber-400",
                        )}
                      >
                        {ar ? "المتبقي:" : "Due:"} {moneyCell(remaining)}
                      </div>
                    ) : (
                      <div className="font-mono text-[11px] text-emerald-500">
                        {ar ? "المدفوع:" : "Paid:"} {moneyCell(paid)}
                      </div>
                    )}
                  </div>
                  {renderRowActions(row)}
                </div>
              </div>
            );
          }}
        />
      </div>

      <ExpenseFilterSheet
        open={filterOpen}
        onOpenChange={setFilterOpen}
        filters={filters}
        onApply={(next) => {
          setOnlyOverdue(false);
          onFiltersChange(next);
        }}
        lookups={lookups}
        mode={mode}
      />

      <RecordsSortPanel
        open={sortOpen}
        onClose={() => setSortOpen(false)}
        options={expenseSortOptions}
        value={sortKey}
        onSubmit={(next) => {
          setSort(null);
          setSortKey(next || "date_desc");
        }}
      />
    </>
  );
}

export type { ExpenseListFilters };
