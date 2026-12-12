import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Banknote, CheckCircle2, CreditCard, Info, Receipt, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useHrLoanMutations } from "@/hooks/use-hr-phase7";
import { useHrPayrollPeriods } from "@/hooks/use-hr-payroll";
import { printEmployeeReceipt } from "@/lib/hr/employee-receipt";
import { formatFormalDate, formatSystemNumber } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { tafqit } from "@/lib/treasury/vouchers";

const VESSEL_ACCOUNTS = [
  { code: "1101", key: "cash", methodKey: "cash" },
  { code: "1111", key: "bank", methodKey: "bank_transfer" },
  { code: "1131", key: "wallet", methodKey: "wallet" },
] as const;

export interface EmployeeAdvanceModalProps {
  open: boolean;
  onClose: () => void;
  employeeId: string | null;
  employeeName: string;
  employeeCode?: string | null;
}

/**
 * «سحب من الراتب / سلفة موظف» — مصمَّم بنفس نموذج ومكوّنات سندات الصرف:
 * - التاريخ الموحد في النظام (`todayKey`) ويُمرَّر كـ `entry_date` لقيد الصرف (P-05).
 * - اختيار الشهر/الفترة المحاسبية الحالية المفتوحة تلقائياً بدون إسقاط خاطئ على شهر آخر.
 * - الوعاء وطريقة الدفع والمرجع والمبلغ مع التفقيط الفوري والبيان والملاحظات.
 */
