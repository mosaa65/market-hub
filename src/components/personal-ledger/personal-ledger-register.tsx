/**
 * سجل السندات الشخصية للمالك — نفس تصميم سجل سندات القبض والصرف:
 * مؤشرات Vortex، شريط السجلات الموحّد، جدول/بطاقات/قائمة، لوحة التفاصيل
 * الموحّدة، ونافذة إنشاء السند المنبثقة. أرصدة كل عملة مستقلة بلا مصارفة.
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
  Scale,
  UsersRound,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CurrencySelect } from "@/components/currency/currency-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsView } from "@/components/ui/records-view";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexMetricCard } from "@/components/vortex-ui";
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
  usePersonalLedgerVouchers,
} from "@/hooks/use-personal-ledger";
import { useCurrencies } from "@/hooks/use-currencies";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/components/ui/sonner";
import { getCurrencySymbol } from "@/lib/currencies";
import { toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import {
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
  const [currencyCode, setCurrencyCode] = useState(baseCurrency);
  const [search, setSearch] = useState("");
  const [quick, setQuick] = useState<QuickFilter>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selected, setSelected] = useState<PersonalLedgerVoucher | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [printTarget, setPrintTarget] = useState<PersonalLedgerVoucher | null>(null);
  const [reverseTarget, setReverseTarget] = useState<PersonalLedgerVoucher | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [createType, setCreateType] = useState<PersonalVoucherDialogType | null>(null);
  const [createParty, setCreateParty] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const { reverseVoucher } = usePersonalLedgerMutations();
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("personal-ledger-vouchers", "table");
  const query = usePersonalLedgerVouchers({
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
    limit: 5000,
  });
  const allRowsQuery = usePersonalLedgerVouchers({ limit: 5000 });
  const partiesQuery = usePersonalLedgerParties();
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const allRows = allRowsQuery.data ?? rows;
  const parties = useMemo(() => partiesQuery.data ?? [], [partiesQuery.data]);
  const partyById = useMemo(() => new Map(parties.map((party) => [party.id, party])), [parties]);
  const symbol = getCurrencySymbol(currencyCode);

  useEffect(() => {
    if (!currencies.some((currency) => currency.code === currencyCode) && baseCurrency) {
      setCurrencyCode(baseCurrency);
    }
  }, [currencies, baseCurrency, currencyCode]);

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
    setSelected(voucher);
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

  const counts = useMemo(
    () => ({
      all: rows.length,
      receipt: rows.filter((row) => row.voucher_type === "RECEIPT").length,
      payment: rows.filter((row) => row.voucher_type === "PAYMENT").length,
      opening: rows.filter((row) => row.voucher_type === "OPENING").length,
      reversed: rows.filter((row) => row.status === "REVERSED").length,
    }),
    [rows],
  );

  const visibleRows = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    const result = rows.filter((row) => {
      if (quick === "receipt" && row.voucher_type !== "RECEIPT") return false;
      if (quick === "payment" && row.voucher_type !== "PAYMENT") return false;
      if (quick === "opening" && row.voucher_type !== "OPENING") return false;
      if (quick === "reversed" && row.status !== "REVERSED") return false;
      if (!q) return true;
      return [
        row.voucher_number,
        row.party_name,
        partyById.get(row.party_id)?.phone,
        row.description,
        row.reference_no,
        row.notes,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase().includes(q));
    });
    if (!sort) return result;
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...result].sort((a, b) => {
      if (sort.key === "amount") return (a.amount - b.amount) * direction;
      if (sort.key === "party") return a.party_name.localeCompare(b.party_name, "ar") * direction;
      return (
        (a.voucher_date.localeCompare(b.voucher_date) || a.created_at.localeCompare(b.created_at)) *
        direction
      );
    });
  }, [rows, search, quick, sort, partyById]);

  const currentMonth = todayKey().slice(0, 7);
  const metrics = useMemo(() => {
    const posted = allRows.filter(
      (row) =>
        row.status === "POSTED" &&
        row.currency_code === currencyCode &&
        row.voucher_date.startsWith(currentMonth),
    );
    const receipts = posted.filter((row) => row.voucher_type === "RECEIPT");
    const payments = posted.filter((row) => row.voucher_type === "PAYMENT");
    let receivable = 0;
    let payable = 0;
    let receivableCount = 0;
    let payableCount = 0;
    for (const party of parties) {
      const balance = personalBalanceFor(party, currencyCode);
      receivable += balance.receivable;
      payable += balance.payable;
      if (balance.receivable > 0.005) receivableCount += 1;
      if (balance.payable > 0.005) payableCount += 1;
    }
    return {
      receipts: receipts.reduce((sum, row) => sum + row.amount, 0),
      receiptCount: receipts.length,
      payments: payments.reduce((sum, row) => sum + row.amount, 0),
      paymentCount: payments.length,
      receivable,
      receivableCount,
      payable,
      payableCount,
    };
  }, [allRows, parties, currencyCode, currentMonth]);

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

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          title={ar ? "قبض هذا الشهر" : "Received this month"}
          value={metrics.receipts}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.receiptCount.toString())} ${ar ? "سند قبض" : "receipts"}`}
          icon={<ArrowDownLeft className="size-4 text-emerald-500" />}
          gradient="emerald"
        />
        <VortexMetricCard
          title={ar ? "صرف هذا الشهر" : "Paid this month"}
          value={metrics.payments}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.paymentCount.toString())} ${ar ? "سند صرف" : "payments"}`}
          icon={<ArrowUpRight className="size-4 text-rose-500" />}
          gradient="rose"
        />
        <VortexMetricCard
          title={ar ? "لك عند الآخرين" : "Owed to you"}
          value={metrics.receivable}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.receivableCount.toString())} ${ar ? "شخص" : "people"}`}
          icon={<UsersRound className="size-4 text-amber-500" />}
          gradient="amber"
        />
        <VortexMetricCard
          title={ar ? "للآخرين عندك" : "You owe"}
          value={metrics.payable}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.payableCount.toString())} ${ar ? "شخص" : "people"}`}
          icon={<Scale className="size-4 text-purple-500" />}
          gradient="purple"
        />
      </div>

      <RecordsView<PersonalLedgerVoucher>
        toolbar={
          <RecordsToolbar
            sticky={false}
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder={
              ar
                ? "البحث برقم السند، الاسم، الهاتف أو البيان..."
                : "Search voucher #, name, notes..."
            }
            resultCount={visibleRows.length}
            compactSearch={false}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            viewModes={["table", "cards", "list"]}
            hideFilter
            activeFilterCount={(quick === "all" ? 0 : 1) + (fromDate || toDate ? 1 : 0)}
            onClearFilters={() => {
              setQuick("all");
              setFromDate("");
              setToDate("");
            }}
            filterChips={
              <QuickFilterBar
                ariaLabel={ar ? "فلترة سريعة بنوع السند" : "Quick voucher filter"}
                items={[
                  { id: "all", label: ar ? "كافة السندات" : "All", count: counts.all },
                  { id: "receipt", label: ar ? "سندات قبض" : "Receipts", count: counts.receipt },
                  { id: "payment", label: ar ? "سندات صرف" : "Payments", count: counts.payment },
                  ...(counts.opening
                    ? [{ id: "opening", label: ar ? "افتتاحي" : "Opening", count: counts.opening }]
                    : []),
                  ...(counts.reversed
                    ? [
                        {
                          id: "reversed",
                          label: ar ? "معكوسة" : "Reversed",
                          count: counts.reversed,
                        },
                      ]
                    : []),
                ]}
                value={quick}
                onChange={(value) => setQuick(value as QuickFilter)}
              />
            }
          >
            <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-2">
              <PosDatePicker
                value={fromDate}
                onChange={setFromDate}
                lang={lang}
                label={ar ? "من" : "From"}
                allowEmpty
                className="w-[150px]"
              />
              <PosDatePicker
                value={toDate}
                onChange={setToDate}
                lang={lang}
                label={ar ? "إلى" : "To"}
                allowEmpty
                className="w-[150px]"
              />
              {currencies.length > 1 ? (
                <CurrencySelect
                  value={currencyCode}
                  onChange={(code) => setCurrencyCode(code || baseCurrency)}
                  baseCurrency={baseCurrency}
                  showRate={false}
                  size="sm"
                  label={ar ? "عملة المؤشرات" : "Metric currency"}
                  aria-label={ar ? "عملة المؤشرات" : "Metric currency"}
                  className="w-[170px]"
                />
              ) : null}
              {fromDate || toDate ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1 px-2 text-xs"
                  onClick={() => {
                    setFromDate("");
                    setToDate("");
                  }}
                >
                  <X className="size-3" />
                  {ar ? "مسح الفترة" : "Clear dates"}
                </Button>
              ) : null}
            </div>
          </RecordsToolbar>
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
