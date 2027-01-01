import { ModuleGuard } from "@/lib/modules";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { getDisplayDecimals } from "@/lib/number-format-settings";
import { toDateKey, todayKey } from "@/lib/time/business-date";
import { toSystemDigits } from "@/lib/format-preferences";
import { printReport } from "@/lib/pdf";
import { exportToCSV } from "@/lib/excel-export";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { PeriodControl } from "@/components/ui/period-control";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { DashboardStatCard } from "@/components/dashboard/dashboard-sections";
import { ReportEmptyState, ReportErrorState } from "@/components/reports/shared/report-states";
import { AccountPicker, type AccountOption } from "@/components/ledger/account-picker";
import { resolveAccountFilterScope } from "@/lib/accounting/account-hierarchy";
import {
  applyTreeCollapse,
  computeTrialBalance,
  computeVisibleTotals,
  filterTrialBalanceNodes,
  type TrialBalanceAccountInput,
  type TrialBalanceJournalLineInput,
} from "@/lib/accounting/trial-balance";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Printer,
  Scale,
  FileSpreadsheet,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FolderTree,
  Layers,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Hash,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  XCircle,
  Users,
  Boxes,
  Landmark,
} from "lucide-react";
import { nestApi } from "@/lib/api/nest-client";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import {
  aggregateForeignBalances,
  type AccountCurrencyBalance,
} from "@/lib/accounting/currency-columns";
import { useAuth } from "@/lib/auth";
import { useDisplayCurrency } from "@/hooks/use-display-currency";
import { DisplayCurrencyToggle } from "@/components/currency/display-currency-toggle";
import { cn } from "@/lib/utils";

/**
 * ميزان المراجعة المحاسبي — Vortex ERP
 *
 * المصدر الوحيد: دفتر الأستاذ العام (`journal_lines` + `journal_entries` + `accounts`)
 * للقيود المرحّلة والمعكوسة (`POSTED`, `REVERSED`) مع جلب صفحات كامل (بدون حد 1000 سجل).
 * يحسب الأرصدة الافتتاحية (< fromDate) وحركة الفترة ([fromDate, toDate]) والأرصدة الختامية
 * بدقة `decimal.js-light` وبتجميع هرمي دون تكرار في الإجماليات.
 */

