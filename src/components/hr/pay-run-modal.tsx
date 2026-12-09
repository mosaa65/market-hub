import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { Modal } from "@/components/ui/modal";
import { FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatSystemNumber } from "@/lib/format-preferences";
import { useHrPaymentsSummary, useHrPayRun } from "@/hooks/use-hr-phase7";

/**
 * PayRunModal — تنفيذ P-02: دفع صافي الأجر عبر الخزينة.
 *
 * يدفع المتبقي بالكامل افتراضياً، ويدعم الدفع الجزئي بسقف مبلغ.
 * القيد: مدين 2222 (الطرف = الموظف) / دائن الصندوق أو البنك أو المحفظة.
 */
export function PayRunModal({
  open,
  runId,
  onClose,
}: {
  open: boolean;
  runId: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { data: summary } = useHrPaymentsSummary(open ? runId : undefined);
  const { mutateAsync, isPending } = useHrPayRun();

  const [method, setMethod] = useState("bank_transfer");
  const [amount, setAmount] = useState<number | null>(null);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));

  const outstanding = summary?.outstanding ?? 0;
  const payAmount = amount ?? outstanding;

  async function submit() {
    try {
      await mutateAsync({
        run_id: runId,
        amount: amount ?? undefined,
        payment_method: method,
        payment_date: date,
        reference: reference.trim() || null,
        notes: notes.trim() || null,
      } as never);
      onClose();
    } catch {
      /* onError في الخطّاف */
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("hr.payroll.pay")}
      size="md"
      footer={
        <FormActions
          cancel={
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
          }
          submit={
            <Button
              loading={isPending}
              disabled={payAmount <= 0 || payAmount > outstanding + 0.005}
              onClick={submit}
            >
              {t("hr.payroll.pay_confirm")}
            </Button>
          }
        />
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("hr.payroll.pay_hint")}</p>

        <div className="grid grid-cols-2 gap-3">
          <Kpi label={t("hr.payroll.paid")} value={formatSystemNumber(summary?.paidTotal ?? 0)} />
          <Kpi label={t("hr.payroll.outstanding")} value={formatSystemNumber(outstanding)} />
        </div>

        <FormField label={t("hr.payroll.payment_method")} required>
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="bank_transfer">{t("hr.payroll.method_bank")}</SelectItem>
              <SelectItem value="cash">{t("hr.payroll.method_cash")}</SelectItem>
              <SelectItem value="wallet">{t("hr.payroll.method_wallet")}</SelectItem>
              <SelectItem value="cheque">{t("hr.payroll.method_cheque")}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>

        <div className="grid grid-cols-2 gap-3">
          <FormField label={t("hr.payroll.amount")} hint={t("hr.payroll.amount_hint")}>
            <AmountInput
              value={amount ?? outstanding}
              onValueChange={setAmount}
              max={outstanding}
            />
          </FormField>
          <FormField label={t("hr.payroll.payment_date")}>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </FormField>
        </div>

        <FormField label={t("hr.payroll.reference")}>
          <Input value={reference} onChange={(e) => setReference(e.target.value)} />
        </FormField>

        <FormField label={t("hr.payroll.notes")}>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </FormField>
      </div>
    </Modal>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 p-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
