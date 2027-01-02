import { ModuleGuard, useModules } from "@/lib/modules";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { money } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Plus,
  Wallet,
  Receipt,
  Users,
  Truck,
  Eye,
  ArrowUpRight,
  RefreshCw,
  BookOpen,
  FileSpreadsheet,
  FolderTree,
  ChevronLeft,
  ChevronRight,
  ReceiptText,
} from "lucide-react";
import { ExpenseDetailDrawer } from "@/components/expenses/expense-detail-drawer";
import {
  ExpenseStatusBadge,
  ExpensePaymentBadge,
} from "@/components/expenses/expense-status-badge";
import { fetchUnifiedExpenseStats } from "@/lib/expenses/financial-bridge";
import { listExpensesFn } from "@/functions/reports/expense-reads";
import type { ExpenseListRow } from "@/lib/expenses/types";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import {
  computeTrialBalance,
  type TrialBalanceAccountInput,
  type TrialBalanceJournalLineInput,
} from "@/lib/accounting/trial-balance";

export const Route = createFileRoute("/_app/finance")({
  head: () => ({ meta: [{ title: "Finance — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="expenses">
      <FinancePage />
    </ModuleGuard>
  ),
});

interface Stats {
  receivables: number;
  payables: number;
  expensesTotal: number;
  expensesPaid: number;
  cashIn: number;
  cashOut: number;
}

function FinancePage() {
  const { isModuleEnabled } = useModules();
  const { t, lang } = useI18n();
  const ar = lang === "ar";

  const [stats, setStats] = useState<Stats | null>(null);
  const [expenses, setExpenses] = useState<ExpenseListRow[]>([]);
  const [debtors, setDebtors] = useState<any[]>([]);
  const [creditors, setCreditors] = useState<any[]>([]);
  const [notPostedCount, setNotPostedCount] = useState(0);
  const [loading, setLoading] = useState(true);

  // Dialog and drawer states
  const [detailOpen, setDetailOpen] = useState(false);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const PAGE = 1000;

      const fetchAllAccounts = async (): Promise<TrialBalanceAccountInput[]> => {
        const out: TrialBalanceAccountInput[] = [];
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await supabase
            .from("accounts" as never)
            .select("id,code,name_ar,account_type,parent_id,is_postable,is_active")
            .eq("is_active", true)
            .order("code", { ascending: true })
            .range(from, from + PAGE - 1);
          if (error) throw error;
          const batch = (data ?? []) as unknown as TrialBalanceAccountInput[];
          out.push(...batch);
          if (batch.length < PAGE) break;
        }
        return out;
      };

      const fetchAllPostedLines = async (): Promise<TrialBalanceJournalLineInput[]> => {
        const out: TrialBalanceJournalLineInput[] = [];
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await supabase
            .from("journal_lines" as never)
            .select(
              "id,account_id,debit,credit,journal_entries!inner(entry_date,status,source_type)",
            )
            .in("journal_entries.status", ["POSTED", "REVERSED"])
            .order("id", { ascending: true })
            .range(from, from + PAGE - 1);
          if (error) throw error;
          const batch = (data ?? []) as unknown as Array<{
            id: string;
            account_id: string;
            debit: number | null;
            credit: number | null;
            journal_entries: { entry_date: string; status: string; source_type: string | null };
          }>;
          for (const row of batch) {
            out.push({
              account_id: row.account_id,
              debit: row.debit,
              credit: row.credit,
              entry_date: row.journal_entries.entry_date,
              status: row.journal_entries.status,
              source_type: row.journal_entries.source_type,
            });
          }
          if (batch.length < PAGE) break;
        }
        return out;
      };

      const [accounts, lines, expRes, expenseStats, custs, supps, ledgerStatus] = await Promise.all(
        [
          fetchAllAccounts(),
          fetchAllPostedLines(),
          listExpensesFn({
            data: {
              search: null,
              status: null,
              limit: 15,
              cursorDate: null,
              cursorId: null,
            },
          }),
          fetchUnifiedExpenseStats(),
          supabase
            .from("customers")
            .select("id,name,balance")
            .gt("balance", 0)
            .order("balance", { ascending: false })
            .limit(15),
          supabase
            .from("suppliers")
            .select("id,name,balance")
            .gt("balance", 0)
            .order("balance", { ascending: false })
            .limit(15),
          supabase
            .from("invoice_ledger_status" as never)
            .select("invoice_id")
            .eq("ledger_state", "NOT_POSTED"),
        ],
      );

      const tb = computeTrialBalance(accounts, lines);
      const cashNodes = tb.nodes.filter(
        (n) => !n.is_summary && n.account_type === "ASSET" && n.code >= "1101" && n.code <= "1139",
      );
      const cashIn = cashNodes.reduce((sum, n) => sum + n.direct_movement_debit, 0);
      const cashOut = cashNodes.reduce((sum, n) => sum + n.direct_movement_credit, 0);
      const receivables = tb.byCode.get("1211")?.natural_balance ?? 0;
      const payables = tb.byCode.get("2111")?.natural_balance ?? 0;

      const expensesTotal = expenseStats.postedTotal;
      const expenseCashPaid = expenseStats.paidCashOut;

      setStats({
        receivables,
        payables,
        expensesTotal,
        expensesPaid: expenseCashPaid,
        cashIn,
        cashOut,
      });

      setExpenses((expRes ?? []) as unknown as ExpenseListRow[]);
      setDebtors(custs.data ?? []);
      setCreditors(supps.data ?? []);
      setNotPostedCount(ledgerStatus.data?.length ?? 0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleOpenDetail = (id: string) => {
    setSelectedEntryId(id);
    setDetailOpen(true);
  };

  const netCash = useMemo(() => (stats ? stats.cashIn - stats.cashOut : 0), [stats]);

  const navHub = [
    {
      to: "/daily-journal",
      title: ar ? "دفتر اليومية العامة" : "Daily General Journal",
      desc: ar
        ? "سجل القيود المحاسبية وسندات القيد ومراجعة التوازن"
        : "Posted vouchers and balance auditing",
      icon: BookOpen,
      tone: "border-primary/30 hover:border-primary/60 bg-primary/[0.03]",
      iconTone: "bg-primary/10 text-primary",
    },
    {
      to: "/general-ledger",
      title: ar ? "دفتر الأستاذ العام" : "General Ledger",
      desc: ar
        ? "كشوفات الحسابات التفصيلية ومطابقة الأرصدة التراكمية"
        : "Account movements and running balances",
      icon: FileSpreadsheet,
      tone: "border-emerald-500/20 hover:border-emerald-500/50 bg-emerald-500/[0.03]",
      iconTone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    },
    {
      to: "/chart-of-accounts",
      title: ar ? "دليل الحسابات" : "Chart of Accounts",
      desc: ar
        ? "هيكل الحسابات والأصول والخصوم والمصروفات والإيرادات"
        : "Accounts tree and classification structure",
      icon: FolderTree,
      tone: "border-amber-500/20 hover:border-amber-500/50 bg-amber-500/[0.03]",
      iconTone: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    },
    {
      to: "/expenses/archive",
      title: ar ? "سجل المصروفات" : "Expense Register",
      desc: ar
        ? "سجل المصروفات التشغيلية والاعتماد وسندات الصرف"
        : "Operational expenses and payment register",
      icon: ReceiptText,
      tone: "border-rose-500/20 hover:border-rose-500/50 bg-rose-500/[0.03]",
      iconTone: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
    },
  ];

  return (
    <>
      <PageHeader
        title={t("finance.title")}
        subtitle={
          ar
            ? "نظرة تنفيذية موحدة على السيولة النقدية، الذمم، والعمليات المالية"
            : "Executive view of cashflow, receivables, payables, and accounting hubs"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 rounded-xl border-border/80"
              onClick={() => void load()}
              disabled={loading}
              title={ar ? "تحديث المؤشرات" : "Refresh data"}
            >
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{ar ? "تحديث" : "Refresh"}</span>
            </Button>
            <Link
              to="/expenses/new"
              search={{} as any}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-bold text-primary-foreground shadow-sm hover:bg-primary/90"
            >
              <Plus className="size-3.5" />
              <span>{ar ? "مصروف جديد" : "New expense"}</span>
            </Link>
          </div>
        }
      />

      <div className="space-y-6">
        {notPostedCount > 0 ? (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
            <div className="font-bold">
              {ar ? "تنبيه مطابقة دفتر الأستاذ" : "Ledger reconciliation warning"}
            </div>
            <p className="mt-1 text-xs opacity-90">
              {ar
                ? `يوجد ${notPostedCount} مستند مؤكد لم يظهر قيده في دفتر الأستاذ بعد. الأرقام التشغيلية أدناه لا تُعد بديلاً عن التقارير المحاسبية المرحّلة.`
                : `${notPostedCount} confirmed document(s) have no ledger entry yet. The operational figures below are not a substitute for posted accounting reports.`}
            </p>
            <Link
              to="/general-ledger"
              className="mt-2 inline-flex text-xs font-bold underline underline-offset-4"
            >
              {ar ? "فتح مطابقة الأستاذ" : "Open ledger reconciliation"}
            </Link>
          </div>
        ) : null}

        {/* 1. كروت المؤشرات المالية الأربعة الموحدة مع تصميم النظام */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <VortexMetricCard
            title={ar ? "صافي التدفق النقدي" : "Net Cashflow"}
            value={money(netCash)}
            isCurrency
            tone={netCash >= 0 ? "success" : "danger"}
            icon={<Wallet />}
            subtitle={
              ar
                ? `الوارد: ${money(stats?.cashIn ?? 0)} | المنصرف: ${money(stats?.cashOut ?? 0)}`
                : `In: ${money(stats?.cashIn ?? 0)} | Out: ${money(stats?.cashOut ?? 0)}`
            }
          />
          <VortexMetricCard
            title={ar ? "الذمم المدينة (العملاء)" : "Receivables (Customers)"}
            value={money(stats?.receivables ?? 0)}
            isCurrency
            tone="warning"
            icon={<Users />}
            subtitle={
              ar
                ? `${debtors.length} عملاء عليهم أرصدة قائمة`
                : `${debtors.length} customers with outstanding balance`
            }
          />
          <VortexMetricCard
            title={ar ? "الذمم الدائنة (الموردين)" : "Payables (Suppliers)"}
            value={money(stats?.payables ?? 0)}
            isCurrency
            tone="danger"
            icon={<Truck />}
            subtitle={
              ar
                ? `${creditors.length} موردين لهم أرصدة قائمة`
                : `${creditors.length} suppliers with outstanding balance`
            }
          />
          <VortexMetricCard
            title={ar ? "المصروفات التشغيلية" : "Operating Expenses"}
            value={money(stats?.expensesTotal ?? 0)}
            isCurrency
            tone="info"
            icon={<Receipt />}
            subtitle={
              ar
                ? `المسدد نقداً: ${money(stats?.expensesPaid ?? 0)}`
                : `Paid in cash: ${money(stats?.expensesPaid ?? 0)}`
            }
          />
        </section>

        {/* 2. بوابة الوصول المالي السريع إلى الشاشات الأساسية */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {ar ? "بوابات المحاسبة والمالية" : "Accounting & Financial Hubs"}
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {navHub.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  search={{} as any}
                  className={`group relative flex flex-col justify-between rounded-2xl border p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${item.tone}`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`grid size-9 place-items-center rounded-xl ${item.iconTone}`}
                      >
                        <Icon className="size-4" />
                      </span>
                      {ar ? (
                        <ChevronLeft className="size-4 text-muted-foreground/60 transition-transform group-hover:-translate-x-1 group-hover:text-foreground" />
                      ) : (
                        <ChevronRight className="size-4 text-muted-foreground/60 transition-transform group-hover:translate-x-1 group-hover:text-foreground" />
                      )}
                    </div>
                    <h3 className="mt-3 font-bold text-sm text-foreground">{item.title}</h3>
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed line-clamp-2">
                      {item.desc}
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* 3. تبويبات التفاصيل المنظمة */}
        <Tabs defaultValue="expenses" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <TabsList className="h-10 rounded-xl border border-border/70 bg-muted/40 p-1">
              <TabsTrigger value="expenses" className="rounded-lg text-xs font-semibold">
                {ar ? "أحدث المصروفات" : "Recent Expenses"}
              </TabsTrigger>
              {isModuleEnabled("payments") && (
                <TabsTrigger value="debtors" className="rounded-lg text-xs font-semibold">
                  {ar ? "العملاء المدينون" : "Outstanding Debtors"}
                  {debtors.length > 0 && (
                    <span className="ms-1.5 rounded-full bg-amber-500/20 px-1.5 py-0.2 text-[10px] font-mono text-amber-600 dark:text-amber-400">
                      {debtors.length}
                    </span>
                  )}
                </TabsTrigger>
              )}
              {isModuleEnabled("purchases") && (
                <TabsTrigger value="creditors" className="rounded-lg text-xs font-semibold">
                  {ar ? "الموردون الدائنون" : "Outstanding Creditors"}
                  {creditors.length > 0 && (
                    <span className="ms-1.5 rounded-full bg-rose-500/20 px-1.5 py-0.2 text-[10px] font-mono text-rose-600 dark:text-rose-400">
                      {creditors.length}
                    </span>
                  )}
                </TabsTrigger>
              )}
            </TabsList>

            <Link
              to="/expenses/archive"
              search={{} as any}
              className="inline-flex items-center text-xs font-semibold text-primary hover:underline"
            >
              <span>{ar ? "عرض الأرشيف المالي الكامل" : "View complete archive"}</span>
              <ArrowUpRight className="ms-1 size-3.5" />
            </Link>
          </div>

          <TabsContent value="expenses" className="mt-0">
            <Card className="overflow-hidden rounded-2xl border-border/70 shadow-sm">
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead>{ar ? "المرجع" : "Reference"}</TableHead>
                      <TableHead>{ar ? "التاريخ" : "Date"}</TableHead>
                      <TableHead>{ar ? "التصنيف والبيان" : "Category & Memo"}</TableHead>
                      <TableHead>{ar ? "الحالة" : "Status"}</TableHead>
                      <TableHead>{ar ? "السداد" : "Settlement"}</TableHead>
                      <TableHead className="text-end">{ar ? "المبلغ" : "Amount"}</TableHead>
                      <TableHead className="w-12 text-center"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {expenses.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={7}
                          className="py-10 text-center text-muted-foreground text-xs"
                        >
                          {ar ? "لا توجد مصروفات مسجلة حديثاً" : "No recent expenses"}
                        </TableCell>
                      </TableRow>
                    ) : (
                      expenses.map((e) => (
                        <TableRow
                          key={e.id}
                          className="cursor-pointer text-xs hover:bg-muted/40"
                          onClick={() => handleOpenDetail(e.id)}
                        >
                          <TableCell className="font-mono font-bold text-primary">
                            {e.reference}
                          </TableCell>
                          <TableCell className="font-mono text-muted-foreground">
                            {e.expense_date}
                          </TableCell>
                          <TableCell>
                            <div className="font-semibold text-foreground">
                              {ar
                                ? e.primary_category_ar || e.primary_category || "—"
                                : e.primary_category || "—"}
                            </div>
                            {e.description && (
                              <div className="mt-0.5 max-w-[260px] truncate text-[11px] text-muted-foreground">
                                {e.description}
                              </div>
                            )}
                          </TableCell>
                          <TableCell>
                            <ExpenseStatusBadge status={e.status} />
                          </TableCell>
                          <TableCell>
                            <ExpensePaymentBadge
                              paid={Number(e.paid_amount || 0)}
                              total={Number(e.total_amount || 0)}
                              status={e.status}
                            />
                          </TableCell>
                          <TableCell className="text-end font-mono font-bold text-foreground">
                            {money(Number(e.total_amount || 0))}
                          </TableCell>
                          <TableCell onClick={(ev) => ev.stopPropagation()} className="text-center">
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-7 rounded-lg text-muted-foreground hover:bg-primary/10 hover:text-primary"
                              onClick={() => handleOpenDetail(e.id)}
                              title={ar ? "معاينة التفاصيل" : "View details"}
                            >
                              <Eye className="size-3.5" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="debtors" className="mt-0">
            <BalanceTable
              rows={debtors}
              emptyMsg={
                ar ? "لا توجد ذمم مدينة قائمة على العملاء" : "No outstanding customer debts"
              }
              ar={ar}
              tone="warning"
            />
          </TabsContent>

          <TabsContent value="creditors" className="mt-0">
            <BalanceTable
              rows={creditors}
              emptyMsg={ar ? "لا توجد ذمم دائنة قائمة للموردين" : "No outstanding supplier credits"}
              ar={ar}
              tone="danger"
            />
          </TabsContent>
        </Tabs>
      </div>

      <ExpenseDetailDrawer
        entryId={selectedEntryId}
        open={detailOpen}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open) setSelectedEntryId(null);
        }}
      />
    </>
  );
}

function BalanceTable({
  rows,
  emptyMsg,
  ar,
  tone,
}: {
  rows: any[];
  emptyMsg: string;
  ar: boolean;
  tone: "warning" | "danger";
}) {
  const isWarning = tone === "warning";
  return (
    <Card className="overflow-hidden rounded-2xl border-border/70 shadow-sm">
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30">
              <TableHead className="w-12 text-center">م</TableHead>
              <TableHead>{ar ? "الاسم" : "Name"}</TableHead>
              <TableHead className="text-end">
                {ar ? "الرصيد القائم" : "Outstanding Balance"}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={3} className="py-10 text-center text-muted-foreground text-xs">
                  {emptyMsg}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r, idx) => (
                <TableRow key={r.id} className="text-xs hover:bg-muted/40">
                  <TableCell className="text-center font-mono text-muted-foreground">
                    {idx + 1}
                  </TableCell>
                  <TableCell className="font-semibold text-foreground">{r.name}</TableCell>
                  <TableCell className="text-end font-mono font-bold">
                    <span
                      className={
                        isWarning
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-rose-600 dark:text-rose-400"
                      }
                    >
                      {money(Number(r.balance))}
                    </span>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
