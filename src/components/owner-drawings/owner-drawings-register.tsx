import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Ban,
  BookOpen,
  CalendarDays,
  FileSpreadsheet,
  HandCoins,
  Landmark,
  Loader2,
  PieChart,
  Plus,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { todayKey, toDateKey } from "@/lib/time/business-date";
import { exportToCSV } from "@/lib/excel-export";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
import { StatusBadge } from "@/components/ui/status-badge";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  useOwnerDrawingMutations,
  useOwnerDrawings,
  useOwnerDrawingsRealtime,
} from "@/hooks/use-owner-drawings";
import {
  OWNER_DRAWING_PURPOSES,
  purposeLabel,
  type OwnerDrawingRow,
} from "@/lib/owner-drawings/purposes";
import { OwnerDrawingPurposeIcon } from "./owner-drawing-purpose-icon";

function chipClass(active: boolean) {
  return cn(
    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
    active
      ? "border-primary/40 bg-primary/15 text-primary"
      : "border-border/70 bg-surface-2/60 text-muted-foreground hover:border-primary/30 hover:text-foreground",
  );
}

function PurposeAvatar({ purpose, muted }: { purpose: string; muted?: boolean }) {
  return (
    <span
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-xl",
        muted ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary",
      )}
    >
      <OwnerDrawingPurposeIcon purpose={purpose} className="size-4" />
    </span>
  );
}

function DrawingStatus({ status, ar }: { status: OwnerDrawingRow["status"]; ar: boolean }) {
  return status === "POSTED" ? (
    <StatusBadge tone="success" dot>
      {ar ? "مرحّل" : "Posted"}
    </StatusBadge>
  ) : (
    <StatusBadge tone="danger">{ar ? "ملغى" : "Reversed"}</StatusBadge>
  );
}

