import { ModuleGuard } from "@/lib/modules";
import { journalSourceLabel, journalSourceTone } from "@/lib/accounting/journal-source-labels";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { todayKey, toDateKey } from "@/lib/time/business-date";
import { formatFormalDate } from "@/lib/format-preferences";
import { printReport } from "@/lib/pdf";
import { exportToCSV } from "@/lib/excel-export";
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
  Printer,
  Calendar,
  BookOpen,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ArrowDownLeft,
} from "lucide-react";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AccountPicker, type AccountOption } from "@/components/ledger/account-picker";
import { resolveAccountFilterScope } from "@/lib/accounting/account-hierarchy";
import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
import { StatusBadge } from "@/components/ui/status-badge";
import { RecordsView, type RecordsViewMode } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { cn } from "@/lib/utils";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { lineForeignCurrency, type LineCurrencyInfo } from "@/lib/accounting/currency-columns";
import { formatSystemNumber } from "@/lib/format-preferences";
import { useToastSetter } from "@/hooks/use-toast-message";
import { fetchAllPagedRows } from "@/lib/accounting/financial-statements";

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
  validateSearch: (search: Record<string, unknown>): { accountCode?: string } => ({
    accountCode: typeof search.accountCode === "string" ? search.accountCode : undefined,
  }),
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
  /** E9: العملة الأصلية للسطر إن كانت غير الأساسية (null = بالعملة الأساسية). */
  foreign: LineCurrencyInfo | null;
  /** نص العملة للطباعة والتصدير. */
  currency_text: string;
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

type Tone = "success" | "info" | "warning" | "primary" | "danger" | "neutral";

function sourceTone(source: string | null): Tone {
  return journalSourceTone(source);
}

function sourceLabelForFilter(source: string | null, lang: string, memo?: string | null) {
  return journalSourceLabel(source, lang, memo);
}

function quietChipClass(active: boolean) {
  return cn(
    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
    active
      ? "border-primary/40 bg-primary/15 text-primary"
      : "border-border/70 bg-surface-2/60 text-muted-foreground hover:border-primary/30 hover:text-foreground",
  );
}

