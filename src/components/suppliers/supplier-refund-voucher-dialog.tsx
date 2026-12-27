/**
 * سند قبض من مورد — استرداد رصيد مدفوع له مقدمًا.
 *
 * يظهر فقط عندما يكون رصيد المورد مدينًا (دفعنا له أكثر من مستحقاته). الحد
 * الأقصى للمبلغ هو الدفعة المقدمة المتاحة، والخادم يعيد التحقق داخل قفل المورد.
 * القيد: مدين الصندوق/البنك المستلم / دائن ذمم الموردين 2111.
 */
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { HandCoins } from "lucide-react";
import { toast } from "@/components/ui/sonner";

import { VortexDrawerDialog } from "@/components/vortex-ui";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
} from "@/components/vouchers/party-voucher-form";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { refundSupplierAdvanceFn } from "@/functions/treasury/refund-supplier-advance";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useCurrencies } from "@/hooks/use-currencies";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
import { buildSupplierRefundVoucherDocument } from "@/lib/printing/voucher-document";
import { supplierKeys } from "@/lib/query-keys";
import { todayKey } from "@/lib/time/business-date";

export interface RefundVoucherSupplier {
  id: string;
  name: string;
  phone?: string | null;
  /** رصيد المورد: موجب = مستحق له، سالب = دفعة مقدمة لدينا عنده. */
  balance: number;
  isSystem?: boolean;
}

interface SuccessRefundState {
  voucherNumber: string;
  amount: number;
  date: string;
  supplierName: string;
  supplierPhone?: string | null;
  method: string;
  methodId: string;
  cashboxName?: string | null;
  bankAccountName?: string | null;
  notes?: string;
  reference?: string | null;
  newBalance: number;
}

