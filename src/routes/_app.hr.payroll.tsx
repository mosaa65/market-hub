import { useMemo, useState } from "react";
import { createFileRoute, Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Award,
  Banknote,
  CheckCircle2,
  Clock,
  Eye,
  HandCoins,
  MinusCircle,
  Plus,
  Printer,
  Trash2,
  User,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { useI18n } from "@/lib/i18n";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { useHrPayrollAdjustmentMutations, useHrPayrollAdjustments } from "@/hooks/use-hr-payroll";
import { useHrLoanMutations, useHrLoans } from "@/hooks/use-hr-phase7";
import { useHrEmployees, useHrSalaryComponents } from "@/hooks/use-hr-employees";
import type { HrLoan, HrPayrollAdjustment } from "@/lib/hr/types";
import { VortexMetricCard, VortexDateBadge } from "@/components/vortex-ui";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { PrimaryAction } from "@/components/ui/primary-action";
import { TableToolbar, type SortOption } from "@/components/ui/table-toolbar";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { StatusBadge, type StatusBadgeProps } from "@/components/ui/status-badge";
import { IconButton } from "@/components/ui/icon-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AmountInput } from "@/components/ui/amount-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EmployeeAdvanceModal } from "@/components/hr/employee-advance-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { tafqit } from "@/lib/treasury/vouchers";
import type { UnifiedDocumentData } from "@/lib/templates";

/**
 * PayrollPage — واجهة سندات وسجلات الرواتب الموحّدة (الخطة المبسطة):
 *
 * تعرض كل عمليات الموظفين الفردية في سجل واحد أنيق (صرف راتب، سحب/سلفة،
 * مكافأة، خصم) بدون تشغيلات أو صرف جماعي، مع فورم موحّد لصرف/سحب الراتب،
 * وفورم مكافأة/خصم، ونافذة تفاصيل السجل الموحدة مثل تفاصيل فاتورة المبيعات.
 */

