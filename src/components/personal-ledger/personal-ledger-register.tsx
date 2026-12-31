import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowDownLeft,
  ArrowUpRight,
  AlertTriangle,
  BookOpen,
  FilePlus2,
  Printer,
  RefreshCw,
  UsersRound,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CurrencySelect } from "@/components/currency/currency-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsView } from "@/components/ui/records-view";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
import { todayKey } from "@/lib/time/business-date";
import {
  personalMoney,
  personalMovementLabel,
  personalVoucherMethodLabel,
  personalVoucherTypeLabel,
} from "./personal-ledger-utils";
import type { PersonalLedgerVoucher, PersonalVoucherType } from "@/lib/personal-ledger/types";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";

function VoucherTone({ voucher }: { voucher: PersonalLedgerVoucher }) {
  const isReceipt = voucher.voucher_type === "RECEIPT";
  const isReversed = voucher.status === "REVERSED";
  return (
    <span
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-xl ${
        isReversed
          ? "bg-muted text-muted-foreground"
          : isReceipt
            ? "bg-emerald-500/10 text-emerald-600"
            : voucher.voucher_type === "PAYMENT"
              ? "bg-rose-500/10 text-rose-600"
              : "bg-primary/10 text-primary"
      }`}
    >
      {voucher.voucher_type === "OPENING" ? (
        <BookOpen className="size-4" />
      ) : isReceipt ? (
        <ArrowDownLeft className="size-4" />
      ) : (
        <ArrowUpRight className="size-4" />
      )}
    </span>
  );
}

export function PersonalLedgerRegister() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const currenciesQuery = useCurrencies();
  const currencies = currenciesQuery.activeCurrencies;
  const baseCurrency = currenciesQuery.baseCurrency;
  const [currencyCode, setCurrencyCode] = useState(baseCurrency);
  const [search, setSearch] = useState("");
  const [type, setType] = useState<PersonalVoucherType | "ALL">("ALL");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selected, setSelected] = useState<PersonalLedgerVoucher | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState("");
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
  const rows = query.data ?? [];
  const allRows = allRowsQuery.data ?? rows;
  const symbol = getCurrencySymbol(currencyCode);

  useEffect(() => {
    if (!currencies.some((currency) => currency.code === currencyCode) && baseCurrency) {
      setCurrencyCode(baseCurrency);
    }
  }, [currencies, baseCurrency, currencyCode]);

  async function confirmReverse() {
    if (!selected) return;
    if (reverseReason.trim().length < 3) {
      toast.error(
        ar ? "اكتب سببًا واضحًا لعكس السند" : "Enter a clear reason for reversing the voucher",
      );
      return;
    }
    try {
      await reverseVoucher.mutateAsync({ voucherId: selected.id, reason: reverseReason.trim() });
      toast.success(
        ar ? "تم عكس السند الشخصي وتحديث الرصيد" : "Personal voucher reversed and balance updated",
      );
      setReverseOpen(false);
      setReverseReason("");
      setSelected(null);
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

  const visibleRows = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    const result = rows.filter((row) => {
      if (type !== "ALL" && row.voucher_type !== type) return false;
      if (!q) return true;
      return [
        row.voucher_number,
        row.party_name,
        row.description,
        row.reference_no,
        row.notes,
        personalMovementLabel(row, ar),
      ]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase().includes(q));
    });
    if (!sort) return result;
    return [...result].sort((a, b) => {
      const direction = sort.direction === "asc" ? 1 : -1;
      if (sort.key === "amount") return (a.amount - b.amount) * direction;
      if (sort.key === "date") return a.voucher_date.localeCompare(b.voucher_date) * direction;
      return String(a.voucher_number).localeCompare(String(b.voucher_number)) * direction;
    });
  }, [rows, search, type, sort, ar]);

  const currentMonth = todayKey().slice(0, 7);
  const metrics = useMemo(() => {
    const posted = allRows.filter(
      (row) => row.status === "POSTED" && row.currency_code === currencyCode,
    );
    const receipts = posted
      .filter((row) => row.voucher_type === "RECEIPT" && row.voucher_date.startsWith(currentMonth))
      .reduce((sum, row) => sum + row.amount, 0);
    const payments = posted
      .filter((row) => row.voucher_type === "PAYMENT" && row.voucher_date.startsWith(currentMonth))
      .reduce((sum, row) => sum + row.amount, 0);
    const parties = partiesQuery.data ?? [];
    const receivable = parties.reduce(
      (sum, party) =>
        sum +
        (party.balances.find((balance) => balance.currencyCode === currencyCode)?.receivable ?? 0),
      0,
    );
    const payable = parties.reduce(
      (sum, party) =>
        sum +
        (party.balances.find((balance) => balance.currencyCode === currencyCode)?.payable ?? 0),
      0,
    );
    return { receipts, payments, receivable, payable };
  }, [allRows, partiesQuery.data, currencyCode, currentMonth]);

  const columns: DataTableColumn<PersonalLedgerVoucher>[] = [
    {
      key: "date",
      header: ar ? "رقم السند / التاريخ" : "Voucher / date",
      sortable: true,
      cell: (row) => (
        <RecordIdentityCell
          number={row.voucher_number}
          date={row.voucher_date}
          timestamp={row.created_at}
          isRtl={ar}
        />
      ),
    },
    {
      key: "party",
      header: ar ? "الطرف / الحركة" : "Party / movement",
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2">
          <VoucherTone voucher={row} />
          <div className="min-w-0">
            <span className="block truncate text-xs font-bold text-foreground">
              {row.party_name}
            </span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {personalMovementLabel(row, ar)}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "method",
      header: ar ? "طريقة الدفع" : "Payment method",
      hideBelow: "md",
      cell: (row) => personalVoucherMethodLabel(row, ar),
    },
    {
      key: "status",
      header: ar ? "الحالة" : "Status",
      cell: (row) =>
        row.status === "POSTED" ? (
          <StatusBadge tone="success" dot>
            {ar ? "ساري" : "Posted"}
          </StatusBadge>
        ) : (
          <StatusBadge tone="danger">{ar ? "معكوس" : "Reversed"}</StatusBadge>
        ),
    },
    {
      key: "amount",
      header: ar ? "المبلغ" : "Amount",
      align: "end",
      sortable: true,
      cell: (row) => (
        <span
          className={`font-mono text-sm font-bold tabular-nums ${row.status === "REVERSED" ? "text-muted-foreground line-through" : row.voucher_type === "RECEIPT" ? "text-emerald-600" : row.voucher_type === "PAYMENT" ? "text-rose-600" : "text-foreground"}`}
        >
          {row.voucher_type === "RECEIPT" ? "+ " : row.voucher_type === "PAYMENT" ? "− " : ""}
          {personalMoney(row.amount, row.currency_code)}
        </span>
      ),
    },
  ];

  const printDoc = selected
    ? {
        docType: "payment_receipt" as const,
        title: personalVoucherTypeLabel(selected.voucher_type, ar),
        number: selected.voucher_number,
        date: `${selected.voucher_date}T00:00:00`,
        partyLabel:
          selected.voucher_type === "RECEIPT"
            ? ar
              ? "استلمت من:"
              : "Received from:"
            : ar
              ? "دفعت إلى:"
              : "Paid to:",
        partyName: selected.party_name,
        payment:
          selected.voucher_type === "OPENING" ? "" : personalVoucherMethodLabel(selected, ar),
        status: selected.status === "POSTED" ? (ar ? "ساري" : "Posted") : ar ? "معكوس" : "Reversed",
        subtotal: selected.amount,
        tax: 0,
        discount: 0,
        total: selected.amount,
        paid: selected.amount,
        currencyCode: selected.currency_code,
        currency: getCurrencySymbol(selected.currency_code),
        notes: [personalMovementLabel(selected, ar), selected.description, selected.notes]
          .filter(Boolean)
          .join(" · "),
        lines: [
          {
            product: personalMovementLabel(selected, ar),
            qty: 1,
            unit: ar ? "سند شخصي" : "personal voucher",
            price: selected.amount,
            total: selected.amount,
          },
        ],
        company: { name: ar ? "دفتر المالك الشخصي" : "Owner's personal ledger" },
      }
    : null;

  return (
    <div className="min-w-0 space-y-4 pb-8" dir={ar ? "rtl" : "ltr"}>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="size-5 text-primary" />
            <h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">
              {ar ? "دفتر المالك الشخصي" : "Owner's Personal Ledger"}
            </h1>
            <StatusBadge tone="info">{ar ? "خاص ومستقل" : "Private and separate"}</StatusBadge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {ar
              ? "حركة أموال المالك الشخصية مع الأشخاص خارج حسابات المنشأة."
              : "The owner's personal money movements with people, outside company accounts."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to="/personal-ledger/parties">
              <UsersRound className="me-1.5 size-4" />
              {ar ? "الأطراف الشخصية" : "Personal parties"}
            </Link>
          </Button>
          <Button variant="outline" className="border-rose-500/30 text-rose-600" asChild>
            <Link to="/personal-ledger/payment/new">
              <ArrowUpRight className="me-1.5 size-4" />
              {ar ? "سند صرف" : "Payment voucher"}
            </Link>
          </Button>
          <Button className="bg-emerald-600 text-white hover:bg-emerald-700" asChild>
            <Link to="/personal-ledger/receipt/new">
              <ArrowDownLeft className="me-1.5 size-4" />
              {ar ? "سند قبض" : "Receipt voucher"}
            </Link>
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <VortexMetricCard
          title={ar ? `قبض هذا الشهر · ${currencyCode}` : `Received this month · ${currencyCode}`}
          value={metrics.receipts}
          currency={symbol}
          icon={ArrowDownLeft}
          tone="success"
        />
        <VortexMetricCard
          title={ar ? `صرف هذا الشهر · ${currencyCode}` : `Paid this month · ${currencyCode}`}
          value={metrics.payments}
          currency={symbol}
          icon={ArrowUpRight}
          tone="danger"
        />
        <VortexMetricCard
          title={ar ? `لك عند الآخرين · ${currencyCode}` : `Due to owner · ${currencyCode}`}
          value={metrics.receivable}
          currency={symbol}
          icon={UsersRound}
          tone="info"
        />
        <VortexMetricCard
          title={ar ? `للآخرين عندك · ${currencyCode}` : `Due to others · ${currencyCode}`}
          value={metrics.payable}
          currency={symbol}
          icon={FilePlus2}
          tone="warning"
        />
      </div>

      <div className="rounded-2xl border border-primary/15 bg-primary/[0.035] px-3 py-2 text-xs text-muted-foreground">
        {ar
          ? "هذا الدفتر يتابع أموال المالك الشخصية فقط؛ لا تُستخدم هنا صناديق المنشأة ولا تُنشأ قيود محاسبية للشركة."
          : "This register tracks the owner's personal funds only. Company cashboxes and company journal entries are not used here."}
      </div>

      <RecordsView
        rows={visibleRows}
        getRowId={(row) => row.id}
        viewMode={viewMode}
        onRowClick={setSelected}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        loading={query.isLoading}
        refreshing={query.isFetching && !query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        empty={{
          title: ar ? "لا توجد حركات شخصية بعد" : "No personal movements yet",
          description: ar
            ? "أصدر سند قبض أو سند صرف لإضافة أول حركة."
            : "Create a receipt or payment voucher to add the first movement.",
        }}
        toolbar={
          <RecordsToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder={
              ar
                ? "ابحث برقم السند أو اسم الشخص أو البيان…"
                : "Search voucher, person, or description…"
            }
            resultCount={visibleRows.length}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            viewModes={["table", "cards", "list"]}
            activeFilterCount={(type === "ALL" ? 0 : 1) + (fromDate || toDate ? 1 : 0)}
            onClearFilters={() => {
              setType("ALL");
              setFromDate("");
              setToDate("");
            }}
            filterChips={
              <div className="flex flex-wrap items-center gap-1.5">
                {(["ALL", "RECEIPT", "PAYMENT", "OPENING"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setType(value)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${type === value ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground hover:bg-muted"}`}
                  >
                    {value === "ALL"
                      ? ar
                        ? "الكل"
                        : "All"
                      : value === "RECEIPT"
                        ? ar
                          ? "قبض"
                          : "Receipts"
                        : value === "PAYMENT"
                          ? ar
                            ? "صرف"
                            : "Payments"
                          : ar
                            ? "افتتاحي"
                            : "Opening"}
                  </button>
                ))}
              </div>
            }
            hideFilter
            action={
              <Button
                variant="outline"
                size="icon"
                title={ar ? "إعادة تحميل" : "Refresh"}
                onClick={() => void query.refetch()}
              >
                <RefreshCw className="size-4" />
              </Button>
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
        renderCard={(row) => <VoucherCard row={row} ar={ar} />}
        renderListRow={(row) => <VoucherCard row={row} ar={ar} compact />}
      />

      <PersonalVoucherDetails
        voucher={selected}
        ar={ar}
        onClose={() => {
          setSelected(null);
          setPrintOpen(false);
        }}
        onPrint={() => setPrintOpen(true)}
        onReverse={() => setReverseOpen(true)}
      />
      <LuxuryPrintPreviewModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        doc={printDoc as any}
        documentType="payment_receipt"
        rtl={ar}
        title={selected ? personalVoucherTypeLabel(selected.voucher_type, ar) : undefined}
      />
      <Dialog open={reverseOpen} onOpenChange={setReverseOpen}>
        <DialogContent dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-destructive" />
              {ar ? "عكس السند الشخصي" : "Reverse personal voucher"}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? "سيبقى السند في السجل بحالة معكوس، ويُستبعد من الرصيد. اكتب سبب العكس."
                : "The voucher stays in the register as reversed and is excluded from balances. Enter the reason."}
            </DialogDescription>
          </DialogHeader>
          <textarea
            autoFocus
            className="min-h-24 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            value={reverseReason}
            onChange={(event) => setReverseReason(event.target.value)}
            maxLength={500}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReverseOpen(false)}>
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

