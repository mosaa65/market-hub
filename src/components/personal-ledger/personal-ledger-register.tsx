/**
 * سجل السندات الشخصية للمالك — نفس تصميم شاشات المبيعات والمشتريات:
 * مؤشرات Vortex الأربعة، شريط TableToolbar الموحّد مع نقل الفلاتر
 * (نوع العملية، العملة، الفترة، الحالة، الشخص) إلى نموذج الفلترة،
 * QuickFilterBar، جدول/بطاقات/قائمة، لوحة التفاصيل، ونافذة إنشاء السند.
 * أرصدة كل عملة مستقلة بلا مصارفة.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  HandCoins,
  Printer,
  Receipt,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexMetricCard } from "@/components/vortex-ui";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import {
  SignedAmount,
  VoucherDateStamp,
  VoucherListRow,
  type AmountDirection,
} from "@/components/vouchers/voucher-display";
import { VoucherDetailsSheet } from "@/components/vouchers/voucher-details-sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import {
  usePersonalLedgerMutations,
  usePersonalLedgerParties,
  usePersonalLedgerRealtime,
  usePersonalLedgerVouchers,
} from "@/hooks/use-personal-ledger";
import { useCurrencies } from "@/hooks/use-currencies";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/components/ui/sonner";
import { getCurrencySymbol } from "@/lib/currencies";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  computePersonalVoucherMetrics,
  personalBalanceFor,
  personalMoney,
  personalMovementLabel,
  personalVoucherMethodLabel,
  personalVoucherTypeLabel,
} from "./personal-ledger-utils";
import {
  PersonalLedgerVoucherDialog,
  type PersonalVoucherDialogType,
} from "./personal-ledger-voucher-dialog";
import type { PersonalLedgerVoucher } from "@/lib/personal-ledger/types";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import { buildSearchIndex, fuzzySearch } from "@/design/fuzzy";

type QuickFilter = "all" | "receipt" | "payment" | "opening" | "reversed";

/** اتجاه المبلغ: الصرف والافتتاحي المدين يخرجان من المالك، والقبض يدخل له. */
function personalDirection(voucher: PersonalLedgerVoucher): AmountDirection {
  if (voucher.voucher_type === "RECEIPT") return "in";
  if (voucher.voucher_type === "PAYMENT") return "out";
  return voucher.relation_type === "OPENING_PAYABLE" ? "in" : "out";
}