export const Route = createFileRoute("/_app/hr/payroll")({
  head: () => ({ meta: [{ title: "سندات وسجلات الرواتب — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <PayrollRouteContent />
    </ModuleGuard>
  ),
});

function PayrollRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/hr/payroll") return <Outlet />;
  return <PayrollPage />;
}

type RecordKind = "salary" | "advance" | "bonus" | "deduction";
type KindTab = "all" | RecordKind;

interface PayrollRecord {
  id: string;
  source: "loan" | "adjustment";
  kind: RecordKind;
  number: string;
  employeeId: string;
  employeeCode: string | null;
  employeeName: string;
  amount: number;
  remaining: number;
  status: string;
  periodLabel: string;
  reason: string;
  notes: string | null;
  createdAt: string;
  rawLoan?: HrLoan;
  rawAdjustment?: HrPayrollAdjustment;
}

const KIND_META: Record<
  RecordKind,
  {
    labelAr: string;
    labelEn: string;
    tone: NonNullable<StatusBadgeProps["tone"]>;
    bar: string;
    amountClass: string;
  }
> = {
  salary: {
    labelAr: "صرف راتب",
    labelEn: "Salary Payment",
    tone: "success",
    bar: "bg-emerald-500",
    amountClass: "text-emerald-600 dark:text-emerald-400",
  },
  advance: {
    labelAr: "سحب / سلفة",
    labelEn: "Advance",
    tone: "info",
    bar: "bg-sky-500",
    amountClass: "text-sky-600 dark:text-sky-400",
  },
  bonus: {
    labelAr: "مكافأة / إضافة",
    labelEn: "Bonus",
    tone: "warning",
    bar: "bg-amber-500",
    amountClass: "text-amber-600 dark:text-amber-400",
  },
  deduction: {
    labelAr: "خصم",
    labelEn: "Deduction",
    tone: "danger",
    bar: "bg-rose-500",
    amountClass: "text-rose-600 dark:text-rose-400",
  },
};

function PayrollPage() {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const navigate = useNavigate();
  const { currencySymbol, companyProfile } = useCompanyCurrency();

  const { data: loans = [], isLoading: loansLoading } = useHrLoans({});
  const { data: adjustments = [], isLoading: adjLoading } = useHrPayrollAdjustments();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const { data: salaryComponents = [] } = useHrSalaryComponents();
  const { save: saveAdjustment, remove: removeAdjustment } = useHrPayrollAdjustmentMutations();
  const { cancel: cancelLoan } = useHrLoanMutations();

  const [viewMode, setViewMode] = usePersistedViewMode("hr-payroll", "table");
  const [search, setSearch] = useState("");
  const [kindTab, setKindTab] = useState<KindTab>("all");
  const [sortKey, setSortKey] = useState("newest");
  const [sort, setSort] = useState<DataTableSort | null>(null);

  const [voucherOpen, setVoucherOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjEmployeeId, setAdjEmployeeId] = useState("");
  const [adjComponentId, setAdjComponentId] = useState("");
  const [adjAmount, setAdjAmount] = useState<number | null>(null);
  const [adjReason, setAdjReason] = useState("");

  const [viewingRecord, setViewingRecord] = useState<PayrollRecord | null>(null);
  const [printingRecord, setPrintingRecord] = useState<PayrollRecord | null>(null);

  const employees = useMemo(() => employeesData?.employees ?? [], [employeesData]);
  const employeePhoneMap = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const emp of employees) map.set(emp.id, emp.phone);
    return map;
  }, [employees]);

  const records = useMemo<PayrollRecord[]>(() => {
    const out: PayrollRecord[] = [];

    for (const loan of loans) {
      const reasonText = loan.reason ?? "";
      const isSalaryPay =
        reasonText.includes("صرف المتبقي") ||
        reasonText.includes("صرف راتب") ||
        reasonText.toLowerCase().includes("salary payment");
      out.push({
        id: `loan-${loan.id}`,
        source: "loan",
        kind: isSalaryPay ? "salary" : "advance",
        number: loan.loan_number ?? `ADV-${loan.id.slice(0, 6).toUpperCase()}`,
        employeeId: loan.employee_id,
        employeeCode: loan.employee_code,
        employeeName: loan.employee_name,
        amount: Number(loan.principal) || 0,
        remaining: Number(loan.outstanding) || 0,
        status: loan.status,
        periodLabel: loan.start_period_code ?? (loan.disbursed_at || loan.created_at).slice(0, 7),
        reason: reasonText || (isRtl ? "سحب من الراتب" : "Salary withdrawal"),
        notes: loan.notes,
        createdAt: loan.disbursed_at || loan.created_at,
        rawLoan: loan,
      });
    }

    for (const adj of adjustments) {
      const isDeduction = adj.component_type === "DEDUCTION";
      out.push({
        id: `adj-${adj.id}`,
        source: "adjustment",
        kind: isDeduction ? "deduction" : "bonus",
        number: `ADJ-${adj.id.slice(0, 6).toUpperCase()}`,
        employeeId: adj.employee_id,
        employeeCode: null,
        employeeName: adj.employee_name,
        amount: Number(adj.amount) || 0,
        remaining: 0,
        status: adj.status,
        periodLabel: adj.created_at.slice(0, 7),
        reason: adj.reason || adj.component_name,
        notes: adj.component_name,
        createdAt: adj.created_at,
        rawAdjustment: adj,
      });
    }

    return out;
  }, [loans, adjustments, isRtl]);

  const metrics = useMemo(() => {
    let totalDisbursed = 0;
    let totalAdvances = 0;
    let totalBonuses = 0;
    let totalDeductions = 0;
    let salaryCount = 0;
    let advanceCount = 0;
    let bonusCount = 0;
    let deductionCount = 0;

    for (const r of records) {
      if (r.status === "CANCELLED") continue;
      if (r.kind === "salary") {
        totalDisbursed += r.amount;
        salaryCount++;
      } else if (r.kind === "advance") {
        totalDisbursed += r.amount;
        totalAdvances += r.remaining;
        advanceCount++;
      } else if (r.kind === "bonus") {
        totalBonuses += r.amount;
        bonusCount++;
      } else {
        totalDeductions += r.amount;
        deductionCount++;
      }
    }

    return {
      totalDisbursed,
      totalAdvances,
      totalBonuses,
      totalDeductions,
      salaryCount,
      advanceCount,
      bonusCount,
      deductionCount,
    };
  }, [records]);

  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "newest", label: isRtl ? "الأحدث أولاً" : "Newest first" },
      { value: "amount_desc", label: isRtl ? "الأعلى مبلغاً" : "Highest amount" },
      { value: "amount_asc", label: isRtl ? "الأقل مبلغاً" : "Lowest amount" },
    ],
    [isRtl],
  );

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = records.filter((r) => {
      if (kindTab !== "all" && r.kind !== kindTab) return false;
      if (!q) return true;
      return (
        r.employeeName.toLowerCase().includes(q) ||
        r.number.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.periodLabel.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sort) {
      const dir = sort.direction === "asc" ? 1 : -1;
      sorted.sort((a, b) => {
        if (sort.key === "amount") return (a.amount - b.amount) * dir;
        if (sort.key === "employee") return a.employeeName.localeCompare(b.employeeName) * dir;
        if (sort.key === "number") return a.number.localeCompare(b.number) * dir;
        return a.createdAt.localeCompare(b.createdAt) * dir;
      });
    } else if (sortKey === "amount_desc") {
      sorted.sort((a, b) => b.amount - a.amount);
    } else if (sortKey === "amount_asc") {
      sorted.sort((a, b) => a.amount - b.amount);
    } else {
      sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    return sorted;
  }, [records, kindTab, search, sort, sortKey]);

  const printDoc = useMemo<UnifiedDocumentData | null>(() => {
    if (!printingRecord) return null;
    const meta = KIND_META[printingRecord.kind];
    return {
      docType: "payment_receipt",
      title: isRtl ? `سند ${meta.labelAr}` : meta.labelEn,
      number: printingRecord.number,
      date: new Date(printingRecord.createdAt).toISOString(),
      partyLabel: isRtl ? "اسم الموظف:" : "Employee:",
      partyName: printingRecord.employeeName,
      partyPhone: employeePhoneMap.get(printingRecord.employeeId) || undefined,
      warehouse: isRtl ? "الخزينة الرئيسية" : "Main Treasury",
      payment: isRtl ? meta.labelAr : meta.labelEn,
      status: printingRecord.status,
      subtotal: printingRecord.amount,
      tax: 0,
      discount: 0,
      total: printingRecord.amount,
      paid: printingRecord.amount,
      balance: printingRecord.remaining,
      currency: currencySymbol,
      notes: printingRecord.reason,
      lines: [
        {
          product: printingRecord.reason,
          qty: 1,
          unit: isRtl ? "سند" : "Record",
          price: printingRecord.amount,
          total: printingRecord.amount,
          code: printingRecord.number,
        },
      ],
      company: {
        name: companyProfile?.name || "Vortex ERP",
        address: companyProfile?.address || undefined,
        phone: companyProfile?.phone || undefined,
      },
    };
  }, [printingRecord, isRtl, employeePhoneMap, currencySymbol, companyProfile]);

  const shareWhatsApp = (rec: PayrollRecord) => {
    const phone = employeePhoneMap.get(rec.employeeId) ?? "";
    const meta = KIND_META[rec.kind];
    // عبر المحرك الموحد: يُلغي المشاركة إذا كانت القناة أو الحدث موقوفًا من الإعدادات.
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "payroll_payment",
        language: isRtl ? "ar" : "en",
        customer: { id: rec.employeeId, name: rec.employeeName, phone, balance: 0 },
        payment: {
          receiptNumber: rec.number,
          date: rec.createdAt,
          amount: rec.amount,
          method: "—",
          notes: `${meta.labelAr}: ${rec.reason}`,
        },
      }),
    );
    if (rendered.canSendWhatsApp && rendered.whatsAppUrl) {
      window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
    }
  };

  const columns: DataTableColumn<PayrollRecord>[] = [
    {
      key: "number",
      header: isRtl ? "رقم السند" : "Voucher #",
      sortable: true,
      width: "w-[195px]",
      cell: (row) => (
        <div className="flex flex-col py-0.5">
          <span className="truncate font-mono text-xs font-bold text-foreground">{row.number}</span>
          <VortexDateBadge date={row.createdAt} variant="subtle" size="sm" />
        </div>
      ),
    },
    {
      key: "employee",
      header: t("hr.payroll.employee"),
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2 py-0.5">
          <PartyAvatar name={row.employeeName} className="size-8 shrink-0 text-[10px]" />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-foreground">{row.employeeName}</p>
            <p className="truncate text-[11px] text-muted-foreground">{row.reason}</p>
          </div>
        </div>
      ),
    },
    {
      key: "kind",
      header: isRtl ? "النوع" : "Type",
      align: "center",
      cell: (row) => {
        const meta = KIND_META[row.kind];
        return <StatusBadge tone={meta.tone}>{isRtl ? meta.labelAr : meta.labelEn}</StatusBadge>;
      },
    },
    {
      key: "period",
      header: isRtl ? "الشهر" : "Month",
      align: "center",
      hideBelow: "md",
      cell: (row) => (
        <span className="inline-flex items-center rounded-md border border-border/60 bg-surface-2 px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
          {row.periodLabel}
        </span>
      ),
    },
    {
      key: "amount",
      header: isRtl ? "المبلغ" : "Amount",
      align: "end",
      sortable: true,
      cell: (row) => {
        const meta = KIND_META[row.kind];
        return (
          <div className="flex flex-col items-end">
            <span className={`font-mono text-sm font-bold tabular-nums ${meta.amountClass}`}>
              {row.kind === "deduction" ? "−" : ""}
              {toSystemDigits(money(row.amount))} {currencySymbol}
            </span>
            {row.remaining > 0 && row.kind === "advance" && (
              <span className="font-mono text-[10px] text-muted-foreground">
                {isRtl ? "متبقي:" : "Rem:"} {toSystemDigits(money(row.remaining))}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      width: "w-[132px]",
      cell: (row) => (
        <div
          className="inline-flex items-center justify-end gap-1 pe-1"
          onClick={(e) => e.stopPropagation()}
        >
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            round
            ariaLabel={isRtl ? "طباعة" : "Print"}
            icon={<Printer className="size-3.5" />}
            onClick={() => setPrintingRecord(row)}
          />
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            round
            ariaLabel={isRtl ? "واتساب" : "WhatsApp"}
            icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
            onClick={() => shareWhatsApp(row)}
          />
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            round
            ariaLabel={isRtl ? "التفاصيل" : "Details"}
            icon={<Eye className="size-3.5" />}
            onClick={() => setViewingRecord(row)}
          />
        </div>
      ),
    },
  ];

  const isLoading = loansLoading || adjLoading;

  return (
    <div className="space-y-6 pb-12">
      {/* ─── Top Header & Quick Actions — مطابق للمبيعات ─── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between w-full">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight">
              {isRtl ? "سندات وسجلات الرواتب" : "Payroll Vouchers & Records"}
            </h1>
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {toSystemDigits(String(records.length))}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isRtl
              ? "سجل موحّد لصرف الرواتب، السحوبات والسلف، المكافآت، والخصومات لكل موظف"
              : "Unified log of salary disbursements, advances, bonuses, and deductions"}
          </p>
        </div>

        <div className="flex w-full sm:w-auto items-center justify-end gap-2 flex-wrap">
          <Link
            to="/hr/employees"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 text-xs font-semibold text-foreground shadow-xs transition hover:bg-muted/50"
          >
            <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span>{isRtl ? "الموظفون" : "Employees"}</span>
          </Link>
          <button
            type="button"
            onClick={() => {
              setAdjEmployeeId(employees[0]?.id ?? "");
              setAdjComponentId(salaryComponents[0]?.id ?? "");
              setAdjAmount(null);
              setAdjReason("");
              setAdjustOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 dark:text-amber-300 shadow-xs transition hover:bg-amber-500/20"
          >
            <Award className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{isRtl ? "مكافأة / خصم" : "Bonus / Deduction"}</span>
          </button>
          <button
            type="button"
            onClick={() => setVoucherOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-95"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>{isRtl ? "صرف / سحب لموظف" : "Pay / Advance Employee"}</span>
          </button>
        </div>
      </div>

      {/* ─── 4 بطاقات مؤشرات فورتكس الملونة ─── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي المصروف والمسلم" : "Total Disbursed"}
          value={`${toSystemDigits(money(metrics.totalDisbursed))} ${currencySymbol}`}
          subtitle={`${toSystemDigits(String(metrics.salaryCount + metrics.advanceCount))} ${isRtl ? "سند صرف" : "vouchers"}`}
          icon={<Wallet className="h-4 w-4 text-emerald-500" />}
          gradient="emerald"
        />
        <VortexMetricCard
          title={isRtl ? "رصيد السلف القائم" : "Active Advances"}
          value={`${toSystemDigits(money(metrics.totalAdvances))} ${currencySymbol}`}
          subtitle={`${toSystemDigits(String(metrics.advanceCount))} ${isRtl ? "سلفة / سحب" : "advances"}`}
          icon={<HandCoins className="h-4 w-4 text-blue-500" />}
          gradient="blue"
        />
        <VortexMetricCard
          title={isRtl ? "المكافآت والخصومات" : "Bonuses & Deductions"}
          value={`${toSystemDigits(money(metrics.totalBonuses - metrics.totalDeductions))} ${currencySymbol}`}
          subtitle={`${toSystemDigits(String(metrics.bonusCount))} ${isRtl ? "مكافأة" : "bonus"} · ${toSystemDigits(String(metrics.deductionCount))} ${isRtl ? "خصم" : "ded."}`}
          icon={<Award className="h-4 w-4 text-amber-500" />}
          gradient="amber"
        />
        <VortexMetricCard
          title={isRtl ? "إجمالي السجلات" : "Total Records"}
          value={toSystemDigits(String(records.length))}
          subtitle={isRtl ? "عمليات الرواتب والسلف" : "payroll operations"}
          icon={<CheckCircle2 className="h-4 w-4 text-purple-500" />}
          gradient="purple"
        />
      </div>

      {/* ─── TableToolbar + QuickFilterBar + RecordsView ─── */}
      <RecordsView<PayrollRecord>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={isRtl ? "ar" : "en"}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder: isRtl
                ? "ابحث باسم الموظف، رقم السند، البيان أو الشهر..."
                : "Search employee, voucher #, reason or month...",
              resultCount: filteredRecords.length,
            }}
            sort={{
              options: sortOptions,
              value: sortKey,
              onValueChange: (v) => {
                setSortKey(v);
                setSort(null);
              },
              label: isRtl ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
            action={
              <PrimaryAction
                label={isRtl ? "صرف / سحب لموظف" : "Pay / Advance"}
                icon={<Plus />}
                onClick={() => setVoucherOpen(true)}
              />
            }
          >
            <QuickFilterBar
              value={kindTab}
              onChange={(id) => setKindTab(id as KindTab)}
              items={[
                {
                  id: "all",
                  label: isRtl ? "الكل" : "All",
                  count: records.length,
                  tone: "primary",
                },
                {
                  id: "salary",
                  label: isRtl ? "صرف راتب" : "Salary",
                  count: metrics.salaryCount,
                  tone: "success",
                },
                {
                  id: "advance",
                  label: isRtl ? "سحب / سلفة" : "Advance",
                  count: metrics.advanceCount,
                  tone: "info",
                },
                {
                  id: "bonus",
                  label: isRtl ? "مكافأة" : "Bonus",
                  count: metrics.bonusCount,
                  tone: "warning",
                },
                {
                  id: "deduction",
                  label: isRtl ? "خصم" : "Deduction",
                  count: metrics.deductionCount,
                  tone: "danger",
                },
              ]}
            />
          </TableToolbar>
        }
        rows={filteredRecords}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        loading={isLoading}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        minWidth={760}
        onRowClick={(row) => setViewingRecord(row)}
        empty={{
          icon: <Banknote />,
          title: isRtl ? "لا توجد عمليات رواتب مسجلة بعد" : "No payroll records yet",
          description: isRtl
            ? "ابدأ بصرف راتب أو سحب لموظف أو إضافة مكافأة/خصم"
            : "Start by paying an employee or recording an advance/bonus",
          action: (
            <Button size="sm" onClick={() => setVoucherOpen(true)}>
              <Plus className="size-3.5" />
              {isRtl ? "صرف / سحب لموظف" : "Pay / Advance Employee"}
            </Button>
          ),
        }}
        renderCard={(row) => {
          const meta = KIND_META[row.kind];
          return (
            <div className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-4 transition-all duration-200 hover:shadow-md">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block truncate font-mono text-xs font-bold text-foreground group-hover:text-primary">
                      {row.number}
                    </span>
                    <span className="mt-1 inline-flex items-center rounded-md border border-border/60 bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                      {row.periodLabel}
                    </span>
                  </div>
                  <StatusBadge tone={meta.tone}>{isRtl ? meta.labelAr : meta.labelEn}</StatusBadge>
                </div>

                <div className="mt-3 flex items-center gap-2.5">
                  <PartyAvatar name={row.employeeName} className="size-9 shrink-0 text-xs" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-foreground">{row.employeeName}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{row.reason}</p>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between rounded-xl border border-border/50 bg-surface-2/40 px-3 py-2">
                  <span className="text-[11px] text-muted-foreground">
                    {isRtl ? "المبلغ" : "Amount"}
                  </span>
                  <span className={`font-mono text-sm font-black tabular-nums ${meta.amountClass}`}>
                    {row.kind === "deduction" ? "−" : ""}
                    {toSystemDigits(money(row.amount))} {currencySymbol}
                  </span>
                </div>
              </div>

              <div
                className="mt-3 flex items-center justify-between border-t border-border/50 pt-2.5 text-xs"
                onClick={(e) => e.stopPropagation()}
              >
                <VortexDateBadge date={row.createdAt} variant="subtle" size="sm" />
                <div className="flex items-center gap-1">
                  <IconButton
                    size="sm"
                    variant="ghost"
                    round
                    ariaLabel={isRtl ? "طباعة" : "Print"}
                    icon={<Printer className="size-3.5" />}
                    onClick={() => setPrintingRecord(row)}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    round
                    ariaLabel={isRtl ? "التفاصيل" : "Details"}
                    icon={<Eye className="size-3.5" />}
                    onClick={() => setViewingRecord(row)}
                  />
                </div>
              </div>
            </div>
          );
        }}
      />

      {/* ─── نافذة تفاصيل السجل الموحدة — مطابقة لتفاصيل فاتورة المبيعات ─── */}
      {viewingRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewingRecord(null);
          }}
        >
          <div className="w-full max-w-2xl rounded-3xl border border-border/70 bg-card p-5 sm:p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-200 my-auto max-h-[94vh] overflow-y-auto">
            {(() => {
              const meta = KIND_META[viewingRecord.kind];
              return (
                <>
                  <div className="flex items-start justify-between gap-3 pb-4 border-b border-border/60">
                    <div className="flex items-center gap-3 min-w-0">
                      <PartyAvatar
                        name={viewingRecord.employeeName}
                        className="size-12 shrink-0 text-base"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base sm:text-lg font-black text-foreground truncate">
                            {viewingRecord.employeeName}
                          </h3>
                          <StatusBadge tone={meta.tone}>
                            {isRtl ? meta.labelAr : meta.labelEn}
                          </StatusBadge>
                        </div>
                        <p className="font-mono text-xs text-muted-foreground mt-0.5">
                          {viewingRecord.number} · {viewingRecord.periodLabel}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setViewingRecord(null)}
                      className="rounded-full"
                    >
                      <X className="size-5" />
                    </Button>
                  </div>

                  {/* بطاقات ملخص السجل */}
                  <div className="mt-4 grid grid-cols-3 gap-2.5">
                    <div className="rounded-2xl border border-border/70 bg-surface-2/40 p-3">
                      <p className="text-[11px] text-muted-foreground">
                        {isRtl ? "المبلغ" : "Amount"}
                      </p>
                      <p
                        className={`mt-1 font-mono text-base font-black tabular-nums ${meta.amountClass}`}
                      >
                        {toSystemDigits(money(viewingRecord.amount))} {currencySymbol}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-border/70 bg-surface-2/40 p-3">
                      <p className="text-[11px] text-muted-foreground">
                        {isRtl ? "المتبقي / الحالة" : "Remaining / Status"}
                      </p>
                      <p className="mt-1 font-mono text-sm font-bold text-foreground">
                        {viewingRecord.kind === "advance"
                          ? `${toSystemDigits(money(viewingRecord.remaining))} ${currencySymbol}`
                          : viewingRecord.status}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-border/70 bg-surface-2/40 p-3">
                      <p className="text-[11px] text-muted-foreground">
                        {isRtl ? "التاريخ والوقت" : "Date"}
                      </p>
                      <div className="mt-1">
                        <VortexDateBadge
                          date={viewingRecord.createdAt}
                          variant="subtle"
                          size="sm"
                        />
                      </div>
                    </div>
                  </div>

                  {/* التفقيط والبيان والملاحظات */}
                  <div className="mt-4 space-y-2.5 rounded-2xl border border-border/60 bg-muted/20 p-4 text-xs">
                    <div className="flex justify-between gap-3 border-b border-border/40 pb-2">
                      <span className="text-muted-foreground">
                        {isRtl ? "التفقيط" : "In Words"}
                      </span>
                      <span className="font-semibold text-primary text-end">
                        {tafqit(viewingRecord.amount)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3 border-b border-border/40 pb-2">
                      <span className="text-muted-foreground">{isRtl ? "البيان" : "Reason"}</span>
                      <span className="font-medium text-foreground text-end">
                        {viewingRecord.reason}
                      </span>
                    </div>
                    {viewingRecord.notes && (
                      <div className="flex justify-between gap-3 border-b border-border/40 pb-2">
                        <span className="text-muted-foreground">{isRtl ? "ملاحظات" : "Notes"}</span>
                        <span className="font-medium text-foreground text-end">
                          {viewingRecord.notes}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">{isRtl ? "التاريخ" : "Date"}</span>
                      <span className="font-medium text-foreground">
                        {formatFormalDate(viewingRecord.createdAt)}
                      </span>
                    </div>
                  </div>

                  {/* شريط أزرار الإجراءات — طباعة، واتساب، ملف الموظف، حذف */}
                  <div className="mt-5 pt-4 border-t border-border/60 flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const empId = viewingRecord.employeeId;
                          setViewingRecord(null);
                          void navigate({
                            to: "/hr/employees/$employeeId",
                            params: { employeeId: empId },
                          });
                        }}
                        className="gap-1.5"
                      >
                        <User className="size-3.5" />
                        <span>{isRtl ? "ملف الموظف" : "Profile"}</span>
                      </Button>
                      {viewingRecord.source === "adjustment" &&
                        viewingRecord.status === "PENDING" &&
                        viewingRecord.rawAdjustment && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            loading={removeAdjustment.isPending}
                            onClick={async () => {
                              await removeAdjustment.mutateAsync(viewingRecord.rawAdjustment!.id);
                              setViewingRecord(null);
                            }}
                            className="gap-1.5 text-rose-600 border-rose-500/30 hover:bg-rose-500/10"
                          >
                            <Trash2 className="size-3.5" />
                            <span>{t("common.delete")}</span>
                          </Button>
                        )}
                      {viewingRecord.source === "loan" &&
                        viewingRecord.status === "DRAFT" &&
                        viewingRecord.rawLoan && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            loading={cancelLoan.isPending}
                            onClick={async () => {
                              await cancelLoan.mutateAsync({ id: viewingRecord.rawLoan!.id });
                              setViewingRecord(null);
                            }}
                            className="gap-1.5 text-rose-600 border-rose-500/30 hover:bg-rose-500/10"
                          >
                            <Clock className="size-3.5" />
                            <span>{t("common.cancel")}</span>
                          </Button>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => shareWhatsApp(viewingRecord)}
                        className="gap-1.5 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10"
                      >
                        <WhatsAppIcon className="size-4" />
                        <span>{isRtl ? "واتساب" : "WhatsApp"}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setPrintingRecord(viewingRecord)}
                        className="gap-1.5 font-semibold"
                      >
                        <Printer className="size-4" />
                        <span>{isRtl ? "طباعة السند الموحد" : "Print"}</span>
                      </Button>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ─── نافذة مكافأة / خصم لموظف ─── */}
      {adjustOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAdjustOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl border-2 border-primary/30 bg-card p-5 sm:p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-3.5 border-b border-border/60">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600">
                  <MinusCircle className="size-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    {isRtl ? "تسجيل مكافأة أو خصم لموظف" : "Bonus or Deduction"}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {isRtl ? "يُضاف مباشرة لسجلات الرواتب" : "Added directly to payroll records"}
                  </p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setAdjustOpen(false)}
                className="rounded-full"
              >
                <X className="size-5" />
              </Button>
            </div>

            <div className="mt-4 space-y-3.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">{isRtl ? "الموظف" : "Employee"}</Label>
                <Select value={adjEmployeeId} onValueChange={setAdjEmployeeId}>
                  <SelectTrigger className="h-10 text-sm">
                    <SelectValue placeholder={isRtl ? "اختر موظفاً" : "Select employee"} />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {employees.map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.full_name_ar}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">
                  {isRtl ? "البند (مكافأة / خصم)" : "Component"}
                </Label>
                <Select value={adjComponentId} onValueChange={setAdjComponentId}>
                  <SelectTrigger className="h-10 text-sm">
                    <SelectValue placeholder={isRtl ? "اختر البند" : "Select component"} />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {salaryComponents.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name_ar} (
                        {c.type === "DEDUCTION"
                          ? isRtl
                            ? "خصم"
                            : "Deduction"
                          : isRtl
                            ? "مكافأة / إضافة"
                            : "Bonus"}
                        )
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">{t("hr.payroll.amount")}</Label>
                <AmountInput value={adjAmount} onValueChange={setAdjAmount} min={0.01} autoFocus />
                {adjAmount && adjAmount > 0 ? (
                  <p className="text-[11px] font-medium text-primary">{tafqit(adjAmount)}</p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">{isRtl ? "السبب / البيان" : "Reason"}</Label>
                <Input
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder={isRtl ? "مثال: مكافأة إنجاز / خصم غياب..." : "Reason..."}
                />
              </div>

              <div className="pt-3 border-t border-border/60 flex items-center justify-between gap-2">
                <Button variant="outline" size="sm" onClick={() => setAdjustOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button
                  size="sm"
                  loading={saveAdjustment.isPending}
                  disabled={!adjEmployeeId || !adjComponentId || !adjAmount || adjAmount <= 0}
                  onClick={async () => {
                    if (!adjEmployeeId || !adjComponentId || !adjAmount) return;
                    await saveAdjustment.mutateAsync({
                      employee_id: adjEmployeeId,
                      component_id: adjComponentId,
                      amount: adjAmount,
                      reason: adjReason.trim() || (isRtl ? "تسوية راتب" : "Payroll adjustment"),
                    });
                    setAdjustOpen(false);
                  }}
                >
                  {t("common.save")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <EmployeeAdvanceModal open={voucherOpen} onClose={() => setVoucherOpen(false)} />

      {printDoc && (
        <LuxuryPrintPreviewModal
          open={Boolean(printingRecord)}
          onClose={() => setPrintingRecord(null)}
          document={printDoc}
          documentType="payment_receipt"
          title={printDoc.title}
          rtl={isRtl}
        />
      )}
    </div>
  );
}
