import { ModuleGuard } from "@/lib/modules";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { printReport } from "@/lib/pdf";
import { exportToCSV } from "@/lib/excel-export";
import { Button } from "@/components/ui/button";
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
  Scale,
  FileSpreadsheet,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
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

/**
 * T-13: ميزان المراجعة من دفتر الأستاذ — لا من جداول تشغيلية.
 *
 * المصدر الوحيد: عرض `trial_balance` في القاعدة، وهو مشتق من سطور
 * journal_lines للقيود POSTED/REVERSED (العكس يقابل الأصل فيتصافران).
 * الأكواد هي أكواد دليل الحسابات الحقيقية (1101، 1211، 1311…) لا أكواد مُختلقة.
 */

export const Route = createFileRoute("/_app/trial-balance")({
  head: () => ({ meta: [{ title: "ميزان المراجعة — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <TrialBalancePage />
    </ModuleGuard>
  ),
});

interface TrialBalanceRow {
  code: string;
  name_ar: string;
  account_type: string;
  total_debit: number;
  total_credit: number;
  balance: number;
  natural_balance: number;
}

function TrialBalancePage() {
  const { t, lang } = useI18n();
  const { hasRole } = useAuth();
  const canViewReconciliation = hasRole("accountant");
  const displayCurrency = useDisplayCurrency();
  const [rows, setRows] = useState<TrialBalanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recon, setRecon] = useState<
    Awaited<ReturnType<typeof nestApi.reports.getFinancialReconciliation>>["reconciliation"] | null
  >(null);
  const [reconLoading, setReconLoading] = useState(false);
  // E9: عمود العملة — الأرصدة الأصلية للعملات غير الأساسية لكل حساب.
  const { currencyCode: baseCurrencyCode } = useCompanyCurrency();
  const [foreignByAccount, setForeignByAccount] = useState<Map<string, AccountCurrencyBalance[]>>(
    () => new Map(),
  );
  const [foreignState, setForeignState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [reconError, setReconError] = useState<string | null>(null);

  const loadTrialBalance = useCallback(async () => {
    setLoading(true);
    setError(null);

    const { data, error: qErr } = await supabase
      .from("trial_balance" as never)
      .select("code,name_ar,account_type,total_debit,total_credit,balance,natural_balance")
      .order("code", { ascending: true });

    if (qErr) {
      setError(qErr.message);
      setRows([]);
    } else {
      setRows((data ?? []) as unknown as TrialBalanceRow[]);
    }
    setLoading(false);
  }, []);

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

  const loadForeignBalances = useCallback(async () => {
    if (!baseCurrencyCode) return;
    setForeignState("loading");
    const PAGE = 1000;
    const lines: Array<{
      currency_code: string | null;
      original_debit: number | null;
      original_credit: number | null;
      debit: number | null;
      credit: number | null;
      accounts: { code: string } | null;
    }> = [];
    // صفحات متتالية حتى لا يُقتطع الناتج عند حدّ الصفوف الافتراضي.
    for (let from = 0; ; from += PAGE) {
      const { data, error: qErr } = await supabase
        .from("journal_lines" as never)
        .select(
          "currency_code,original_debit,original_credit,debit,credit,accounts(code),journal_entries!inner(status)",
        )
        .in("journal_entries.status", ["POSTED", "REVERSED"])
        .not("currency_code", "is", null)
        .neq("currency_code", baseCurrencyCode)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (qErr) {
        setForeignState("error");
        return;
      }
      const batch = (data ?? []) as unknown as typeof lines;
      lines.push(...batch);
      if (batch.length < PAGE) break;
    }
    setForeignByAccount(
      aggregateForeignBalances(lines, baseCurrencyCode, (l) => l.accounts?.code ?? null),
    );
    setForeignState("ready");
  }, [baseCurrencyCode]);

  useEffect(() => {
    void loadForeignBalances();
  }, [loadForeignBalances]);

  useEffect(() => {
    void loadTrialBalance();
    void loadReconciliation();
  }, [loadTrialBalance, loadReconciliation]);

  const totals = useMemo(() => {
    const totalDebit = rows.reduce((a, r) => a + Number(r.total_debit), 0);
    const totalCredit = rows.reduce((a, r) => a + Number(r.total_credit), 0);
    const difference = Math.abs(totalDebit - totalCredit);
    return { totalDebit, totalCredit, difference, isBalanced: difference < 0.005 };
  }, [rows]);

  /** نص العملات الأصلية للحساب في الطباعة والتصدير (لا جمع بين العملات). */
  const foreignText = (code: string) =>
    (foreignByAccount.get(code) ?? [])
      .map((c) => money(c.originalBalance, c.currencyCode))
      .join(" · ");

  function handlePrintPDF() {
    printReport({
      title: lang === "ar" ? "ميزان المراجعة المحاسبي" : "Trial Balance",
      subtitle: totals.isBalanced
        ? lang === "ar"
          ? "ميزان مراجعة متوازن ومطابق بالكامل"
          : "Balanced Trial Balance"
        : lang === "ar"
          ? "يوجد فارق تسوية في الأرصدة"
          : "Variance Detected",
      date: new Date().toISOString(),
      periodLabel:
        lang === "ar" ? "من دفتر الأستاذ — تراكمي" : "From the general ledger — cumulative",
      currency: getCompanyCurrencySymbol(),
      summaryCards: [
        {
          label: lang === "ar" ? "إجمالي المدين (Debit)" : "Total Debit",
          value: money(totals.totalDebit),
          color: "#f43f5e",
        },
        {
          label: lang === "ar" ? "إجمالي الدائن (Credit)" : "Total Credit",
          value: money(totals.totalCredit),
          color: "#10b981",
        },
        {
          label: lang === "ar" ? "فارق التسوية" : "Difference",
          value: money(totals.difference),
          color: totals.isBalanced ? "#10b981" : "#f59e0b",
        },
      ],
      columns: [
        { key: "code", header: lang === "ar" ? "رمز الحساب" : "Code" },
        { key: "name_ar", header: lang === "ar" ? "اسم الحساب المحاسبي" : "Account Name" },
        { key: "account_type", header: lang === "ar" ? "التصنيف" : "Type" },
        {
          key: "total_debit",
          header: lang === "ar" ? "أرصدة مدينة (Debit)" : "Debit",
          align: "right",
          format: "money",
        },
        {
          key: "total_credit",
          header: lang === "ar" ? "أرصدة دائنة (Credit)" : "Credit",
          align: "right",
          format: "money",
        },
        {
          key: "natural_balance",
          header: lang === "ar" ? "الرصيد الطبيعي" : "Balance",
          align: "right",
          format: "money",
        },
        { key: "foreign", header: lang === "ar" ? "بالعملات الأصلية" : "Original currencies" },
      ],
      rows: rows.map((r) => ({
        code: r.code,
        name_ar: r.name_ar,
        account_type: typeLabel(r.account_type),
        total_debit: Number(r.total_debit),
        total_credit: Number(r.total_credit),
        natural_balance: Number(r.natural_balance),
        foreign: foreignText(r.code),
      })) as any,
      totalsRow: {
        code: "",
        name_ar: lang === "ar" ? "الإجمالي الكلي لميزان المراجعة" : "Grand Total",
        account_type: "",
        total_debit: totals.totalDebit,
        total_credit: totals.totalCredit,
      } as any,
      rtl: lang === "ar",
    });
  }

  function handleExportExcel() {
    exportToCSV({
      filename: `ميزان_المراجعة_${new Date().toISOString().slice(0, 10)}`,
      title: "ميزان المراجعة المحاسبي العام",
      currency: getCompanyCurrencySymbol(),
      columns: [
        { key: "code", header: "رمز الحساب" },
        { key: "name_ar", header: "اسم الحساب المحاسبي" },
        { key: "account_type", header: "تصنيف الحساب" },
        { key: "total_debit", header: "أرصدة مدينة (Debit)", format: "money" },
        { key: "total_credit", header: "أرصدة دائنة (Credit)", format: "money" },
        { key: "natural_balance", header: "الرصيد الطبيعي", format: "money" },
        { key: "foreign", header: "الأرصدة بالعملات الأصلية" },
      ],
      rows: rows.map((r) => ({
        code: r.code,
        name_ar: r.name_ar,
        account_type: typeLabel(r.account_type),
        total_debit: Number(r.total_debit),
        total_credit: Number(r.total_credit),
        natural_balance: Number(r.natural_balance),
        foreign: foreignText(r.code),
      })) as any,
      totalsRow: {
        code: "",
        name_ar: "الإجمالي الكلي لميزان المراجعة",
        account_type: "",
        total_debit: totals.totalDebit,
        total_credit: totals.totalCredit,
      } as any,
      rtl: lang === "ar",
    });
  }

  const typeLabel = (type: string) => {
    switch (type) {
      case "ASSET":
        return lang === "ar" ? "أصول" : "Asset";
      case "LIABILITY":
        return lang === "ar" ? "خصوم" : "Liability";
      case "EQUITY":
        return lang === "ar" ? "حقوق ملكية" : "Equity";
      case "REVENUE":
        return lang === "ar" ? "إيرادات" : "Revenue";
      case "EXPENSE":
        return lang === "ar" ? "مصروفات" : "Expense";
      default:
        return type;
    }
  };

  return (
    <>
      <PageHeader
        title={lang === "ar" ? "ميزان المراجعة المحاسبي" : "Trial Balance"}
        subtitle={
          lang === "ar"
            ? "مبني على القيود المرحّلة في دفتر الأستاذ — مصدر واحد للحقيقة"
            : "Built from posted journal entries — single source of truth"
        }
        actions={
          <div className="flex items-center gap-2">
            <DisplayCurrencyToggle
              displayCurrency={displayCurrency.displayCurrency}
              baseCurrency={displayCurrency.baseCurrency}
              onChange={displayCurrency.setDisplayCurrency}
              isSameCurrency={displayCurrency.isSameCurrency}
              rate={displayCurrency.rate}
              rateReady={displayCurrency.rateReady}
              isAr={lang === "ar"}
            />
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
        {/* Verification Status Card */}
        <div
          className={`panel-elevated p-4 border-l-4 ${totals.isBalanced ? "border-l-emerald-500 bg-emerald-500/5" : "border-l-amber-500 bg-amber-500/5"}`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Scale
                className={`h-6 w-6 ${totals.isBalanced ? "text-emerald-500" : "text-amber-500"}`}
              />
              <div>
                <h4 className="font-bold text-sm">
                  {totals.isBalanced
                    ? lang === "ar"
                      ? "✓ ميزان المراجعة متوازن ومطابق بالكامل"
                      : "Trial balance is fully balanced"
                    : lang === "ar"
                      ? "⚠️ يوجد فارق تسوية في الأرصدة التراكمية"
                      : "Trial balance variance detected"}
                </h4>
                <p className="text-xs text-muted-foreground">
                  {lang === "ar"
                    ? "إجمالي المدين يطابق إجمالي الدائن عبر الشجرة الحسابية"
                    : "Total debits equal total credits across all operational accounts"}
                </p>
              </div>
            </div>
            <div className="text-end">
              <div className="text-xs text-muted-foreground">
                {lang === "ar" ? "الفارق:" : "Difference:"}
              </div>
              <div className="font-mono font-bold text-sm">
                {money(displayCurrency.convert(totals.difference))}
              </div>
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="panel-elevated p-4">
          {foreignState === "error" && (
            <p
              role="status"
              className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
            >
              {lang === "ar"
                ? "تعذّر تحميل الأرصدة بالعملات الأصلية؛ الأرصدة بالعملة الأساسية أعلاه صحيحة."
                : "Could not load original-currency balances; base-currency balances are unaffected."}
            </p>
          )}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">{lang === "ar" ? "رمز الحساب" : "Code"}</TableHead>
                  <TableHead>{lang === "ar" ? "اسم الحساب المحاسبي" : "Account Name"}</TableHead>
                  <TableHead>{lang === "ar" ? "التصنيف" : "Type"}</TableHead>
                  <TableHead className="text-end text-rose-500 font-semibold">
                    {lang === "ar" ? "أرصدة مدينة (Debit)" : "Debit"}
                  </TableHead>
                  <TableHead className="text-end text-emerald-500 font-semibold">
                    {lang === "ar" ? "أرصدة دائنة (Credit)" : "Credit"}
                  </TableHead>
                  <TableHead className="text-end">{lang === "ar" ? "الرصيد" : "Balance"}</TableHead>
                  <TableHead className="text-end">
                    {lang === "ar" ? "الأرصدة بالعملات الأصلية" : "Original currency balances"}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                      {t("common.loading")}
                    </TableCell>
                  </TableRow>
                ) : error ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-rose-500 text-sm">
                      {error}
                    </TableCell>
                  </TableRow>
                ) : rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                      {lang === "ar"
                        ? "لا قيود مرحّلة بعد — الميزان فارغ لأن الدفتر فارغ"
                        : "No posted entries yet — the ledger is empty"}
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((r) => (
                    <TableRow key={r.code} className="hover:bg-surface-2/60">
                      <TableCell className="font-mono text-xs font-bold text-primary">
                        {r.code}
                      </TableCell>
                      <TableCell className="font-medium text-xs">{r.name_ar}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {typeLabel(r.account_type)}
                      </TableCell>
                      <TableCell className="text-end font-mono text-rose-400">
                        {Number(r.total_debit) !== 0
                          ? money(displayCurrency.convert(Number(r.total_debit)))
                          : "—"}
                      </TableCell>
                      <TableCell className="text-end font-mono text-emerald-400">
                        {Number(r.total_credit) !== 0
                          ? money(displayCurrency.convert(Number(r.total_credit)))
                          : "—"}
                      </TableCell>
                      <TableCell className="text-end font-mono">
                        {money(displayCurrency.convert(Number(r.natural_balance)))}
                      </TableCell>
                      <TableCell className="text-end">
                        {foreignByAccount.get(r.code)?.length ? (
                          <div className="flex flex-col items-end gap-0.5 font-mono text-[11px] tabular-nums">
                            {foreignByAccount.get(r.code)!.map((c) => (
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
                  ))
                )}
                <TableRow className="border-t-2 border-border font-bold bg-surface-2/40">
                  <TableCell colSpan={3} className="text-end text-sm">
                    {lang === "ar" ? "الإجمالي الكلي لميزان المراجعة:" : "Grand Total:"}
                  </TableCell>
                  <TableCell className="text-end font-mono text-rose-500 text-base">
                    {money(displayCurrency.convert(totals.totalDebit))}
                  </TableCell>
                  <TableCell className="text-end font-mono text-emerald-500 text-base">
                    {money(displayCurrency.convert(totals.totalCredit))}
                  </TableCell>
                  <TableCell />
                  <TableCell />
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </div>

        {/* Financial Integrity & Subledger Reconciliation Report */}
        {canViewReconciliation && (
          <div className="panel-elevated p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
              <div className="flex items-center gap-3">
                {recon?.overallStatus === "matched" ? (
                  <ShieldCheck className="h-5 w-5 text-emerald-500" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-amber-500" />
                )}
                <div>
                  <h3 className="font-bold text-sm">
                    {lang === "ar"
                      ? "تقرير مطابقة السجلات التشغيلية مع دفتر الأستاذ العام"
                      : "Operational Subledgers vs General Ledger Reconciliation"}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {lang === "ar"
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
                {lang === "ar" ? "تحديث المطابقة" : "Refresh"}
              </Button>
            </div>

            {reconError ? (
              <div className="text-xs text-rose-500 py-2">{reconError}</div>
            ) : !recon ? (
              <div className="text-xs text-muted-foreground py-4 text-center">
                {reconLoading ? t("common.loading") : "—"}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid gap-3 md:grid-cols-2">
                  {[
                    {
                      title:
                        lang === "ar" ? "الذمم المدينة — العملاء (1211)" : "Receivables (1211)",
                      data: recon.parties.receivables,
                    },
                    {
                      title: lang === "ar" ? "الذمم الدائنة — الموردون (2111)" : "Payables (2111)",
                      data: recon.parties.payables,
                    },
                  ].map((party) => (
                    <div
                      key={party.data.accountCode}
                      className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                        party.data.status === "matched"
                          ? "border-emerald-500/30 bg-emerald-500/5"
                          : "border-rose-500/40 bg-rose-500/5"
                      }`}
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span>{party.title}</span>
                        <span
                          className={
                            party.data.status === "matched" ? "text-emerald-500" : "text-rose-500"
                          }
                        >
                          {party.data.status === "matched"
                            ? lang === "ar"
                              ? "متطابق"
                              : "Matched"
                            : lang === "ar"
                              ? "يوجد فارق"
                              : "Mismatch"}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1 font-mono">
                        <div>
                          <div className="text-[11px] text-muted-foreground">
                            {lang === "ar" ? "بطاقات الأطراف" : "Subledger Table"}
                          </div>
                          <div>{money(party.data.subledgerTableBalance)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">
                            {lang === "ar" ? "كشوف الدفتر" : "Ledger Entries"}
                          </div>
                          <div>{money(party.data.ledgerEntriesBalance)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">
                            {lang === "ar" ? "دفتر الأستاذ" : "GL Balance"}
                          </div>
                          <div>{money(party.data.glBalance)}</div>
                        </div>
                      </div>
                      {party.data.status !== "matched" && (
                        <div className="text-[11px] font-mono text-rose-500 pt-1">
                          Δ Subledger-GL: {money(party.data.deltaSubledgerVsGl)} | Δ Ledger-GL:{" "}
                          {money(party.data.deltaLedgerVsGl)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{lang === "ar" ? "حساب المخزون" : "Inventory GL"}</TableHead>
                        <TableHead className="text-end">
                          {lang === "ar" ? "قيمة طبقات التكلفة" : "Cost Layers"}
                        </TableHead>
                        <TableHead className="text-end">
                          {lang === "ar" ? "رصيد الأستاذ" : "GL Balance"}
                        </TableHead>
                        <TableHead className="text-end">
                          {lang === "ar" ? "الفارق" : "Delta"}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recon.inventory.accounts.map((row) => (
                        <TableRow key={row.accountCode}>
                          <TableCell className="text-xs font-medium">
                            <span className="font-mono text-primary me-2">{row.accountCode}</span>
                            {row.accountNameAr}
                          </TableCell>
                          <TableCell className="text-end font-mono text-xs">
                            {money(row.layersValue)}
                          </TableCell>
                          <TableCell className="text-end font-mono text-xs">
                            {money(row.glBalance)}
                          </TableCell>
                          <TableCell
                            className={`text-end font-mono text-xs font-bold ${
                              row.status === "matched" ? "text-emerald-500" : "text-rose-500"
                            }`}
                          >
                            {money(row.delta)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{lang === "ar" ? "الوعاء (صندوق / بنك)" : "Vessel"}</TableHead>
                        <TableHead>{lang === "ar" ? "الحساب المرتبط" : "Linked GL"}</TableHead>
                        <TableHead className="text-end">
                          {lang === "ar" ? "رصيد الأستاذ" : "GL Balance"}
                        </TableHead>
                        <TableHead>{lang === "ar" ? "حالة الربط" : "Integrity"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recon.treasury.vessels.map((v) => (
                        <TableRow key={`${v.kind}-${v.id}`}>
                          <TableCell className="text-xs font-medium">
                            {v.nameAr}{" "}
                            <span className="text-[11px] text-muted-foreground">
                              ({v.kind === "cashbox" ? "صندوق" : "بنك"})
                            </span>
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {v.accountCode ? `${v.accountCode} — ${v.accountNameAr}` : "—"}
                          </TableCell>
                          <TableCell className="text-end font-mono text-xs">
                            {money(v.glBalance)}
                          </TableCell>
                          <TableCell className="text-xs">
                            {v.status === "healthy" ? (
                              <span className="text-emerald-500">
                                {lang === "ar" ? "سليم" : "Healthy"}
                              </span>
                            ) : (
                              <span className="text-amber-500 font-mono">
                                {v.issueFlags.join(", ")}
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