function GeneralLedgerPage() {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const currency = getCompanyCurrencySymbol();
  const { currencyCode: baseCurrencyCode } = useCompanyCurrency();
  const { accountCode: initialAccountCode } = Route.useSearch();

  const today = todayKey();
  const now = new Date();
  const firstOfMonth = toDateKey(new Date(now.getFullYear(), now.getMonth(), 1));

  const [fromDate, setFromDate] = useState(firstOfMonth);
  const [toDate, setToDate] = useState(today);
  const [accountCode, setAccountCode] = useState<string>(initialAccountCode ?? "");
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [recon, setRecon] = useState<ReconcileRow[]>([]);
  const [notPosted, setNotPosted] = useState<InvoiceStatusRow[]>([]);
  const [loading, setLoading] = useState(false);
  // كانت أخطاء التحميل تُخزَّن هنا دون أن تُعرض؛ الآن تظهر عبر محرك الإشعارات.
  const setError = useToastSetter("error");

  // Search & filter state
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("entry_asc");
  const [sort, setSort] = useState<DataTableSort | null>({ key: "entry", direction: "asc" });
  const [viewMode, setViewMode] = usePersistedViewMode("general_ledger", "table");

  const accountScope = useMemo(
    () => resolveAccountFilterScope(accounts, accountCode),
    [accounts, accountCode],
  );

  useEffect(() => {
    if (initialAccountCode !== undefined) {
      setAccountCode(initialAccountCode);
    }
  }, [initialAccountCode]);

  useEffect(() => {
    void loadAccounts();
  }, []);

  useEffect(() => {
    if (accountCode && !accountsLoaded) return;
    void loadLedger();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadLedger يعتمد على الفترة ونطاق الحساب المحسوب
  }, [fromDate, toDate, accountCode, accountsLoaded, accountScope, baseCurrencyCode]);

  useEffect(() => {
    void loadReconciliation();
  }, []);

  async function loadAccounts() {
    try {
      const { data, error: accErr } = await supabase
        .from("accounts" as never)
        .select("id,code,name_ar,account_type,parent_id,is_postable")
        .eq("is_active", true)
        .order("code");

      if (accErr) {
        console.error("Failed to load accounts in general ledger:", accErr);
        return;
      }

      const raw = (data ?? []) as any[];
      const parentIds = new Set(raw.map((a) => a.parent_id).filter(Boolean));
      setAccounts(
        raw.map((a) => ({
          id: a.id,
          code: a.code,
          name_ar: a.name_ar,
          parent_id: a.parent_id ?? null,
          is_postable: a.is_postable,
          is_group: a.is_postable === false || parentIds.has(a.id),
        })),
      );
    } catch (err) {
      console.error("Error loading accounts in general ledger:", err);
    } finally {
      setAccountsLoaded(true);
    }
  }

  async function loadLedger() {
    setLoading(true);
    setError(null);

    /* سطور القيود المرحّلة داخل الفترة + الرصيد الافتتاحي قبلها، تُقرأ على صفحات متتالية لتفادي حد 1000 صف (C1). */
    type RawGlLine = {
      id: string;
      debit: number | null;
      credit: number | null;
      currency_code: string | null;
      original_debit: number | null;
      original_credit: number | null;
      exchange_rate: number | null;
      accounts: { code: string; name_ar: string };
      journal_entries: {
        entry_number: string;
        entry_date: string;
        created_at: string;
        source_type: string | null;
        memo: string | null;
      };
    };

    let mapped: RawGlLine[] = [];
    let truncated = false;
    try {
      const res = await fetchAllPagedRows<RawGlLine>((from, to) => {
        let q = supabase
          .from("journal_lines" as never)
          .select(
            "id,debit,credit,currency_code,original_debit,original_credit,exchange_rate,entry_id,account_id,accounts(code,name_ar),journal_entries!inner(entry_number,entry_date,created_at,status,source_type,memo)",
          )
          .in("journal_entries.status", ["POSTED", "REVERSED"])
          .gte("journal_entries.entry_date", fromDate)
          .lte("journal_entries.entry_date", toDate);

        if (accountCode && accountScope.ids.length > 0) {
          q = q.in("account_id", accountScope.ids);
        }

        return q.order("id", { ascending: true }).range(from, to);
      });
      mapped = res.rows;
      truncated = res.truncated;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setRows([]);
      setLoading(false);
      return;
    }

    if (truncated) {
      setError(
        ar
          ? "تجاوزت حركات الفترة الحد الأقصى للعرض (250,000 سطر) — ضيّق نطاق التاريخ أو اختر حساباً."
          : "Ledger exceeded the maximum row limit (250,000 rows) — narrow the date range or pick an account.",
      );
    }

    // حساب الرصيد الافتتاحي (< fromDate) للحساب/المجموعة المحددة ليبدأ الرصيد الجاري منه.
    let openingRunning = 0;
    if (fromDate) {
      try {
        const opening = await fetchAllPagedRows<{
          debit: number | null;
          credit: number | null;
          accounts: { code: string } | null;
        }>((from, to) => {
          let oq = supabase
            .from("journal_lines" as never)
            .select("id,debit,credit,accounts(code),journal_entries!inner(entry_date,status)")
            .in("journal_entries.status", ["POSTED", "REVERSED"])
            .lt("journal_entries.entry_date", fromDate);

          if (accountCode && accountScope.ids.length > 0) {
            oq = oq.in("account_id", accountScope.ids);
          }

          return oq.order("id", { ascending: true }).range(from, to);
        });
        for (const l of opening.rows) {
          if (accountCode && (!l.accounts?.code || !accountScope.codes.has(l.accounts.code))) {
            continue;
          }
          openingRunning += Number(l.debit ?? 0) - Number(l.credit ?? 0);
        }
      } catch {
        openingRunning = 0;
      }
    }

    // عند الفلترة على حساب تجميعي (مثل النقدية وما في حكمها) نعرض حركاته وحركات كافة الحسابات التابعة له.
    const filtered = accountCode
      ? mapped.filter((l) => Boolean(l.accounts?.code && accountScope.codes.has(l.accounts.code)))
      : mapped;

    filtered.sort((a, b) => {
      const da = new Date(a.journal_entries.entry_date).getTime();
      const db = new Date(b.journal_entries.entry_date).getTime();
      if (da !== db) return da - db;
      return a.journal_entries.entry_number.localeCompare(b.journal_entries.entry_number);
    });

    let running = openingRunning;
    const out: LedgerRow[] = filtered.map((l) => {
      const debit = Number(l.debit ?? 0);
      const credit = Number(l.credit ?? 0);
      running += debit - credit;
      const foreign = lineForeignCurrency(l, baseCurrencyCode);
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
        foreign,
        currency_text: foreign
          ? `${foreign.currencyCode} ${formatSystemNumber(foreign.originalAmount)}${
              foreign.exchangeRate ? ` × ${formatSystemNumber(foreign.exchangeRate)}` : ""
            }`
          : baseCurrencyCode,
      };
    });

    setRows(out);
    setLoading(false);
  }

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

  const ledgerSources = useMemo(
    () => [
      ...new Set(
        rows.map((row) => row.source_type).filter((value): value is string => Boolean(value)),
      ),
    ],
    [rows],
  );

  const sourceLabel = useCallback(
    (s: string | null, memo?: string | null) => sourceLabelForFilter(s, lang, memo),
    [lang],
  );

  const filterDefinitions = useMemo<FilterDefinition[]>(() => {
    return [
      {
        key: "side",
        label: ar ? "نوع الحركة" : "Side",
        type: "select",
        options: [
          { value: "all", label: ar ? "كل الحركات" : "All movements" },
          { value: "debit", label: ar ? "مدين فقط" : "Debit only" },
          { value: "credit", label: ar ? "دائن فقط" : "Credit only" },
        ],
      },
      {
        key: "source",
        label: ar ? "مصدر القيد" : "Source",
        type: "select",
        options: [
          { value: "ALL", label: ar ? "كل المصادر" : "All sources" },
          ...ledgerSources.map((s) => ({ value: s, label: sourceLabel(s) })),
        ],
      },
    ];
  }, [ar, ledgerSources, sourceLabel]);

  const sortOptions = useMemo<SortOption[]>(
    () => [
      { value: "entry_asc", label: ar ? "التاريخ: الأقدم أولاً" : "Date: Oldest first" },
      { value: "entry_desc", label: ar ? "التاريخ: الأحدث أولاً" : "Date: Newest first" },
      { value: "debit_desc", label: ar ? "الأعلى مديناً" : "Highest debit" },
      { value: "credit_desc", label: ar ? "الأعلى دائناً" : "Highest credit" },
      { value: "running_desc", label: ar ? "الأعلى رصيداً جارياً" : "Highest running balance" },
    ],
    [ar],
  );

  const visibleRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const sideVal = filters.side as string | undefined;
    const filterSourceVal = filters.source as string | undefined;

    const filtered = rows.filter((row) => {
      // Source chip filter
      if (sourceFilter !== "ALL" && row.source_type !== sourceFilter) {
        return false;
      }
      // Source panel filter
      if (filterSourceVal && filterSourceVal !== "ALL" && row.source_type !== filterSourceVal) {
        return false;
      }
      // Side filter
      if (sideVal === "debit" && row.debit <= 0) return false;
      if (sideVal === "credit" && row.credit <= 0) return false;

      // Search query
      if (query) {
        const text = [
          row.entry_number,
          row.account_code,
          row.account_name,
          row.memo,
          sourceLabel(row.source_type, row.memo),
          String(row.debit),
          String(row.credit),
          String(row.running),
        ]
          .join(" ")
          .toLocaleLowerCase();
        if (!text.includes(query)) return false;
      }

      return true;
    });

    return filtered.sort((a, b) => {
      if (sortKey === "entry_desc") {
        return (
          b.entry_date.localeCompare(a.entry_date) || b.entry_number.localeCompare(a.entry_number)
        );
      }
      if (sortKey === "debit_desc") return b.debit - a.debit;
      if (sortKey === "credit_desc") return b.credit - a.credit;
      if (sortKey === "running_desc") return b.running - a.running;
      // Default: entry_asc
      return (
        a.entry_date.localeCompare(b.entry_date) || a.entry_number.localeCompare(b.entry_number)
      );
    });
  }, [rows, search, sourceFilter, filters, sortKey, sourceLabel]);

  const totals = useMemo(() => {
    const debit = visibleRows.reduce((a, r) => a + r.debit, 0);
    const credit = visibleRows.reduce((a, r) => a + r.credit, 0);
    return { debit, credit, balance: Math.round((debit - credit) * 100) / 100 };
  }, [visibleRows]);

  const columns = useMemo<DataTableColumn<LedgerRow>[]>(() => {
    return [
      {
        key: "entry",
        header: ar ? "القيد / التاريخ والوقت" : "Entry / date & time",
        sortable: true,
        sortValue: (row) => `${row.entry_date}_${row.entry_number}`,
        width: "w-48",
        cell: (row) => (
          <RecordIdentityCell
            number={row.entry_number}
            date={row.entry_date}
            timestamp={row.occurred_at}
            isRtl={ar}
          />
        ),
      },
      {
        key: "account",
        header: ar ? "الحساب" : "Account",
        sortable: true,
        sortValue: (row) => `${row.account_code}_${row.account_name}`,
        className: "min-w-44",
        cell: (row) => (
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold text-xs text-foreground">{row.account_name}</span>
            <span className="font-mono text-[11px] text-muted-foreground">{row.account_code}</span>
          </div>
        ),
      },
      {
        key: "source",
        header: ar ? "المصدر" : "Source",
        sortable: true,
        sortValue: (row) => row.source_type ?? "",
        hideBelow: "md",
        cell: (row) => (
          <StatusBadge tone={sourceTone(row.source_type)}>
            {sourceLabel(row.source_type, row.memo)}
          </StatusBadge>
        ),
      },
      {
        key: "memo",
        header: ar ? "البيان" : "Memo",
        sortable: true,
        sortValue: (row) => row.memo ?? "",
        className: "max-w-xs",
        cell: (row) => (
          <span className="line-clamp-2 text-xs text-muted-foreground" title={row.memo ?? ""}>
            {row.memo || "—"}
          </span>
        ),
      },
      {
        key: "currency",
        header: ar ? "العملة / المبلغ الأصلي" : "Currency / Original",
        sortable: true,
        sortValue: (row) => row.foreign?.currencyCode ?? "",
        hideBelow: "md",
        cell: (row) =>
          row.foreign ? (
            <div className="flex flex-col gap-0.5 font-mono text-[11px] tabular-nums">
              <span className="font-bold text-foreground">
                {money(row.foreign.originalAmount, row.foreign.currencyCode)}
              </span>
              {row.foreign.exchangeRate != null && (
                <span className="text-muted-foreground">
                  × {formatSystemNumber(row.foreign.exchangeRate)}
                </span>
              )}
            </div>
          ) : (
            <span className="font-mono text-[11px] text-muted-foreground">{baseCurrencyCode}</span>
          ),
      },
      {
        key: "debit",
        header: ar ? "مدين" : "Debit",
        align: "end",
        sortable: true,
        sortValue: (row) => row.debit,
        cell: (row) =>
          row.debit > 0 ? (
            <span className="font-mono text-xs font-bold text-rose-500 tabular-nums">
              {money(row.debit)}
            </span>
          ) : (
            <span className="font-mono text-xs text-muted-foreground">—</span>
          ),
      },
      {
        key: "credit",
        header: ar ? "دائن" : "Credit",
        align: "end",
        sortable: true,
        sortValue: (row) => row.credit,
        cell: (row) =>
          row.credit > 0 ? (
            <span className="font-mono text-xs font-bold text-emerald-500 tabular-nums">
              {money(row.credit)}
            </span>
          ) : (
            <span className="font-mono text-xs text-muted-foreground">—</span>
          ),
      },
      {
        key: "running",
        header: ar ? "الرصيد الجاري" : "Running",
        align: "end",
        sortable: true,
        sortValue: (row) => row.running,
        cell: (row) => (
          <span
            className={cn(
              "font-mono text-xs font-black tabular-nums",
              row.running < 0 ? "text-rose-500" : "text-foreground",
            )}
          >
            {money(row.running)}
          </span>
        ),
      },
    ];
  }, [ar, sourceLabel, baseCurrencyCode]);

  function handlePrintPDF() {
    printReport({
      title: ar ? "دفتر الأستاذ العام" : "General Ledger",
      subtitle: ar
        ? `حركة الحساب من ${fromDate} إلى ${toDate}`
        : `Account movement from ${fromDate} to ${toDate}`,
      date: toDate,
      currency,
      summaryCards: [
        {
          label: ar ? "إجمالي المدين" : "Total Debit",
          value: money(totals.debit),
        },
        {
          label: ar ? "إجمالي الدائن" : "Total Credit",
          value: money(totals.credit),
        },
        {
          label: ar ? "الرصيد" : "Balance",
          value: money(totals.balance),
          color: "#b8935a",
        },
      ],
      columns: [
        { key: "entry_number", header: ar ? "رقم القيد" : "Entry #" },
        { key: "entry_date", header: ar ? "التاريخ" : "Date" },
        { key: "account_name", header: ar ? "الحساب" : "Account" },
        { key: "source_type", header: ar ? "المصدر" : "Source" },
        { key: "currency_text", header: ar ? "العملة / الأصلي" : "Currency" },
        { key: "debit", header: ar ? "مدين" : "Debit", format: "money", align: "right" },
        {
          key: "credit",
          header: ar ? "دائن" : "Credit",
          format: "money",
          align: "right",
        },
        {
          key: "running",
          header: ar ? "الرصيد الجاري" : "Running",
          format: "money",
          align: "right",
        },
      ],
      rows: visibleRows.map((row) => ({
        ...row,
        source_type: sourceLabel(row.source_type, row.memo),
      })) as any,
      rtl: ar,
    });
  }

  function handleExportExcel() {
    exportToCSV({
      filename: `دفتر_الأستاذ_العام_${fromDate}_${toDate}`,
      title: `دفتر الأستاذ العام - ${fromDate} إلى ${toDate}`,
      currency,
      columns: [
        { key: "entry_number", header: "رقم القيد" },
        { key: "entry_date", header: "التاريخ" },
        { key: "account_code", header: "كود الحساب" },
        { key: "account_name", header: "اسم الحساب" },
        { key: "memo", header: "البيان" },
        { key: "currency_text", header: "العملة / المبلغ الأصلي" },
        { key: "debit", header: "مدين", format: "money" },
        { key: "credit", header: "دائن", format: "money" },
        { key: "running", header: "الرصيد الجاري", format: "money" },
      ],
      rows: visibleRows as any,
      rtl: ar,
    });
  }

  return (
    <>
      <PageHeader
        title={ar ? "دفتر الأستاذ العام" : "General Ledger"}
        subtitle={
          ar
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
              {ar ? "تصدير Excel" : "Export Excel"}
            </Button>
            <Button onClick={handlePrintPDF} className="gap-2 bg-primary">
              <Printer className="h-4 w-4" />
              {ar ? "طباعة PDF فاخر" : "Print PDF"}
            </Button>
          </div>
        }
      />

      <div className="space-y-4">
        {/* Metric cards */}
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <VortexMetricCard
            title={ar ? "إجمالي المدين" : "Total Debit"}
            value={totals.debit}
            currency={currency}
            type="currency"
            tone="danger"
            icon={<ArrowDownLeft />}
            subtitle={ar ? "حسب النتائج الحالية" : "Current result set"}
          />
          <VortexMetricCard
            title={ar ? "إجمالي الدائن" : "Total Credit"}
            value={totals.credit}
            currency={currency}
            type="currency"
            tone="success"
            icon={<BookOpen />}
            subtitle={ar ? "حسب النتائج الحالية" : "Current result set"}
          />
          <VortexMetricCard
            title={ar ? "الرصيد الصافي" : "Net Movement"}
            value={totals.balance}
            currency={currency}
            type="currency"
            tone="info"
            highlight
            icon={<Calendar />}
            subtitle={`${fromDate} → ${toDate}`}
          />
          <VortexMetricCard
            title={ar ? "عدد الحركات" : "Ledger Lines"}
            value={visibleRows.length}
            type="count"
            tone="default"
            icon={<CheckCircle2 />}
            subtitle={ar ? "ضمن الحساب والفترة" : "For selected account and period"}
          />
        </div>

        {/* Primary Controls: PosDatePicker for From/To, AccountPicker, Refresh */}
        <div className="panel-elevated p-4 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <PosDatePicker label={ar ? "من" : "From"} value={fromDate} onChange={setFromDate} />
          </div>
          <div className="flex items-center gap-2">
            <PosDatePicker label={ar ? "إلى" : "To"} value={toDate} onChange={setToDate} />
          </div>
          <div className="min-w-64 flex-1">
            <AccountPicker
              accounts={accounts}
              value={accountCode}
              onChange={setAccountCode}
              lang={lang}
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-10 gap-2 rounded-2xl px-3"
            onClick={() => void loadLedger()}
            disabled={loading}
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            {ar ? "تحديث" : "Refresh"}
          </Button>
          {accountCode && accountScope.isSummary ? (
            <div className="w-full flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/[0.06] px-3 py-1.5 text-xs text-primary">
              <Badge variant="secondary" className="text-[10px]">
                {ar ? "حساب تجميعي" : "Group account"}
              </Badge>
              <span>
                {ar
                  ? `يعرض حركات الحساب التجميعي وكافة الحسابات الفرعية المنتمية إليه (${accountScope.childCount} حساب فرعي)`
                  : `Showing entries for this summary account and all ${accountScope.childCount} sub-accounts`}
              </span>
            </div>
          ) : null}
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
                {ar
                  ? "مطابقة أرصدة العملاء (الدفتر مقابل العمود المخزَّن)"
                  : "Customer balance reconciliation (ledger vs stored)"}
              </h3>
              <Badge variant={recon.length > 0 ? "destructive" : "secondary"}>{recon.length}</Badge>
            </div>
            {recon.length === 0 ? (
              <p className="text-xs text-emerald-400">
                {ar
                  ? "لا فروق — رصيد الدفتر يطابق الرصيد المخزَّن لكل عميل."
                  : "No differences — ledger matches the stored balance for every customer."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{ar ? "العميل" : "Customer"}</TableHead>
                      <TableHead className="text-end">{ar ? "رصيد الدفتر" : "Ledger"}</TableHead>
                      <TableHead className="text-end">
                        {ar ? "الرصيد المخزَّن" : "Stored"}
                      </TableHead>
                      <TableHead className="text-end">{ar ? "الفرق" : "Difference"}</TableHead>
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
                {ar
                  ? "فواتير نهائية لم تُرحَّل إلى الدليل بعد"
                  : "Final invoices not yet posted to the ledger"}
              </h3>
              <Badge variant={notPosted.length > 0 ? "destructive" : "secondary"}>
                {notPosted.length}
              </Badge>
            </div>
            {notPosted.length === 0 ? (
              <p className="text-xs text-emerald-400">
                {ar
                  ? "كل الفواتير النهائية لها قيد أستاذ."
                  : "Every final invoice has a ledger entry."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{ar ? "رقم الفاتورة" : "Invoice #"}</TableHead>
                      <TableHead>{ar ? "الحالة" : "Status"}</TableHead>
                      <TableHead className="text-end">{ar ? "الإجمالي" : "Total"}</TableHead>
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

        {/* Ledger Records with TableToolbar and RecordsView */}
        <div className="panel-elevated p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-sm flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-primary" />
              {ar ? "حركة الحساب (دفتر الأستاذ)" : "Account movement (General Ledger)"}
            </h3>
            <span className="text-xs text-muted-foreground font-mono">
              {formatFormalDate(fromDate, { isRtl: ar })} →{" "}
              {formatFormalDate(toDate, { isRtl: ar })}
            </span>
          </div>

          <RecordsView<LedgerRow>
            toolbar={
              <TableToolbar
                sticky={false}
                lang={ar ? "ar" : "en"}
                search={{
                  value: search,
                  onValueChange: setSearch,
                  placeholder: ar
                    ? "ابحث برقم القيد أو البيان أو اسم/كود الحساب أو المبلغ…"
                    : "Search entry #, memo, account or amount…",
                  resultCount: visibleRows.length,
                }}
                filters={{
                  definitions: filterDefinitions,
                  values: filters,
                  onValueChange: setFilters,
                }}
                sort={{ options: sortOptions, value: sortKey, onValueChange: setSortKey }}
                viewToggle={
                  <RecordsViewToggle
                    value={viewMode}
                    onChange={setViewMode}
                    modes={["table", "cards", "list"]}
                  />
                }
              >
                {ledgerSources.length > 0 ? (
                  <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
                    <button
                      type="button"
                      onClick={() => setSourceFilter("ALL")}
                      className={quietChipClass(sourceFilter === "ALL")}
                      aria-pressed={sourceFilter === "ALL"}
                    >
                      <span>{ar ? "كل المصادر" : "All sources"}</span>
                      <span className="font-mono text-[10px] opacity-75">{rows.length}</span>
                    </button>
                    {ledgerSources.map((source) => {
                      const active = sourceFilter === source;
                      const count = rows.filter((r) => r.source_type === source).length;
                      return (
                        <button
                          key={source}
                          type="button"
                          onClick={() => setSourceFilter(active ? "ALL" : source)}
                          className={quietChipClass(active)}
                          aria-pressed={active}
                        >
                          <span>{sourceLabel(source)}</span>
                          <span className="font-mono text-[10px] opacity-75">{count}</span>
                        </button>
                      );
                    })}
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
            empty={{
              icon: <BookOpen className="size-6" />,
              title: rows.length
                ? ar
                  ? "لا توجد حركات مطابقة للبحث أو التصفية"
                  : "No matching movements"
                : ar
                  ? "لا توجد قيود مرحّلة في هذه الفترة"
                  : "No posted movements in this period",
              description: rows.length
                ? ar
                  ? "جرّب تعديل البحث أو إزالة الفلاتر المحددة."
                  : "Try clearing filters or search."
                : ar
                  ? "اختر فترة أخرى أو حساباً آخر لعرض حركاته."
                  : "Select another date range or account.",
            }}
            renderCard={(row) => (
              <div className="flex h-full flex-col gap-3 rounded-2xl border border-border/80 bg-card p-4 shadow-sm transition-all hover:border-primary/40 hover:shadow-md">
                <div className="flex items-start justify-between gap-2">
                  <RecordIdentityCell
                    number={row.entry_number}
                    date={row.entry_date}
                    timestamp={row.occurred_at}
                    isRtl={ar}
                  />
                  <StatusBadge tone={sourceTone(row.source_type)}>
                    {sourceLabel(row.source_type, row.memo)}
                  </StatusBadge>
                </div>
                <div className="flex items-center justify-between gap-2 border-y border-border/50 py-2 text-xs">
                  <span className="font-semibold text-foreground">{row.account_name}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {row.account_code}
                  </span>
                </div>
                {row.memo ? (
                  <p className="line-clamp-2 text-xs text-muted-foreground">{row.memo}</p>
                ) : null}
                <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2 text-xs">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-muted-foreground">
                      {ar ? "مدين / دائن" : "Debit / Credit"}
                    </span>
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      {row.debit > 0 ? (
                        <span className="font-bold text-rose-500">{money(row.debit)}</span>
                      ) : null}
                      {row.credit > 0 ? (
                        <span className="font-bold text-emerald-500">{money(row.credit)}</span>
                      ) : null}
                      {row.debit === 0 && row.credit === 0 ? <span>—</span> : null}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-0.5">
                    <span className="text-[10px] text-muted-foreground">
                      {ar ? "الرصيد الجاري" : "Running"}
                    </span>
                    <span
                      className={cn(
                        "font-mono font-bold tabular-nums",
                        row.running < 0 ? "text-rose-500" : "text-foreground",
                      )}
                    >
                      {money(row.running)}
                    </span>
                  </div>
                </div>
              </div>
            )}
            renderListRow={(row) => (
              <div className="flex items-center justify-between gap-3 p-3 transition-colors hover:bg-muted/40">
                <RecordIdentityCell
                  number={row.entry_number}
                  date={row.entry_date}
                  timestamp={row.occurred_at}
                  isRtl={ar}
                  className="min-w-44"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-bold text-foreground">
                      {row.account_name}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      ({row.account_code})
                    </span>
                    <StatusBadge
                      tone={sourceTone(row.source_type)}
                      className="text-[10px] py-0 px-1.5"
                    >
                      {sourceLabel(row.source_type, row.memo)}
                    </StatusBadge>
                  </div>
                  {row.memo ? (
                    <p className="truncate text-[11px] text-muted-foreground">{row.memo}</p>
                  ) : null}
                </div>
                <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                  <div className="w-20 text-end">
                    {row.debit > 0 ? (
                      <span className="font-bold text-rose-500">{money(row.debit)}</span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </div>
                  <div className="w-20 text-end">
                    {row.credit > 0 ? (
                      <span className="font-bold text-emerald-500">{money(row.credit)}</span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </div>
                  <div className="w-24 text-end">
                    <span
                      className={cn(
                        "font-black",
                        row.running < 0 ? "text-rose-500" : "text-foreground",
                      )}
                    >
                      {money(row.running)}
                    </span>
                  </div>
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
                <CheckCircle2 className="size-4 text-success" />
                <span>
                  {ar
                    ? `${visibleRows.length} حركة معروضة`
                    : `${visibleRows.length} movements shown`}
                  {visibleRows.length !== rows.length
                    ? ar
                      ? ` من إجمالي ${rows.length}`
                      : ` of ${rows.length}`
                    : null}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-2 font-medium">
                <span className="text-rose-500">
                  {ar ? "المدين" : "Debit"}:{" "}
                  <strong className="font-mono tabular-nums">{money(totals.debit)}</strong>
                </span>
                <span className="text-emerald-500">
                  {ar ? "الدائن" : "Credit"}:{" "}
                  <strong className="font-mono tabular-nums">{money(totals.credit)}</strong>
                </span>
                <span>
                  {ar ? "الصافي" : "Net"}:{" "}
                  <strong
                    className={cn(
                      "font-mono tabular-nums",
                      totals.balance < 0 ? "text-rose-500" : "text-foreground",
                    )}
                  >
                    {money(totals.balance)}
                  </strong>
                </span>
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}
