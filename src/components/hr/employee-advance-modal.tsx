import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Banknote, CheckCircle2, HandCoins, Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/ui/amount-input";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { useVoucherSettlement } from "@/components/vouchers/party-voucher-form";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { PartyPicker } from "@/components/commerce/party-picker";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useHrEmployee, useHrEmployees } from "@/hooks/use-hr-employees";
import { useHrLoanMutations, useHrLoans } from "@/hooks/use-hr-phase7";
import { useHrPayrollPeriods } from "@/hooks/use-hr-payroll";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { paymentMethodLabel, requiresPaymentReference } from "@/lib/payments/payment-methods";
import { tafqit } from "@/lib/treasury/vouchers";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { HrMoney } from "@/components/hr/hr-money";
import type { UnifiedDocumentData } from "@/lib/templates";

export interface EmployeeAdvanceModalProps {
  open: boolean;
  onClose: () => void;
  employeeId?: string | null;
  employeeName?: string;
  employeeCode?: string | null;
}

function resolvePaymentAccountCode(method?: string | null): string {
  const m = (method || "").toLowerCase();
  if (m === "bank_transfer" || m === "bank" || m === "cheque" || m === "card") return "1111";
  if (m === "wallet" || m === "mobile_money") return "1131";
  return "1101";
}

/**
 * نموذج موحّد لصرف الراتب أو السحب منه — مطابق تماماً لنموذج سندات العملاء (`PartyVoucherForm`):
 * - يتيح اختيار الموظف إن لم يكن محدداً مسبقاً.
 * - يعرض الراتب الشهري، المسحوب/السلف، والمتبقي من راتب الشهر الحالي تلقائياً.
 * - يدعم وضعين في فورم واحد: «سحب من الراتب (سلفة)» أو «صرف المتبقي كاملاً».
 * - يستخدم نفس المكونات الموحدة: `AmountInput` + `tafqit` + `PaymentMethodSelect` + `PosDatePicker` + `LuxuryPrintPreviewModal` + واتساب.
 */
