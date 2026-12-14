import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ChevronLeft } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { ProfilePageSkeleton } from "@/components/contacts/profile/profile-skeleton";
import { employeeKeys, useHrEmployee } from "@/hooks/use-hr-employees";
import { useHrLoanMutations, useHrLoans } from "@/hooks/use-hr-phase7";
import { useHrPayrollAdjustmentMutations, useHrPayrollAdjustments } from "@/hooks/use-hr-payroll";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { EmployeeFormModal } from "@/components/hr/employee-form-modal";
import { EmployeeAdvanceModal } from "@/components/hr/employee-advance-modal";
import { EmployeeAdjustmentModal } from "@/components/hr/employee-adjustment-modal";
import { VortexPayrollDetailsSheet } from "@/components/hr/payroll-details-sheet";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import {
  buildPayrollPrintDoc,
  normalizePayrollRecords,
  PAYROLL_KIND_META,
  type PayrollRecord,
} from "@/components/hr/payroll-records";
import { EmployeeProfileCard } from "@/components/hr/employee-profile/employee-profile-card";
import {
  EmployeeActivityChart,
  EmployeeKpiStrip,
} from "@/components/hr/employee-profile/employee-insights";
import { EmployeeActivityLedger } from "@/components/hr/employee-profile/employee-activity-ledger";
import { EmployeeContractsSection } from "@/components/hr/employee-profile/employee-contracts-section";