export function OwnerDrawingsRegister() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const currency = getCompanyCurrencySymbol();

  const [fromDate, setFromDate] = useState(() =>
    toDateKey(new Date(new Date().getFullYear(), 0, 1)),
  );
  const [toDate, setToDate] = useState(todayKey());
  const range = useMemo(() => ({ from: fromDate, to: toDate }), [fromDate, toDate]);

  const query = useOwnerDrawings(range);
  useOwnerDrawingsRealtime();
  const rows = useMemo(() => query.data ?? [], [query.data]);

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [purposeFilter, setPurposeFilter] = useState<string>("ALL");
  const [sortKey, setSortKey] = useState("date_desc");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("owner_drawings", "table");
  const [selected, setSelected] = useState<OwnerDrawingRow | null>(null);

  const filterDefinitions: FilterDefinition[] = [
    {
      key: "status",
      label: ar ? "الحالة" : "Status",
      type: "select",
      options: [
        { value: "POSTED", label: ar ? "مرحّل" : "Posted" },
        { value: "REVERSED", label: ar ? "ملغى (معكوس)" : "Reversed" },
      ],
    },
    {
      key: "vessel",
      label: ar ? "مصدر السحب" : "Paid from",
      type: "select",
      options: [
        { value: "CASH", label: ar ? "صندوق نقدي" : "Cashbox" },
        { value: "BANK", label: ar ? "بنك / محفظة" : "Bank / wallet" },
      ],
    },
    {
      key: "owner",
      label: ar ? "حساب المسحوبات" : "Drawings account",
      type: "select",
      options: Array.from(new Set(rows.map((r) => r.owner_account_code))).map((code) => ({
        value: code,
        label: code,
      })),
    },
  ];

  const sortOptions: SortOption[] = [
    { value: "date_desc", label: ar ? "الأحدث أولًا" : "Newest first" },
    { value: "date_asc", label: ar ? "الأقدم أولًا" : "Oldest first" },
    { value: "amount_desc", label: ar ? "الأعلى مبلغًا" : "Largest amount" },
    { value: "amount_asc", label: ar ? "الأقل مبلغًا" : "Smallest amount" },
    { value: "number_desc", label: ar ? "رقم السند تنازليًا" : "Number (desc)" },
  ];

  const visibleRows = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    const status = filters.status as string | undefined;
    const vessel = filters.vessel as string | undefined;
    const owner = filters.owner as string | undefined;
    const list = rows.filter((r) => {
      if (purposeFilter !== "ALL" && r.purpose !== purposeFilter) return false;
      if (status && r.status !== status) return false;
      if (vessel === "CASH" && !r.cashbox_id) return false;
      if (vessel === "BANK" && !r.bank_account_id) return false;
      if (owner && r.owner_account_code !== owner) return false;
      if (!q) return true;
      return [
        r.drawing_number,
        r.description,
        r.notes,
        r.beneficiary_name,
        r.owner_name,
        r.vessel_name,
        r.reference_no,
        r.journal_entry_number,
        purposeLabel(r.purpose, ar),
        String(r.amount),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLocaleLowerCase().includes(q));
    });
    const effective = sort ? `${sort.key}_${sort.direction}` : sortKey;
    return [...list].sort((a, b) => {
      switch (effective) {
        case "date_asc":
        case "number_asc":
          return (
            a.drawing_date.localeCompare(b.drawing_date) || a.created_at.localeCompare(b.created_at)
          );
        case "amount_desc":
          return b.amount - a.amount;
        case "amount_asc":
          return a.amount - b.amount;
        case "number_desc":
          return b.drawing_number.localeCompare(a.drawing_number);
        default:
          return (
            b.drawing_date.localeCompare(a.drawing_date) || b.created_at.localeCompare(a.created_at)
          );
      }
    });
  }, [rows, search, filters, purposeFilter, sortKey, sort, ar]);

  const stats = useMemo(() => {
    const posted = rows.filter((r) => r.status === "POSTED");
    const total = posted.reduce((s, r) => s + r.amount, 0);
    const monthPrefix = todayKey().slice(0, 7);
    const month = posted
      .filter((r) => r.drawing_date.startsWith(monthPrefix))
      .reduce((s, r) => s + r.amount, 0);
    const byPurpose = new Map<string, number>();
    posted.forEach((r) => byPurpose.set(r.purpose, (byPurpose.get(r.purpose) ?? 0) + r.amount));
    const top = [...byPurpose.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      total,
      month,
      count: posted.length,
      reversed: rows.length - posted.length,
      topPurpose: top?.[0] ?? null,
      topAmount: top?.[1] ?? 0,
    };
  }, [rows]);

  const columns: DataTableColumn<OwnerDrawingRow>[] = [
    {
      key: "number",
      header: ar ? "رقم السند / التاريخ" : "Voucher / date",
      sortable: true,
      cell: (r) => (
        <RecordIdentityCell
          number={r.drawing_number}
          date={r.drawing_date}
          timestamp={r.created_at}
          isRtl={ar}
        />
      ),
    },
    {
      key: "purpose",
      header: ar ? "الغرض والبيان" : "Purpose & description",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2">
          <PurposeAvatar purpose={r.purpose} muted={r.status === "REVERSED"} />
          <div className="min-w-0">
            <span className="block truncate text-xs font-bold text-foreground">
              {purposeLabel(r.purpose, ar)}
            </span>
            <span className="block max-w-[280px] truncate text-[11px] text-muted-foreground">
              {r.description}
              {r.beneficiary_name ? ` · ${r.beneficiary_name}` : ""}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "vessel",
      header: ar ? "سُحب من" : "Paid from",
      hideBelow: "md",
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5 text-xs text-foreground">
          <Landmark className="size-3.5 text-muted-foreground" />
          {r.vessel_name ?? r.settlement_account_code}
        </span>
      ),
    },
    {
      key: "account",
      header: ar ? "حساب المسحوبات" : "Drawings account",
      hideBelow: "lg",
      cell: (r) => (
        <span className="text-xs">
          <span className="font-mono text-muted-foreground">{r.owner_account_code}</span>
          {r.owner_name ? <span className="ms-1.5 text-foreground">{r.owner_name}</span> : null}
        </span>
      ),
    },
    {
      key: "status",
      header: ar ? "الحالة" : "Status",
      cell: (r) => <DrawingStatus status={r.status} ar={ar} />,
    },
    {
      key: "amount",
      header: ar ? "المبلغ" : "Amount",
      align: "end",
      sortable: true,
      cell: (r) => (
        <span
          className={cn(
            "font-mono text-sm font-bold tabular-nums",
            r.status === "REVERSED" ? "text-muted-foreground line-through" : "text-foreground",
          )}
        >
          {toSystemDigits(money(r.amount))}
        </span>
      ),
    },
  ];

  const handleExport = () => {
    exportToCSV({
      filename: `مسحوبات_المالك_${fromDate}_${toDate}`,
      title: `مسحوبات المالك ${fromDate} — ${toDate}`,
      currency,
      columns: [
        { key: "drawing_number", header: ar ? "رقم السند" : "Number" },
        { key: "drawing_date", header: ar ? "التاريخ" : "Date" },
        { key: "purpose_label", header: ar ? "الغرض" : "Purpose" },
        { key: "description", header: ar ? "البيان" : "Description" },
        { key: "beneficiary_name", header: ar ? "المستفيد" : "Paid to" },
        { key: "vessel_name", header: ar ? "سُحب من" : "Paid from" },
        { key: "owner_account_code", header: ar ? "حساب المسحوبات" : "Account" },
        { key: "status_label", header: ar ? "الحالة" : "Status" },
        { key: "amount", header: ar ? "المبلغ" : "Amount", format: "money" },
      ],
      rows: visibleRows.map((r) => ({
        drawing_number: r.drawing_number,
        drawing_date: r.drawing_date,
        purpose_label: purposeLabel(r.purpose, ar),
        description: r.description,
        beneficiary_name: r.beneficiary_name,
        vessel_name: r.vessel_name,
        owner_account_code: r.owner_account_code,
        status_label: r.status === "POSTED" ? (ar ? "مرحّل" : "Posted") : ar ? "ملغى" : "Reversed",
        amount: r.amount,
      })),
      rtl: ar,
    });
  };

  const newButton = (
    <Button asChild className="gap-2">
      <Link to="/owner-drawings/new">
        <Plus className="size-4" />
        {ar ? "سحب جديد" : "New drawing"}
      </Link>
    </Button>
  );

  return (
    <>
      <PageHeader
        title={ar ? "مسحوبات المالك" : "Owner Drawings"}
        subtitle={
          ar
            ? "السحوبات الشخصية للمالك والشركاء — تُخصم من حقوق الملكية ولا تدخل في مصروفات النشاط"
            : "Personal withdrawals by owners and partners — charged to equity, never to business expenses"
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              onClick={handleExport}
              variant="outline"
              className="gap-2 border-emerald-500/30 text-emerald-500 hover:bg-emerald-500/10"
            >
              <FileSpreadsheet className="size-4" />
              {ar ? "تصدير Excel" : "Export Excel"}
            </Button>
            {newButton}
          </div>
        }
      />

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <VortexMetricCard
            title={ar ? "إجمالي المسحوبات" : "Total drawings"}
            value={stats.total}
            currency={currency}
            type="currency"
            tone="danger"
            icon={<HandCoins />}
            subtitle={ar ? "مرحّلة خلال الفترة" : "Posted in period"}
          />
          <VortexMetricCard
            title={ar ? "مسحوبات هذا الشهر" : "This month"}
            value={stats.month}
            currency={currency}
            type="currency"
            tone="warning"
            icon={<CalendarDays />}
            subtitle={ar ? "من بداية الشهر" : "Month to date"}
          />
          <VortexMetricCard
            title={ar ? "عدد السحوبات" : "Drawings count"}
            value={stats.count}
            type="count"
            tone="info"
            icon={<BookOpen />}
            subtitle={
              stats.reversed > 0
                ? ar
                  ? `${toSystemDigits(stats.reversed)} ملغاة`
                  : `${stats.reversed} reversed`
                : ar
                  ? "لا توجد سحوبات ملغاة"
                  : "None reversed"
            }
          />
          <VortexMetricCard
            title={ar ? "أكبر غرض" : "Top purpose"}
            value={stats.topAmount}
            currency={currency}
            type="currency"
            tone="default"
            icon={<PieChart />}
            subtitle={stats.topPurpose ? purposeLabel(stats.topPurpose, ar) : "—"}
          />
        </div>

        <div className="panel-elevated space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <HandCoins className="size-4 text-primary" />
              {ar ? "سجل المسحوبات" : "Drawings register"}
            </h3>
            {query.isFetching && !query.isLoading ? (
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
            ) : null}
          </div>

          <RecordsView<OwnerDrawingRow>
            toolbar={
              <TableToolbar
                sticky={false}
                lang={ar ? "ar" : "en"}
                search={{
                  value: search,
                  onValueChange: setSearch,
                  placeholder: ar
                    ? "ابحث برقم السند أو البيان أو المستفيد أو المبلغ…"
                    : "Search number, description, payee or amount…",
                  resultCount: visibleRows.length,
                }}
                filters={{
                  definitions: filterDefinitions,
                  values: filters,
                  onValueChange: setFilters,
                }}
                sort={{
                  options: sortOptions,
                  value: sortKey,
                  onValueChange: (v) => {
                    setSort(null);
                    setSortKey(v);
                  },
                }}
                viewToggle={
                  <RecordsViewToggle
                    value={viewMode}
                    onChange={setViewMode}
                    modes={["table", "cards", "list"]}
                  />
                }
              >
                <div className="flex flex-wrap items-center gap-2">
                  <PosDatePicker
                    value={fromDate}
                    onChange={setFromDate}
                    lang={lang}
                    label={ar ? "من" : "From"}
                  />
                  <PosDatePicker
                    value={toDate}
                    onChange={setToDate}
                    lang={lang}
                    label={ar ? "إلى" : "To"}
                  />
                </div>
                <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
                  <button
                    type="button"
                    onClick={() => setPurposeFilter("ALL")}
                    className={chipClass(purposeFilter === "ALL")}
                    aria-pressed={purposeFilter === "ALL"}
                  >
                    {ar ? "كل الأغراض" : "All purposes"}
                    <span className="font-mono text-[10px] opacity-75">
                      {toSystemDigits(rows.length)}
                    </span>
                  </button>
                  {OWNER_DRAWING_PURPOSES.filter((p) => rows.some((r) => r.purpose === p)).map(
                    (p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPurposeFilter(p)}
                        className={chipClass(purposeFilter === p)}
                        aria-pressed={purposeFilter === p}
                      >
                        <OwnerDrawingPurposeIcon purpose={p} className="size-3" />
                        {purposeLabel(p, ar)}
                        <span className="font-mono text-[10px] opacity-75">
                          {toSystemDigits(rows.filter((r) => r.purpose === p).length)}
                        </span>
                      </button>
                    ),
                  )}
                </div>
              </TableToolbar>
            }
            viewMode={viewMode}
            rows={visibleRows}
            getRowId={(r) => r.id}
            columns={columns}
            sort={sort}
            onSortChange={setSort}
            loading={query.isLoading}
            refreshing={query.isFetching && !query.isLoading}
            error={query.error}
            onRetry={() => void query.refetch()}
            onRowClick={setSelected}
            empty={{
              icon: <HandCoins className="size-6" />,
              title: rows.length
                ? ar
                  ? "لا توجد سحوبات مطابقة"
                  : "No matching drawings"
                : ar
                  ? "لا توجد مسحوبات في هذه الفترة"
                  : "No drawings in this period",
              description: rows.length
                ? ar
                  ? "جرّب تعديل البحث أو إزالة الفلاتر."
                  : "Try clearing the search or filters."
                : ar
                  ? "سجّل أي مبلغ يأخذه المالك لنفسه أو يُدفع عنه من أموال النشاط."
                  : "Record any amount the owner takes or that the business pays on the owner's behalf.",
              action: rows.length ? undefined : newButton,
            }}
            renderCard={(r) => (
              <div
                className={cn(
                  "flex h-full flex-col gap-3 rounded-2xl border border-border/80 bg-card p-4 shadow-sm transition-all hover:border-primary/40 hover:shadow-md",
                  r.status === "REVERSED" && "opacity-70",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <RecordIdentityCell
                    number={r.drawing_number}
                    date={r.drawing_date}
                    timestamp={r.created_at}
                    isRtl={ar}
                  />
                  <DrawingStatus status={r.status} ar={ar} />
                </div>
                <div className="flex items-center gap-2 border-y border-border/50 py-2">
                  <PurposeAvatar purpose={r.purpose} muted={r.status === "REVERSED"} />
                  <div className="min-w-0">
                    <span className="block truncate text-xs font-bold">
                      {purposeLabel(r.purpose, ar)}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {r.beneficiary_name ?? r.owner_name ?? r.owner_account_code}
                    </span>
                  </div>
                </div>
                <p className="line-clamp-2 text-xs text-muted-foreground">{r.description}</p>
                <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2 text-xs">
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Landmark className="size-3.5" />
                    {r.vessel_name ?? r.settlement_account_code}
                  </span>
                  <span
                    className={cn(
                      "font-mono text-sm font-bold tabular-nums",
                      r.status === "REVERSED" && "line-through",
                    )}
                  >
                    {toSystemDigits(money(r.amount))}
                  </span>
                </div>
              </div>
            )}
            renderListRow={(r) => (
              <div className="flex items-center justify-between gap-3 p-3 transition-colors hover:bg-muted/40">
                <RecordIdentityCell
                  number={r.drawing_number}
                  date={r.drawing_date}
                  timestamp={r.created_at}
                  isRtl={ar}
                  className="min-w-44"
                />
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <PurposeAvatar purpose={r.purpose} muted={r.status === "REVERSED"} />
                  <div className="min-w-0">
                    <span className="block truncate text-xs font-bold">
                      {purposeLabel(r.purpose, ar)}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {r.description}
                    </span>
                  </div>
                </div>
                <span
                  className={cn(
                    "shrink-0 font-mono text-sm font-bold tabular-nums",
                    r.status === "REVERSED" && "text-muted-foreground line-through",
                  )}
                >
                  {toSystemDigits(money(r.amount))}
                </span>
              </div>
            )}
          />
        </div>
      </div>

      <OwnerDrawingDetailSheet drawing={selected} onClose={() => setSelected(null)} />
    </>
  );
}