export const Route = createFileRoute("/_app/trial-balance")({
  head: () => ({ meta: [{ title: "ميزان المراجعة — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <TrialBalancePage />
    </ModuleGuard>
  ),
});

interface CostCenterOption {
  id: string;
  name: string | null;
  name_ar: string | null;
}

interface RawForeignLine {
  currency_code: string | null;
  original_debit: number | null;
  original_credit: number | null;
  debit: number | null;
  credit: number | null;
  account_code: string;
  cost_center_id: string | null;
}

type SortField =
  | "code"
  | "name_ar"
  | "opening_debit"
  | "opening_credit"
  | "movement_debit"
  | "movement_credit"
  | "closing_debit"
  | "closing_credit";

function defaultPeriod() {
  const now = new Date();
  const startOfYear = toDateKey(new Date(now.getFullYear(), 0, 1));
  return { from: startOfYear, to: todayKey() };
}

function chipClass(active: boolean) {
  return cn(
    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
    active
      ? "border-primary/45 bg-primary/12 text-primary"
      : "border-border/70 bg-surface-2/60 text-muted-foreground hover:border-primary/30 hover:text-foreground",
  );
}

function TrialBalancePage() {
  const { t, lang, dir } = useI18n();
  const isAr = lang === "ar";
  const isRtl = dir === "rtl";
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const canViewReconciliation = hasRole("accountant");
  const displayCurrency = useDisplayCurrency();
  const { currencyCode: baseCurrencyCode } = useCompanyCurrency();
  const precisionDecimals = getDisplayDecimals(baseCurrencyCode);

  const initialPeriod = useMemo(() => defaultPeriod(), []);
  const [fromDate, setFromDate] = useState(initialPeriod.from);
  const [toDate, setToDate] = useState(initialPeriod.to);

  // Raw GL data
  const [accounts, setAccounts] = useState<TrialBalanceAccountInput[]>([]);
  const [journalLines, setJournalLines] = useState<TrialBalanceJournalLineInput[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenterOption[]>([]);
  const [rawForeignLines, setRawForeignLines] = useState<RawForeignLine[]>([]);

  // States
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [foreignState, setForeignState] = useState<"idle" | "loading" | "ready" | "error">("idle");

  // Reconciliation card state
  const [recon, setRecon] = useState<
    Awaited<ReturnType<typeof nestApi.reports.getFinancialReconciliation>>["reconciliation"] | null
  >(null);
  const [reconLoading, setReconLoading] = useState(false);
  const [reconError, setReconError] = useState<string | null>(null);

  // Filters & view state
  const [search, setSearch] = useState("");
  const [accountType, setAccountType] = useState<string>("ALL");
  const [selectedAccountCode, setSelectedAccountCode] = useState<string>("");
  const [costCenterId, setCostCenterId] = useState<string>("ALL");
  const [onlyWithMovement, setOnlyWithMovement] = useState(false);
  const [onlyWithBalance, setOnlyWithBalance] = useState(false);
  const [hideZeroRows, setHideZeroRows] = useState(true);
  const [accountLevel, setAccountLevel] = useState<"ALL" | "POSTABLE" | "SUMMARY">("ALL");
  const [collapsedCodes, setCollapsedCodes] = useState<Set<string>>(() => new Set());
  const [sort, setSort] = useState<{ field: SortField; dir: "asc" | "desc" }>({
    field: "code",
    dir: "asc",
  });

  const loadLedgerData = useCallback(async () => {
    if (fromDate && toDate && fromDate > toDate) {
      setError(
        isAr ? "تاريخ البداية يجب أن يسبق تاريخ النهاية." : "Start date must be before end date.",
      );
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setPermissionDenied(false);
    setForeignState("loading");

    try {
      const PAGE = 1000;

      // 1. Fetch all active accounts (paginated)
      const allAccounts: TrialBalanceAccountInput[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error: accErr } = await supabase
          .from("accounts" as never)
          .select("id,code,name_ar,account_type,parent_id,is_postable,is_active")
          .eq("is_active", true)
          .order("code", { ascending: true })
          .range(from, from + PAGE - 1);
        if (accErr) throw accErr;
        const batch = (data ?? []) as unknown as TrialBalanceAccountInput[];
        allAccounts.push(...batch);
        if (batch.length < PAGE) break;
      }

      // 2. Fetch cost centers (best-effort; non-fatal if empty)
      const { data: ccData } = await supabase
        .from("expense_cost_centers" as never)
        .select("id,name,name_ar")
        .order("name", { ascending: true });
      setCostCenters((ccData ?? []) as unknown as CostCenterOption[]);

      // 3. Fetch all posted/reversed journal lines up to `toDate` (paginated)
      const allLines: TrialBalanceJournalLineInput[] = [];
      const foreignLines: RawForeignLine[] = [];
      const accountCodeById = new Map(allAccounts.map((a) => [a.id, a.code]));

      for (let from = 0; ; from += PAGE) {
        let q = supabase
          .from("journal_lines" as never)
          .select(
            "id,account_id,debit,credit,cost_center_id,currency_code,original_debit,original_credit,journal_entries!inner(entry_date,status,source_type)",
          )
          .in("journal_entries.status", ["POSTED", "REVERSED"])
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);

        if (toDate) {
          q = q.lte("journal_entries.entry_date", toDate);
        }

        const { data, error: lErr } = await q;
        if (lErr) throw lErr;

        const batch = (data ?? []) as unknown as Array<{
          id: string;
          account_id: string;
          debit: number | null;
          credit: number | null;
          cost_center_id: string | null;
          currency_code: string | null;
          original_debit: number | null;
          original_credit: number | null;
          journal_entries: {
            entry_date: string;
            status: string;
            source_type: string | null;
          };
        }>;

        for (const row of batch) {
          allLines.push({
            account_id: row.account_id,
            debit: row.debit,
            credit: row.credit,
            entry_date: row.journal_entries.entry_date,
            status: row.journal_entries.status,
            source_type: row.journal_entries.source_type,
            cost_center_id: row.cost_center_id,
          });
          if (
            baseCurrencyCode &&
            row.currency_code &&
            row.currency_code.toUpperCase() !== baseCurrencyCode.toUpperCase()
          ) {
            const accCode = accountCodeById.get(row.account_id);
            if (accCode) {
              foreignLines.push({
                currency_code: row.currency_code,
                original_debit: row.original_debit,
                original_credit: row.original_credit,
                debit: row.debit,
                credit: row.credit,
                account_code: accCode,
                cost_center_id: row.cost_center_id,
              });
            }
          }
        }

        if (batch.length < PAGE) break;
      }

      setAccounts(allAccounts);
      setJournalLines(allLines);
      setRawForeignLines(foreignLines);
      setForeignState(baseCurrencyCode ? "ready" : "idle");
    } catch (err: any) {
      const msg = String(err?.message ?? err ?? "تعذر تحميل ميزان المراجعة");
      if (err?.code === "42501" || msg.toLowerCase().includes("permission denied")) {
        setPermissionDenied(true);
      }
      setError(msg);
      setAccounts([]);
      setJournalLines([]);
      setRawForeignLines([]);
      setForeignState("error");
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, baseCurrencyCode, isAr]);

  const loadReconciliation = useCallback(async () => {
    if (!canViewReconciliation) return;
    setReconLoading(true);
    setReconError(null);
    try {
      const res = await nestApi.reports.getFinancialReconciliation();
      setRecon(res.reconciliation);
    } catch (err: any) {
      setReconError(err?.message || "تعذر تحميل تقرير المطابقة المالية");
    } finally {
      setReconLoading(false);
    }
  }, [canViewReconciliation]);

  useEffect(() => {
    void loadLedgerData();
  }, [loadLedgerData]);

  useEffect(() => {
    void loadReconciliation();
  }, [loadReconciliation]);

  const foreignByAccount = useMemo((): Map<string, AccountCurrencyBalance[]> => {
    if (!baseCurrencyCode) return new Map();
    const filtered =
      costCenterId !== "ALL"
        ? rawForeignLines.filter((l) => l.cost_center_id === costCenterId)
        : rawForeignLines;
    return aggregateForeignBalances(filtered, baseCurrencyCode, (l) => l.account_code);
  }, [rawForeignLines, baseCurrencyCode, costCenterId]);

  // Account picker options
  const accountOptions: AccountOption[] = useMemo(() => {
    const parentIds = new Set(accounts.map((a) => a.parent_id).filter(Boolean));
    return accounts.map((a) => ({
      id: a.id,
      code: a.code,
      name_ar: a.name_ar,
      parent_id: a.parent_id ?? null,
      is_postable: a.is_postable ?? true,
      is_group: a.is_postable === false || parentIds.has(a.id),
    }));
  }, [accounts]);

  const accountScope = useMemo(
    () => resolveAccountFilterScope(accountOptions, selectedAccountCode),
    [accountOptions, selectedAccountCode],
  );

  // Compute Trial Balance via pure Decimal engine
  const tbResult = useMemo(
    () =>
      computeTrialBalance(accounts, journalLines, {
        fromDate: fromDate || null,
        toDate: toDate || null,
        costCenterId: costCenterId !== "ALL" ? costCenterId : null,
        precisionDecimals,
      }),
    [accounts, journalLines, fromDate, toDate, costCenterId, precisionDecimals],
  );

  // Apply filters
  const filteredNodes = useMemo(
    () =>
      filterTrialBalanceNodes(tbResult.nodes, tbResult.byCode, {
        search,
        accountType,
        accountScopeCodes: selectedAccountCode ? accountScope.codes : null,
        onlyWithMovement,
        onlyWithBalance,
        hideZeroRows,
        accountLevel,
      }),
    [
      tbResult.nodes,
      tbResult.byCode,
      search,
      accountType,
      selectedAccountCode,
      accountScope.codes,
      onlyWithMovement,
      onlyWithBalance,
      hideZeroRows,
      accountLevel,
    ],
  );

  // Totals for the filtered set (never double-counts parents + children)
  const visibleTotals = useMemo(
    () =>
      computeVisibleTotals(filteredNodes, {
        levelFilter: accountLevel,
        precisionDecimals,
      }),
    [filteredNodes, accountLevel, precisionDecimals],
  );

  // Apply sort & tree collapse for display
  const displayedNodes = useMemo(() => {
    const collapsedApplied =
      accountLevel === "POSTABLE" || search.trim()
        ? [...filteredNodes]
        : applyTreeCollapse(filteredNodes, collapsedCodes, tbResult.byCode);

    if (sort.field === "code" && sort.dir === "asc") {
      return collapsedApplied;
    }

    const dirMult = sort.dir === "asc" ? 1 : -1;
    return [...collapsedApplied].sort((a, b) => {
      if (sort.field === "code") return a.code.localeCompare(b.code) * dirMult;
      if (sort.field === "name_ar") return a.name_ar.localeCompare(b.name_ar, "ar") * dirMult;
      return (a[sort.field] - b[sort.field]) * dirMult;
    });
  }, [filteredNodes, collapsedCodes, tbResult.byCode, accountLevel, search, sort]);

  const hasActiveFilters = Boolean(
    search.trim() ||
    accountType !== "ALL" ||
    selectedAccountCode ||
    costCenterId !== "ALL" ||
    onlyWithMovement ||
    onlyWithBalance ||
    !hideZeroRows ||
    accountLevel !== "ALL",
  );

  const resetFilters = () => {
    setSearch("");
    setAccountType("ALL");
    setSelectedAccountCode("");
    setCostCenterId("ALL");
    setOnlyWithMovement(false);
    setOnlyWithBalance(false);
    setHideZeroRows(true);
    setAccountLevel("ALL");
    setCollapsedCodes(new Set());
    setSort({ field: "code", dir: "asc" });
  };

  const toggleCollapse = (code: string) => {
    setCollapsedCodes((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const expandAll = () => setCollapsedCodes(new Set());
  const collapseAll = () => {
    const parents = new Set(filteredNodes.filter((n) => n.has_children).map((n) => n.code));
    setCollapsedCodes(parents);
  };

  const toggleSort = (field: SortField) => {
    setSort((prev) =>
      prev.field === field
        ? { field, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { field, dir: field === "code" || field === "name_ar" ? "asc" : "desc" },
    );
  };

  const typeLabel = (type: string) => {
    switch (type) {
      case "ASSET":
        return isAr ? "أصول" : "Asset";
      case "LIABILITY":
        return isAr ? "خصوم" : "Liability";
      case "EQUITY":
        return isAr ? "حقوق ملكية" : "Equity";
      case "REVENUE":
        return isAr ? "إيرادات" : "Revenue";
      case "EXPENSE":
        return isAr ? "مصروفات" : "Expense";
      default:
        return type;
    }
  };

  const foreignText = (code: string) =>
    (foreignByAccount.get(code) ?? [])
      .map((c) => money(c.originalBalance, c.currencyCode))
      .join(" · ");

  const periodLabel = useMemo(() => {
    if (fromDate && toDate) {
      return isAr ? `من ${fromDate} إلى ${toDate}` : `From ${fromDate} to ${toDate}`;
    }
    if (toDate) return isAr ? `حتى ${toDate}` : `Up to ${toDate}`;
    return isAr ? "من دفتر الأستاذ العام — تراكمي" : "General Ledger — Cumulative";
  }, [fromDate, toDate, isAr]);

  const fmt = (v: number) => money(displayCurrency.convert(v));

  function handlePrintPDF() {
    const exportRows = filteredNodes;
    printReport({
      title: isAr ? "ميزان المراجعة المحاسبي" : "Trial Balance",
      subtitle: tbResult.totals.isAllBalanced
        ? isAr
          ? "ميزان مراجعة متوازن ومطابق بالكامل"
          : "Balanced Trial Balance"
        : isAr
          ? "تنبيه: يوجد فارق توازن في الأرصدة"
          : "Warning: Balance Variance Detected",
      date: new Date().toISOString(),
      periodLabel,
      currency: getCompanyCurrencySymbol(),
      summaryCards: [
        {
          label: isAr ? "الافتتاحي (مدين / دائن)" : "Opening (Dr / Cr)",
          value: `${money(visibleTotals.opening.debit)} / ${money(visibleTotals.opening.credit)}`,
          color: "#0284c7",
        },
        {
          label: isAr ? "الحركة (مدينة / دائنة)" : "Movement (Dr / Cr)",
          value: `${money(visibleTotals.movement.debit)} / ${money(visibleTotals.movement.credit)}`,
          color: "#b8935a",
        },
        {
          label: isAr ? "الختامي (مدين / دائن)" : "Closing (Dr / Cr)",
          value: `${money(visibleTotals.closing.debit)} / ${money(visibleTotals.closing.credit)}`,
          color: tbResult.totals.isAllBalanced ? "#10b981" : "#f59e0b",
        },
      ],
      columns: [
        { key: "code", header: isAr ? "الرمز" : "Code" },
        { key: "name_ar", header: isAr ? "اسم الحساب" : "Account" },
        { key: "account_type", header: isAr ? "النوع" : "Type" },
        {
          key: "opening_debit",
          header: isAr ? "افتتاحي مدين" : "Open Dr",
          align: "right",
          format: "money",
        },
        {
          key: "opening_credit",
          header: isAr ? "افتتاحي دائن" : "Open Cr",
          align: "right",
          format: "money",
        },
        {
          key: "movement_debit",
          header: isAr ? "حركة مدينة" : "Mov Dr",
          align: "right",
          format: "money",
        },
        {
          key: "movement_credit",
          header: isAr ? "حركة دائنة" : "Mov Cr",
          align: "right",
          format: "money",
        },
        {
          key: "closing_debit",
          header: isAr ? "ختامي مدين" : "Close Dr",
          align: "right",
          format: "money",
        },
        {
          key: "closing_credit",
          header: isAr ? "ختامي دائن" : "Close Cr",
          align: "right",
          format: "money",
        },
        { key: "foreign", header: isAr ? "عملات أصلية" : "Original FX" },
      ],
      rows: exportRows.map((r) => ({
        code: r.code,
        name_ar: `${"  ".repeat(Math.max(0, r.level - 1))}${r.name_ar}`,
        account_type: typeLabel(r.account_type),
        opening_debit: r.opening_debit,
        opening_credit: r.opening_credit,
        movement_debit: r.movement_debit,
        movement_credit: r.movement_credit,
        closing_debit: r.closing_debit,
        closing_credit: r.closing_credit,
        foreign: foreignText(r.code),
      })) as any,
      totalsRow: {
        code: "",
        name_ar: isAr ? "الإجمالي الكلي (بدون تكرار الحسابات الرئيسية)" : "Grand Total",
        account_type: "",
        opening_debit: visibleTotals.opening.debit,
        opening_credit: visibleTotals.opening.credit,
        movement_debit: visibleTotals.movement.debit,
        movement_credit: visibleTotals.movement.credit,
        closing_debit: visibleTotals.closing.debit,
        closing_credit: visibleTotals.closing.credit,
      } as any,
      rtl: isAr,
    });
  }

  function handleExportExcel() {
    const exportRows = filteredNodes;
    exportToCSV({
      filename: `ميزان_المراجعة_${fromDate || "all"}_${toDate || "now"}`,
      title: `ميزان المراجعة المحاسبي (${periodLabel})`,
      currency: getCompanyCurrencySymbol(),
      columns: [
        { key: "code", header: "رمز الحساب" },
        { key: "name_ar", header: "اسم الحساب المحاسبي" },
        { key: "level_type", header: "المستوى" },
        { key: "account_type", header: "تصنيف الحساب" },
        { key: "opening_debit", header: "افتتاحي مدين", format: "money" },
        { key: "opening_credit", header: "افتتاحي دائن", format: "money" },
        { key: "movement_debit", header: "حركة مدينة", format: "money" },
        { key: "movement_credit", header: "حركة دائنة", format: "money" },
        { key: "closing_debit", header: "ختامي مدين", format: "money" },
        { key: "closing_credit", header: "ختامي دائن", format: "money" },
        { key: "natural_balance", header: "الرصيد الطبيعي", format: "money" },
        { key: "foreign", header: "الأرصدة بالعملات الأصلية" },
      ],
      rows: exportRows.map((r) => ({
        code: r.code,
        name_ar: r.name_ar,
        level_type: r.is_summary ? "رئيسي تجميعي" : "فرعي قابل للترحيل",
        account_type: typeLabel(r.account_type),
        opening_debit: r.opening_debit,
        opening_credit: r.opening_credit,
        movement_debit: r.movement_debit,
        movement_credit: r.movement_credit,
        closing_debit: r.closing_debit,
        closing_credit: r.closing_credit,
        natural_balance: r.natural_balance,
        foreign: foreignText(r.code),
      })) as any,
      totalsRow: {
        code: "",
        name_ar: "الإجمالي الكلي (بدون تكرار)",
        level_type: "",
        account_type: "",
        opening_debit: visibleTotals.opening.debit,
        opening_credit: visibleTotals.opening.credit,
        movement_debit: visibleTotals.movement.debit,
        movement_credit: visibleTotals.movement.credit,
        closing_debit: visibleTotals.closing.debit,
        closing_credit: visibleTotals.closing.credit,
        natural_balance: 0,
      } as any,
      rtl: isAr,
    });
  }

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sort.field !== field) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sort.dir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-primary" />
    ) : (
      <ArrowDown className="h-3 w-3 text-primary" />
    );
  };

  const renderMoneyCell = (val: number, colorClass?: string) => {
    if (Math.abs(val) < Math.pow(10, -precisionDecimals) / 2) {
      return <span className="text-muted-foreground/40">—</span>;
    }
    return <span className={cn("font-mono tabular-nums", colorClass)}>{fmt(val)}</span>;
  };

  const { totals } = tbResult;
  const maxVariance = Math.max(
    totals.opening.difference,
    totals.movement.difference,
    totals.closing.difference,
  );

  return (
    <>
      <PageHeader
        title={isAr ? "ميزان المراجعة المحاسبي" : "Trial Balance"}
        subtitle={isAr ? `دفتر الأستاذ العام — ${periodLabel}` : `General Ledger — ${periodLabel}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DisplayCurrencyToggle
              displayCurrency={displayCurrency.displayCurrency}
              baseCurrency={displayCurrency.baseCurrency}
              onChange={displayCurrency.setDisplayCurrency}
              isSameCurrency={displayCurrency.isSameCurrency}
              rate={displayCurrency.rate}
              rateReady={displayCurrency.rateReady}
              isAr={isAr}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadLedgerData()}
              disabled={loading}
              className="gap-1.5"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              {isAr ? "تحديث" : "Refresh"}
            </Button>
            <Button
              onClick={handleExportExcel}
              variant="outline"
              size="sm"
              disabled={loading || filteredNodes.length === 0}
              className="gap-1.5 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/10"
            >
              <FileSpreadsheet className="h-4 w-4" />
              {isAr ? "تصدير Excel" : "Export Excel"}
            </Button>
            <Button
              onClick={handlePrintPDF}
              size="sm"
              disabled={loading || filteredNodes.length === 0}
              className="gap-1.5 bg-primary"
            >
              <Printer className="h-4 w-4" />
              {isAr ? "طباعة PDF" : "Print PDF"}
            </Button>
          </div>
        }
      />

      <div className="space-y-4">
        {/* 1. Independent Balance Verification Banner */}
        {!loading && !error && (
          <div
            className={cn(
              "rounded-xl border p-3.5 sm:p-4 transition-colors",
              totals.isAllBalanced
                ? "border-emerald-500/30 bg-emerald-500/[0.04]"
                : "border-rose-500/40 bg-rose-500/[0.06]",
            )}
          >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-start gap-3">
                <div
                  className={cn(
                    "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                    totals.isAllBalanced
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
                  )}
                >
                  <Scale className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-bold text-sm text-foreground">
                      {totals.isAllBalanced
                        ? isAr
                          ? "ميزان المراجعة متوازن ومطابق بالكامل"
                          : "Trial Balance is Fully Balanced"
                        : isAr
                          ? "تحذير محاسبي: يوجد عدم توازن في ميزان المراجعة"
                          : "Accounting Alert: Trial Balance Variance Detected"}
                    </h4>
                    <StatusBadge tone={totals.isAllBalanced ? "success" : "danger"} dot>
                      {totals.isAllBalanced
                        ? isAr
                          ? "متوازن"
                          : "Balanced"
                        : isAr
                          ? `فارق ${fmt(maxVariance)}`
                          : `Diff ${fmt(maxVariance)}`}
                    </StatusBadge>
                    {costCenterId !== "ALL" && (
                      <StatusBadge tone="info">
                        {isAr ? "مصفّى بمركز تكلفة" : "Cost Center Filtered"}
                      </StatusBadge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {costCenterId !== "ALL"
                      ? isAr
                        ? "ملاحظة: عند التصفية بمركز تكلفة، قد يظهر فرق توازن لأن بعض سطور القيد المقابلة (مثل الصندوق أو الذمم) غير مرتبطة بمركز تكلفة."
                        : "Note: Cost center filtering may show a variance when offsetting lines have no cost center."
                      : isAr
                        ? "تم التحقق بشكل مستقل من توازن الأرصدة الافتتاحية وحركة الفترة والأرصدة الختامية ضمن دقة العملة المعتمدة."
                        : "Opening, movement, and closing balances are independently verified within currency precision."}
                  </p>
                </div>
              </div>

              {/* Three independent checks */}
              <div className="grid grid-cols-3 gap-2 text-xs">
                {[
                  {
                    key: "opening",
                    label: isAr ? "الافتتاحي" : "Opening",
                    check: totals.opening,
                  },
                  {
                    key: "movement",
                    label: isAr ? "الحركة" : "Movement",
                    check: totals.movement,
                  },
                  {
                    key: "closing",
                    label: isAr ? "الختامي" : "Closing",
                    check: totals.closing,
                  },
                ].map((item) => (
                  <div
                    key={item.key}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-center",
                      item.check.isBalanced
                        ? "border-emerald-500/25 bg-emerald-500/5"
                        : "border-rose-500/35 bg-rose-500/10",
                    )}
                  >
                    <div className="flex items-center justify-center gap-1 text-[11px] font-semibold text-muted-foreground">
                      {item.check.isBalanced ? (
                        <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <XCircle className="h-3 w-3 text-rose-500" />
                      )}
                      <span>{item.label}</span>
                    </div>
                    <div
                      className={cn(
                        "mt-0.5 font-mono text-[11px] font-bold tabular-nums",
                        item.check.isBalanced
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400",
                      )}
                    >
                      {item.check.isBalanced
                        ? isAr
                          ? "فارق 0"
                          : "0 diff"
                        : `Δ ${fmt(item.check.difference)}`}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {totals.hasDirectPostingsOnSummary && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {isAr
                    ? "تنبيه: توجد قيود مرحّلة مباشرة على حسابات رئيسية تجميعية؛ تم احتسابها مرة واحدة فقط في الإجمالي دون تكرار."
                    : "Notice: Direct postings exist on summary accounts; counted once in totals without duplication."}
                </span>
              </div>
            )}
          </div>
        )}

        {/* 2. Eight Summary KPI Cards (reusing DashboardStatCard -> VortexMetricCard) */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <DashboardStatCard
            title={isAr ? "إجمالي الافتتاحي المدين" : "Opening Debit"}
            value={loading ? "—" : fmt(totals.opening.debit)}
            subtitle={isAr ? "أرصدة ما قبل الفترة" : "Prior to period start"}
            icon={<ArrowDownLeft />}
            tone="sky"
            loading={loading}
          />
          <DashboardStatCard
            title={isAr ? "إجمالي الافتتاحي الدائن" : "Opening Credit"}
            value={loading ? "—" : fmt(totals.opening.credit)}
            subtitle={
              totals.opening.isBalanced
                ? isAr
                  ? "متوازن مع المدين"
                  : "Balanced"
                : `${isAr ? "فارق" : "Diff"}: ${fmt(totals.opening.difference)}`
            }
            icon={<ArrowUpRight />}
            tone={totals.opening.isBalanced ? "sky" : "rose"}
            loading={loading}
          />
          <DashboardStatCard
            title={isAr ? "إجمالي الحركة المدينة" : "Movement Debit"}
            value={loading ? "—" : fmt(totals.movement.debit)}
            subtitle={periodLabel}
            icon={<ArrowDownLeft />}
            tone="amber"
            loading={loading}
          />
          <DashboardStatCard
            title={isAr ? "إجمالي الحركة الدائنة" : "Movement Credit"}
            value={loading ? "—" : fmt(totals.movement.credit)}
            subtitle={
              totals.movement.isBalanced
                ? isAr
                  ? "متوازن مع الحركة المدينة"
                  : "Balanced"
                : `${isAr ? "فارق" : "Diff"}: ${fmt(totals.movement.difference)}`
            }
            icon={<ArrowUpRight />}
            tone={totals.movement.isBalanced ? "amber" : "rose"}
            loading={loading}
          />
          <DashboardStatCard
            title={isAr ? "إجمالي الختامي المدين" : "Closing Debit"}
            value={loading ? "—" : fmt(totals.closing.debit)}
            subtitle={isAr ? "الرصيد الصافي الختامي" : "Net closing debit"}
            icon={<ArrowDownLeft />}
            tone="emerald"
            loading={loading}
          />
          <DashboardStatCard
            title={isAr ? "إجمالي الختامي الدائن" : "Closing Credit"}
            value={loading ? "—" : fmt(totals.closing.credit)}
            subtitle={isAr ? "الرصيد الصافي الختامي" : "Net closing credit"}
            icon={<ArrowUpRight />}
            tone="emerald"
            loading={loading}
          />
          <DashboardStatCard
            title={isAr ? "فرق التوازن (الختامي)" : "Closing Balance Diff"}
            value={loading ? "—" : fmt(totals.closing.difference)}
            subtitle={
              totals.isAllBalanced
                ? isAr
                  ? "جميع المستويات متوازنة"
                  : "All levels balanced"
                : isAr
                  ? `افتتاحي: ${fmt(totals.opening.difference)} | حركة: ${fmt(totals.movement.difference)}`
                  : `Open: ${fmt(totals.opening.difference)} | Mov: ${fmt(totals.movement.difference)}`
            }
            icon={<Scale />}
            tone={totals.isAllBalanced ? "emerald" : "rose"}
            highlight={!loading && !totals.isAllBalanced}
            loading={loading}
          />
          <DashboardStatCard
            title={isAr ? "عدد الحسابات المعروضة" : "Displayed Accounts"}
            value={loading ? "—" : toSystemDigits(String(displayedNodes.length))}
            subtitle={
              loading
                ? undefined
                : isAr
                  ? `من أصل ${toSystemDigits(String(totals.totalAccountCount))} حساب نشط`
                  : `Out of ${totals.totalAccountCount} active`
            }
            icon={<Hash />}
            tone="primary"
            loading={loading}
          />
        </div>

        {/* 3. Filters Toolbar */}
        <div className="panel-elevated p-3 sm:p-4 space-y-3">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="w-full sm:w-64">
                <VortexSearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder={
                    isAr ? "بحث برمز أو اسم الحساب..." : "Search code or account name..."
                  }
                />
              </div>

              <PeriodControl
                from={fromDate}
                to={toDate}
                lang={lang}
                onChange={(next) => {
                  setFromDate(next.from);
                  setToDate(next.to);
                }}
              />

              <div className="w-full sm:w-64">
                <AccountPicker
                  accounts={accountOptions}
                  value={selectedAccountCode}
                  onChange={setSelectedAccountCode}
                  lang={lang}
                />
              </div>

              <Select value={accountType} onValueChange={setAccountType}>
                <SelectTrigger className="h-9 w-full sm:w-40 text-xs">
                  <SelectValue placeholder={isAr ? "نوع الحساب" : "Account type"} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">{isAr ? "كل الأنواع" : "All types"}</SelectItem>
                  <SelectItem value="ASSET">{isAr ? "أصول" : "Assets"}</SelectItem>
                  <SelectItem value="LIABILITY">{isAr ? "خصوم" : "Liabilities"}</SelectItem>
                  <SelectItem value="EQUITY">{isAr ? "حقوق ملكية" : "Equity"}</SelectItem>
                  <SelectItem value="REVENUE">{isAr ? "إيرادات" : "Revenue"}</SelectItem>
                  <SelectItem value="EXPENSE">{isAr ? "مصروفات" : "Expenses"}</SelectItem>
                </SelectContent>
              </Select>

              {costCenters.length > 0 && (
                <Select value={costCenterId} onValueChange={setCostCenterId}>
                  <SelectTrigger className="h-9 w-full sm:w-44 text-xs">
                    <SelectValue placeholder={isAr ? "مركز التكلفة" : "Cost center"} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">
                      {isAr ? "كل مراكز التكلفة" : "All cost centers"}
                    </SelectItem>
                    {costCenters.map((cc) => (
                      <SelectItem key={cc.id} value={cc.id}>
                        {cc.name_ar || cc.name || cc.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={expandAll}
                className="h-8 gap-1 text-xs"
                title={isAr ? "توسيع كل الحسابات" : "Expand all"}
              >
                <FolderTree className="h-3.5 w-3.5" />
                {isAr ? "توسيع الكل" : "Expand"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={collapseAll}
                className="h-8 gap-1 text-xs"
                title={isAr ? "طي الحسابات الرئيسية" : "Collapse all"}
              >
                <Layers className="h-3.5 w-3.5" />
                {isAr ? "طي الكل" : "Collapse"}
              </Button>
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={resetFilters}
                  className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {isAr ? "إعادة ضبط" : "Reset"}
                </Button>
              )}
            </div>
          </div>

          {/* Quick filter chips */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/50">
            <button
              type="button"
              onClick={() => setOnlyWithMovement((v) => !v)}
              className={chipClass(onlyWithMovement)}
            >
              {isAr ? "ذو حركة في الفترة فقط" : "With movement only"}
            </button>
            <button
              type="button"
              onClick={() => setOnlyWithBalance((v) => !v)}
              className={chipClass(onlyWithBalance)}
            >
              {isAr ? "ذو رصيد ختامي فقط" : "With closing balance"}
            </button>
            <button
              type="button"
              onClick={() => setHideZeroRows((v) => !v)}
              className={chipClass(hideZeroRows)}
            >
              {hideZeroRows
                ? isAr
                  ? "إخفاء الحسابات الصفرية"
                  : "Zero balances hidden"
                : isAr
                  ? "إظهار الحسابات الصفرية"
                  : "Showing zero balances"}
            </button>

            <div className="ms-auto flex items-center gap-1">
              {(
                [
                  { id: "ALL", ar: "شجري (الكل)", en: "Tree (All)" },
                  { id: "POSTABLE", ar: "الفرعية فقط", en: "Postable only" },
                  { id: "SUMMARY", ar: "الرئيسية فقط", en: "Summary only" },
                ] as const
              ).map((lvl) => (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => setAccountLevel(lvl.id)}
                  className={chipClass(accountLevel === lvl.id)}
                >
                  {isAr ? lvl.ar : lvl.en}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 4. Trial Balance Table / States */}
        <div className="panel-elevated p-3 sm:p-4">
          {foreignState === "error" && !error && (
            <p
              role="status"
              className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
            >
              {isAr
                ? "تعذّر تحميل الأرصدة بالعملات الأصلية؛ الأرصدة بالعملة الأساسية أدناه صحيحة."
                : "Could not load original-currency balances; base-currency balances are unaffected."}
            </p>
          )}

          {loading ? (
            <div className="space-y-2 py-6">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div key={idx} className="h-10 w-full animate-pulse rounded-lg bg-muted/50" />
              ))}
            </div>
          ) : error ? (
            <ReportErrorState
              error={
                permissionDenied
                  ? isAr
                    ? "ليس لديك صلاحية الوصول إلى بيانات دفتر الأستاذ العام وميزان المراجعة."
                    : "You do not have permission to view General Ledger / Trial Balance data."
                  : error
              }
              onRetry={() => void loadLedgerData()}
            />
          ) : displayedNodes.length === 0 ? (
            <ReportEmptyState
              title={
                hasActiveFilters
                  ? isAr
                    ? "لا توجد حسابات مطابقة للفلاتر المحددة"
                    : "No accounts match the selected filters"
                  : isAr
                    ? "لا قيود مرحّلة بعد"
                    : "No posted entries yet"
              }
              description={
                hasActiveFilters
                  ? isAr
                    ? "جرّب توسيع الفترة الزمنية أو إظهار الحسابات الصفرية أو مسح الفلاتر."
                    : "Try widening the date range, showing zero-balance rows, or resetting filters."
                  : isAr
                    ? "ميزان المراجعة فارغ لأن دفتر الأستاذ العام لا يحتوي على قيود مرحّلة ضمن هذه الفترة."
                    : "The trial balance is empty because there are no posted entries in this period."
              }
              onResetFilters={hasActiveFilters ? resetFilters : undefined}
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border/60">
              <Table className="min-w-[980px]">
                <TableHeader>
                  {/* Group Header Row */}
                  <TableRow className="bg-muted/40 border-b border-border/70">
                    <TableHead
                      colSpan={3}
                      className="text-center text-xs font-bold text-foreground border-e border-border/60"
                    >
                      {isAr ? "الحساب المحاسبي" : "Account"}
                    </TableHead>
                    <TableHead
                      colSpan={2}
                      className="text-center text-xs font-bold text-sky-600 dark:text-sky-400 border-e border-border/60 bg-sky-500/[0.04]"
                    >
                      {isAr ? "الأرصدة الافتتاحية" : "Opening Balances"}
                    </TableHead>
                    <TableHead
                      colSpan={2}
                      className="text-center text-xs font-bold text-amber-600 dark:text-amber-400 border-e border-border/60 bg-amber-500/[0.04]"
                    >
                      {isAr ? "حركة الفترة" : "Period Movement"}
                    </TableHead>
                    <TableHead
                      colSpan={2}
                      className="text-center text-xs font-bold text-emerald-600 dark:text-emerald-400 border-e border-border/60 bg-emerald-500/[0.04]"
                    >
                      {isAr ? "الأرصدة الختامية" : "Closing Balances"}
                    </TableHead>
                    <TableHead className="text-center text-xs font-bold text-muted-foreground">
                      {isAr ? "عملات أصلية" : "Original FX"}
                    </TableHead>
                  </TableRow>

                  {/* Column Header Row */}
                  <TableRow className="bg-muted/20 text-[11px]">
                    <TableHead className="w-28 sticky start-0 bg-card z-10">
                      <button
                        type="button"
                        onClick={() => toggleSort("code")}
                        className="inline-flex items-center gap-1 font-bold hover:text-primary"
                      >
                        {isAr ? "الرمز" : "Code"}
                        <SortIcon field="code" />
                      </button>
                    </TableHead>
                    <TableHead className="min-w-[210px]">
                      <button
                        type="button"
                        onClick={() => toggleSort("name_ar")}
                        className="inline-flex items-center gap-1 font-bold hover:text-primary"
                      >
                        {isAr ? "اسم الحساب" : "Account Name"}
                        <SortIcon field="name_ar" />
                      </button>
                    </TableHead>
                    <TableHead className="w-28 border-e border-border/60">
                      {isAr ? "التصنيف / الحالة" : "Type / Status"}
                    </TableHead>

                    <TableHead className="text-end bg-sky-500/[0.03]">
                      <button
                        type="button"
                        onClick={() => toggleSort("opening_debit")}
                        className="inline-flex items-center gap-1 font-semibold hover:text-primary"
                      >
                        {isAr ? "مدين" : "Debit"}
                        <SortIcon field="opening_debit" />
                      </button>
                    </TableHead>
                    <TableHead className="text-end border-e border-border/60 bg-sky-500/[0.03]">
                      <button
                        type="button"
                        onClick={() => toggleSort("opening_credit")}
                        className="inline-flex items-center gap-1 font-semibold hover:text-primary"
                      >
                        {isAr ? "دائن" : "Credit"}
                        <SortIcon field="opening_credit" />
                      </button>
                    </TableHead>

                    <TableHead className="text-end bg-amber-500/[0.03]">
                      <button
                        type="button"
                        onClick={() => toggleSort("movement_debit")}
                        className="inline-flex items-center gap-1 font-semibold hover:text-primary"
                      >
                        {isAr ? "مدين" : "Debit"}
                        <SortIcon field="movement_debit" />
                      </button>
                    </TableHead>
                    <TableHead className="text-end border-e border-border/60 bg-amber-500/[0.03]">
                      <button
                        type="button"
                        onClick={() => toggleSort("movement_credit")}
                        className="inline-flex items-center gap-1 font-semibold hover:text-primary"
                      >
                        {isAr ? "دائن" : "Credit"}
                        <SortIcon field="movement_credit" />
                      </button>
                    </TableHead>

                    <TableHead className="text-end bg-emerald-500/[0.03]">
                      <button
                        type="button"
                        onClick={() => toggleSort("closing_debit")}
                        className="inline-flex items-center gap-1 font-semibold hover:text-primary"
                      >
                        {isAr ? "مدين" : "Debit"}
                        <SortIcon field="closing_debit" />
                      </button>
                    </TableHead>
                    <TableHead className="text-end border-e border-border/60 bg-emerald-500/[0.03]">
                      <button
                        type="button"
                        onClick={() => toggleSort("closing_credit")}
                        className="inline-flex items-center gap-1 font-semibold hover:text-primary"
                      >
                        {isAr ? "دائن" : "Credit"}
                        <SortIcon field="closing_credit" />
                      </button>
                    </TableHead>

                    <TableHead className="text-end">
                      {isAr ? "بالعملة الأصلية" : "Original Currency"}
                    </TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {displayedNodes.map((row) => {
                    const isCollapsed = collapsedCodes.has(row.code);
                    const indentPx =
                      accountLevel === "POSTABLE" || search.trim()
                        ? 0
                        : Math.max(0, row.level - 1) * 16;

                    return (
                      <TableRow
                        key={row.code}
                        className={cn(
                          "transition-colors hover:bg-surface-2/60",
                          row.is_summary && "bg-muted/25 font-semibold",
                        )}
                      >
                        <TableCell className="sticky start-0 bg-card/95 backdrop-blur-xs font-mono text-xs font-bold text-primary">
                          <div className="flex items-center gap-1">
                            {row.has_children && accountLevel !== "POSTABLE" && !search.trim() ? (
                              <button
                                type="button"
                                onClick={() => toggleCollapse(row.code)}
                                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                aria-label={isCollapsed ? "توسيع" : "طي"}
                              >
                                {isCollapsed ? (
                                  isRtl ? (
                                    <ChevronLeft className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  )
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                              </button>
                            ) : (
                              <span className="w-4.5 shrink-0" />
                            )}
                            <span>{toSystemDigits(row.code)}</span>
                          </div>
                        </TableCell>

                        <TableCell className="text-xs">
                          <div
                            className="flex items-center justify-between gap-2"
                            style={{ paddingInlineStart: `${indentPx}px` }}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                void navigate({
                                  to: "/general-ledger",
                                  search: { accountCode: row.code },
                                })
                              }
                              className={cn(
                                "group inline-flex items-center gap-1.5 text-start hover:text-primary transition-colors",
                                row.is_summary ? "font-bold text-foreground" : "font-medium",
                              )}
                              title={isAr ? "فتح كشف حساب في دفتر الأستاذ" : "Open General Ledger"}
                            >
                              <span>{row.name_ar}</span>
                              <ExternalLink className="h-3 w-3 opacity-0 group-hover:opacity-70 transition-opacity" />
                            </button>

                            {row.has_direct_postings_on_summary && (
                              <StatusBadge tone="warning" size="sm">
                                {isAr ? "ترحيل مباشر" : "Direct post"}
                              </StatusBadge>
                            )}
                          </div>
                        </TableCell>

                        <TableCell className="border-e border-border/50">
                          <div className="flex flex-wrap items-center gap-1">
                            <StatusBadge tone={row.is_summary ? "primary" : "neutral"} size="sm">
                              {typeLabel(row.account_type)}
                            </StatusBadge>
                            {!row.has_movement && !row.is_zero_all && (
                              <StatusBadge tone="warning" size="sm">
                                {isAr ? "بلا حركة" : "No mov."}
                              </StatusBadge>
                            )}
                          </div>
                        </TableCell>

                        <TableCell className="text-end text-xs">
                          {renderMoneyCell(row.opening_debit, "text-sky-600 dark:text-sky-400")}
                        </TableCell>
                        <TableCell className="text-end text-xs border-e border-border/50">
                          {renderMoneyCell(row.opening_credit, "text-sky-600 dark:text-sky-400")}
                        </TableCell>

                        <TableCell className="text-end text-xs">
                          {renderMoneyCell(
                            row.movement_debit,
                            "text-amber-600 dark:text-amber-400",
                          )}
                        </TableCell>
                        <TableCell className="text-end text-xs border-e border-border/50">
                          {renderMoneyCell(
                            row.movement_credit,
                            "text-amber-600 dark:text-amber-400",
                          )}
                        </TableCell>

                        <TableCell className="text-end text-xs">
                          {renderMoneyCell(
                            row.closing_debit,
                            "text-rose-500 dark:text-rose-400 font-semibold",
                          )}
                        </TableCell>
                        <TableCell className="text-end text-xs border-e border-border/50">
                          {renderMoneyCell(
                            row.closing_credit,
                            "text-emerald-600 dark:text-emerald-400 font-semibold",
                          )}
                        </TableCell>

                        <TableCell className="text-end">
                          {foreignByAccount.get(row.code)?.length ? (
                            <div className="flex flex-col items-end gap-0.5 font-mono text-[11px] tabular-nums">
                              {foreignByAccount.get(row.code)!.map((c: any) => (
                                <span key={c.currencyCode} className="whitespace-nowrap">
                                  {money(c.originalBalance, c.currencyCode)}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">
                              {foreignState === "error" ? "!" : baseCurrencyCode}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}

                  {/* Totals Row (No double-counting of summary + child rows) */}
                  <TableRow className="border-t-2 border-border bg-surface-2/60 font-bold">
                    <TableCell
                      colSpan={3}
                      className="text-end text-xs sm:text-sm border-e border-border/60"
                    >
                      {hasActiveFilters
                        ? isAr
                          ? "إجمالي الحسابات المعروضة (بدون تكرار):"
                          : "Filtered Total (No double-count):"
                        : isAr
                          ? "الإجمالي الكلي لميزان المراجعة:"
                          : "Grand Total:"}
                    </TableCell>
                    <TableCell className="text-end font-mono text-xs text-sky-600 dark:text-sky-400 tabular-nums">
                      {fmt(visibleTotals.opening.debit)}
                    </TableCell>
                    <TableCell className="text-end font-mono text-xs text-sky-600 dark:text-sky-400 border-e border-border/60 tabular-nums">
                      {fmt(visibleTotals.opening.credit)}
                    </TableCell>
                    <TableCell className="text-end font-mono text-xs text-amber-600 dark:text-amber-400 tabular-nums">
                      {fmt(visibleTotals.movement.debit)}
                    </TableCell>
                    <TableCell className="text-end font-mono text-xs text-amber-600 dark:text-amber-400 border-e border-border/60 tabular-nums">
                      {fmt(visibleTotals.movement.credit)}
                    </TableCell>
                    <TableCell className="text-end font-mono text-xs sm:text-sm text-rose-500 tabular-nums">
                      {fmt(visibleTotals.closing.debit)}
                    </TableCell>
                    <TableCell className="text-end font-mono text-xs sm:text-sm text-emerald-500 border-e border-border/60 tabular-nums">
                      {fmt(visibleTotals.closing.credit)}
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
        </div>

        {/* 5. Financial Integrity & Subledger Reconciliation Report */}
        {canViewReconciliation && (
          <div className="panel-elevated p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
              <div className="flex items-center gap-3">
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                    recon?.overallStatus === "matched"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
                  )}
                >
                  {recon?.overallStatus === "matched" ? (
                    <ShieldCheck className="h-5 w-5" />
                  ) : (
                    <AlertTriangle className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-sm text-foreground">
                      {isAr
                        ? "تقرير مطابقة السجلات التشغيلية مع دفتر الأستاذ العام"
                        : "Operational Subledgers vs General Ledger Reconciliation"}
                    </h3>
                    {recon && (
                      <StatusBadge
                        tone={recon.overallStatus === "matched" ? "success" : "warning"}
                        dot
                      >
                        {recon.overallStatus === "matched"
                          ? isAr
                            ? "جميع الدفاتر متطابقة"
                            : "All Matched"
                          : isAr
                            ? `${toSystemDigits(String(recon.mismatchCount))} تنبيه مطابقة`
                            : `${recon.mismatchCount} issue(s)`}
                      </StatusBadge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {isAr
                      ? "مطابقة العملاء (1211)، الموردين (2111)، طبقات المخزون (1311–1315)، وسلامة ربط الصناديق والبنوك"
                      : "Reconciles Receivables (1211), Payables (2111), Inventory Layers (1311–1315), and Treasury Vessels"}
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void loadReconciliation()}
                disabled={reconLoading}
                className="gap-2"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${reconLoading ? "animate-spin" : ""}`} />
                {isAr ? "تحديث المطابقة" : "Refresh"}
              </Button>
            </div>

            {reconError ? (
              <ReportErrorState error={reconError} onRetry={() => void loadReconciliation()} />
            ) : !recon ? (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div key={idx} className="h-24 animate-pulse rounded-xl bg-muted/50" />
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Summary KPI Strip using DashboardStatCard */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <DashboardStatCard
                    title={isAr ? "بنود تحتاج مطابقة" : "Reconciliation Issues"}
                    value={toSystemDigits(String(recon.mismatchCount))}
                    subtitle={
                      recon.overallStatus === "matched"
                        ? isAr
                          ? "جميع الدفاتر متطابقة"
                          : "All ledgers matched"
                        : isAr
                          ? "يوجد انحراف يتطلب المراجعة"
                          : "Mismatch detected"
                    }
                    icon={<ShieldCheck />}
                    tone={recon.overallStatus === "matched" ? "emerald" : "amber"}
                    loading={reconLoading}
                  />
                  <DashboardStatCard
                    title={isAr ? "فارق الذمم (1211 / 2111)" : "Parties Delta (1211 / 2111)"}
                    value={fmt(
                      Math.abs(recon.parties.receivables.deltaSubledgerVsGl) +
                        Math.abs(recon.parties.payables.deltaSubledgerVsGl),
                    )}
                    subtitle={
                      isAr
                        ? `عملاء: ${recon.parties.receivables.status === "matched" ? "متطابق" : "فارق"} | موردون: ${recon.parties.payables.status === "matched" ? "متطابق" : "فارق"}`
                        : `AR: ${recon.parties.receivables.status} | AP: ${recon.parties.payables.status}`
                    }
                    icon={<Users />}
                    tone={
                      recon.parties.receivables.status === "matched" &&
                      recon.parties.payables.status === "matched"
                        ? "emerald"
                        : "rose"
                    }
                    loading={reconLoading}
                  />
                  <DashboardStatCard
                    title={isAr ? "فارق المخزون (1311–1315)" : "Inventory Delta"}
                    value={fmt(recon.inventory.totalDelta)}
                    subtitle={
                      recon.inventory.status === "matched"
                        ? isAr
                          ? "طبقات التكلفة مطابقة للأستاذ"
                          : "Cost layers match GL"
                        : isAr
                          ? "انحراف بين الطبقات والأستاذ"
                          : "Layers vs GL mismatch"
                    }
                    icon={<Boxes />}
                    tone={recon.inventory.status === "matched" ? "emerald" : "rose"}
                    loading={reconLoading}
                  />
                  <DashboardStatCard
                    title={isAr ? "الأوعية المالية النشطة" : "Treasury Vessels"}
                    value={toSystemDigits(String(recon.treasury.vessels.length))}
                    subtitle={
                      recon.treasury.status === "healthy"
                        ? isAr
                          ? "جميع الأوعية مربوطة بشكل سليم"
                          : "All vessels linked cleanly"
                        : isAr
                          ? "توجد أوعية تحتاج مراجعة الربط"
                          : "Some vessels need attention"
                    }
                    icon={<Landmark />}
                    tone={recon.treasury.status === "healthy" ? "sky" : "amber"}
                    loading={reconLoading}
                  />
                </div>

                {/* Parties Cards */}
                <div className="grid gap-3 md:grid-cols-2">
                  {[
                    {
                      title: isAr ? "الذمم المدينة — العملاء (1211)" : "Receivables (1211)",
                      data: recon.parties.receivables,
                    },
                    {
                      title: isAr ? "الذمم الدائنة — الموردون (2111)" : "Payables (2111)",
                      data: recon.parties.payables,
                    },
                  ].map((party) => (
                    <div
                      key={party.data.accountCode}
                      className={cn(
                        "rounded-xl border p-3.5 text-xs space-y-2.5",
                        party.data.status === "matched"
                          ? "border-emerald-500/25 bg-emerald-500/[0.03]"
                          : "border-rose-500/35 bg-rose-500/[0.05]",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-border/40 pb-2">
                        <button
                          type="button"
                          onClick={() =>
                            void navigate({
                              to: "/general-ledger",
                              search: { accountCode: party.data.accountCode },
                            })
                          }
                          className="inline-flex items-center gap-1.5 font-bold text-foreground hover:text-primary transition-colors"
                        >
                          <span>{party.title}</span>
                          <ExternalLink className="h-3 w-3 opacity-60" />
                        </button>
                        <StatusBadge
                          tone={party.data.status === "matched" ? "success" : "danger"}
                          dot
                        >
                          {party.data.status === "matched"
                            ? isAr
                              ? "متطابق"
                              : "Matched"
                            : isAr
                              ? "يوجد فارق"
                              : "Mismatch"}
                        </StatusBadge>
                      </div>
                      <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                        <div className="rounded-lg bg-background/60 p-2 border border-border/40">
                          <div className="text-[10.5px] font-sans text-muted-foreground">
                            {isAr ? "بطاقات الأطراف" : "Subledger Table"}
                          </div>
                          <div className="mt-0.5 font-semibold">
                            {fmt(party.data.subledgerTableBalance)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-background/60 p-2 border border-border/40">
                          <div className="text-[10.5px] font-sans text-muted-foreground">
                            {isAr ? "كشوف الدفتر" : "Ledger Entries"}
                          </div>
                          <div className="mt-0.5 font-semibold">
                            {fmt(party.data.ledgerEntriesBalance)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-background/60 p-2 border border-border/40">
                          <div className="text-[10.5px] font-sans text-muted-foreground">
                            {isAr ? "دفتر الأستاذ" : "GL Balance"}
                          </div>
                          <div className="mt-0.5 font-semibold">{fmt(party.data.glBalance)}</div>
                        </div>
                      </div>
                      {party.data.status !== "matched" && (
                        <div className="rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-mono text-rose-600 dark:text-rose-400">
                          Δ Subledger–GL: {fmt(party.data.deltaSubledgerVsGl)} | Δ Ledger–GL:{" "}
                          {fmt(party.data.deltaLedgerVsGl)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Inventory & Treasury Tables side by side on wide screens */}
                <div className="grid gap-4 xl:grid-cols-2">
                  <div className="overflow-x-auto rounded-xl border border-border/60">
                    <div className="flex items-center justify-between bg-muted/30 px-3 py-2 border-b border-border/60">
                      <span className="text-xs font-bold text-foreground">
                        {isAr ? "مطابقة حسابات المخزون" : "Inventory Accounts Reconciliation"}
                      </span>
                      <StatusBadge
                        tone={recon.inventory.status === "matched" ? "success" : "danger"}
                      >
                        {recon.inventory.status === "matched"
                          ? isAr
                            ? "متطابق"
                            : "Matched"
                          : isAr
                            ? "يوجد فارق"
                            : "Mismatch"}
                      </StatusBadge>
                    </div>
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/15 text-[11px]">
                          <TableHead>{isAr ? "حساب المخزون" : "Inventory GL"}</TableHead>
                          <TableHead className="text-end">
                            {isAr ? "طبقات التكلفة" : "Cost Layers"}
                          </TableHead>
                          <TableHead className="text-end">
                            {isAr ? "رصيد الأستاذ" : "GL Balance"}
                          </TableHead>
                          <TableHead className="text-end">{isAr ? "الفارق" : "Delta"}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {recon.inventory.accounts.map((row) => (
                          <TableRow key={row.accountCode} className="hover:bg-surface-2/50">
                            <TableCell className="text-xs font-medium">
                              <button
                                type="button"
                                onClick={() =>
                                  void navigate({
                                    to: "/general-ledger",
                                    search: { accountCode: row.accountCode },
                                  })
                                }
                                className="inline-flex items-center gap-1.5 hover:text-primary transition-colors"
                              >
                                <span className="font-mono text-primary font-bold">
                                  {row.accountCode}
                                </span>
                                <span>{row.accountNameAr}</span>
                              </button>
                            </TableCell>
                            <TableCell className="text-end font-mono text-xs tabular-nums">
                              {fmt(row.layersValue)}
                            </TableCell>
                            <TableCell className="text-end font-mono text-xs tabular-nums">
                              {fmt(row.glBalance)}
                            </TableCell>
                            <TableCell className="text-end font-mono text-xs font-bold tabular-nums">
                              <StatusBadge tone={row.status === "matched" ? "success" : "danger"}>
                                {fmt(row.delta)}
                              </StatusBadge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-border/60">
                    <div className="flex items-center justify-between bg-muted/30 px-3 py-2 border-b border-border/60">
                      <span className="text-xs font-bold text-foreground">
                        {isAr ? "سلامة ربط الصناديق والبنوك" : "Treasury Vessels Integrity"}
                      </span>
                      <StatusBadge
                        tone={recon.treasury.status === "healthy" ? "success" : "warning"}
                      >
                        {recon.treasury.status === "healthy"
                          ? isAr
                            ? "سليم"
                            : "Healthy"
                          : isAr
                            ? "يحتاج مراجعة"
                            : "Warning"}
                      </StatusBadge>
                    </div>
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/15 text-[11px]">
                          <TableHead>{isAr ? "الوعاء (صندوق / بنك)" : "Vessel"}</TableHead>
                          <TableHead>{isAr ? "الحساب المرتبط" : "Linked GL"}</TableHead>
                          <TableHead className="text-end">
                            {isAr ? "رصيد الأستاذ" : "GL Balance"}
                          </TableHead>
                          <TableHead>{isAr ? "الحالة" : "Status"}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {recon.treasury.vessels.map((v) => (
                          <TableRow key={`${v.kind}-${v.id}`} className="hover:bg-surface-2/50">
                            <TableCell className="text-xs font-medium">
                              {v.nameAr}{" "}
                              <span className="text-[11px] text-muted-foreground">
                                (
                                {v.kind === "cashbox"
                                  ? isAr
                                    ? "صندوق"
                                    : "Cash"
                                  : isAr
                                    ? "بنك"
                                    : "Bank"}
                                )
                              </span>
                            </TableCell>
                            <TableCell className="text-xs font-mono">
                              {v.accountCode ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void navigate({
                                      to: "/general-ledger",
                                      search: { accountCode: v.accountCode! },
                                    })
                                  }
                                  className="hover:text-primary transition-colors text-start"
                                >
                                  {v.accountCode} — {v.accountNameAr}
                                </button>
                              ) : (
                                "—"
                              )}
                            </TableCell>
                            <TableCell className="text-end font-mono text-xs tabular-nums">
                              {fmt(v.glBalance)}
                            </TableCell>
                            <TableCell className="text-xs">
                              {v.status === "healthy" ? (
                                <StatusBadge tone="success">
                                  {isAr ? "سليم" : "Healthy"}
                                </StatusBadge>
                              ) : (
                                <StatusBadge tone="warning">{v.issueFlags.join(", ")}</StatusBadge>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