export function EmployeeAdvanceModal({
  open,
  onClose,
  employeeId: initialEmployeeId = null,
  employeeName: initialEmployeeName = "",
  employeeCode: initialEmployeeCode = null,
}: EmployeeAdvanceModalProps) {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const { currencySymbol, companyProfile } = useCompanyCurrency();
  const { create, disburse } = useHrLoanMutations();
  const { data: periods = [] } = useHrPayrollPeriods();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const { methods, isLoading: methodsLoading } = usePaymentMethodsForContext("purchases", {
    includeCredit: false,
  });
  const {
    settlement,
    setSettlement,
    reset: resetSettlement,
  } = useVoucherSettlement("supplier_payment");

  const [pickedEmployeeId, setPickedEmployeeId] = useState<string>(initialEmployeeId ?? "");
  const activeEmployeeId = initialEmployeeId || pickedEmployeeId || "";

  const { data: employeeDetail } = useHrEmployee(
    open && activeEmployeeId ? activeEmployeeId : undefined,
  );
  const { data: employeeLoans = [] } = useHrLoans(
    activeEmployeeId ? { employee_id: activeEmployeeId } : {},
    { enabled: Boolean(open && activeEmployeeId) },
  );

  const [formDate, setFormDate] = useState(todayKey);
  const [amount, setAmount] = useState<number | null>(null);
  const [months, setMonths] = useState("1");
  const [notes, setNotes] = useState("");
  const [printOpen, setPrintOpen] = useState(false);
  const [receipt, setReceipt] = useState<{
    employeeName: string;
    employeePhone: string | null;
    amount: number;
    monthly: number;
    months: number;
    methodLabel: string;
    vesselName: string;
    reference: string | null;
    entryNumber?: string;
    date: string;
    periodLabel: string;
    notes: string | null;
  } | null>(null);

  const resolvedEmployee = useMemo(() => {
    if (employeeDetail?.employee) return employeeDetail.employee;
    return (employeesData?.employees ?? []).find((e) => e.id === activeEmployeeId) ?? null;
  }, [employeeDetail, employeesData, activeEmployeeId]);

  const displayEmployeeName =
    resolvedEmployee?.full_name_ar || initialEmployeeName || (isRtl ? "موظف" : "Employee");
  const displayEmployeeCode = resolvedEmployee?.employee_code ?? initialEmployeeCode ?? null;
  const displayEmployeePhone = resolvedEmployee?.phone ?? null;

  // حساب الراتب الشهري، المسحوب، والمتبقي لهذا الشهر
  const salaryStats = useMemo(() => {
    const contracts = employeeDetail?.contracts ?? [];
    const activeContract = contracts.find((c) => c.status === "ACTIVE") ?? contracts[0] ?? null;
    const monthlySalary = Number(
      activeContract?.basic_salary ?? resolvedEmployee?.basic_salary ?? 0,
    );
    const activeLoans = employeeLoans.filter((l) => l.status === "ACTIVE");
    const withdrawnTotal = activeLoans.reduce((sum, l) => sum + (Number(l.outstanding) || 0), 0);
    const remainingSalary = Math.max(0, Math.round((monthlySalary - withdrawnTotal) * 100) / 100);
    return {
      monthlySalary,
      withdrawnTotal,
      remainingSalary,
      canViewSalary: employeeDetail?.canViewSalary ?? resolvedEmployee?.basic_salary != null,
    };
  }, [employeeDetail, employeeLoans, resolvedEmployee?.basic_salary]);

  const openPeriods = useMemo(() => {
    return [...periods]
      .filter((p) => p.status === "OPEN")
      .sort((a, b) => (a.start_date > b.start_date ? 1 : -1));
  }, [periods]);

  const defaultPeriod = useMemo(() => {
    const matching = openPeriods.find((p) => p.start_date <= formDate && formDate <= p.end_date);
    if (matching) return matching;
    const currentMonthPrefix = formDate.slice(0, 7);
    const sameMonth = openPeriods.find((p) => p.start_date.startsWith(currentMonthPrefix));
    if (sameMonth) return sameMonth;
    return (
      openPeriods.find((p) => p.start_date >= `${currentMonthPrefix}-01`) ?? openPeriods[0] ?? null
    );
  }, [openPeriods, formDate]);

  useEffect(() => {
    if (!open) return;
    setPickedEmployeeId(initialEmployeeId ?? "");
    setFormDate(todayKey());
    setAmount(null);
    setNotes("");
    setReceipt(null);
    setPrintOpen(false);
    resetSettlement();
  }, [open, initialEmployeeId, resetSettlement]);

  const voucherDocument = useMemo<UnifiedDocumentData | null>(() => {
    if (!receipt) return null;
    const memo =
      receipt.notes ||
      (isRtl
        ? `صرف من راتب الموظف (${receipt.periodLabel})`
        : `Salary disbursement (${receipt.periodLabel})`);
    return {
      docType: "payment_receipt",
      title: isRtl ? "سند صرف من الراتب" : "Salary Payment Voucher",
      number: receipt.reference || receipt.entryNumber || `HR-${receipt.date.replace(/-/g, "")}`,
      date: receipt.date ? new Date(receipt.date).toISOString() : new Date().toISOString(),
      partyLabel: isRtl ? "صرفنا إلى الموظف:" : "Paid To Employee:",
      partyName: receipt.employeeName,
      partyPhone: receipt.employeePhone || undefined,
      warehouse: receipt.vesselName || (isRtl ? "الخزينة الرئيسية" : "Main Treasury"),
      payment: receipt.vesselName
        ? `${receipt.methodLabel} (${receipt.vesselName})`
        : receipt.methodLabel,
      status: isRtl ? "معتمد ومرحّل" : "Posted",
      subtotal: receipt.amount,
      tax: 0,
      discount: 0,
      total: receipt.amount,
      paid: receipt.amount,
      balance: 0,
      currency: currencySymbol,
      notes: memo,
      lines: [
        {
          product: memo,
          qty: 1,
          unit: isRtl ? "سند" : "Voucher",
          price: receipt.amount,
          total: receipt.amount,
          code: receipt.reference || undefined,
        },
      ],
      company: {
        name: companyProfile?.name || "Vortex ERP",
        address: companyProfile?.address || undefined,
        phone: companyProfile?.phone || undefined,
      },
    };
  }, [receipt, isRtl, currencySymbol, companyProfile]);

  if (!open) return null;

  const value = amount ?? 0;
  const currentMonthLabel = formDate.slice(0, 7);
  const periodDisplayLabel = defaultPeriod?.code ?? currentMonthLabel;
  const needsReference = requiresPaymentReference(settlement.method);
  const referenceValue = (settlement.reference || settlement.paymentReference || "").trim();

  /**
   * المنطق المحاسبي الذكي (مسار واحد بلا تبديل):
   * - المبلغ ≤ المتبقي من راتب الشهر الحالي → سحب من راتب هذا الشهر (قسط واحد).
   * - المبلغ == المتبقي → صرف كامل المتبقي (سند واحد للشهر الحالي).
   * - المبلغ > المتبقي → يُصفّى المتبقي كاملاً على الشهر الحالي، والفائض
   *   سلفة مُرحَّلة بقسط واحد على الشهر التالي (بلا أي تكرار لنفس الشهر).
   */
  const remainingSalary = salaryStats.canViewSalary ? salaryStats.remainingSalary : 0;
  const isOverRemaining = remainingSalary > 0 && value > remainingSalary + 0.005;
  const isExactRemaining =
    remainingSalary > 0 && !isOverRemaining && Math.abs(value - remainingSalary) <= 0.005;
  const currentPart = isOverRemaining ? remainingSalary : value;
  const excessPart = isOverRemaining ? Math.round((value - remainingSalary) * 100) / 100 : 0;
  const defaultPeriodIndex = openPeriods.findIndex((p) => p.id === defaultPeriod?.id);
  const nextPeriod = defaultPeriodIndex >= 0 ? (openPeriods[defaultPeriodIndex + 1] ?? null) : null;
  const nextPeriodLabel = nextPeriod?.code ?? (isRtl ? "الشهر القادم" : "next month");

  /**
   * ينشئ سند سحب بقسط واحد ويصرفه فوراً — سند واحد لكل استدعاء،
   * بلا تكرار لنفس الشهر (كل استدعاء يمر بفترة مستقلة).
   */
  async function createAndDisburseSingle(input: {
    principal: number;
    startPeriodId: string | null;
    reason: string;
  }): Promise<{ reference: string | null; entryNumber?: string }> {
    const created = await create.mutateAsync({
      employee_id: activeEmployeeId,
      kind: "ADVANCE",
      principal: input.principal,
      installments_count: 1,
      installment_amount: input.principal,
      start_period_id: input.startPeriodId,
      reason: input.reason,
      notes: notes.trim() || null,
    });
    const ref = referenceValue || created.loanNumber || null;
    const paid = await disburse.mutateAsync({
      id: created.id,
      payment_account_code: resolvePaymentAccountCode(settlement.method),
      entry_date: formDate,
      reference: ref,
    });
    return { reference: ref, entryNumber: paid.entryNumber };
  }

  async function submit() {
    if (!activeEmployeeId) {
      toast.error(isRtl ? "اختر الموظف أولاً" : "Select an employee first");
      return;
    }
    if (value <= 0) {
      toast.error(t("hr.advance.amount_required"));
      return;
    }
    if (needsReference && !referenceValue) {
      toast.error(
        isRtl ? "رقم المرجع / الحوالة مطلوب لطريقة الدفع المختارة" : "Reference is required",
      );
      return;
    }

    try {
      let entryNumber: string | undefined;

      if (isOverRemaining) {
        // ١) تصفية المتبقي من راتب الشهر الحالي — سند مستقل لهذا الشهر فقط.
        const settled = await createAndDisburseSingle({
          principal: currentPart,
          startPeriodId: defaultPeriod?.id ?? null,
          reason: isRtl
            ? `صرف المتبقي من راتب شهر ${periodDisplayLabel}`
            : `Remaining salary payment (${periodDisplayLabel})`,
        });
        entryNumber = settled.entryNumber;
        // ٢) الفائض سلفة مُرحّلة بقسط واحد على الشهر التالي — لا يلامس الشهر الحالي.
        const carried = await createAndDisburseSingle({
          principal: excessPart,
          startPeriodId: nextPeriod?.id ?? null,
          reason: isRtl
            ? `سحب مُرحّل على شهر ${nextPeriodLabel}`
            : `Carried-forward withdrawal (${nextPeriodLabel})`,
        });
        entryNumber = carried.entryNumber ?? entryNumber;
      } else {
        const reasonText = isExactRemaining
          ? salaryStats.withdrawnTotal <= 0
            ? isRtl
              ? `صرف راتب شهر ${periodDisplayLabel}`
              : `Salary payment (${periodDisplayLabel})`
            : isRtl
              ? `صرف المتبقي من راتب شهر ${periodDisplayLabel}`
              : `Remaining salary payment (${periodDisplayLabel})`
          : isRtl
            ? `سحب من راتب شهر ${periodDisplayLabel}`
            : `Salary withdrawal (${periodDisplayLabel})`;
        const single = await createAndDisburseSingle({
          principal: value,
          startPeriodId: defaultPeriod?.id ?? null,
          reason: reasonText,
        });
        entryNumber = single.entryNumber;
      }

      const vesselName =
        settlement.bankAccountName ||
        settlement.cashboxName ||
        (isRtl ? "الخزينة الرئيسية" : "Main Treasury");

      setReceipt({
        employeeName: displayEmployeeName,
        employeePhone: displayEmployeePhone,
        amount: value,
        monthly: value,
        months: 1,
        methodLabel: paymentMethodLabel(settlement.method, isRtl ? "ar" : "en"),
        vesselName,
        reference: referenceValue || null,
        entryNumber,
        date: formDate,
        periodLabel: isOverRemaining
          ? isRtl
            ? `${periodDisplayLabel} + ${nextPeriodLabel}`
            : `${periodDisplayLabel} + ${nextPeriodLabel}`
          : periodDisplayLabel,
        notes: isOverRemaining
          ? isRtl
            ? `صرف ${money(currentPart)} من راتب الشهر الحالي و${money(excessPart)} سلفة على ${nextPeriodLabel}`
            : `${money(currentPart)} from current month, ${money(excessPart)} carried to ${nextPeriodLabel}`
          : notes.trim() || null,
      });
      toast.success(t("hr.advance.done"));
    } catch {
      /* الرسالة تظهر من onError في الـ hook */
    }
  }

  function handleWhatsAppShare() {
    if (!receipt) return;
    // عبر المحرك الموحد: يُلغي المشاركة إذا كانت القناة أو حدث سند القبض موقوفًا.
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "payment_received",
        language: isRtl ? "ar" : "en",
        customer: {
          id: "",
          name: receipt.employeeName,
          phone: receipt.employeePhone,
          balance: 0,
        },
        payment: {
          receiptNumber: receipt.reference || receipt.entryNumber || "",
          date: receipt.date,
          amount: receipt.amount,
          method: receipt.methodLabel,
          notes: receipt.notes ?? undefined,
        },
      }),
    );
    if (rendered.canSendWhatsApp && rendered.whatsAppUrl) {
      window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
    } else if (typeof navigator !== "undefined" && navigator.share && rendered.text) {
      // لا رقم صالح: مشاركة النص فقط دون رابط واتساب مباشر — وبعد بوابة الإعدادات نفسها.
      void navigator
        .share({ title: receipt.reference ?? "", text: rendered.text })
        .catch(() => undefined);
    }
  }

  const handleClose = () => {
    setReceipt(null);
    setPrintOpen(false);
    onClose();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) handleClose();
        }}
      >
        <div className="w-full max-w-2xl rounded-2xl border-2 border-primary/30 bg-card p-5 sm:p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-200 my-auto max-h-[94vh] overflow-y-auto">
          {/* رأس النموذج — مطابق لسند صرف العميل والمورد */}
          <div className="flex items-center justify-between pb-3.5 border-b border-border/60">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                {receipt ? <CheckCircle2 className="size-5" /> : <HandCoins className="size-5" />}
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-foreground">
                  {receipt
                    ? t("hr.advance.receipt_title")
                    : isRtl
                      ? "سند صرف / سحب من الراتب"
                      : "Salary Payment / Advance Voucher"}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {receipt
                    ? t("hr.advance.receipt_hint")
                    : isRtl
                      ? `شهر ${periodDisplayLabel} (تلقائي حسب تاريخ النظام)`
                      : `Month ${periodDisplayLabel} (Auto from system date)`}
                </p>
              </div>
            </div>
            <Button variant="ghost" size="icon" onClick={handleClose} className="rounded-full">
              <X className="size-5" />
            </Button>
          </div>

          {receipt ? (
            <div className="mt-5 space-y-4">
              <div className="rounded-2xl border border-border/60 bg-muted/30 p-4 text-sm">
                <Row label={t("hr.advance.employee")} value={receipt.employeeName} />
                <Row label={t("hr.advance.amount")} value={toSystemDigits(money(receipt.amount))} />
                <Row
                  label={t("hr.advance.account")}
                  value={`${receipt.methodLabel} — ${receipt.vesselName}`}
                />
                <Row label={t("hr.advance.start_period")} value={receipt.periodLabel} />
                {receipt.reference ? (
                  <Row label={t("hr.advance.reference")} value={receipt.reference} />
                ) : null}
                {receipt.entryNumber ? (
                  <Row label={t("hr.advance.entry")} value={receipt.entryNumber} />
                ) : null}
                <Row label={t("hr.advance.date")} value={formatFormalDate(receipt.date)} />
              </div>

              <div className="pt-3 border-t border-border/60 flex items-center justify-between flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={handleClose}>
                  {t("common.close")}
                </Button>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleWhatsAppShare}
                    className="gap-1.5 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10"
                  >
                    <WhatsAppIcon className="size-4" />
                    <span>{isRtl ? "واتساب" : "WhatsApp"}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setPrintOpen(true)}
                    className="gap-1.5 font-semibold"
                  >
                    <Printer className="size-4" />
                    <span>{isRtl ? "طباعة السند الموحد" : "Print Unified Voucher"}</span>
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <form
              className="mt-4 space-y-3.5"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
              noValidate
            >
              {/* اختيار الموظف — قائمة بحث موحدة مثل العملاء والموردين (بدون كود الموظف) */}
              {!initialEmployeeId ? (
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-foreground">
                    {isRtl ? "اختر الموظف" : "Select Employee"}
                    <span className="text-destructive ms-1">*</span>
                  </label>
                  <PartyPicker
                    kind="customer"
                    lang={lang}
                    label={isRtl ? "الموظفون" : "Employees"}
                    value={pickedEmployeeId}
                    onChange={setPickedEmployeeId}
                    autoFocus
                    emptyLabel={isRtl ? "اختر موظفاً لصرف راتبه..." : "Select employee..."}
                    options={(employeesData?.employees ?? []).map((emp) => ({
                      id: emp.id,
                      name: emp.full_name_ar,
                      phone: emp.position_name ?? null,
                    }))}
                  />
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-xl border border-border/60 bg-surface-2/40 px-3.5 py-2 text-xs">
                  <span className="text-muted-foreground">{t("hr.advance.employee")}:</span>
                  <span className="font-bold text-foreground">{displayEmployeeName}</span>
                </div>
              )}

              {/* شريط ملخص راتب هذا الشهر: الراتب | المسحوب | المتبقي */}
              {activeEmployeeId && (
                <div className="grid grid-cols-3 gap-2 rounded-2xl border border-border/70 bg-surface-2/40 p-2.5 text-center">
                  <div>
                    <span className="block text-[10px] text-muted-foreground">
                      {isRtl ? "الراتب الشهري" : "Monthly Salary"}
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-bold text-foreground tabular-nums">
                      {salaryStats.canViewSalary ? (
                        <HrMoney amount={salaryStats.monthlySalary} />
                      ) : (
                        "•••"
                      )}
                    </span>
                  </div>
                  <div className="border-x border-border/50 px-1">
                    <span className="block text-[10px] text-muted-foreground">
                      {isRtl ? "المسحوب / السلف" : "Withdrawn"}
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-bold text-rose-500 tabular-nums">
                      <HrMoney amount={salaryStats.withdrawnTotal} />
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted-foreground">
                      {isRtl ? "المتبقي هذا الشهر" : "Remaining"}
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {salaryStats.canViewSalary ? (
                        <HrMoney amount={salaryStats.remainingSalary} />
                      ) : (
                        "•••"
                      )}
                    </span>
                  </div>
                </div>
              )}

              {/* ── صف المبلغ مع الاختصار الذكي والمعاينة الفورية ── */}
              <section className="space-y-1.5 rounded-2xl border border-border/70 bg-card p-2.5">
                <div className="flex min-h-5 items-center justify-between gap-2">
                  <label className="truncate text-xs font-bold text-foreground">
                    {t("hr.advance.amount")}
                  </label>
                  {salaryStats.canViewSalary && salaryStats.remainingSalary > 0 && (
                    <button
                      type="button"
                      onClick={() => setAmount(salaryStats.remainingSalary)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary transition hover:bg-primary/15 cursor-pointer"
                    >
                      <span>{isRtl ? "صرف كامل المتبقي:" : "Pay full remaining:"}</span>
                      <span className="font-mono tabular-nums [unicode-bidi:isolate]">
                        {money(salaryStats.remainingSalary)}
                      </span>
                    </button>
                  )}
                </div>
                <AmountInput
                  min={0.01}
                  value={amount}
                  onValueChange={setAmount}
                  placeholder="0"
                  autoFocus
                  wordsClassName="text-[10px]"
                  containerClassName="min-w-0 [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-base [&_input]:font-black"
                />
                {value > 0 && (
                  <p className="text-[11px] font-medium text-primary px-1">{tafqit(value)}</p>
                )}
                {/* المعاينة الذكية: كيف سيُسجّل المبلغ محاسبياً قبل الاعتماد */}
                {value > 0 && salaryStats.canViewSalary && (
                  <div
                    className={`flex items-center justify-between rounded-lg px-2 py-1 text-[11px] font-semibold ${
                      isOverRemaining
                        ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        : isExactRemaining
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "bg-muted text-muted-foreground"
                    }`}
                  >
                    <span>
                      {isOverRemaining
                        ? isRtl
                          ? `يُصرف ${money(currentPart)} من راتب هذا الشهر، و${money(excessPart)} سلفة مُرحّلة على ${nextPeriodLabel}`
                          : `${money(currentPart)} from this month, ${money(excessPart)} carried to ${nextPeriodLabel}`
                        : isExactRemaining
                          ? isRtl
                            ? `صرف كامل المتبقي من راتب هذا الشهر (${periodDisplayLabel})`
                            : `Full remaining salary for ${periodDisplayLabel}`
                          : isRtl
                            ? `سحب من راتب هذا الشهر — يتبقى ${money(Math.max(0, remainingSalary - value))}`
                            : `Withdrawal — remaining after: ${money(Math.max(0, remainingSalary - value))}`}
                    </span>
                  </div>
                )}
              </section>

              {/* ── صف طريقة الدفع ومصدرها (PaymentMethodSelect الموحّد) ── */}
              <section className="space-y-1.5">
                <label className="block text-xs font-bold text-foreground">
                  {isRtl ? "طريقة الدفع ومصدرها" : "Payment Method & Source"}
                </label>
                <PaymentMethodSelect
                  context="purchases"
                  methods={methods}
                  loading={methodsLoading}
                  value={settlement.paymentMethodId ?? settlement.method}
                  onChange={(selected) =>
                    setSettlement((cur) => ({
                      ...cur,
                      method: selected.legacyValue,
                      paymentMethodId: selected.id,
                      cashboxId: null,
                      cashboxName: null,
                      bankAccountId: null,
                      bankAccountName: null,
                      reference: "",
                      paymentReference: null,
                    }))
                  }
                  settlement={settlement}
                  onSettlementChange={setSettlement}
                  includeCredit={false}
                  className="w-full min-w-0"
                  triggerClassName="h-10"
                />
              </section>

              {/* ── التاريخ والملاحظات (نفس عقد PartyVoucherForm) ── */}
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
                <div className="min-w-0 space-y-1.5">
                  <label className="block text-xs font-bold text-foreground">
                    {isRtl ? "تاريخ السند" : "Voucher Date"}
                  </label>
                  <PosDatePicker
                    value={formDate}
                    onChange={setFormDate}
                    lang={isRtl ? "ar" : "en"}
                    compactMobile={false}
                    className="w-full"
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <label className="block text-xs font-bold text-foreground">
                    {isRtl ? "ملاحظات (اختياري)" : "Notes (optional)"}
                  </label>
                  <Input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={isRtl ? "سبب السحب أو ملاحظة..." : "Reason or note..."}
                    className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground"
                  />
                </div>
              </section>

              {/* ── شريط أزرار الفوتر الموحد: إلغاء يساراً واعتماد يميناً ── */}
              <VoucherFormActions
                onCancel={handleClose}
                isSubmitting={create.isPending || disburse.isPending}
                disabled={!activeEmployeeId || value <= 0 || (needsReference && !referenceValue)}
                submitLabel={isRtl ? "اعتماد وصرف السند" : "Approve & Pay"}
                submitIcon={<Banknote className="size-4" />}
              />
            </form>
          )}
        </div>
      </div>

      {voucherDocument && (
        <LuxuryPrintPreviewModal
          open={printOpen}
          onClose={() => setPrintOpen(false)}
          document={voucherDocument}
          documentType="payment_receipt"
          title={voucherDocument.title}
          rtl={isRtl}
        />
      )}
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/40 py-2 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold text-foreground">{value}</span>
    </div>
  );
}