function DetailRow({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className={cn("min-w-0 text-end font-semibold text-foreground", mono && "font-mono")}>
        {value ?? "—"}
      </span>
    </div>
  );
}

function OwnerDrawingDetailSheet({
  drawing,
  onClose,
}: {
  drawing: OwnerDrawingRow | null;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const { reverse } = useOwnerDrawingMutations();
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);

  const close = () => {
    setReason("");
    setConfirming(false);
    onClose();
  };

  const doReverse = async () => {
    if (!drawing) return;
    if (reason.trim().length < 3) {
      toast.error(ar ? "اكتب سبب الإلغاء" : "Enter a reason");
      return;
    }
    try {
      const res = await reverse.mutateAsync({ drawingId: drawing.id, reason: reason.trim() });
      toast.success(
        ar
          ? `أُلغي السحب ${res.drawingNumber} بقيد عكسي ${res.reversalEntryNumber}`
          : `Drawing ${res.drawingNumber} reversed by ${res.reversalEntryNumber}`,
      );
      close();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Sheet open={Boolean(drawing)} onOpenChange={(open) => !open && close()}>
      <SheetContent side={ar ? "left" : "right"} className="w-full overflow-y-auto sm:max-w-md">
        {drawing ? (
          <div dir={ar ? "rtl" : "ltr"} className="space-y-4">
            <SheetHeader className="text-start">
              <SheetTitle className="flex items-center gap-2">
                <PurposeAvatar purpose={drawing.purpose} muted={drawing.status === "REVERSED"} />
                {purposeLabel(drawing.purpose, ar)}
              </SheetTitle>
              <SheetDescription>{drawing.description}</SheetDescription>
            </SheetHeader>

            <div className="rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/[0.08] via-card to-card p-3">
              <div className="flex items-start justify-between gap-2">
                <RecordIdentityCell
                  number={drawing.drawing_number}
                  date={drawing.drawing_date}
                  timestamp={drawing.created_at}
                  isRtl={ar}
                />
                <DrawingStatus status={drawing.status} ar={ar} />
              </div>
              <div className="mt-2 font-mono text-2xl font-black tabular-nums">
                {toSystemDigits(money(drawing.amount))}
              </div>
            </div>

            <div className="divide-y divide-border/50 rounded-2xl border border-border/70 px-3">
              <DetailRow label={ar ? "سُحب من" : "Paid from"} value={drawing.vessel_name} />
              <DetailRow
                label={ar ? "حساب المسحوبات" : "Drawings account"}
                value={drawing.owner_account_code}
                mono
              />
              <DetailRow label={ar ? "الساحب" : "Drawn by"} value={drawing.owner_name} />
              <DetailRow label={ar ? "المستفيد" : "Paid to"} value={drawing.beneficiary_name} />
              <DetailRow label={ar ? "المرجع" : "Reference"} value={drawing.reference_no} mono />
              <DetailRow
                label={ar ? "قيد اليومية" : "Journal entry"}
                value={drawing.journal_entry_number}
                mono
              />
              {drawing.status === "REVERSED" ? (
                <>
                  <DetailRow
                    label={ar ? "القيد العكسي" : "Reversal entry"}
                    value={drawing.reversal_entry_number}
                    mono
                  />
                  <DetailRow
                    label={ar ? "سبب الإلغاء" : "Reason"}
                    value={drawing.reversal_reason}
                  />
                </>
              ) : null}
            </div>

            {drawing.notes ? (
              <p className="rounded-2xl border border-border/70 bg-surface/50 p-3 text-xs leading-relaxed text-muted-foreground">
                {drawing.notes}
              </p>
            ) : null}

            <div className="overflow-hidden rounded-2xl border border-border/70 text-xs">
              <div className="flex justify-between bg-surface/60 px-3 py-2">
                <span>
                  <b>{ar ? "من حـ/" : "Dr"}</b>{" "}
                  <span className="font-mono">{drawing.owner_account_code}</span>{" "}
                  {drawing.owner_name ?? (ar ? "مسحوبات" : "Drawings")}
                </span>
                <span className="font-mono font-bold">{money(drawing.amount)}</span>
              </div>
              <div className="flex justify-between border-t border-border/60 px-3 py-2 ps-6">
                <span>
                  <b>{ar ? "إلى حـ/" : "Cr"}</b>{" "}
                  <span className="font-mono">{drawing.settlement_account_code}</span>{" "}
                  {drawing.vessel_name}
                </span>
                <span className="font-mono font-bold">{money(drawing.amount)}</span>
              </div>
            </div>

            {drawing.status === "POSTED" ? (
              confirming ? (
                <div className="space-y-2 rounded-2xl border border-destructive/30 bg-destructive/[0.04] p-3">
                  <p className="text-xs font-semibold text-destructive">
                    {ar
                      ? "سيُنشأ قيد عكسي يعيد المبلغ إلى الصندوق أو البنك ويُلغى السحب."
                      : "A reversing entry returns the amount and cancels the drawing."}
                  </p>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={ar ? "سبب الإلغاء…" : "Reason…"}
                    className={cn(POS_FIELD_CLASS, "w-full")}
                    autoFocus
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="destructive"
                      onClick={() => void doReverse()}
                      disabled={reverse.isPending}
                      className="gap-1.5"
                    >
                      {reverse.isPending ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Undo2 className="size-4" />
                      )}
                      {ar ? "تأكيد الإلغاء" : "Confirm"}
                    </Button>
                    <Button variant="outline" onClick={() => setConfirming(false)}>
                      {ar ? "تراجع" : "Back"}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => setConfirming(true)}
                  className="w-full gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/10"
                >
                  <RotateCcw className="size-4" />
                  {ar ? "إلغاء السحب بقيد عكسي" : "Reverse drawing"}
                </Button>
              )
            ) : (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Ban className="size-3.5" />
                {ar ? "هذا السحب ملغى ولا يؤثر على الأرصدة." : "This drawing is reversed."}
              </p>
            )}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