export function EmployeeAdvanceModal({
  open,
  onClose,
  employeeId,
  employeeName,
  employeeCode,
}: EmployeeAdvanceModalProps) {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const { currencySymbol, companyProfile } = useCompanyCurrency();
  const { create, disburse } = useHrLoanMutations();
  const { data: periods = [] } = useHrPayrollPeriods();

  const [formDate, setFormDate] = useState(todayKey);
  const [amount, setAmount] = useState<number | null>(null);
  const [months, setMonths] = useState("1");
  const [account, setAccount] = useState("1101");
  const [paymentReference, setPaymentReference] = useState("");
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>("AUTO");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [receipt, setReceipt] = useState<{
    amount: number;
    monthly: number;
    months: number;
    accountLabel: string;
    reference: string | null;
    entryNumber?: string;
    date: string;
    periodLabel: string;
  } | null>(null);

  const openPeriods = useMemo(() => {
    return [...periods]
      .filter((p) => p.status === "OPEN")
      .sort((a, b) => (a.start_date > b.start_date ? 1 : -1));
  }, [periods]);

  // تحديد الفترة المحاسبية المطابقة لتاريخ السند (الشهر الحالي) تلقائياً،
  // وإلا أقرب فترة مفتوحة تبدأ في نفس الشهر أو بعده (بدلاً من أخذ أحدث فترة عشوائياً).
  const defaultPeriod = useMemo(() => {
    const matching = openPeriods.find((p) => p.start_date <= formDate && formDate <= p.end_date);
    if (matching) return matching;

    const currentMonthPrefix = formDate.slice(0, 7);
    const sameMonth = openPeriods.find((p) => p.start_date.startsWith(currentMonthPrefix));
    if (sameMonth) return sameMonth;

    const upcoming = openPeriods.find((p) => p.start_date >= `${currentMonthPrefix}-01`);
    return upcoming ?? openPeriods[0] ?? null;
  }, [openPeriods, formDate]);

  const resolvedPeriod = useMemo(() => {
    if (selectedPeriodId === "AUTO") return defaultPeriod;
    return openPeriods.find((p) => p.id === selectedPeriodId) ?? defaultPeriod;
  }, [selectedPeriodId, openPeriods, defaultPeriod]);

  useEffect(() => {
    if (!open) return;
    setFormDate(todayKey());
    setAmount(null);
    setMonths("1");
    setAccount("1101");
    setPaymentReference("");
    setSelectedPeriodId("AUTO");
    setReason("");
    setNotes("");
    setReceipt(null);
  }, [open]);

  if (!open) return null;

  const count = Math.max(1, Number(months) || 1);
  const value = amount ?? 0;
  const monthly = count > 0 ? Math.round((value / count + Number.EPSILON) * 100) / 100 : value;
  const currentMonthLabel = formDate.slice(0, 7);
  const periodDisplayLabel = resolvedPeriod?.code ?? currentMonthLabel;

  const resolveVesselLabel = (code: string) => {
    const vessel = VESSEL_ACCOUNTS.find((c) => c.code === code) ?? VESSEL_ACCOUNTS[0];
    return paymentMethodLabel(vessel.methodKey, isRtl ? "ar" : "en");
  };

  async function submit() {
    if (!employeeId || value <= 0) {
      toast.error(t("hr.advance.amount_required"));
      return;
    }
    try {
      const created = await create.mutateAsync({
        employee_id: employeeId,
        kind: "ADVANCE",
        principal: value,
        installments_count: count,
        installment_amount: monthly,
        start_period_id: resolvedPeriod?.id ?? null,
        reason: reason.trim() || null,
        notes: notes.trim() || null,
      });
      const refValue = paymentReference.trim() || created.loanNumber || null;
      const paid = await disburse.mutateAsync({
        id: created.id,
        payment_account_code: account,
        entry_date: formDate,
        reference: refValue,
      });
      setReceipt({
        amount: value,
        monthly,
        months: count,
        accountLabel: resolveVesselLabel(account),
        reference: refValue,
        entryNumber: paid.entryNumber,
        date: formDate,
        periodLabel: periodDisplayLabel,
      });
      toast.success(t("hr.advance.done"));
    } catch {
      /* الرسالة تظهر من onError في الـ hook */
    }
  }

  function print() {
    if (!receipt) return;
    printEmployeeReceipt({
      company: companyProfile
        ? {
            name: companyProfile.name,
            address: companyProfile.address,
            phone: companyProfile.phone,
          }
        : null,
      currencySymbol,
      employeeName,
      employeeCode: employeeCode ?? null,
      amount: receipt.amount,
      monthly: receipt.monthly,
      months: receipt.months,
      accountLabel: receipt.accountLabel,
      reference: receipt.reference,
      entryNumber: receipt.entryNumber ?? null,
      date: receipt.date,
      reason: reason.trim() || null,
      periodLabel: receipt.periodLabel,
    });
  }

  const handleClose = () => {
    setReceipt(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="w-full max-w-4xl rounded-2xl border-2 border-primary/30 bg-card p-5 sm:p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-200 my-auto max-h-[94vh] overflow-y-auto">
        {/* رأس النموذج — مطابق لسندات الصرف */}
        <div className="flex items-center justify-between pb-4 border-b border-border/60">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
              {receipt ? <CheckCircle2 className="size-5" /> : <CreditCard className="size-5" />}
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-foreground">
                {receipt
                  ? t("hr.advance.receipt_title")
                  : isRtl
                    ? "سند صرف سلفة / سحب من الراتب"
                    : "Salary Advance Payment Voucher"}
              </h3>
              <p className="text-xs text-muted-foreground">
                {receipt
                  ? t("hr.advance.receipt_hint")
                  : isRtl
                    ? "يُرحَّل قيد صرف السلفة فوراً ويُستقطع تلقائياً من مسير رواتب الشهر المحدد"
                    : "Posts an accounting disbursement entry and deducts automatically in payroll"}
              </p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={handleClose} className="rounded-full">
            <X className="size-5" />
          </Button>
        </div>

        {receipt ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-2xl border border-border/60 bg-muted/30 p-4 sm:p-5 text-sm">
              <Row label={t("hr.advance.employee")} value={employeeName} />
              <Row label={t("hr.advance.amount")} value={fmt(receipt.amount)} />
              <Row label={t("hr.advance.installments")} value={String(receipt.months)} />
              <Row label={t("hr.advance.monthly")} value={fmt(receipt.monthly)} />
              <Row label={t("hr.advance.account")} value={receipt.accountLabel} />
              <Row label={t("hr.advance.start_period")} value={receipt.periodLabel} />
              {receipt.reference ? (
                <Row label={t("hr.advance.reference")} value={receipt.reference} />
              ) : null}
              {receipt.entryNumber ? (
                <Row label={t("hr.advance.entry")} value={receipt.entryNumber} />
              ) : null}
              <Row label={t("hr.advance.date")} value={formatFormalDate(receipt.date)} />
            </div>

            <div className="pt-3 border-t border-border/60 flex items-center justify-between gap-3">
              <Button type="button" variant="outline" size="sm" onClick={handleClose}>
                {t("common.close")}
              </Button>
              <Button type="button" size="sm" onClick={print} className="gap-2 font-semibold">
                <Receipt className="size-4" />
                {t("hr.advance.print")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* تنبيه محاسبي مختصر — نفس أسلوب سندات الصرف */}
            <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-foreground/90 flex items-start gap-2.5">
              <Info className="size-4 shrink-0 text-primary mt-0.5" />
              <p className="leading-relaxed">
                {isRtl
                  ? "تُسجَّل هذه العملية كسلفة موظف مع قيد صرف محاسبي (مدين: سلف الموظفين / دائن: الوعاء المالي) وتُخصم تلقائياً عند اعتماد رواتب الشهر."
                  : "Recorded as an employee salary advance with an immediate disbursement journal entry, deducted automatically when monthly payroll runs."}
              </p>
            </div>

            {/* حقول النموذج — نفس شبكة وتنسيق سندات القبض والصرف */}
            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
              {/* تاريخ السند (التاريخ الموحد في النظام) */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  {isRtl ? "تاريخ الصرف" : "Voucher Date"}
                </Label>
                <Input
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value || todayKey())}
                  className="text-sm"
                />
              </div>

              {/* المستفيد (الموظف) */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  {isRtl ? "المستفيد (الموظف)" : "Beneficiary (Employee)"}
                </Label>
                <Input
                  value={employeeCode ? `${employeeName} (${employeeCode})` : employeeName}
                  readOnly
                  className="text-sm font-semibold"
                />
              </div>

              {/* شهر بدء الاستقطاع */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">{t("hr.advance.start_period")}</Label>
                {openPeriods.length > 0 ? (
                  <Select value={selectedPeriodId} onValueChange={setSelectedPeriodId}>
                    <SelectTrigger className="text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="AUTO">
                        {isRtl
                          ? `تلقائي (${defaultPeriod?.code ?? currentMonthLabel})`
                          : `Auto (${defaultPeriod?.code ?? currentMonthLabel})`}
                      </SelectItem>
                      {openPeriods.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.code}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={
                      isRtl
                        ? `${currentMonthLabel} (الشهر الحالي — تلقائي)`
                        : `${currentMonthLabel} (Current month — auto)`
                    }
                    readOnly
                    className="text-sm font-mono"
                  />
                )}
              </div>

              {/* الوعاء المالي / طريقة الصرف */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  {isRtl ? "الوعاء المالي وطريقة الصرف" : "Vessel & Payment Method"}
                  <span className="text-destructive ms-1">*</span>
                </Label>
                <Select value={account} onValueChange={setAccount}>
                  <SelectTrigger className="text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VESSEL_ACCOUNTS.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {resolveVesselLabel(c.code)} ({c.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* رقم المرجع / الحوالة */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  {isRtl ? "رقم المرجع / الحوالة" : "Ref / Transfer #"}
                </Label>
                <Input
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder={isRtl ? "اختياري — يتولد تلقائياً" : "Optional — auto-generated"}
                  className="text-sm font-mono"
                />
              </div>

              {/* عدد أشهر الاستقطاع */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">{t("hr.advance.installments")}</Label>
                <QuantityInput
                  value={Number(months) || null}
                  onValueChange={(v) => setMonths(v == null ? "" : String(v))}
                  decimals={0}
                  min={1}
                  max={36}
                />
              </div>

              {/* المبلغ */}
              <div className="space-y-1.5 md:col-span-2 lg:col-span-3">
                <Label className="text-xs font-semibold">
                  {t("hr.advance.amount")}
                  <span className="text-destructive ms-1">*</span>
                </Label>
                <div className="relative">
                  <AmountInput
                    min={0.01}
                    value={amount}
                    onValueChange={setAmount}
                    placeholder="0.00"
                    autoFocus
                    className="pe-12 text-base font-bold font-mono"
                  />
                  <span className="absolute end-3 top-2.5 text-xs text-muted-foreground font-semibold">
                    {currencySymbol}
                  </span>
                </div>
              </div>

              {/* تفقيط المبلغ فور إدخاله */}
              <div className="md:col-span-2 lg:col-span-3 text-xs bg-muted/40 p-2.5 rounded-xl text-primary font-medium border border-border/40 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold me-1">{isRtl ? "التفقيط:" : "In Words:"}</span>
                  <span>{value > 0 ? tafqit(value) : "—"}</span>
                </div>
                {value > 0 && (
                  <span className="text-foreground/80">
                    {t("hr.advance.preview")}: <b>{fmt(monthly)}</b> × {count}{" "}
                    {t("hr.advance.months_unit")}
                  </span>
                )}
              </div>

              {/* البيان / السبب */}
              <div className="space-y-1.5 md:col-span-2 lg:col-span-3">
                <Label className="text-xs font-semibold">{t("hr.advance.reason")}</Label>
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    isRtl
                      ? "مثال: سلفة على راتب الشهر الحالي..."
                      : "e.g., Advance against current month salary..."
                  }
                  className="text-sm"
                />
              </div>

              {/* ملاحظات إضافية */}
              <div className="space-y-1.5 md:col-span-2 lg:col-span-3">
                <Label className="text-xs font-semibold">
                  {isRtl ? "ملاحظات إضافية" : "Notes"}
                </Label>
                <Textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={isRtl ? "أي تفاصيل إضافية..." : "Additional details..."}
                  className="text-sm resize-none"
                />
              </div>
            </div>

            {/* أزرار الإجراءات */}
            <div className="mt-6 pt-4 border-t border-border/60 flex items-center justify-between flex-wrap gap-3">
              <Button type="button" variant="outline" size="sm" onClick={handleClose}>
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void submit()}
                loading={create.isPending || disburse.isPending}
                className="gap-2 shadow-sm font-semibold"
              >
                <Banknote className="size-4" />
                {t("hr.advance.submit")}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );

  function fmt(v: number) {
    return `${formatSystemNumber(v)} ${currencySymbol}`;
  }
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/40 py-1.5 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
