import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Banknote, Receipt } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useHrLoanMutations } from "@/hooks/use-hr-phase7";
import { useHrPayrollPeriods } from "@/hooks/use-hr-payroll";
import { printEmployeeReceipt } from "@/lib/hr/employee-receipt";
import { formatFormalDate, formatSystemNumber } from "@/lib/format-preferences";

const CASH_ACCOUNTS = [
  { code: "1101", key: "cash" },
  { code: "1111", key: "bank" },
  { code: "1131", key: "wallet" },
];

export interface EmployeeAdvanceModalProps {
  open: boolean;
  onClose: () => void;
  employeeId: string | null;
  employeeName: string;
  employeeCode?: string | null;
}

/**
 * «سحب من الراتب» — سلفة تُصرف الآن وتُستقطع من رواتب الأشهر القادمة.
 * خطوة واحدة: مبلغ + طريقة الصرف + عدد الأشهر → قيد صرف + إيصال منسّق.
 */
export function EmployeeAdvanceModal({
  open,
  onClose,
  employeeId,
  employeeName,
  employeeCode,
}: EmployeeAdvanceModalProps) {
  const { t } = useI18n();
  const { currencySymbol, companyProfile } = useCompanyCurrency();
  const { create, disburse } = useHrLoanMutations();
  const { data: periods = [] } = useHrPayrollPeriods();

  const [amount, setAmount] = useState<number | null>(null);
  const [months, setMonths] = useState("1");
  const [account, setAccount] = useState("1101");
  const [reason, setReason] = useState("");
  const [receipt, setReceipt] = useState<{
    amount: number;
    monthly: number;
    months: number;
    accountLabel: string;
    reference: string | null;
    entryNumber?: string;
  } | null>(null);

  const nextPeriod = useMemo(() => {
    const sorted = [...periods].sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
    return sorted.find((p) => p.status === "OPEN") ?? sorted[0] ?? null;
  }, [periods]);

  useEffect(() => {
    if (!open) return;
    setAmount(null);
    setMonths("1");
    setAccount("1101");
    setReason("");
    setReceipt(null);
  }, [open]);

  const count = Math.max(1, Number(months) || 1);
  const value = amount ?? 0;
  const monthly = count > 0 ? Math.round((value / count + Number.EPSILON) * 100) / 100 : value;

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
        start_period_id: nextPeriod?.id ?? null,
        reason: reason.trim() || null,
      });
      const paid = await disburse.mutateAsync({
        id: created.id,
        payment_account_code: account,
        reference: created.loanNumber,
      });
      setReceipt({
        amount: value,
        monthly,
        months: count,
        accountLabel: t(
          `hr.advance.account_${CASH_ACCOUNTS.find((c) => c.code === account)?.key ?? "cash"}`,
        ),
        reference: created.loanNumber ?? null,
        entryNumber: paid.entryNumber,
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
      date: new Date().toISOString().slice(0, 10),
      reason: reason.trim() || null,
      periodLabel: nextPeriod?.code ?? null,
    });
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setReceipt(null);
        onClose();
      }}
      title={receipt ? t("hr.advance.receipt_title") : t("hr.advance.title")}
      size="md"
      footer={
        receipt ? (
          <FormActions
            cancel={
              <Button variant="outline" onClick={onClose}>
                {t("common.close")}
              </Button>
            }
            submit={
              <Button onClick={print}>
                <Receipt className="size-4" />
                {t("hr.advance.print")}
              </Button>
            }
          />
        ) : (
          <FormActions
            cancel={
              <Button variant="outline" onClick={onClose}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                onClick={() => void submit()}
                loading={create.isPending || disburse.isPending}
              >
                <Banknote className="size-4" />
                {t("hr.advance.submit")}
              </Button>
            }
          />
        )
      }
    >
      {receipt ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-border/60 bg-muted/30 p-4 text-sm">
            <p className="mb-3 font-semibold">{t("hr.advance.receipt_title")}</p>
            <Row label={t("hr.advance.employee")} value={employeeName} />
            <Row label={t("hr.advance.amount")} value={fmt(receipt.amount)} />
            <Row label={t("hr.advance.installments")} value={String(receipt.months)} />
            <Row label={t("hr.advance.monthly")} value={fmt(receipt.monthly)} />
            <Row label={t("hr.advance.account")} value={receipt.accountLabel} />
            {receipt.reference ? (
              <Row label={t("hr.advance.reference")} value={receipt.reference} />
            ) : null}
            {receipt.entryNumber ? (
              <Row label={t("hr.advance.entry")} value={receipt.entryNumber} />
            ) : null}
            <Row label={t("hr.advance.date")} value={formatFormalDate(new Date().toISOString())} />
          </div>
          <p className="text-caption text-muted-foreground">{t("hr.advance.receipt_hint")}</p>
        </div>
      ) : (
        <FormSection title={t("hr.advance.title")}>
          <FormGrid cols={2}>
            <FormField label={t("hr.advance.amount")} required>
              <AmountInput value={amount} onValueChange={setAmount} autoFocus />
            </FormField>
            <FormField label={t("hr.advance.installments")}>
              <QuantityInput
                value={Number(months) || null}
                onValueChange={(v) => setMonths(v == null ? "" : String(v))}
                decimals={0}
                min={1}
                max={36}
              />
            </FormField>
            <FormField label={t("hr.advance.account")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              >
                {CASH_ACCOUNTS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {t(`hr.advance.account_${c.key}`)}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.advance.start_period")}>
              <Input value={nextPeriod?.code ?? "—"} disabled dir="ltr" />
            </FormField>
            <FormField label={t("hr.advance.reason")} span={2}>
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          </FormGrid>
          {value > 0 ? (
            <div className="mt-3 rounded-lg border border-border/60 bg-muted/30 p-3 text-sm">
              {t("hr.advance.preview")}: <b>{fmt(monthly)}</b> × {count}{" "}
              {t("hr.advance.months_unit")}
            </div>
          ) : null}
        </FormSection>
      )}
    </Modal>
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
