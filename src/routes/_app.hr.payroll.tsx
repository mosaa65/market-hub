import { useMemo, useState } from "react";
import { createFileRoute, Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Award,
  Banknote,
  CheckCircle2,
  Eye,
  HandCoins,
  Plus,
  Printer,
  Users,
  Wallet,
} from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { useI18n } from "@/lib/i18n";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { toSystemDigits } from "@/lib/format-preferences";
import { useHrPayrollAdjustmentMutations, useHrPayrollAdjustments } from "@/hooks/use-hr-payroll";
import { useHrLoanMutations, useHrLoans } from "@/hooks/use-hr-phase7";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import { VortexMetricCard, VortexDateBadge } from "@/components/vortex-ui";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import {
  TableToolbar,
  applyFilters,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { IconButton } from "@/components/ui/icon-button";
import { Button } from "@/components/ui/button";
import { HrMoney } from "@/components/hr/hr-money";
import { EmployeeAdvanceModal } from "@/components/hr/employee-advance-modal";
import { EmployeeAdjustmentModal } from "@/components/hr/employee-adjustment-modal";
import { VortexPayrollDetailsSheet } from "@/components/hr/payroll-details-sheet";
import {
  buildPayrollPrintDoc,
  normalizePayrollRecords,
  PAYROLL_KIND_META,
  payrollStatusLabel,
  type KindTab,
  type PayrollRecord,
} from "@/components/hr/payroll-records";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";

/**
 * PayrollPage — واجهة سندات وسجلات الرواتب الموحّدة (الخطة المبسطة):
 *
 * تعرض كل عمليات الموظفين الفردية في سجل واحد أنيق (صرف راتب، سحب/سلفة،
 * مكافأة، خصم) بدون تشغيلات أو صرف جماعي، مع فورم موحّد لصرف/سحب الراتب،
 * وفورم مكافأة/خصم، ونافذة تفاصيل السجل الموحدة `VortexPayrollDetailsSheet`.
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

function PayrollPage() {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const navigate = useNavigate();
  const { currencySymbol, companyProfile } = useCompanyCurrency();

  const { data: loans = [], isLoading: loansLoading } = useHrLoans({});
  const { data: adjustments = [], isLoading: adjLoading } = useHrPayrollAdjustments();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const { remove: removeAdjustment } = useHrPayrollAdjustmentMutations();
  const { cancel: cancelLoan } = useHrLoanMutations();

  const [viewMode, setViewMode] = usePersistedViewMode("hr-payroll", "table");
  const [search, setSearch] = useState("");
  const [kindTab, setKindTab] = useState<KindTab>("all");
  const [sortKey, setSortKey] = useState("newest");
  const [sort, setSort] = useState<DataTableSort | null>(null);

  const [voucherOpen, setVoucherOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);

  const [viewingRecord, setViewingRecord] = useState<PayrollRecord | null>(null);
  const [printingRecord, setPrintingRecord] = useState<PayrollRecord | null>(null);

  const employees = useMemo(() => employeesData?.employees ?? [], [employeesData]);
  const employeePhoneMap = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const emp of employees) map.set(emp.id, emp.phone);
    return map;
  }, [employees]);

  const records = useMemo<PayrollRecord[]>(
    () => normalizePayrollRecords(loans, adjustments, isRtl),
    [loans, adjustments, isRtl],
  );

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

  const [filters, setFilters] = useState<FilterValues>({});
  const filterDefinitions = useMemo<FilterDefinition[]>(() => {
    const employeeOptions = Array.from(
      new Map(records.map((r) => [r.employeeId, r.employeeName])).entries(),
    )
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const statusOptions = Array.from(new Set(records.map((r) => r.status).filter(Boolean))).map(
      (value) => ({ value, label: payrollStatusLabel(value, isRtl).label }),
    );
    return [
      { key: "date", label: isRtl ? "تاريخ السند" : "Voucher date", type: "date-range" },
      {
        key: "employee",
        label: isRtl ? "الموظف" : "Employee",
        type: "select",
        options: employeeOptions,
      },
      ...(statusOptions.length > 1
        ? [
            {
              key: "status",
              label: isRtl ? "الحالة" : "Status",
              type: "select" as const,
              options: statusOptions,
            },
          ]
        : []),
    ];
  }, [records, isRtl]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    const scoped = applyFilters(
      records,
      filters,
      { employee: (r) => r.employeeId, status: (r) => r.status },
      { dateAccessors: { date: (r) => r.createdAt } },
    );
    const list = scoped.filter((r) => {
      if (kindTab !== "all" && r.kind !== kindTab) return false;
      if (!q) return true;
      return (
        r.employeeName.toLowerCase().includes(q) ||
        r.number.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        (r.notes ?? "").toLowerCase().includes(q) ||
        r.periodLabel.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sort) {
      const dir = sort.direction === "asc" ? 1 : -1;
      sorted.sort((a, b) => {
        if (sort.key === "amount") return (a.amount - b.amount) * dir;
        if (sort.key === "employee") return a.employeeName.localeCompare(b.employeeName) * dir;
        if (sort.key === "reason") return a.reason.localeCompare(b.reason) * dir;
        if (sort.key === "number") return a.number.localeCompare(b.number) * dir;
        return (
          (toTimestamp(a.createdAt) - toTimestamp(b.createdAt)) * dir ||
          a.id.localeCompare(b.id) * dir
        );
      });
    } else if (sortKey === "amount_desc") {
      sorted.sort((a, b) => b.amount - a.amount);
    } else if (sortKey === "amount_asc") {
      sorted.sort((a, b) => a.amount - b.amount);
    } else {
      sorted.sort(
        (a, b) => toTimestamp(b.createdAt) - toTimestamp(a.createdAt) || b.id.localeCompare(a.id),
      );
    }

    return sorted;
  }, [records, filters, kindTab, search, sort, sortKey]);

  const printDoc = useMemo(
    () =>
      printingRecord
        ? buildPayrollPrintDoc({
            record: printingRecord,
            isRtl,
            employeePhone: employeePhoneMap.get(printingRecord.employeeId) || null,
            currencySymbol,
            companyProfile,
          })
        : null,
    [printingRecord, isRtl, employeePhoneMap, currencySymbol, companyProfile],
  );

  const shareWhatsApp = (rec: PayrollRecord) => {
    const phone = employeePhoneMap.get(rec.employeeId) ?? "";
    const meta = PAYROLL_KIND_META[rec.kind];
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

  const handleDeletePending = async (rec: PayrollRecord) => {
    if (rec.source === "adjustment" && rec.rawAdjustment) {
      await removeAdjustment.mutateAsync(rec.rawAdjustment.id);
      setViewingRecord(null);
    } else if (rec.source === "loan" && rec.rawLoan) {
      await cancelLoan.mutateAsync({ id: rec.rawLoan.id });
      setViewingRecord(null);
    }
  };

  const columns: DataTableColumn<PayrollRecord>[] = [
    {
      key: "number",
      header: isRtl ? "رقم السند" : "Voucher #",
      sortable: true,
      width: "w-[185px]",
      cell: (row) => (
        <RecordIdentityCell
          number={row.number}
          date={row.createdAt.slice(0, 10)}
          timestamp={row.createdAt}
          isRtl={isRtl}
        />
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
            {row.employeeCode && (
              <p className="truncate font-mono text-[10px] text-muted-foreground" dir="ltr">
                {row.employeeCode}
              </p>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "reason",
      header: isRtl ? "البيان" : "Description",
      sortable: true,
      cell: (row) => (
        <div className="max-w-[260px] py-0.5">
          <p className="truncate text-xs font-medium text-foreground" title={row.reason}>
            {row.reason}
          </p>
          {row.notes && row.notes !== row.reason && (
            <p className="truncate text-[11px] text-muted-foreground" title={row.notes}>
              {row.notes}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "kind",
      header: isRtl ? "النوع" : "Type",
      align: "center",
      cell: (row) => {
        const meta = PAYROLL_KIND_META[row.kind];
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
          {toSystemDigits(row.periodLabel)}
        </span>
      ),
    },
    {
      key: "amount",
      header: isRtl ? "المبلغ" : "Amount",
      align: "start",
      sortable: true,
      cell: (row) => {
        const meta = PAYROLL_KIND_META[row.kind];
        const hasPartialRemaining =
          row.kind === "advance" && row.remaining > 0 && row.remaining < row.amount;
        const isPendingCloseAdvance =
          row.kind === "advance" && row.remaining >= row.amount && row.status === "ACTIVE";
        return (
          <div className="flex flex-col items-start py-0.5">
            <span className={`font-mono text-sm font-bold tabular-nums ${meta.amountClass}`}>
              <HrMoney amount={row.amount} negative={row.kind === "deduction"} />
            </span>
            {hasPartialRemaining ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400">
                <span>{isRtl ? "متبقي للخصم:" : "Rem:"}</span>
                <HrMoney amount={row.remaining} className="font-mono font-semibold" />
              </span>
            ) : isPendingCloseAdvance ? (
              <span className="text-[10px] text-muted-foreground">
                {isRtl
                  ? `يُخصم عند إقفال ${toSystemDigits(row.periodLabel)}`
                  : `Deducted on ${row.periodLabel} close`}
              </span>
            ) : null}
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
            onClick={() => setAdjustOpen(true)}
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

      {/* ─── 4 بطاقات مؤشرات فورتكس بدون تكرار العملة ─── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي المصروف والمسلم" : "Total Disbursed"}
          value={metrics.totalDisbursed}
          type="currency"
          subtitle={`${toSystemDigits(String(metrics.salaryCount + metrics.advanceCount))} ${isRtl ? "سند صرف" : "vouchers"}`}
          icon={<Wallet className="h-4 w-4 text-emerald-500" />}
          tone="success"
        />
        <VortexMetricCard
          title={isRtl ? "رصيد السلف القائم" : "Active Advances"}
          value={metrics.totalAdvances}
          type="currency"
          subtitle={`${toSystemDigits(String(metrics.advanceCount))} ${isRtl ? "سلفة / سحب" : "advances"}`}
          icon={<HandCoins className="h-4 w-4 text-blue-500" />}
          tone="info"
        />
        <VortexMetricCard
          title={isRtl ? "المكافآت والخصومات" : "Bonuses & Deductions"}
          value={metrics.totalBonuses - metrics.totalDeductions}
          type="currency"
          subtitle={`${toSystemDigits(String(metrics.bonusCount))} ${isRtl ? "مكافأة" : "bonus"} · ${toSystemDigits(String(metrics.deductionCount))} ${isRtl ? "خصم" : "ded."}`}
          icon={<Award className="h-4 w-4 text-amber-500" />}
          tone="warning"
        />
        <VortexMetricCard
          title={isRtl ? "إجمالي السجلات" : "Total Records"}
          value={records.length}
          type="count"
          currency=""
          subtitle={isRtl ? "عمليات الرواتب والسلف" : "payroll operations"}
          icon={<CheckCircle2 className="h-4 w-4 text-purple-500" />}
          tone="default"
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
            filters={{
              definitions: filterDefinitions,
              values: filters,
              onValueChange: setFilters,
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
        minWidth={860}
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
          const meta = PAYROLL_KIND_META[row.kind];
          return (
            <div className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-4 transition-all duration-200 hover:shadow-md">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block truncate font-mono text-xs font-bold text-foreground group-hover:text-primary">
                      {row.number}
                    </span>
                    <span className="mt-1 inline-flex items-center rounded-md border border-border/60 bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                      {toSystemDigits(row.periodLabel)}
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
                    <HrMoney amount={row.amount} negative={row.kind === "deduction"} />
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

      {/* ─── لوحة تفاصيل السجل الموحدة — مطابقة لتفاصيل فاتورة المبيعات ─── */}
      <VortexPayrollDetailsSheet
        open={Boolean(viewingRecord)}
        onOpenChange={(open) => {
          if (!open) setViewingRecord(null);
        }}
        record={viewingRecord}
        employeePhone={
          viewingRecord ? (employeePhoneMap.get(viewingRecord.employeeId) ?? null) : null
        }
        isRtl={isRtl}
        deletingPending={removeAdjustment.isPending || cancelLoan.isPending}
        onPrint={(rec) => setPrintingRecord(rec)}
        onWhatsApp={shareWhatsApp}
        onViewEmployee={(employeeId) =>
          void navigate({ to: "/hr/employees/$employeeId", params: { employeeId } })
        }
        onDeletePending={handleDeletePending}
      />

      {/* ─── نافذة تسجيل مكافأة أو خصم لموظف (بدون البند) ─── */}
      <EmployeeAdjustmentModal open={adjustOpen} onClose={() => setAdjustOpen(false)} />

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

function toTimestamp(value: string): number {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
}
