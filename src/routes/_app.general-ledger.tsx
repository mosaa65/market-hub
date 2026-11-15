import { ModuleGuard } from "@/lib/modules";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Printer,
  Calendar,
  BookOpen,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Search,
  Filter,
  ArrowUpDown,
  RefreshCw,
  ArrowDownLeft,
  X,
} from "lucide-react";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";

/**
 * T-17: دفتر الأستاذ العام.
 *
 * المصدر الوحيد: journal_lines المرحّلة (قيود POSTED/REVERSED) مع انضمام accounts،
 * لحركة حساب واحد داخل فترة. لا نصوص حسابية حُرّة ولا معادلات متصفح.
 *
 * وبجانبه كشفا مطابقة/ترحيل حقيقيان:
 *  - customer_balance_reconciliation: الفرق بين رصيد الدفتر ورصيد العمود المخزَّن.
 *  - invoice_ledger_status: الفواتير التي لم تُرحَّل إلى الدليل بعد.
 * الفروق تُبرَز صراحةً — لا تُدفن.
 */

export const Route = createFileRoute("/_app/general-ledger")({
  head: () => ({ meta: [{ title: "دفتر الأستاذ العام — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <GeneralLedgerPage />
    </ModuleGuard>
  ),
});

interface LedgerRow {
  id: string;
  entry_number: string;
  entry_date: string;
  occurred_at: string;
  source_type: string | null;
  memo: string | null;
  account_code: string;
  account_name: string;
  debit: number;
  credit: number;
  running: number;
}

interface ReconcileRow {
  customer_id: string;
  name: string;
  ledger_balance: number;
  legacy_balance: number;
  difference: number;
}

interface InvoiceStatusRow {
  invoice_id: string;
  invoice_number: string;
  invoice_status: string;
  total: number;
  ledger_state: string;
}

function sourceLabelForFilter(source: string | null, lang: string) {
  const labels: Record<string, [string, string]> = {
    sales_invoice: ["فاتورة مبيعات", "Sales Invoice"],
    purchase_invoice: ["فاتورة مشتريات", "Purchase Invoice"],
    expense: ["مصروف", "Expense"],
    expense_payment: ["سداد مصروف", "Expense Payment"],
    sales_return: ["مرتجع مبيعات", "Sales Return"],
    purchase_return: ["مرتجع مشتريات", "Purchase Return"],
    stock_adjustment: ["تسوية مخزون", "Stock Adjustment"],
    customer_payment: ["تحصيل عميل", "Customer Receipt"],
    customer_advance_payment: ["دفعة مقدمة", "Customer Advance"],
    opening_balance: ["رصيد افتتاحي", "Opening Balance"],
    journal_reversal: ["عكس قيد", "Journal Reversal"],
  };
  return (
    labels[source ?? ""]?.[lang === "ar" ? 0 : 1] ?? (lang === "ar" ? "قيد يدوي" : "Manual Entry")
  );
}

function formatLedgerDateTime(dateValue: string, timestamp: string) {
  const date = new Date(`${dateValue}T12:00:00`);
  const postedAt = new Date(timestamp);
  return {
    date: Number.isNaN(date.getTime())
      ? dateValue
      : new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Aden",
          day: "2-digit",
          month: "short",
          year: "numeric",
        }).format(date),
    time: Number.isNaN(postedAt.getTime())
      ? "—"
      : new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Aden",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }).format(postedAt),
  };
}

function GeneralLedgerPage() {
  const { t, lang } = useI18n();
  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
    .toISOString()
    .slice(0, 10);

  const [fromDate, setFromDate] = useState(firstOfMonth);
  const [toDate, setToDate] = useState(today);
  const [accountCode, setAccountCode] = useState<string>("");
  const [accounts, setAccounts] = useState<Array<{ code: string; name_ar: string }>>([]);
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [recon, setRecon] = useState<ReconcileRow[]>([]);
  const [notPosted, setNotPosted] = useState<InvoiceStatusRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [sortOrder, setSortOrder] = useState<"date_desc" | "date_asc">("date_asc");

  useEffect(() => {
    void loadAccounts();
  }, []);

  useEffect(() => {
    void loadLedger();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadLedger يعتمد على الفترة/الحساب فقط
  }, [fromDate, toDate, accountCode]);

  async function loadAccounts() {
    const { data } = await supabase
      .from("accounts" as never)
      .select("code,name_ar")
      .eq("is_active", true)
      .order("code");
    setAccounts((data ?? []) as unknown as Array<{ code: string; name_ar: string }>);
  }

  async function loadLedger() {
    setLoading(true);
    setError(null);

    /* سطور القيود المرحّلة داخل الفترة، مع حسابها وبيانات القيد. */
    const q = supabase
      .from("journal_lines" as never)
      .select(
        "id,debit,credit,entry_id,account_id,accounts(code,name_ar),journal_entries!inner(entry_number,entry_date,created_at,status,source_type,memo)",
      )
      .neq("journal_entries.status", "DRAFT")
      .gte("journal_entries.entry_date", fromDate)
      .lte("journal_entries.entry_date", toDate);

    // الترشيح بالحساب يجري بعد الجلب لأن الانضمام يجلب كود الحساب لا رقمه.
    const { data, error: qErr } = await q;

    if (qErr) {
      setError(qErr.message);
      setRows([]);
      setLoading(false);
      return;
    }

    const mapped = (data ?? []) as unknown as Array<{
      id: string;
      debit: number | null;
      credit: number | null;
      accounts: { code: string; name_ar: string };
      journal_entries: {
        entry_number: string;
        entry_date: string;
        created_at: string;
        source_type: string | null;
        memo: string | null;
      };
    }>;

    const filtered = accountCode ? mapped.filter((l) => l.accounts?.code === accountCode) : mapped;

    filtered.sort((a, b) => {
      const da = new Date(a.journal_entries.entry_date).getTime();
      const db = new Date(b.journal_entries.entry_date).getTime();
      if (da !== db) return da - db;
      return a.journal_entries.entry_number.localeCompare(b.journal_entries.entry_number);
    });

    let running = 0;
    const out: LedgerRow[] = filtered.map((l) => {
      const debit = Number(l.debit ?? 0);
      const credit = Number(l.credit ?? 0);
      running += debit - credit;
      return {
        id: l.id,
        entry_number: l.journal_entries.entry_number,
        entry_date: l.journal_entries.entry_date,
        occurred_at: l.journal_entries.created_at,
        source_type: l.journal_entries.source_type,
        memo: l.journal_entries.memo,
        account_code: l.accounts?.code ?? "—",
        account_name: l.accounts?.name_ar ?? "—",
        debit,
        credit,
        running: Math.round(running * 100) / 100,
      };
    });

    setRows(out);
    setLoading(false);
  }

  useEffect(() => {
    void loadReconciliation();
  }, []);

  async function loadReconciliation() {
    const [reconRes, invoiceRes] = await Promise.all([
      supabase
        .from("customer_balance_reconciliation" as never)
        .select("customer_id,name,ledger_balance,legacy_balance,difference"),
      supabase
        .from("invoice_ledger_status" as never)
        .select("invoice_id,invoice_number,invoice_status,total,ledger_state")
        .eq("ledger_state", "NOT_POSTED"),
    ]);
    setRecon((reconRes.data ?? []) as unknown as ReconcileRow[]);
    setNotPosted((invoiceRes.data ?? []) as unknown as InvoiceStatusRow[]);
  }

  const visibleRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const filtered = rows.filter((row) => {
      const source = sourceLabelForFilter(row.source_type, lang);
      const matchesSource = sourceFilter === "ALL" || row.source_type === sourceFilter;
      const text = [row.entry_number, row.account_code, row.account_name, row.memo, source]
        .join(" ")
        .toLocaleLowerCase();
      return matchesSource && (!query || text.includes(query));
    });
    return filtered.sort((a, b) => {
      if (sortOrder === "date_desc")
        return (
          b.entry_date.localeCompare(a.entry_date) || b.entry_number.localeCompare(a.entry_number)
        );
      return (
        a.entry_date.localeCompare(b.entry_date) || a.entry_number.localeCompare(b.entry_number)
      );
    });
  }, [rows, search, sourceFilter, sortOrder, lang]);

  const totals = useMemo(() => {
    const debit = visibleRows.reduce((a, r) => a + r.debit, 0);
    const credit = visibleRows.reduce((a, r) => a + r.credit, 0);
    return { debit, credit, balance: Math.round((debit - credit) * 100) / 100 };
  }, [visibleRows]);

  const ledgerSources = useMemo(
    () => [
      ...new Set(
        rows.map((row) => row.source_type).filter((value): value is string => Boolean(value)),
      ),
    ],
    [rows],
  );

  const sourceLabel = (s: string | null) => {
    switch (s) {
      case "sales_invoice":
        return lang === "ar" ? "فاتورة مبيعات" : "Sales Invoice";
      case "purchase_invoice":
        return lang === "ar" ? "فاتورة مشتريات" : "Purchase Invoice";
      case "expense":
        return lang === "ar" ? "مصروف" : "Expense";
      case "expense_payment":
        return lang === "ar" ? "سداد مصروف" : "Expense Payment";
      case "sales_return":
        return lang === "ar" ? "مرتجع مبيعات" : "Sales Return";
      case "purchase_return":
        return lang === "ar" ? "مرتجع مشتريات" : "Purchase Return";
      case "stock_adjustment":
        return lang === "ar" ? "تسوية مخزون" : "Stock Adjustment";
      case "customer_payment":
      case "customer_advance_payment":
        return lang === "ar" ? "تحصيل/دفعة من عميل" : "Customer Receipt";
      case "opening_balance":
        return lang === "ar" ? "رصيد افتتاحي" : "Opening Balance";
      case "journal_reversal":
        return lang === "ar" ? "عكس قيد" : "Entry Reversal";
      default:
        return lang === "ar" ? "قيد يدوي" : "Manual Entry";
    }
  };

  function handlePrintPDF() {
    printReport({
      title: lang === "ar" ? "دفتر الأستاذ العام" : "General Ledger",
      subtitle:
        lang === "ar"
          ? `حركة الحساب من ${fromDate} إلى ${toDate}`
          : `Account movement from ${fromDate} to ${toDate}`,
      date: toDate,
      currency: getCompanyCurrencySymbol(),
      summaryCards: [
        {
          label: lang === "ar" ? "إجمالي المدين" : "Total Debit",
          value: money(totals.debit),
        },
        {
          label: lang === "ar" ? "إجمالي الدائن" : "Total Credit",
          value: money(totals.credit),
        },
        {
          label: lang === "ar" ? "الرصيد" : "Balance",
          value: money(totals.balance),
          color: "#b8935a",
        },
      ],
      columns: [
        { key: "entry_number", header: lang === "ar" ? "رقم القيد" : "Entry #" },
        { key: "entry_date", header: lang === "ar" ? "التاريخ" : "Date" },
        { key: "account_name", header: lang === "ar" ? "الحساب" : "Account" },
        { key: "source_type", header: lang === "ar" ? "المصدر" : "Source" },
        { key: "debit", header: lang === "ar" ? "مدين" : "Debit", format: "money", align: "right" },
        {
          key: "credit",
          header: lang === "ar" ? "دائن" : "Credit",
          format: "money",
          align: "right",
        },
        {
          key: "running",
          header: lang === "ar" ? "الرصيد الجاري" : "Running",
          format: "money",
          align: "right",
        },
      ],
      rows: visibleRows as any,
      rtl: lang === "ar",
    });
  }

  function handleExportExcel() {
    exportToCSV({
      filename: `دفتر_الأستاذ_العام_${fromDate}_${toDate}`,
      title: `دفتر الأستاذ العام - ${fromDate} إلى ${toDate}`,
      currency: getCompanyCurrencySymbol(),
      columns: [
        { key: "entry_number", header: "رقم القيد" },
        { key: "entry_date", header: "التاريخ" },
        { key: "account_code", header: "كود الحساب" },
        { key: "account_name", header: "اسم الحساب" },
        { key: "memo", header: "البيان" },
        { key: "debit", header: "مدين", format: "money" },
        { key: "credit", header: "دائن", format: "money" },
        { key: "running", header: "الرصيد الجاري", format: "money" },
      ],
      rows: visibleRows as any,
      rtl: lang === "ar",
    });
  }

  return (
    <>
      <PageHeader
        title={lang === "ar" ? "دفتر الأستاذ العام" : "General Ledger"}
        subtitle={
          lang === "ar"
            ? "حركة حساب واحد من القيود المرحّلة، مع كشوف مطابقة الدفتر وحالة ترحيل الفواتير"
            : "Per-account movement from posted entries, with ledger reconciliation and invoice posting status"
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              onClick={handleExportExcel}
              variant="outline"
              className="gap-2 text-emerald-500 border-emerald-500/30 hover:bg-emerald-500/10"
            >
              <FileSpreadsheet className="h-4 w-4" />
              {lang === "ar" ? "تصدير Excel" : "Export Excel"}
            </Button>
            <Button onClick={handlePrintPDF} className="gap-2 bg-primary">
              <Printer className="h-4 w-4" />
              {lang === "ar" ? "طباعة PDF فاخر" : "Print PDF"}
            </Button>
          </div>
        }
      />

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <VortexMetricCard
            title={lang === "ar" ? "إجمالي المدين" : "Total Debit"}
            value={totals.debit}
            currency={getCompanyCurrencySymbol()}
            type="currency"
            tone="danger"
            icon={<ArrowDownLeft />}
            subtitle={lang === "ar" ? "حسب النتائج الحالية" : "Current result set"}
          />
          <VortexMetricCard
            title={lang === "ar" ? "إجمالي الدائن" : "Total Credit"}
            value={totals.credit}
            currency={getCompanyCurrencySymbol()}
            type="currency"
            tone="success"
            icon={<BookOpen />}
            subtitle={lang === "ar" ? "حسب النتائج الحالية" : "Current result set"}
          />
          <VortexMetricCard
            title={lang === "ar" ? "الرصيد الصافي" : "Net Movement"}
            value={totals.balance}
            currency={getCompanyCurrencySymbol()}
            type="currency"
            tone="info"
            highlight
            icon={<Calendar />}
            subtitle={`${fromDate} → ${toDate}`}
          />
          <VortexMetricCard
            title={lang === "ar" ? "عدد الحركات" : "Ledger Lines"}
            value={visibleRows.length}
            type="count"
            tone="default"
            icon={<CheckCircle2 />}
            subtitle={lang === "ar" ? "ضمن الحساب والفترة" : "For selected account and period"}
          />
        </div>
        {/* Controls */}
        <div className="panel-elevated p-4 flex flex-wrap items-end gap-4">
          <div className="flex items-center gap-3">
            <Calendar className="h-5 w-5 text-primary" />
            <span className="text-sm font-semibold">{lang === "ar" ? "من:" : "From:"}</span>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-44"
            />
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold">{lang === "ar" ? "إلى:" : "To:"}</span>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-44"
            />
          </div>
          <div className="flex items-center gap-3 min-w-64">
            <span className="text-sm font-semibold whitespace-nowrap">
              {lang === "ar" ? "الحساب:" : "Account:"}
            </span>
            <Select value={accountCode} onValueChange={setAccountCode}>
              <SelectTrigger className="w-72">
                <SelectValue placeholder={lang === "ar" ? "كل الحسابات" : "All accounts"} />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.code} value={a.code}>
                    {a.code} — {a.name_ar}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={() => void loadLedger()}
            disabled={loading}
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            {lang === "ar" ? "تحديث" : "Refresh"}
          </Button>
        </div>

        {/* Reconciliation panels */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="panel-elevated p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-border pb-2">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                {recon.length > 0 ? (
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                )}
                {lang === "ar"
                  ? "مطابقة أرصدة العملاء (الدفتر مقابل العمود المخزَّن)"
                  : "Customer balance reconciliation (ledger vs stored)"}
              </h3>
              <Badge variant={recon.length > 0 ? "destructive" : "secondary"}>{recon.length}</Badge>
            </div>
            {recon.length === 0 ? (
              <p className="text-xs text-emerald-400">
                {lang === "ar"
                  ? "لا فروق — رصيد الدفتر يطابق الرصيد المخزَّن لكل عميل."
                  : "No differences — ledger matches the stored balance for every customer."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{lang === "ar" ? "العميل" : "Customer"}</TableHead>
                      <TableHead className="text-end">
                        {lang === "ar" ? "رصيد الدفتر" : "Ledger"}
                      </TableHead>
                      <TableHead className="text-end">
                        {lang === "ar" ? "الرصيد المخزَّن" : "Stored"}
                      </TableHead>
                      <TableHead className="text-end">
                        {lang === "ar" ? "الفرق" : "Difference"}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recon.map((r) => (
                      <TableRow key={r.customer_id}>
                        <TableCell className="text-xs">{r.name}</TableCell>
                        <TableCell className="text-end font-mono text-xs">
                          {money(r.ledger_balance)}
                        </TableCell>
                        <TableCell className="text-end font-mono text-xs">
                          {money(r.legacy_balance)}
                        </TableCell>
                        <TableCell className="text-end font-mono text-xs text-rose-400 font-semibold">
                          {money(r.difference)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>

          <div className="panel-elevated p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-border pb-2">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                {notPosted.length > 0 ? (
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                )}
                {lang === "ar"
                  ? "فواتير نهائية لم تُرحَّل إلى الدليل بعد"
                  : "Final invoices not yet posted to the ledger"}
              </h3>
              <Badge variant={notPosted.length > 0 ? "destructive" : "secondary"}>
                {notPosted.length}
              </Badge>
            </div>
            {notPosted.length === 0 ? (
              <p className="text-xs text-emerald-400">
                {lang === "ar"
                  ? "كل الفواتير النهائية لها قيد أستاذ."
                  : "Every final invoice has a ledger entry."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{lang === "ar" ? "رقم الفاتورة" : "Invoice #"}</TableHead>
                      <TableHead>{lang === "ar" ? "الحالة" : "Status"}</TableHead>
                      <TableHead className="text-end">
                        {lang === "ar" ? "الإجمالي" : "Total"}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {notPosted.map((r) => (
                      <TableRow key={r.invoice_id}>
                        <TableCell className="font-mono text-xs">{r.invoice_number}</TableCell>
                        <TableCell className="text-xs">{r.invoice_status}</TableCell>
                        <TableCell className="text-end font-mono text-xs">
                          {money(r.total)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </div>

        {/* Ledger table */}
        <div className="panel-elevated p-4">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="font-semibold text-sm flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-primary" />
              {lang === "ar" ? "حركة الحساب (دفتر الأستاذ)" : "Account movement (General Ledger)"}
            </h3>
            <span className="text-xs text-muted-foreground font-mono">
              {fromDate} → {toDate}
            </span>
          </div>

          <div className="flex flex-col gap-2 border-b border-border/60 p-3 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  lang === "ar"
                    ? "ابحث برقم القيد أو الحساب أو البيان"
                    : "Search entry, account or memo"
                }
                className="h-9 rounded-xl ps-9"
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  aria-label={lang === "ar" ? "مسح" : "Clear"}
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <label className="relative flex items-center">
              <Filter className="pointer-events-none absolute start-3 size-4 text-muted-foreground" />
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                aria-label={lang === "ar" ? "تصفية المصدر" : "Filter source"}
                className="h-9 w-full appearance-none rounded-xl border border-border/70 bg-background ps-9 pe-3 text-sm sm:w-48"
              >
                <option value="ALL">{lang === "ar" ? "كل المصادر" : "All sources"}</option>
                {ledgerSources.map((source) => (
                  <option key={source} value={source}>
                    {sourceLabel(source)}
                  </option>
                ))}
              </select>
            </label>
            <label className="relative flex items-center">
              <ArrowUpDown className="pointer-events-none absolute start-3 size-4 text-muted-foreground" />
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as typeof sortOrder)}
                aria-label={lang === "ar" ? "ترتيب النتائج" : "Sort results"}
                className="h-9 w-full appearance-none rounded-xl border border-border/70 bg-background ps-9 pe-3 text-sm sm:w-48"
              >
                <option value="date_asc">
                  {lang === "ar" ? "التاريخ: الأقدم" : "Date: oldest"}
                </option>
                <option value="date_desc">
                  {lang === "ar" ? "التاريخ: الأحدث" : "Date: newest"}
                </option>
              </select>
            </label>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12">#</TableHead>
                  <TableHead>{lang === "ar" ? "التاريخ" : "Date"}</TableHead>
                  <TableHead>{lang === "ar" ? "رقم القيد" : "Entry #"}</TableHead>
                  <TableHead>{lang === "ar" ? "الحساب" : "Account"}</TableHead>
                  <TableHead>{lang === "ar" ? "المصدر" : "Source"}</TableHead>
                  <TableHead className="text-end text-rose-500 font-semibold">
                    {lang === "ar" ? "مدين" : "Debit"}
                  </TableHead>
                  <TableHead className="text-end text-emerald-500 font-semibold">
                    {lang === "ar" ? "دائن" : "Credit"}
                  </TableHead>
                  <TableHead className="text-end font-semibold">
                    {lang === "ar" ? "الرصيد الجاري" : "Running"}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      {t("common.loading")}
                    </TableCell>
                  </TableRow>
                ) : visibleRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-12 text-center text-muted-foreground">
                      {lang === "ar"
                        ? "لا توجد حركات مرحّلة في هذه الفترة"
                        : "No posted movements in this period"}
                    </TableCell>
                  </TableRow>
                ) : (
                  visibleRows.map((r, idx) => (
                    <TableRow key={r.id} className="hover:bg-surface-2/60">
                      <TableCell className="font-mono text-xs">{idx + 1}</TableCell>
                      <TableCell className="text-xs">
                        <div className="font-medium">
                          {formatLedgerDateTime(r.entry_date, r.occurred_at).date}
                        </div>
                        <div className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                          <Calendar className="size-3" />
                          {formatLedgerDateTime(r.entry_date, r.occurred_at).time}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs font-semibold text-primary">
                        {r.entry_number}
                      </TableCell>
                      <TableCell className="text-xs">
                        {r.account_name} ({r.account_code})
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {sourceLabel(r.source_type)}
                      </TableCell>
                      <TableCell className="text-end font-mono text-xs text-rose-400">
                        {r.debit > 0 ? money(r.debit) : "—"}
                      </TableCell>
                      <TableCell className="text-end font-mono text-xs text-emerald-400">
                        {r.credit > 0 ? money(r.credit) : "—"}
                      </TableCell>
                      <TableCell className="text-end font-mono text-xs font-bold">
                        {money(r.running)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {visibleRows.length > 0 && (
            <div className="mt-4 flex flex-wrap justify-end gap-4 sm:gap-8 text-sm font-bold border-t border-border pt-3">
              <span>
                {lang === "ar" ? "إجمالي المدين:" : "Total Debit:"}{" "}
                <span className="font-mono text-rose-400">{money(totals.debit)}</span>
              </span>
              <span>
                {lang === "ar" ? "إجمالي الدائن:" : "Total Credit:"}{" "}
                <span className="font-mono text-emerald-400">{money(totals.credit)}</span>
              </span>
              <span>
                {lang === "ar" ? "الرصيد:" : "Balance:"}{" "}
                <span className="font-mono text-primary">{money(totals.balance)}</span>
              </span>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