export const Route = createFileRoute("/_app/hr/employees/$employeeId")({
  head: () => ({ meta: [{ title: "ملف الموظف — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <EmployeeDetailPage />
    </ModuleGuard>
  ),
});

const round2 = (n: number) => Math.round(n * 100) / 100;

function EmployeeDetailPage() {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { currencySymbol, companyProfile } = useCompanyCurrency();
  const { employeeId } = Route.useParams();

  const [editOpen, setEditOpen] = useState(false);
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [viewingRecord, setViewingRecord] = useState<PayrollRecord | null>(null);
  const [printingRecord, setPrintingRecord] = useState<PayrollRecord | null>(null);

  const { data, isLoading, error } = useHrEmployee(employeeId);
  const { data: loans = [], isLoading: loadingLoans } = useHrLoans({ employee_id: employeeId });
  const { data: allAdjustments = [], isLoading: loadingAdjustments } = useHrPayrollAdjustments();
  const { remove: removeAdjustment } = useHrPayrollAdjustmentMutations();
  const { cancel: cancelLoan } = useHrLoanMutations();

  const employeeAdjustments = useMemo(
    () => allAdjustments.filter((a) => a.employee_id === employeeId),
    [allAdjustments, employeeId],
  );

  const records = useMemo(
    () => normalizePayrollRecords(loans, employeeAdjustments, isAr),
    [loans, employeeAdjustments, isAr],
  );

  const employee = data?.employee ?? null;
  const canViewSalary = data?.canViewSalary ?? false;

  const { stats, activeAdvancesCount, activeContractNumber } = useMemo(() => {
    const contracts = data?.contracts ?? [];
    const activeContract = contracts.find((c) => c.status === "ACTIVE") ?? contracts[0] ?? null;
    const monthlySalary = round2(
      Number(activeContract?.basic_salary ?? employee?.basic_salary ?? 0),
    );

    const activeLoans = loans.filter((l) => l.status === "ACTIVE");
    const withdrawnAdvances = round2(
      activeLoans.reduce((sum, l) => sum + (Number(l.outstanding) || 0), 0),
    );

    let totalDisbursed = 0;
    let bonusesTotal = 0;
    let deductionsTotal = 0;
    let vouchersCount = 0;
    let bonusesCount = 0;
    let deductionsCount = 0;
    let lastActivity: string | null = null;

    for (const r of records) {
      if (r.status === "CANCELLED") continue;
      if (!lastActivity || r.createdAt > lastActivity) lastActivity = r.createdAt;
      if (r.kind === "salary" || r.kind === "advance") {
        totalDisbursed += r.amount;
        vouchersCount += 1;
      } else if (r.kind === "bonus") {
        bonusesTotal += r.amount;
        bonusesCount += 1;
      } else if (r.kind === "deduction") {
        deductionsTotal += r.amount;
        deductionsCount += 1;
      }
    }

    totalDisbursed = round2(totalDisbursed);
    bonusesTotal = round2(bonusesTotal);
    deductionsTotal = round2(deductionsTotal);
    const remainingThisMonth = Math.max(
      0,
      round2(monthlySalary + bonusesTotal - deductionsTotal - withdrawnAdvances),
    );

    return {
      activeAdvancesCount: activeLoans.length,
      activeContractNumber: activeContract?.contract_number ?? null,
      stats: {
        monthlySalary,
        remainingThisMonth,
        withdrawnAdvances,
        totalDisbursed,
        bonusesTotal,
        deductionsTotal,
        vouchersCount,
        bonusesCount,
        deductionsCount,
        lastActivity,
      },
    };
  }, [data, employee, loans, records]);

  const printDoc = useMemo(
    () =>
      printingRecord
        ? buildPayrollPrintDoc({
            record: printingRecord,
            isRtl: isAr,
            employeePhone: employee?.phone ?? null,
            currencySymbol,
            companyProfile,
          })
        : null,
    [printingRecord, isAr, employee?.phone, currencySymbol, companyProfile],
  );

  if (isLoading) {
    return <ProfilePageSkeleton />;
  }

  if (error || !employee) {
    return (
      <div className="grid min-h-[60vh] place-items-center space-y-3 text-center">
        <EmptyState
          title={t("common.error")}
          description={
            error instanceof Error
              ? error.message
              : isAr
                ? "لم يتم العثور على الموظف"
                : "Employee not found"
          }
          variant="page"
        />
        <Button
          variant="outline"
          icon={<ArrowRight className="size-4" />}
          onClick={() => navigate({ to: "/hr/employees" })}
        >
          {isAr ? "عودة لقائمة الموظفين" : "Back to employees"}
        </Button>
      </div>
    );
  }

  const openWhatsAppEmployee = () => {
    if (!employee.phone) return;
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "general_customer_notice",
        language: isAr ? "ar" : "en",
        customer: {
          id: employee.id,
          name: employee.full_name_ar,
          phone: employee.phone,
          balance: 0,
        },
      }),
    );
    if (rendered.canSendWhatsApp && rendered.whatsAppUrl) {
      window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
    }
  };

  const shareRecordWhatsApp = (rec: PayrollRecord) => {
    if (!employee.phone) return;
    const meta = PAYROLL_KIND_META[rec.kind];
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "payroll_payment",
        language: isAr ? "ar" : "en",
        customer: {
          id: employee.id,
          name: employee.full_name_ar,
          phone: employee.phone,
          balance: 0,
        },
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

  return (
    <div className="space-y-3 pb-8" dir={isAr ? "rtl" : "ltr"}>
      {/* مسار التنقل — مطابق لملف العميل */}
      <nav className="flex items-center gap-1 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={() => navigate({ to: "/hr/employees" })}
          className="font-semibold transition hover:text-primary"
        >
          {t("hr.employees.title")}
        </button>
        <ChevronLeft className="size-3.5 ltr:rotate-180" />
        <span className="truncate font-bold text-foreground">{employee.full_name_ar}</span>
      </nav>

      <div className="grid items-start gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)]">
        <EmployeeProfileCard
          employee={employee}
          baseSalary={stats.monthlySalary}
          canViewSalary={canViewSalary}
          activeAdvancesCount={activeAdvancesCount}
          activeContractNumber={activeContractNumber}
          isAr={isAr}
          statusLabel={t(`hr.employees.status_${employee.status.toLowerCase()}`)}
          onWhatsApp={openWhatsAppEmployee}
          onPayOrAdvance={() => setAdvanceOpen(true)}
          onBonusOrDeduction={() => setAdjustOpen(true)}
          onEdit={() => setEditOpen(true)}
        />

        <div className="min-w-0 space-y-3">
          <EmployeeKpiStrip
            stats={stats}
            canViewSalary={canViewSalary}
            positionName={employee.position_name}
            isAr={isAr}
          />

          <EmployeeActivityChart records={records} isAr={isAr} />

          <EmployeeActivityLedger
            records={records}
            isAr={isAr}
            loading={loadingLoans || loadingAdjustments}
            onOpenRecord={(rec) => setViewingRecord(rec)}
          />

          <EmployeeContractsSection
            employeeId={employee.id}
            contracts={data?.contracts ?? []}
            defaultSalary={stats.monthlySalary}
            defaultHireDate={employee.hire_date}
            canViewSalary={canViewSalary}
            isAr={isAr}
          />
        </div>
      </div>

      <EmployeeFormModal
        open={editOpen}
        onClose={() => {
          setEditOpen(false);
          void queryClient.invalidateQueries({ queryKey: employeeKeys.detail(employeeId) });
        }}
        employee={employee}
      />

      <EmployeeAdvanceModal
        open={advanceOpen}
        onClose={() => setAdvanceOpen(false)}
        employeeId={employee.id}
        employeeName={employee.full_name_ar}
        employeeCode={employee.employee_code}
      />

      <EmployeeAdjustmentModal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        employeeId={employee.id}
        employeeName={employee.full_name_ar}
      />

      <VortexPayrollDetailsSheet
        open={Boolean(viewingRecord)}
        onOpenChange={(open) => {
          if (!open) setViewingRecord(null);
        }}
        record={viewingRecord}
        employeePhone={employee.phone}
        isRtl={isAr}
        deletingPending={removeAdjustment.isPending || cancelLoan.isPending}
        onPrint={(rec) => setPrintingRecord(rec)}
        onWhatsApp={shareRecordWhatsApp}
        onDeletePending={handleDeletePending}
      />

      {printDoc && (
        <LuxuryPrintPreviewModal
          open={Boolean(printingRecord)}
          onClose={() => setPrintingRecord(null)}
          document={printDoc}
          documentType="payment_receipt"
          title={printDoc.title}
          rtl={isAr}
        />
      )}
    </div>
  );
}
