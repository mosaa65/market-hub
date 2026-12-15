import { useEffect, useState, type FormEvent } from "react";
import { Banknote, CreditCard } from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { useI18n } from "@/lib/i18n";
import { useHrPaymentsSummary, useHrPayRun } from "@/hooks/use-hr-phase7";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
} from "@/components/vouchers/party-voucher-form";
import { PayrollReceiptModal, type PayrollReceipt } from "@/components/hr/payroll-receipt-modal";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { toast } from "@/components/ui/sonner";

type AllowedPayMethod = "cash" | "bank_transfer" | "wallet" | "cheque" | "card" | "other";

function normalizePayMethod(raw?: string | null): AllowedPayMethod {
  const m = (raw || "").toLowerCase();
  if (m === "cash") return "cash";
  if (m === "bank_transfer" || m === "bank" || m === "transfer") return "bank_transfer";
  if (m === "wallet" || m === "mobile_money") return "wallet";
  if (m === "cheque" || m === "check") return "cheque";
  if (m === "card") return "card";
  return "other";
}

/**
 * PayRunModal — صرف مسير الرواتب بنفس نموذج سندات القبض والصرف (`PartyVoucherForm`)
 * داخل `VortexDrawerDialog`. بعد الاعتماد تظهر نافذة الإيصال الموحدة نفسها
 * (واتساب، SMS، نسخ، طباعة) برقم سند الصرف الصادر من الخادم (PAYV-YYYY-MM-####).
 *
 * لوحة المفاتيح: المبلغ ← طريقة الدفع ومصدرها ← (المرجع) ← التاريخ ← الملاحظات ← الاعتماد.
 */
