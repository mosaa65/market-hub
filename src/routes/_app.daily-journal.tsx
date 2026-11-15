import { ModuleGuard } from "@/lib/modules";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { printReport } from "@/lib/pdf";
import { exportToCSV } from "@/lib/excel-export";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpDown,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileSpreadsheet,
  Filter,
  Printer,
  RefreshCw,
  Search,
  X,
} from "lucide-react";

export const Route = createFileRoute("/_app/daily-journal")({
  head: () => ({ meta: [{ title: "دفتر اليومية — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <DailyJournalPage />
    </ModuleGuard>
  ),
});

interface JournalLine {
  debit: number | null;
  credit: number | null;
  memo: string | null;
  accounts: { code: string; name_ar: string };
}
interface JournalEntry {
  id: string;
  entry_number: string;
  entry_date: string;
  created_at: string;
  memo: string;
  source_type: string | null;
  journal_lines: JournalLine[];
}
interface JournalRow {
  id: string;
  entry: JournalEntry;
  amount: number;
  debitLines: JournalLine[];
  creditLines: JournalLine[];
}

function summarizeAccounts(lines: JournalLine[], ar: boolean) {
  if (!lines.length) return "—";
  return lines
    .map((line) => `${line.accounts?.name_ar ?? "—"} (${line.accounts?.code ?? "—"})`)
    .join(ar ? "، " : ", ");
}

function formatDateTime(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return { date: "—", time: "—" };
  const dateText = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Aden",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
  const timeText = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Aden",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return { date: dateText, time: timeText };
}

function DailyJournalPage() {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const currency = getCompanyCurrencySymbol();
  const today = new Date().toISOString().slice(0, 10);
  const [selectedDate, setSelectedDate] = useState(today);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [sort, setSort] = useState<"newest" | "oldest" | "highest" | "lowest">("newest");
  const [selectedEntry, setSelectedEntry] = useState<JournalEntry | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const sourceLabel = useCallback(
    (source: string | null) => {
      const labels: Record<string, [string, string]> = {
        sales_invoice: ["فاتورة مبيعات", "Sales invoice"],
        purchase_invoice: ["فاتورة مشتريات", "Purchase invoice"],
        expense: ["مصروف", "Expense"],
        expense_payment: ["سداد مصروف", "Expense payment"],
        sales_return: ["مرتجع مبيعات", "Sales return"],
        purchase_return: ["مرتجع مشتريات", "Purchase return"],
        stock_adjustment: ["تسوية مخزون", "Stock adjustment"],
        customer_payment: ["تحصيل عميل", "Customer receipt"],
        customer_advance_payment: ["دفعة مقدمة من عميل", "Customer advance"],
        supplier_payment: ["سداد مورد", "Supplier payment"],
        opening_balance: ["رصيد افتتاحي", "Opening balance"],
        journal_reversal: ["عكس قيد", "Journal reversal"],
      };
      return labels[source ?? ""]?.[ar ? 0 : 1] ?? (ar ? "قيد يدوي" : "Manual entry");
    },
    [ar],
  );

  const loadJournal = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: queryError } = await supabase
      .from("journal_entries" as never)
      .select(
        "id,entry_number,entry_date,created_at,memo,source_type,journal_lines(debit,credit,memo,accounts(code,name_ar))",
      )
      .eq("entry_date", selectedDate)
      .neq("status", "REVERSED")
      .order("created_at");
    if (queryError) {
      setError(queryError.message);
      setEntries([]);
      setLoading(false);
      return;
    }
    setEntries((data ?? []) as unknown as JournalEntry[]);
    setLoading(false);
  }, [selectedDate]);
  useEffect(() => {
    void loadJournal();
  }, [loadJournal]);

  const rows = useMemo<JournalRow[]>(
    () =>
      entries.map((entry) => {
        const lines = entry.journal_lines ?? [];
        const debitLines = lines.filter((line) => Number(line.debit ?? 0) > 0);
        const creditLines = lines.filter((line) => Number(line.credit ?? 0) > 0);
        return {
          id: entry.id,
          entry,
          debitLines,
          creditLines,
          amount: debitLines.reduce((sum, line) => sum + Number(line.debit ?? 0), 0),
        };
      }),
    [entries],
  );

  const sourceTypes = useMemo(
    () => [
      ...new Set(
        rows.map((row) => row.entry.source_type).filter((value): value is string => Boolean(value)),
      ),
    ],
    [rows],
  );
  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const result = rows.filter(({ entry, debitLines, creditLines }) => {
      const matchesSource = sourceFilter === "ALL" || entry.source_type === sourceFilter;
      const haystack = [
        entry.entry_number,
        entry.memo,
        sourceLabel(entry.source_type),
        ...debitLines.flatMap((line) => [line.accounts?.name_ar, line.accounts?.code]),
        ...creditLines.flatMap((line) => [line.accounts?.name_ar, line.accounts?.code]),
      ]
        .join(" ")
        .toLocaleLowerCase();
      return matchesSource && (!query || haystack.includes(query));
    });
    return result.sort((a, b) =>
      sort === "newest"
        ? Date.parse(b.entry.created_at) - Date.parse(a.entry.created_at)
        : sort === "oldest"
          ? Date.parse(a.entry.created_at) - Date.parse(b.entry.created_at)
          : sort === "highest"
            ? b.amount - a.amount
            : a.amount - b.amount,
    );
  }, [rows, search, sourceFilter, sort, sourceLabel]);

  const visibleVoucherTotals = useMemo(() => {
    const visibleIds = new Set(filteredRows.map((row) => row.entry.id));
    const selected = entries.filter((entry) => visibleIds.has(entry.id));
    const debit = selected.reduce(
      (sum, entry) =>
        sum +
        (entry.journal_lines ?? []).reduce((value, line) => value + Number(line.debit ?? 0), 0),
      0,
    );
    const credit = selected.reduce(
      (sum, entry) =>
        sum +
        (entry.journal_lines ?? []).reduce((value, line) => value + Number(line.credit ?? 0), 0),
      0,
    );
    return { debit, credit, count: selected.length };
  }, [entries, filteredRows]);

  const stats = useMemo(() => {
    const debit = entries.reduce(
      (sum, entry) =>
        sum +
        (entry.journal_lines ?? []).reduce((value, line) => value + Number(line.debit ?? 0), 0),
      0,
    );
    const credit = entries.reduce(
      (sum, entry) =>
        sum +
        (entry.journal_lines ?? []).reduce((value, line) => value + Number(line.credit ?? 0), 0),
      0,
    );
    return {
      debit,
      credit,
      balanced: entries.every((entry) => {
        const entryDebit = (entry.journal_lines ?? []).reduce(
          (sum, line) => sum + Number(line.debit ?? 0),
          0,
        );
        const entryCredit = (entry.journal_lines ?? []).reduce(
          (sum, line) => sum + Number(line.credit ?? 0),
          0,
        );
        return Math.abs(entryDebit - entryCredit) < 0.01;
      }),
      count: entries.length,
      total: debit,
    };
  }, [entries]);

  const copyVoucher = async (voucher: string) => {
    try {
      await navigator.clipboard.writeText(voucher);
      setCopied(voucher);
      toast.success(ar ? "تم نسخ رقم القيد" : "Entry number copied");
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      toast.error(ar ? "تعذر نسخ رقم القيد" : "Could not copy entry number");
    }
  };

  const handlePrint = () =>
    printReport({
      title: ar ? "دفتر اليومية العامة" : "Daily General Journal",
      subtitle: `${ar ? "التاريخ" : "Date"}: ${selectedDate}`,
      date: selectedDate,
      currency,
      summaryCards: [
        { label: ar ? "عدد القيود" : "Entries", value: String(stats.count) },
        { label: ar ? "إجمالي المدين" : "Total debit", value: money(stats.debit) },
        { label: ar ? "إجمالي الدائن" : "Total credit", value: money(stats.credit) },
      ],
      columns: [
        { key: "entry_number", header: ar ? "رقم القيد" : "Entry #" },
        { key: "time", header: ar ? "التاريخ والوقت" : "Date & time" },
        { key: "source", header: ar ? "المصدر" : "Source" },
        { key: "debit", header: ar ? "الحساب المدين" : "Debit account" },
        { key: "credit", header: ar ? "الحساب الدائن" : "Credit account" },
        { key: "amount", header: ar ? "المبلغ" : "Amount", format: "money" },
        { key: "memo", header: ar ? "البيان" : "Memo" },
      ],
      rows: filteredRows.map(({ entry, debitLines, creditLines }) => ({
        entry_number: entry.entry_number,
        time: `${formatDateTime(entry.created_at).date} ${formatDateTime(entry.created_at).time}`,
        source: sourceLabel(entry.source_type),
        debit: summarizeAccounts(debitLines, ar),
        credit: summarizeAccounts(creditLines, ar),
        amount: debitLines.reduce((sum, line) => sum + Number(line.debit ?? 0), 0),
        memo: entry.memo ?? "",
      })) as any,
      rtl: ar,
    });

  const handleExport = () =>
    exportToCSV({
      filename: `daily_journal_${selectedDate}`,
      title: `${ar ? "دفتر اليومية" : "Daily journal"} - ${selectedDate}`,
      currency,
      columns: [
        { key: "entry_number", header: ar ? "رقم القيد" : "Entry #" },
        { key: "date_time", header: ar ? "التاريخ والوقت" : "Date & time" },
        { key: "source", header: ar ? "المصدر" : "Source" },
        { key: "debit", header: ar ? "الحساب المدين" : "Debit account" },
        { key: "credit", header: ar ? "الحساب الدائن" : "Credit account" },
        { key: "amount", header: ar ? "المبلغ" : "Amount", format: "money" },
        { key: "memo", header: ar ? "البيان" : "Memo" },
      ],
      rows: filteredRows.map(({ entry, debitLines, creditLines }) => ({
        entry_number: entry.entry_number,
        date_time: `${formatDateTime(entry.created_at).date} ${formatDateTime(entry.created_at).time}`,
        source: sourceLabel(entry.source_type),
        debit: summarizeAccounts(debitLines, ar),
        credit: summarizeAccounts(creditLines, ar),
        amount: debitLines.reduce((sum, line) => sum + Number(line.debit ?? 0), 0),
        memo: entry.memo ?? "",
      })) as any,
      rtl: ar,
    });

  return (
    <>
      <PageHeader
        title={ar ? "دفتر اليومية العامة" : "Daily General Journal"}
        subtitle={
          ar
            ? "سجل القيود المحاسبية المرحّلة ومراجعة توازنها"
            : "Posted journal entries with quick balance checks"
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadJournal()}
              disabled={loading}
              className="gap-2"
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">{ar ? "تحديث" : "Refresh"}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleExport}
              className="gap-2 text-emerald-600"
            >
              <FileSpreadsheet className="size-4" />
              <span>{ar ? "تصدير Excel" : "Export Excel"}</span>
            </Button>
            <Button size="sm" onClick={handlePrint} className="gap-2">
              <Printer className="size-4" />
              <span>{ar ? "طباعة PDF" : "Print PDF"}</span>
            </Button>
          </div>
        }
      />

      <div className="space-y-4">
        <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <VortexMetricCard
            title={ar ? "إجمالي المدين" : "Total debit"}
            value={stats.debit}
            type="currency"
            currency={currency}
            tone="danger"
            icon={<ArrowDownLeft />}
            subtitle={ar ? "مجموع أطراف المدين" : "Sum of debit lines"}
          />
          <VortexMetricCard
            title={ar ? "إجمالي الدائن" : "Total credit"}
            value={stats.credit}
            type="currency"
            currency={currency}
            tone="success"
            icon={<BookOpen />}
            subtitle={ar ? "مجموع أطراف الدائن" : "Sum of credit lines"}
          />
          <VortexMetricCard
            title={ar ? "عدد القيود" : "Journal entries"}
            value={stats.count}
            type="count"
            tone="info"
            icon={<Calendar />}
            subtitle={selectedDate}
          />
          <VortexMetricCard
            title={ar ? "مطابقة اليومية" : "Journal balance"}
            value={
              stats.balanced ? (ar ? "متوازن" : "Balanced") : ar ? "يحتاج مراجعة" : "Review needed"
            }
            type="text"
            tone={stats.balanced ? "success" : "danger"}
            icon={stats.balanced ? <CheckCircle2 /> : <AlertCircle />}
            subtitle={
              stats.balanced
                ? ar
                  ? "المدين يساوي الدائن"
                  : "Debits equal credits"
                : `${money(stats.debit - stats.credit)} ${ar ? "فرق" : "difference"}`
            }
          />
        </section>

        <section className="rounded-2xl border border-border/70 bg-card p-3 shadow-sm sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-background px-3 h-10">
                <Calendar className="size-4 text-primary" />
                <Input
                  aria-label={ar ? "تاريخ القيود" : "Journal date"}
                  type="date"
                  value={selectedDate}
                  onChange={(event) => setSelectedDate(event.target.value)}
                  className="h-8 w-40 border-0 p-0 font-mono shadow-none focus-visible:ring-0"
                />
              </div>
              <Button
                variant={selectedDate === today ? "secondary" : "outline"}
                size="sm"
                onClick={() => setSelectedDate(today)}
              >
                {ar ? "اليوم" : "Today"}
              </Button>
            </div>
            <div className="flex flex-1 flex-col gap-2 sm:flex-row lg:max-w-3xl">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={
                    ar
                      ? "ابحث برقم القيد أو البيان أو الحساب"
                      : "Search entry number, memo, account"
                  }
                  className="h-10 rounded-xl ps-9"
                />
                {search && (
                  <button
                    onClick={() => setSearch("")}
                    className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-label={ar ? "مسح البحث" : "Clear search"}
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <label className="relative flex items-center">
                <Filter className="pointer-events-none absolute start-3 size-4 text-muted-foreground" />
                <select
                  aria-label={ar ? "تصفية حسب المصدر" : "Filter by source"}
                  value={sourceFilter}
                  onChange={(event) => setSourceFilter(event.target.value)}
                  className="h-10 w-full appearance-none rounded-xl border border-border/70 bg-background ps-9 pe-3 text-sm sm:w-52"
                >
                  <option value="ALL">{ar ? "كل المصادر" : "All sources"}</option>
                  {sourceTypes.map((source) => (
                    <option key={source} value={source}>
                      {sourceLabel(source)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="relative flex items-center">
                <ArrowUpDown className="pointer-events-none absolute start-3 size-4 text-muted-foreground" />
                <select
                  aria-label={ar ? "ترتيب القيود" : "Sort entries"}
                  value={sort}
                  onChange={(event) => setSort(event.target.value as typeof sort)}
                  className="h-10 w-full appearance-none rounded-xl border border-border/70 bg-background ps-9 pe-3 text-sm sm:w-48"
                >
                  <option value="newest">{ar ? "الأحدث أولاً" : "Newest first"}</option>
                  <option value="oldest">{ar ? "الأقدم أولاً" : "Oldest first"}</option>
                  <option value="highest">{ar ? "المبلغ الأعلى" : "Highest amount"}</option>
                  <option value="lowest">{ar ? "المبلغ الأقل" : "Lowest amount"}</option>
                </select>
              </label>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/50 pt-3 text-xs">
            <span className="text-muted-foreground">{ar ? "المصدر:" : "Source:"}</span>
            <button
              onClick={() => setSourceFilter("ALL")}
              className={`rounded-full px-3 py-1.5 font-medium ${sourceFilter === "ALL" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}
            >
              {ar ? "الكل" : "All"} <span className="ms-1 opacity-75">{rows.length}</span>
            </button>
            {sourceTypes.map((source) => {
              const count = rows.filter((row) => row.entry.source_type === source).length;
              return (
                <button
                  key={source}
                  onClick={() => setSourceFilter(source)}
                  className={`rounded-full px-3 py-1.5 font-medium ${sourceFilter === source ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}
                >
                  {sourceLabel(source)} <span className="ms-1 opacity-75">{count}</span>
                </button>
              );
            })}
            <span className="ms-auto text-muted-foreground">
              {ar ? "النتائج" : "Results"}:{" "}
              <strong className="text-foreground">{filteredRows.length}</strong>
            </span>
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-4 py-3">
            <div className="flex items-center gap-2">
              <BookOpen className="size-4 text-primary" />
              <h2 className="text-sm font-bold">{ar ? "سجل القيود" : "Journal entries"}</h2>
            </div>
            <Badge variant="secondary" className="font-mono">
              {filteredRows.length} {ar ? "سطر" : "rows"}
            </Badge>
          </div>
          {error ? (
            <div
              role="alert"
              className="m-4 flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
            >
              <AlertCircle className="size-4 shrink-0" />
              <span>
                {ar ? "تعذر تحميل القيود:" : "Could not load entries:"} {error}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="ms-auto"
                onClick={() => void loadJournal()}
              >
                {ar ? "إعادة المحاولة" : "Retry"}
              </Button>
            </div>
          ) : null}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30 text-xs">
                  <TableHead className="w-12">#</TableHead>
                  <TableHead className="min-w-36">
                    {ar ? "التاريخ والوقت" : "Date & time"}
                  </TableHead>
                  <TableHead className="min-w-32">{ar ? "رقم القيد" : "Entry #"}</TableHead>
                  <TableHead className="min-w-36">{ar ? "المصدر" : "Source"}</TableHead>
                  <TableHead className="min-w-44 text-rose-600">
                    {ar ? "الحساب المدين" : "Debit account"}
                  </TableHead>
                  <TableHead className="min-w-44 text-emerald-600">
                    {ar ? "الحساب الدائن" : "Credit account"}
                  </TableHead>
                  <TableHead className="min-w-32 text-end">{ar ? "المبلغ" : "Amount"}</TableHead>
                  <TableHead className="min-w-40">{ar ? "البيان" : "Memo"}</TableHead>
                  <TableHead className="w-14 text-center">{ar ? "تفاصيل" : "Details"}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={9} className="py-14 text-center text-muted-foreground">
                      <RefreshCw className="mx-auto mb-2 size-5 animate-spin text-primary" />
                      {t("common.loading")}
                    </TableCell>
                  </TableRow>
                ) : filteredRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="py-14 text-center">
                      <BookOpen className="mx-auto mb-2 size-7 text-muted-foreground/50" />
                      <p className="font-semibold">
                        {ar ? "لا توجد قيود مطابقة" : "No matching entries"}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {ar
                          ? "جرّب تغيير التاريخ أو مسح البحث والتصفية."
                          : "Try another date or clear the search and filters."}
                      </p>
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredRows.map(({ id, entry, debitLines, creditLines, amount }, index) => {
                    const date = formatDateTime(entry.created_at);
                    return (
                      <TableRow key={id} className="group text-xs hover:bg-muted/30">
                        <TableCell className="font-mono text-muted-foreground">
                          {index + 1}
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">{date.date}</div>
                          <div className="mt-1 flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                            <Clock className="size-3" />
                            {date.time}
                          </div>
                        </TableCell>
                        <TableCell>
                          <button
                            onClick={() => void copyVoucher(entry.entry_number)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/20 px-2 py-1 font-mono font-bold text-primary hover:bg-primary/5"
                            title={ar ? "نسخ رقم القيد" : "Copy entry number"}
                          >
                            {entry.entry_number}
                            {copied === entry.entry_number ? (
                              <Check className="size-3 text-emerald-500" />
                            ) : (
                              <Copy className="size-3 opacity-60" />
                            )}
                          </button>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="whitespace-nowrap">
                            {sourceLabel(entry.source_type)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1">
                            {debitLines.map((line, lineIndex) => (
                              <div
                                key={`${line.accounts?.code ?? "debit"}-${lineIndex}`}
                                className="leading-tight"
                              >
                                <span className="font-semibold text-rose-600 dark:text-rose-400">
                                  {line.accounts?.name_ar ?? "—"}
                                </span>
                                <span className="ms-1 font-mono text-[10px] text-muted-foreground">
                                  {line.accounts?.code ?? "—"}
                                </span>
                              </div>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1">
                            {creditLines.map((line, lineIndex) => (
                              <div
                                key={`${line.accounts?.code ?? "credit"}-${lineIndex}`}
                                className="leading-tight"
                              >
                                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                  {line.accounts?.name_ar ?? "—"}
                                </span>
                                <span className="ms-1 font-mono text-[10px] text-muted-foreground">
                                  {line.accounts?.code ?? "—"}
                                </span>
                              </div>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="text-end font-mono font-bold">
                          {money(amount)}
                        </TableCell>
                        <TableCell
                          className="max-w-56 truncate text-muted-foreground"
                          title={entry.memo}
                        >
                          {entry.memo || (ar ? "بدون بيان" : "No memo")}
                        </TableCell>
                        <TableCell className="text-center">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 rounded-lg text-muted-foreground hover:bg-primary/10 hover:text-primary"
                            onClick={() => setSelectedEntry(entry)}
                            aria-label={ar ? "عرض تفاصيل القيد" : "View entry details"}
                          >
                            <Eye className="size-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
          {filteredRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-muted/20 px-4 py-3 text-xs">
              <div className="flex items-center gap-2 text-muted-foreground">
                {stats.balanced ? (
                  <CheckCircle2 className="size-4 text-emerald-500" />
                ) : (
                  <AlertCircle className="size-4 text-amber-500" />
                )}
                {ar
                  ? `إجمالي ${filteredRows.length} سطر قيد`
                  : `${filteredRows.length} journal lines`}
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <span className="text-rose-600">
                  {ar ? "المدين" : "Debit"}:{" "}
                  <strong className="font-mono">
                    {money(filteredRows.reduce((sum, row) => sum + row.amount, 0))}
                  </strong>
                </span>
                <span className="text-emerald-600">
                  {ar ? "الدائن" : "Credit"}:{" "}
                  <strong className="font-mono">
                    {money(filteredRows.reduce((sum, row) => sum + row.amount, 0))}
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  {ar ? "الفرق" : "Difference"}:{" "}
                  <strong className="font-mono text-foreground">
                    {money(stats.debit - stats.credit)}
                  </strong>
                </span>
              </div>
            </div>
          )}
        </section>
      </div>

      <Dialog
        open={Boolean(selectedEntry)}
        onOpenChange={(open) => !open && setSelectedEntry(null)}
      >
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpen className="size-5 text-primary" />
              {ar ? "تفاصيل القيد" : "Journal entry details"}
            </DialogTitle>
            <DialogDescription>
              {selectedEntry?.entry_number} ·{" "}
              {selectedEntry ? formatDateTime(selectedEntry.created_at).date : ""}
            </DialogDescription>
          </DialogHeader>
          {selectedEntry && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3 text-sm">
                <span className="text-muted-foreground">{ar ? "البيان:" : "Memo:"} </span>
                {selectedEntry.memo || (ar ? "بدون بيان" : "No memo")}
              </div>
              <div className="overflow-x-auto rounded-xl border border-border/70">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{ar ? "الحساب" : "Account"}</TableHead>
                      <TableHead>{ar ? "الكود" : "Code"}</TableHead>
                      <TableHead className="text-end text-rose-600">
                        {ar ? "مدين" : "Debit"}
                      </TableHead>
                      <TableHead className="text-end text-emerald-600">
                        {ar ? "دائن" : "Credit"}
                      </TableHead>
                      <TableHead>{ar ? "البيان" : "Line memo"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(selectedEntry.journal_lines ?? []).map((line, index) => (
                      <TableRow key={`${selectedEntry.id}-${index}`}>
                        <TableCell className="font-medium">
                          {line.accounts?.name_ar ?? "—"}
                        </TableCell>
                        <TableCell className="font-mono text-muted-foreground">
                          {line.accounts?.code ?? "—"}
                        </TableCell>
                        <TableCell className="text-end font-mono text-rose-600">
                          {Number(line.debit ?? 0) > 0 ? money(Number(line.debit)) : "—"}
                        </TableCell>
                        <TableCell className="text-end font-mono text-emerald-600">
                          {Number(line.credit ?? 0) > 0 ? money(Number(line.credit)) : "—"}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{line.memo || "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex flex-wrap justify-between gap-3 rounded-xl bg-primary/5 p-3 text-sm">
                <span>{ar ? "إجمالي المدين" : "Total debit"}</span>
                <strong className="font-mono">
                  {money(
                    (selectedEntry.journal_lines ?? []).reduce(
                      (sum, line) => sum + Number(line.debit ?? 0),
                      0,
                    ),
                  )}
                </strong>
                <span>{ar ? "إجمالي الدائن" : "Total credit"}</span>
                <strong className="font-mono">
                  {money(
                    (selectedEntry.journal_lines ?? []).reduce(
                      (sum, line) => sum + Number(line.credit ?? 0),
                      0,
                    ),
                  )}
                </strong>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