export function PersonalLedgerRegister({
  createRequest,
  createPartyId,
  onCreateRequestHandled,
}: {
  /** فتح نافذة سند جديد من رابط خارجي (?new=receipt|payment). */
  createRequest?: "receipt" | "payment" | null;
  createPartyId?: string | null;
  onCreateRequestHandled?: () => void;
} = {}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const currenciesQuery = useCurrencies();
  const currencies = currenciesQuery.activeCurrencies;
  const baseCurrency = currenciesQuery.baseCurrency;

  const [search, setSearch] = useState("");
  const [quick, setQuick] = useState<QuickFilter>("all");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("personal-ledger-vouchers", "table");

  usePersonalLedgerRealtime();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [printTarget, setPrintTarget] = useState<PersonalLedgerVoucher | null>(null);
  const [reverseTarget, setReverseTarget] = useState<PersonalLedgerVoucher | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [createType, setCreateType] = useState<PersonalVoucherDialogType | null>(null);
  const [createParty, setCreateParty] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const { reverseVoucher } = usePersonalLedgerMutations();

  // الفلاتر من داخل نموذج الفلترة الموحّد
  const dateFilter =
    filters.voucher_date && typeof filters.voucher_date === "object"
      ? filters.voucher_date
      : undefined;
  const fromDate = dateFilter?.from || "";
  const toDate = dateFilter?.to || "";
  const selectedCurrencyFilter =
    typeof filters.currency === "string" && filters.currency ? filters.currency : "";
  const currencyCode = currencies.some((c) => c.code === selectedCurrencyFilter)
    ? selectedCurrencyFilter
    : baseCurrency;
  const symbol = getCurrencySymbol(currencyCode);

  const query = usePersonalLedgerVouchers({
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
    limit: 5000,
  });
  const allRowsQuery = usePersonalLedgerVouchers({ limit: 5000 });
  const partiesQuery = usePersonalLedgerParties();
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const allRows = useMemo(() => allRowsQuery.data ?? rows, [allRowsQuery.data, rows]);
  const selected = useMemo(
    () =>
      selectedId
        ? (allRows.find((item) => item.id === selectedId) ??
          rows.find((item) => item.id === selectedId) ??
          null)
        : null,
    [allRows, rows, selectedId],
  );
  const parties = useMemo(() => partiesQuery.data ?? [], [partiesQuery.data]);
  const partyById = useMemo(() => new Map(parties.map((party) => [party.id, party])), [parties]);

  useEffect(() => {
    if (!createRequest) return;
    setCreateParty(createPartyId ?? null);
    setCreateType(createRequest === "receipt" ? "RECEIPT" : "PAYMENT");
    onCreateRequestHandled?.();
  }, [createRequest, createPartyId, onCreateRequestHandled]);

  const openCreate = (type: PersonalVoucherDialogType) => {
    setCreateParty(null);
    setCreateType(type);
  };

  const openDetails = useCallback((voucher: PersonalLedgerVoucher) => {
    setSelectedId(voucher.id);
    setDetailsOpen(true);
  }, []);

  const copyNumber = useCallback((value: string, id: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1800);
  }, []);

  async function confirmReverse() {
    if (!reverseTarget) return;
    if (reverseReason.trim().length < 3) {
      toast.error(ar ? "اكتب سببًا واضحًا لعكس السند" : "Enter a clear reason for the reversal");
      return;
    }
    try {
      await reverseVoucher.mutateAsync({
        voucherId: reverseTarget.id,
        reason: reverseReason.trim(),
      });
      toast.success(ar ? "تم عكس السند وتحديث الرصيد" : "Voucher reversed and balance updated");
      setReverseTarget(null);
      setReverseReason("");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : ar
            ? "تعذر عكس السند"
            : "Could not reverse voucher",
      );
    }
  }

  const voucherFilterDefinitions: FilterDefinition[] = useMemo(() => {
    const defs: FilterDefinition[] = [
      {
        key: "voucher_date",
        label: ar ? "الفترة الزمنية" : "Date Range",
        type: "date-range",
      },
      {
        key: "voucher_type",
        label: ar ? "نوع العملية" : "Operation Type",
        type: "select",
        options: [
          { value: "RECEIPT", label: ar ? "سند قبض شخصي" : "Personal receipt" },
          { value: "PAYMENT", label: ar ? "سند صرف شخصي" : "Personal payment" },
          { value: "OPENING", label: ar ? "رصيد افتتاحي" : "Opening balance" },
        ],
      },
      {
        key: "status",
        label: ar ? "حالة السند" : "Status",
        type: "select",
        options: [
          { value: "POSTED", label: ar ? "ساري (مُرحّل)" : "Posted" },
          { value: "REVERSED", label: ar ? "معكوس" : "Reversed" },
        ],
      },
      {
        key: "party_id",
        label: ar ? "الشخص" : "Person",
        type: "select",
        options: parties.map((party) => ({
          value: party.id,
          label: party.name,
        })),
      },
    ];
    if (currencies.length > 1) {
      defs.unshift({
        key: "currency",
        label: ar ? "العملة" : "Currency",
        type: "select",
        options: currencies.map((c) => ({
          value: c.code,
          label: `${ar ? c.name_ar : c.name_en} (${c.symbol || c.code})`,
        })),
      });
    }
    return defs;
  }, [ar, currencies, parties]);

  const voucherSortOptions: SortOption[] = useMemo(
    () => [
      { value: "date_desc", label: ar ? "الأحدث تاريخاً" : "Newest Date" },
      { value: "date_asc", label: ar ? "الأقدم تاريخاً" : "Oldest Date" },
      { value: "amount_desc", label: ar ? "الأعلى مبلغاً" : "Highest Amount" },
      { value: "amount_asc", label: ar ? "الأقل مبلغاً" : "Lowest Amount" },
      { value: "party_asc", label: ar ? "الشخص (أ - ي)" : "Person (A - Z)" },
      { value: "party_desc", label: ar ? "الشخص (ي - أ)" : "Person (Z - A)" },
    ],
    [ar],
  );

  // عند تحديد عملة في نموذج الفلترة نرشّح صفوف الجدول بتلك العملة أيضاً.
  const baseRows = useMemo(() => {
    return rows.filter((row) => {
      if (selectedCurrencyFilter && row.currency_code !== selectedCurrencyFilter) return false;
      if (filters.voucher_type && row.voucher_type !== filters.voucher_type) return false;
      if (filters.status && row.status !== filters.status) return false;
      if (filters.party_id && row.party_id !== filters.party_id) return false;
      return true;
    });
  }, [rows, selectedCurrencyFilter, filters.voucher_type, filters.status, filters.party_id]);

  const counts = useMemo(
    () => ({
      all: baseRows.length,
      receipt: baseRows.filter((row) => row.voucher_type === "RECEIPT").length,
      payment: baseRows.filter((row) => row.voucher_type === "PAYMENT").length,
      opening: baseRows.filter((row) => row.voucher_type === "OPENING").length,
      reversed: baseRows.filter((row) => row.status === "REVERSED").length,
    }),
    [baseRows],
  );

  const searchIndex = useMemo(
    () =>
      buildSearchIndex(baseRows, (row) => [
        row.voucher_number,
        row.party_name,
        partyById.get(row.party_id)?.phone,
        row.description,
        row.reference_no,
        row.notes,
        row.payment_method_name,
      ]),
    [baseRows, partyById],
  );

  const searchedRows = useMemo(() => {
    const q = search.trim();
    if (!q) return baseRows;
    return fuzzySearch(searchIndex, q, { threshold: 0.5, requireAll: true }).map((m) => m.item);
  }, [baseRows, search, searchIndex]);

  const visibleRows = useMemo(() => {
    const result = searchedRows.filter((row) => {
      if (quick === "receipt" && row.voucher_type !== "RECEIPT") return false;
      if (quick === "payment" && row.voucher_type !== "PAYMENT") return false;
      if (quick === "opening" && row.voucher_type !== "OPENING") return false;
      if (quick === "reversed" && row.status !== "REVERSED") return false;
      return true;
    });

    return [...result].sort((a, b) => {
      if (sort) {
        const direction = sort.direction === "asc" ? 1 : -1;
        if (sort.key === "amount") return (a.amount - b.amount) * direction;
        if (sort.key === "party") return a.party_name.localeCompare(b.party_name, "ar") * direction;
        return (
          (a.voucher_date.localeCompare(b.voucher_date) ||
            a.created_at.localeCompare(b.created_at)) * direction
        );
      }
      switch (sortKey) {
        case "date_asc":
          return (
            a.voucher_date.localeCompare(b.voucher_date) || a.created_at.localeCompare(b.created_at)
          );
        case "amount_desc":
          return b.amount - a.amount;
        case "amount_asc":
          return a.amount - b.amount;
        case "party_asc":
          return a.party_name.localeCompare(b.party_name, "ar");
        case "party_desc":
          return b.party_name.localeCompare(a.party_name, "ar");
        default:
          return (
            b.voucher_date.localeCompare(a.voucher_date) || b.created_at.localeCompare(a.created_at)
          );
      }
    });
  }, [searchedRows, quick, sort, sortKey]);

  // مؤشرات البطاقات الأربع من البيانات المفلترة زمنياً وبعملة العرض المختارة
  const metrics = useMemo(
    () => computePersonalVoucherMetrics(fromDate || toDate ? rows : allRows, parties, currencyCode),
    [rows, allRows, parties, currencyCode, fromDate, toDate],
  );

  const NumberCell = useCallback(
    ({ row, size = "sm" }: { row: PersonalLedgerVoucher; size?: "sm" | "md" }) => (
      <div className="flex items-center gap-1">
        <span
          className={`truncate font-mono font-bold text-primary ${size === "md" ? "text-sm" : "text-xs"}`}
        >
          {toSystemDigits(row.voucher_number)}
        </span>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            copyNumber(row.voucher_number, row.id);
          }}
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          aria-label={ar ? "نسخ رقم السند" : "Copy voucher number"}
        >
          {copiedId === row.id ? (
            <Check className="size-3 text-emerald-500" />
          ) : (
            <Copy className="size-3" />
          )}
        </button>
        {row.status === "REVERSED" ? (
          <StatusBadge tone="danger" className="px-1.5 py-0 text-[10px]">
            {ar ? "معكوس" : "Reversed"}
          </StatusBadge>
        ) : null}
      </div>
    ),
    [ar, copiedId, copyNumber],
  );

  const methodChip = (row: PersonalLedgerVoucher) =>
    row.voucher_type === "OPENING" ? (
      <span className="whitespace-nowrap rounded-lg border border-primary/20 bg-primary/5 px-2 py-0.5 text-[11px] text-primary">
        {personalMovementLabel(row, ar)}
      </span>
    ) : (
      <span className="whitespace-nowrap rounded-lg border border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground">
        {personalVoucherMethodLabel(row, ar)}
      </span>
    );

  const amountNode = (row: PersonalLedgerVoucher, className = "text-xs") => (
    <SignedAmount
      direction={row.status === "REVERSED" ? "neutral" : personalDirection(row)}
      className={`${className} ${row.status === "REVERSED" ? "text-muted-foreground line-through" : ""}`}
    >
      {toSystemDigits(personalMoney(row.amount, row.currency_code))}
    </SignedAmount>
  );

  const actions = (row: PersonalLedgerVoucher) => (
    <>
      <IconButton
        size="sm"
        variant="ghost"
        tooltip
        ariaLabel={ar ? "عرض التفاصيل" : "View details"}
        icon={<Eye />}
        round
        onClick={() => openDetails(row)}
      />
      <IconButton
        size="sm"
        variant="ghost"
        tooltip
        ariaLabel={ar ? "طباعة السند" : "Print voucher"}
        icon={<Printer />}
        round
        onClick={() => setPrintTarget(row)}
      />
    </>
  );

  const partyHint = (row: PersonalLedgerVoucher) =>
    partyById.get(row.party_id)?.phone || personalVoucherTypeLabel(row.voucher_type, ar);

  const columns: DataTableColumn<PersonalLedgerVoucher>[] = [
    {
      key: "date",
      header: ar ? "رقم السند" : "Voucher #",
      sortable: true,
      width: "w-[180px]",
      cell: (row) => (
        <div className="flex flex-col py-0.5">
          <NumberCell row={row} />
          <VoucherDateStamp businessDate={row.voucher_date} createdAt={row.created_at} size="sm" />
        </div>
      ),
    },
    {
      key: "party",
      header: ar ? "الشخص" : "Person",
      sortable: true,
      width: "w-[220px]",
      cell: (row) => (
        <div className="flex items-center gap-2 py-0.5">
          <PartyAvatar name={row.party_name} className="size-7 text-[10px]" />
          <div className="min-w-0">
            <span className="block truncate text-xs font-medium text-foreground">
              {row.party_name}
            </span>
            <span className="block truncate font-mono text-[10px] text-muted-foreground" dir="auto">
              {partyHint(row)}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "method",
      header: ar ? "طريقة الدفع" : "Method",
      width: "w-[160px]",
      hideBelow: "md",
      cell: (row) => (
        <div className="flex flex-col items-start gap-0.5 py-0.5">
          {methodChip(row)}
          {row.reference_no ? (
            <span className="max-w-[150px] truncate ps-1 font-mono text-[10px] text-muted-foreground">
              {toSystemDigits(row.reference_no)}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: "notes",
      header: ar ? "البيان" : "Description",
      width: "w-[180px]",
      hideBelow: "lg",
      cell: (row) => (
        <span
          className="block max-w-[200px] truncate text-xs text-muted-foreground"
          title={row.description || row.notes || ""}
        >
          {row.description || row.notes || "—"}
        </span>
      ),
    },
    {
      key: "amount",
      header: ar ? "المبلغ" : "Amount",
      align: "start",
      sortable: true,
      width: "w-[140px]",
      cell: (row) => <div className="py-0.5">{amountNode(row)}</div>,
    },
    {
      key: "actions",
      header: ar ? "الإجراءات" : "Actions",
      align: "end",
      width: "w-[96px]",
      cell: (row) => (
        <div className="inline-flex items-center gap-1.5 pe-1" onClick={(e) => e.stopPropagation()}>
          {actions(row)}
        </div>
      ),
    },
  ];

  const printDoc = printTarget
    ? {
        docType: "payment_receipt" as const,
        title: personalVoucherTypeLabel(printTarget.voucher_type, ar),
        number: printTarget.voucher_number,
        date: `${printTarget.voucher_date}T00:00:00`,
        partyLabel:
          printTarget.voucher_type === "RECEIPT"
            ? ar
              ? "استلمت من:"
              : "Received from:"
            : ar
              ? "دفعت إلى:"
              : "Paid to:",
        partyName: printTarget.party_name,
        payment:
          printTarget.voucher_type === "OPENING" ? "" : personalVoucherMethodLabel(printTarget, ar),
        status:
          printTarget.status === "POSTED" ? (ar ? "ساري" : "Posted") : ar ? "معكوس" : "Reversed",
        subtotal: printTarget.amount,
        tax: 0,
        discount: 0,
        total: printTarget.amount,
        paid: printTarget.amount,
        currencyCode: printTarget.currency_code,
        currency: getCurrencySymbol(printTarget.currency_code),
        notes: [printTarget.description, printTarget.notes].filter(Boolean).join(" · "),
        lines: [
          {
            product: printTarget.description || personalMovementLabel(printTarget, ar),
            qty: 1,
            unit: ar ? "سند شخصي" : "personal voucher",
            price: printTarget.amount,
            total: printTarget.amount,
          },
        ],
        company: { name: ar ? "دفتر المالك الشخصي" : "Owner's personal ledger" },
      }
    : null;

  const selectedParty = selected ? partyById.get(selected.party_id) : null;
  const selectedDirection = selected ? personalDirection(selected) : "in";

  return (
    <div className="space-y-6 pb-16" dir={ar ? "rtl" : "ltr"}>
      <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">
            {ar ? "السندات الشخصية" : "Personal Vouchers"}
          </h1>
          <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
            {toSystemDigits(visibleRows.length.toString())}
          </span>
        </div>
        <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
          <button
            type="button"
            onClick={() => openCreate("PAYMENT")}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/5 px-3 text-xs font-semibold text-rose-600 shadow-xs transition hover:bg-rose-500/10 active:scale-95 dark:text-rose-400 sm:px-3.5"
          >
            <HandCoins className="size-4 shrink-0" />
            <span>{ar ? "سند صرف" : "Payment"}</span>
          </button>
          <button
            type="button"
            onClick={() => openCreate("RECEIPT")}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-95 active:scale-95 sm:px-3.5"
          >
            <Receipt className="size-4 shrink-0" />
            <span>{ar ? "سند قبض" : "Receipt"}</span>
          </button>
        </div>
      </div>

      {/* ─── البطاقات الأربع بنفس تصميم المبيعات والمشتريات ─── */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={ar ? "إجمالي السندات" : "Total Vouchers"}
          value={metrics.totalAmount}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.totalCount.toString())} ${ar ? "سند مسجل" : "vouchers"}`}
          icon={<Receipt className="size-4 text-primary" />}
          tone="default"
        />
        <VortexMetricCard
          title={ar ? "إجمالي الصرف" : "Total Paid Out"}
          value={metrics.payments}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.paymentCount.toString())} ${ar ? "سند صرف" : "payments"}`}
          icon={<ArrowUpRight className="size-4 text-rose-500" />}
          tone="danger"
        />
        <VortexMetricCard
          title={ar ? "إجمالي الذي عندهم" : "Total Owed to You"}
          value={metrics.receivable}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.receivableCount.toString())} ${ar ? "شخص عليه مبالغ" : "people owe"}`}
          icon={<UsersRound className="size-4 text-amber-500" />}
          tone="warning"
        />
        <VortexMetricCard
          title={ar ? "إجمالي القبض" : "Total Received"}
          value={metrics.receipts}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.receiptCount.toString())} ${ar ? "سند قبض" : "receipts"}`}
          icon={<ArrowDownLeft className="size-4 text-emerald-500" />}
          tone="success"
        />
      </div>

      {/* ─── Standard VORTEX TableToolbar (same as Sales & Purchases) ─── */}
      <RecordsView<PersonalLedgerVoucher>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={ar ? "ar" : "en"}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder: ar
                ? "ابحث برقم السند، الاسم، الهاتف أو البيان..."
                : "Search voucher #, name, phone or notes...",
              resultCount: visibleRows.length,
            }}
            filters={{
              definitions: voucherFilterDefinitions,
              values: filters,
              onValueChange: setFilters,
            }}
            sort={{
              options: voucherSortOptions,
              value: sortKey,
              onValueChange: (value) => {
                setSortKey(value);
                setSort(null);
              },
              label: ar ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
          >
            <QuickFilterBar
              value={quick}
              onChange={(value) => setQuick(value as QuickFilter)}
              items={[
                {
                  id: "all",
                  label: ar ? "كافة السندات" : "All",
                  count: counts.all,
                  tone: "primary",
                },
                {
                  id: "receipt",
                  label: ar ? "سندات قبض" : "Receipts",
                  count: counts.receipt,
                  tone: "success",
                },
                {
                  id: "payment",
                  label: ar ? "سندات صرف" : "Payments",
                  count: counts.payment,
                  tone: "danger",
                },
                ...(counts.opening
                  ? [
                      {
                        id: "opening",
                        label: ar ? "افتتاحي" : "Opening",
                        count: counts.opening,
                        tone: "info" as const,
                      },
                    ]
                  : []),
                ...(counts.reversed
                  ? [
                      {
                        id: "reversed",
                        label: ar ? "معكوسة" : "Reversed",
                        count: counts.reversed,
                        tone: "warning" as const,
                      },
                    ]
                  : []),
              ]}
            />
          </TableToolbar>
        }
        rows={visibleRows}
        getRowId={(row) => row.id}
        viewMode={viewMode}
        loading={query.isLoading}
        refreshing={query.isFetching && !query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        onRowClick={openDetails}
        empty={{
          title: ar ? "لا توجد سندات" : "No vouchers yet",
          action: (
            <Button onClick={() => openCreate("RECEIPT")}>
              <Receipt className="me-1.5 size-4" />
              {ar ? "سند قبض" : "Receipt"}
            </Button>
          ),
        }}
        renderCard={(row) => (
          <div
            className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-3 transition-all duration-200 hover:shadow-md sm:p-4.5"
            onClick={() => openDetails(row)}
          >
            <div>
              <div className="min-w-0">
                <NumberCell row={row} size="md" />
                <div className="mt-1">
                  <VoucherDateStamp
                    businessDate={row.voucher_date}
                    createdAt={row.created_at}
                    size="sm"
                  />
                </div>
              </div>
              <div className="mt-3 border-t border-border/60 pt-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <PartyAvatar name={row.party_name} className="size-7 text-[10px]" />
                  <div className="min-w-0">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {row.party_name}
                    </span>
                    <span
                      className="block truncate font-mono text-[10px] text-muted-foreground"
                      dir="auto"
                    >
                      {partyHint(row)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">{methodChip(row)}</div>
              {row.description ? (
                <p
                  className="mt-2 line-clamp-1 text-[11px] text-muted-foreground"
                  title={row.description}
                >
                  {row.description}
                </p>
              ) : null}
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3">
              <div>
                <span className="block text-[10px] text-muted-foreground">
                  {ar ? "المبلغ" : "Amount"}
                </span>
                {amountNode(row, "text-sm font-black")}
              </div>
              <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                {actions(row)}
              </div>
            </div>
          </div>
        )}
        renderListRow={(row) => (
          <div
            role="button"
            tabIndex={0}
            onClick={() => openDetails(row)}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openDetails(row);
              }
            }}
            className="cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <VoucherListRow
              number={toSystemDigits(row.voucher_number)}
              businessDate={row.voucher_date}
              createdAt={row.created_at}
              partyName={row.party_name}
              partyHint={<span dir="auto">{partyHint(row)}</span>}
              tone={row.status === "REVERSED" ? "neutral" : personalDirection(row)}
              amount={`${row.status === "REVERSED" ? "" : personalDirection(row) === "in" ? "+" : "−"}${toSystemDigits(personalMoney(row.amount, row.currency_code))}`}
              amountLabel={ar ? "المبلغ" : "Amount"}
              meta={methodChip(row)}
              numberAddon={
                row.status === "REVERSED" ? (
                  <StatusBadge tone="danger" className="px-1.5 py-0 text-[10px]">
                    {ar ? "معكوس" : "Reversed"}
                  </StatusBadge>
                ) : null
              }
              actions={actions(row)}
            />
          </div>
        )}
      />

      <PersonalLedgerVoucherDialog
        open={createType !== null}
        onOpenChange={(open) => {
          if (!open) setCreateType(null);
        }}
        voucherType={createType ?? "RECEIPT"}
        partyId={createParty}
      />

      <VoucherDetailsSheet
        open={detailsOpen && Boolean(selected)}
        onOpenChange={setDetailsOpen}
        variant="personal"
        kind={selectedDirection === "in" ? "receipt" : "payment"}
        voucher={
          selected
            ? {
                id: selected.id,
                number: selected.voucher_number,
                amount: selected.amount,
                date: selected.voucher_date,
                createdAt: selected.created_at,
                partyName: selected.party_name,
                partyPhone: selectedParty?.phone ?? null,
                partyBalance: selectedParty
                  ? personalBalanceFor(selectedParty, selected.currency_code).net
                  : null,
                methodLabel:
                  selected.voucher_type === "OPENING"
                    ? personalMovementLabel(selected, ar)
                    : personalVoucherMethodLabel(selected, ar),
                reference: selected.reference_no,
                notes: [selected.description, selected.notes].filter(Boolean).join("\n") || null,
                currencyCode: selected.currency_code,
                currencySymbol: getCurrencySymbol(selected.currency_code),
                status: selected.status === "REVERSED" ? "reversed" : "posted",
                reversalReason: selected.reversal_reason,
                typeLabel:
                  selected.voucher_type === "OPENING"
                    ? personalVoucherTypeLabel(selected.voucher_type, ar)
                    : null,
              }
            : null
        }
        onPrint={selected ? () => setPrintTarget(selected) : undefined}
        onReverse={
          selected && selected.status === "POSTED"
            ? () => {
                setReverseReason("");
                setReverseTarget(selected);
              }
            : undefined
        }
      />

      <LuxuryPrintPreviewModal
        open={Boolean(printTarget)}
        onClose={() => setPrintTarget(null)}
        doc={printDoc as never}
        documentType="payment_receipt"
        rtl={ar}
        title={printTarget ? personalVoucherTypeLabel(printTarget.voucher_type, ar) : undefined}
      />

      <Dialog
        open={Boolean(reverseTarget)}
        onOpenChange={(open) => {
          if (!open) setReverseTarget(null);
        }}
      >
        <DialogContent dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-destructive" />
              {ar ? "عكس السند" : "Reverse voucher"}
              {reverseTarget ? (
                <span className="font-mono text-sm text-muted-foreground">
                  {toSystemDigits(reverseTarget.voucher_number)}
                </span>
              ) : null}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? "يبقى السند في السجل معكوسًا ويُستبعد من الرصيد."
                : "The voucher stays in the register as reversed and leaves the balance."}
            </DialogDescription>
          </DialogHeader>
          <textarea
            autoFocus
            placeholder={ar ? "سبب العكس" : "Reason"}
            className="min-h-24 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            value={reverseReason}
            onChange={(event) => setReverseReason(event.target.value)}
            maxLength={500}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReverseTarget(null)}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              variant="destructive"
              disabled={reverseVoucher.isPending || reverseReason.trim().length < 3}
              onClick={() => void confirmReverse()}
            >
              {reverseVoucher.isPending
                ? ar
                  ? "جارٍ العكس…"
                  : "Reversing…"
                : ar
                  ? "تأكيد العكس"
                  : "Confirm reversal"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