export interface SupplierRefundVoucherDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supplier: RefundVoucherSupplier | null;
  onSuccess?: () => void;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function SupplierRefundVoucherDialog({
  open,
  onOpenChange,
  supplier,
  onSuccess,
}: SupplierRefundVoucherDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const qc = useQueryClient();
  const { currencySymbol } = useCompanyCurrency();
  const { baseCurrency } = useCurrencies();
  const { cashboxes } = useCashboxes();
  const { accounts: bankAccounts } = useCompanyBankAccounts();

  const [amount, setAmount] = useState("");
  const payment = useVoucherSettlement("supplier_receipt");
  const { settlement } = payment;
  const [refundDate, setRefundDate] = useState<string>(todayKey);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<SuccessRefundState | null>(null);
  const [printDoc, setPrintDoc] = useState<ReturnType<
    typeof buildSupplierRefundVoucherDocument
  > | null>(null);
  const [printOpen, setPrintOpen] = useState(false);

  const available = useMemo(
    () => (supplier ? Math.max(0, round2(-Number(supplier.balance || 0))) : 0),
    [supplier],
  );

  useEffect(() => {
    if (!open) return;
    if (supplier?.isSystem) {
      toast.error(
        isAr
          ? "لا يمكن استرداد رصيد من المورد النقدي؛ المورد النقدي لا يحمل رصيدًا"
          : "Cash supplier has no balance to refund",
      );
      onOpenChange(false);
      return;
    }
    if (supplier && available <= 0) {
      toast.error(
        isAr
          ? "لا يوجد رصيد مدفوع مقدمًا لدى هذا المورد لاسترداده"
          : "This supplier has no prepaid balance to refund",
      );
      onOpenChange(false);
      return;
    }
    setAmount("");
    payment.reset(null);
    setRefundDate(todayKey());
    setNotes("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, supplier?.id]);

  const amountN = toNumberOrNull(amount) ?? 0;
  const exceeds = amountN > available + 0.001;
  const foreignCurrency = Boolean(
    settlement.currencyCode && baseCurrency && settlement.currencyCode !== baseCurrency,
  );

  const resolveVessel = () => {
    const cb = settlement.cashboxId ? cashboxes.find((c) => c.id === settlement.cashboxId) : null;
    const ba = settlement.bankAccountId
      ? bankAccounts.find((b) => b.id === settlement.bankAccountId)
      : null;
    let cashboxName: string | null = cb ? (cb as any).name || cb.name_ar || null : null;
    let bankName: string | null = ba
      ? (ba as any).name || ba.bank_name || ba.name_ar || null
      : null;
    if (!cashboxName && !bankName) {
      const fallback = defaultVesselLabel(payment.legacyMethod || "cash", isAr ? "ar" : "en");
      if (payment.legacyMethod === "bank_transfer" || payment.legacyMethod === "mobile_money") {
        bankName = fallback;
      } else {
        cashboxName = fallback;
      }
    }
    return { cashboxName, bankName };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplier) return;
    if (!(amountN > 0)) {
      toast.error(isAr ? "أدخل مبلغًا صحيحًا أكبر من الصفر" : "Enter a valid amount");
      return;
    }
    if (exceeds) {
      toast.error(
        isAr
          ? `مبلغ الاسترداد يتجاوز الرصيد المدفوع مقدمًا (${money(available)})`
          : `Refund exceeds the prepaid balance (${money(available)})`,
      );
      return;
    }
    if (foreignCurrency) {
      toast.error(
        isAr
          ? "استرداد رصيد المورد يُسجَّل بالعملة الأساسية للمنشأة"
          : "Supplier refunds are recorded in the base currency",
      );
      return;
    }
    if (payment.legacyMethod === "cheque") {
      toast.error(
        isAr
          ? "الاسترداد يكون نقدًا أو تحويلًا بنكيًا أو محفظة؛ الشيكات تُسجّل من سجل الشيكات"
          : "Refunds must be cash, bank transfer or wallet",
      );
      return;
    }
    if (payment.needsReference && !payment.reference) {
      toast.error(isAr ? "أدخل رقم المرجع لطريقة الاستلام المختارة" : "Reference is required");
      return;
    }

    setSaving(true);
    try {
      const res = await refundSupplierAdvanceFn({
        data: {
          supplierId: supplier.id,
          amount: round2(amountN),
          paymentMethod: payment.legacyMethod,
          paymentMethodId: payment.methodId,
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          refundDate,
          reference: payment.reference || null,
          notes: notes.trim() || null,
        },
      });
      if (!res.voucherNumber?.trim()) {
        throw new Error(
          isAr ? "لم يُعِد الخادم رقم السند الرسمي" : "The server did not return a voucher number",
        );
      }
      toast.success(
        isAr
          ? `تم إصدار سند قبض الاسترداد (${res.voucherNumber})`
          : `Refund receipt issued (${res.voucherNumber})`,
      );
      await qc.invalidateQueries({ queryKey: supplierKeys.all });

      const { cashboxName, bankName } = resolveVessel();
      setSuccess({
        voucherNumber: res.voucherNumber,
        amount: round2(amountN),
        date: refundDate,
        supplierName: supplier.name,
        supplierPhone: supplier.phone,
        method: payment.methodName || paymentMethodLabel(payment.methodId, isAr ? "ar" : "en"),
        methodId: payment.methodId,
        cashboxName,
        bankAccountName: bankName,
        notes: notes.trim() || undefined,
        reference: payment.reference || null,
        newBalance: Number(res.newBalance),
      });
      onOpenChange(false);
      onSuccess?.();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر حفظ سند الاسترداد"
            : "Failed to save refund receipt";
      console.error("Supplier refund error:", err);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const remainingAdvance = Math.max(0, round2(available - amountN));

  return (
    <>
      <VortexDrawerDialog
        open={open}
        onOpenChange={onOpenChange}
        size="md"
        title={isAr ? "استرداد رصيد من المورد" : "Refund from Supplier"}
        subtitle={
          isAr
            ? "سند قبض يُخفض الدفعة المقدمة لدى المورد ويُرحّل قيده تلقائيًا"
            : "Receipt that reduces the supplier prepayment, posted automatically"
        }
      >
        <PartyVoucherForm
          kind="supplier_receipt"
          onSubmit={handleSubmit}
          onCancel={() => onOpenChange(false)}
          header={
            supplier ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-foreground">{supplier.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {isAr ? "الرصيد المدفوع مقدمًا القابل للاسترداد" : "Refundable prepaid balance"}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-sm font-black text-emerald-700 dark:text-emerald-300">
                  {money(available)}
                </span>
              </div>
            ) : null
          }
          amount={amount}
          onAmountChange={setAmount}
          maxAmount={available}
          quickFill={
            available > 0
              ? { label: isAr ? "استرداد كامل الرصيد" : "Refund full balance", amount: available }
              : null
          }
          amountHint={
            exceeds
              ? isAr
                ? `المبلغ أكبر من الرصيد المقدم (${money(available)})`
                : `Exceeds prepaid balance (${money(available)})`
              : undefined
          }
          balancePreview={
            supplier
              ? remainingAdvance > 0.001
                ? {
                    label: isAr ? "يبقى مدفوعًا مقدمًا لدى المورد" : "Remaining prepaid",
                    value: -remainingAdvance,
                    tone: "credit" as const,
                  }
                : {
                    label: isAr ? "تُسوّى الدفعة المقدمة بالكامل" : "Prepayment fully settled",
                    value: 0,
                    tone: "settled" as const,
                  }
              : null
          }
          payment={payment}
          date={refundDate}
          onDateChange={setRefundDate}
          notes={notes}
          onNotesChange={setNotes}
          submitLabel={isAr ? "اعتماد سند الاسترداد" : "Confirm Refund"}
          submitIcon={<HandCoins className="size-4" />}
          isSubmitting={saving}
          disabled={
            !supplier ||
            amountN <= 0 ||
            exceeds ||
            foreignCurrency ||
            (payment.needsReference && !payment.reference)
          }
        />
      </VortexDrawerDialog>

      {success && (
        <OperationSuccessModal
          open={Boolean(success)}
          onClose={() => setSuccess(null)}
          title={isAr ? "تم إصدار سند قبض الاسترداد" : "Refund Receipt Issued"}
          amount={success.amount}
          currency={currencySymbol}
          referenceNumber={success.voucherNumber}
          customer={{
            id: "",
            name: success.supplierName,
            phone: success.supplierPhone,
            // ما يبقى لنا عند المورد (موجب = مستحق لنا) بنفس دلالة رصيد العميل.
            balance: Math.max(0, round2(-success.newBalance)),
          }}
          payment={{
            id: success.voucherNumber,
            receiptNumber: success.voucherNumber,
            date: success.date,
            amount: success.amount,
            method: success.method,
            methodId: success.methodId,
            remainingBalance: Math.max(0, round2(-success.newBalance)),
            notes: success.notes,
          }}
          partyRole="supplier"
          paymentAccount={success.cashboxName || success.bankAccountName || null}
          partyBalance={round2(success.newBalance)}
          eventType="payment_received"
          onPrint={() => {
            const doc = buildSupplierRefundVoucherDocument(
              {
                id: success.voucherNumber,
                voucherNumber: success.voucherNumber,
                date: success.date,
                amount: success.amount,
                currency: currencySymbol,
                method: success.method,
                supplier: { name: success.supplierName, phone: success.supplierPhone },
                cashboxName: success.cashboxName,
                bankAccountName: success.bankAccountName,
                notes: success.notes,
                reference: success.reference,
                remainingBalance: success.newBalance,
              },
              "فورتيكس ERP",
              currencySymbol,
            );
            setSuccess(null);
            setPrintDoc(doc);
            setPrintOpen(true);
          }}
        />
      )}

      {printDoc && (
        <LuxuryPrintPreviewModal open={printOpen} onOpenChange={setPrintOpen} doc={printDoc} />
      )}
    </>
  );
}