export function PayRunModal({
  open,
  runId,
  onClose,
  employeeName,
  employeePhone,
}: {
  open: boolean;
  runId: string;
  onClose: () => void;
  /** اسم ورقم الموظف المستفيد — يُستخدم في رسالة صرف الراتب. */
  employeeName?: string | null;
  employeePhone?: string | null;
}) {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { data: summary } = useHrPaymentsSummary(open ? runId : undefined);
  const { mutateAsync, isPending } = useHrPayRun();
  const payment = useVoucherSettlement("supplier_payment");
  const { reset } = payment;

  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayKey);
  const [notes, setNotes] = useState("");
  const [receipt, setReceipt] = useState<PayrollReceipt | null>(null);

  const outstanding = summary?.outstanding ?? 0;

  useEffect(() => {
    if (!open) return;
    setAmount("");
    setDate(todayKey());
    setNotes("");
    reset();
  }, [open, reset]);

  // المبلغ الافتراضي = كامل المتبقي على المسير بمجرد وصول الملخص.
  useEffect(() => {
    if (open && outstanding > 0) setAmount((cur) => (cur === "" ? String(outstanding) : cur));
  }, [open, outstanding]);

  const value = toNumberOrNull(amount) ?? 0;
  const exceeds = value > outstanding + 0.005;
  const referenceValue = (payment.reference || "").trim();

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    if (value <= 0 || exceeds) {
      toast.error(isAr ? "أدخل مبلغاً صحيحاً لا يتجاوز المتبقي" : "Enter a valid amount");
      return;
    }
    if (payment.needsReference && !referenceValue) {
      toast.error(
        isAr ? "رقم المرجع / الحوالة مطلوب لطريقة الدفع المختارة" : "Reference is required",
      );
      return;
    }
    const settlement = payment.settlement;
    try {
      const res = await mutateAsync({
        run_id: runId,
        amount: value,
        payment_method: normalizePayMethod(payment.legacyMethod),
        payment_date: date,
        cashbox_id: settlement.cashboxId ?? null,
        bank_account_id: settlement.bankAccountId ?? null,
        payment_method_id: payment.methodId ?? null,
        reference: referenceValue || null,
        notes: notes.trim() || null,
      });
      const remaining = Math.max(0, Number(res?.outstanding ?? outstanding - value));
      setReceipt({
        operationId: `${runId}-${Date.now()}`,
        kind: "salary_payment",
        voucherNumber: res?.paymentNumber ?? null,
        entryNumber: res?.entryNumber ?? null,
        date,
        amount: value,
        employeeName: employeeName || (isAr ? "مستحقات رواتب الموظفين" : "Employees payroll"),
        employeePhone: employeePhone ?? null,
        periodLabel: date.slice(0, 7),
        method: payment.legacyMethod,
        methodId: payment.methodId,
        sourceName:
          settlement.bankAccountName || settlement.cashboxName || payment.methodName || null,
        reason: notes.trim() || (isAr ? "صرف مستحقات مسير الرواتب" : "Payroll disbursement"),
        remainingSalary: employeeName ? remaining : null,
      });
      onClose();
    } catch {
      /* onError في الخطّاف */
    }
  }

  return (
    <>
      <VortexDrawerDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        size="md"
        title={t("hr.payroll.pay")}
        subtitle={t("hr.payroll.pay_hint")}
        eyebrow={isAr ? "سند صرف رواتب" : "Payroll voucher"}
        icon={
          <div className="grid size-10 place-items-center rounded-2xl bg-foreground text-background shadow-md">
            <CreditCard className="size-5" />
          </div>
        }
      >
        <PartyVoucherForm
          kind="supplier_payment"
          onSubmit={(e) => void handleSubmit(e)}
          onCancel={onClose}
          copyOverrides={{
            amount: isAr ? "المبلغ المصروف" : "Amount paid",
            method: isAr ? "طريقة ومصدر الصرف" : "Payment method & source",
            notes: isAr ? "أي ملاحظات أو تفاصيل إضافية..." : "Additional notes...",
          }}
          header={
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-2xl border border-border/70 bg-card px-3 py-2">
                <p className="text-[10px] font-semibold text-muted-foreground">
                  {t("hr.payroll.paid")}
                </p>
                <p className="mt-0.5 font-mono text-sm font-black tabular-nums text-emerald-600 [unicode-bidi:isolate] dark:text-emerald-400">
                  {toSystemDigits(money(summary?.paidTotal ?? 0))}
                </p>
              </div>
              <div className="rounded-2xl border border-border/70 bg-card px-3 py-2">
                <p className="text-[10px] font-semibold text-muted-foreground">
                  {t("hr.payroll.outstanding")}
                </p>
                <p className="mt-0.5 font-mono text-sm font-black tabular-nums text-amber-600 [unicode-bidi:isolate] dark:text-amber-400">
                  {toSystemDigits(money(outstanding))}
                </p>
              </div>
            </div>
          }
          amount={amount}
          onAmountChange={setAmount}
          maxAmount={outstanding}
          quickFill={
            outstanding > 0
              ? { label: isAr ? "كامل المتبقي" : "Full outstanding", amount: outstanding }
              : null
          }
          amountHint={
            exceeds ? (
              <p className="rounded-lg bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                {isAr ? "المبلغ يتجاوز المتبقي على المسير" : "Amount exceeds outstanding"}
              </p>
            ) : null
          }
          balancePreview={
            value > 0 && !exceeds
              ? {
                  label: isAr ? "المتبقي على المسير بعد الصرف" : "Outstanding after",
                  value: Math.max(0, Math.round((outstanding - value) * 100) / 100),
                  tone: outstanding - value <= 0.005 ? "settled" : "due",
                }
              : null
          }
          payment={payment}
          date={date}
          onDateChange={setDate}
          notes={notes}
          onNotesChange={setNotes}
          submitLabel={t("hr.payroll.pay_confirm")}
          submittingLabel={isAr ? "جارٍ الصرف..." : "Paying..."}
          submitIcon={<Banknote className="size-4" />}
          isSubmitting={isPending}
          disabled={value <= 0 || exceeds || (payment.needsReference && !referenceValue)}
        />
      </VortexDrawerDialog>

      <PayrollReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}