function VoucherCard({
  row,
  ar,
  compact,
}: {
  row: PersonalLedgerVoucher;
  ar: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={`w-full rounded-2xl border border-border/70 bg-card p-3 text-start transition-colors hover:border-primary/30 hover:bg-surface-2/40 ${compact ? "flex items-center justify-between gap-3" : "space-y-3"}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <VoucherTone voucher={row} />
        <div className="min-w-0">
          <div className="truncate text-xs font-bold text-foreground">{row.party_name}</div>
          <div className="truncate text-[11px] text-muted-foreground">
            {row.voucher_number} · {row.voucher_date}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="truncate text-[11px] text-muted-foreground">
          {personalMovementLabel(row, ar)}
        </span>
        <span className="shrink-0 font-mono text-xs font-bold tabular-nums">
          {personalMoney(row.amount, row.currency_code)}
        </span>
      </div>
      {!compact ? (
        <StatusBadge tone={row.status === "POSTED" ? "success" : "danger"}>
          {row.status === "POSTED" ? (ar ? "ساري" : "Posted") : ar ? "معكوس" : "Reversed"}
        </StatusBadge>
      ) : null}
    </div>
  );
}

function PersonalVoucherDetails({
  voucher,
  ar,
  onClose,
  onPrint,
  onReverse,
}: {
  voucher: PersonalLedgerVoucher | null;
  ar: boolean;
  onClose: () => void;
  onPrint: () => void;
  onReverse: () => void;
}) {
  return (
    <Sheet
      open={Boolean(voucher)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side={ar ? "left" : "right"} className="w-full overflow-y-auto sm:max-w-lg">
        {voucher ? (
          <>
            <SheetHeader>
              <SheetTitle>{personalVoucherTypeLabel(voucher.voucher_type, ar)}</SheetTitle>
              <SheetDescription>
                {voucher.voucher_number} · {voucher.voucher_date}
              </SheetDescription>
            </SheetHeader>
            <div className="mt-6 space-y-4">
              <div className="rounded-2xl border border-border bg-surface-2/30 p-4">
                <div className="text-xs text-muted-foreground">{ar ? "الطرف" : "Party"}</div>
                <div className="mt-1 text-base font-bold">{voucher.party_name}</div>
                <div className="mt-3 text-xs text-muted-foreground">
                  {personalMovementLabel(voucher, ar)}
                </div>
                <div className="mt-1 font-mono text-xl font-black tabular-nums">
                  {personalMoney(voucher.amount, voucher.currency_code)}
                </div>
              </div>
              <DetailLine
                label={ar ? "البيان" : "Description"}
                value={voucher.description || "—"}
              />
              {voucher.voucher_type !== "OPENING" ? (
                <DetailLine
                  label={ar ? "طريقة الدفع" : "Payment method"}
                  value={personalVoucherMethodLabel(voucher, ar)}
                />
              ) : null}
              {voucher.reference_no ? (
                <DetailLine label={ar ? "رقم المرجع" : "Reference"} value={voucher.reference_no} />
              ) : null}
              {voucher.notes ? (
                <DetailLine label={ar ? "ملاحظات" : "Notes"} value={voucher.notes} />
              ) : null}
              <DetailLine
                label={ar ? "الحالة" : "Status"}
                value={
                  voucher.status === "POSTED"
                    ? ar
                      ? "ساري"
                      : "Posted"
                    : `${ar ? "معكوس" : "Reversed"}${voucher.reversal_reason ? ` · ${voucher.reversal_reason}` : ""}`
                }
              />
              <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                <Button variant="outline" className="flex-1" onClick={onPrint}>
                  <Printer className="me-1.5 size-4" />
                  {ar ? "طباعة السند" : "Print voucher"}
                </Button>
                {voucher.status === "POSTED" ? (
                  <Button variant="destructive" className="flex-1" onClick={onReverse}>
                    {ar ? "عكس السند" : "Reverse voucher"}
                  </Button>
                ) : null}
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/50 pb-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="max-w-[65%] text-end font-medium text-foreground">{value}</span>
    </div>
  );
}
