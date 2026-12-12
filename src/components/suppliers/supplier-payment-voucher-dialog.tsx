import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/sonner";

import { VortexDrawerDialog } from "@/components/vortex-ui";
import { PartyPicker } from "@/components/commerce/party-picker";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
} from "@/components/vouchers/party-voucher-form";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { recordSupplierPaymentFn } from "@/functions/treasury/record-supplier-payment";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useI18n } from "@/lib/i18n";
import { isSystemCashSupplierName } from "@/components/contacts/supplier-form-dialog";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
import { buildSupplierVoucherDocument } from "@/lib/printing/voucher-document";
import { supplierKeys } from "@/lib/query-keys";
import { todayKey } from "@/lib/time/business-date";

export interface PaymentVoucherSupplier {
  id: string;
  name: string;
  phone?: string | null;
  balance: number;
}

interface SuccessVoucherState {
  id: string;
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
  remainingBalance: number;
}

export interface SupplierPaymentVoucherDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supplier: PaymentVoucherSupplier | null;
  suppliers?: PaymentVoucherSupplier[];
  onSuccess?: () => void;
}

/**
 * Shared popup drawer for issuing a supplier payment voucher (سند صرف مورد).
 * Mirrors the exact form, posting flow, and success/print modal used on
 * `/payment-vouchers` so supplier payments never navigate away from the page.
 */
export function SupplierPaymentVoucherDialog({
  open,
  onOpenChange,
  supplier,
  suppliers,
  onSuccess,
}: SupplierPaymentVoucherDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const qc = useQueryClient();
  const { currencySymbol } = useCompanyCurrency();
  const { cashboxes } = useCashboxes();
  const { accounts: bankAccounts } = useCompanyBankAccounts();

  const [selectedSupplierId, setSelectedSupplierId] = useState<string>("");
  const [amount, setAmount] = useState<string>("");
  const payment = useVoucherSettlement("supplier_payment");
  const { settlement } = payment;
  const [paymentDate, setPaymentDate] = useState<string>(todayKey);
  const [notes, setNotes] = useState<string>("");
  const [saving, setSaving] = useState(false);

  const [successVoucher, setSuccessVoucher] = useState<SuccessVoucherState | null>(null);
  const [printDoc, setPrintDoc] = useState<ReturnType<typeof buildSupplierVoucherDocument> | null>(
    null,
  );
  const [printOpen, setPrintOpen] = useState(false);

  const supplierOptions = useMemo<PaymentVoucherSupplier[]>(() => {
    const list = suppliers && suppliers.length > 0 ? suppliers : supplier ? [supplier] : [];
    return list.filter((s) => !isSystemCashSupplierName(s.name));
  }, [suppliers, supplier]);

  useEffect(() => {
    if (!open) return;
    if (supplier && isSystemCashSupplierName(supplier.name)) {
      toast.error(
        isAr
          ? "لا يمكن إصدار سند صرف للمورد النقدي؛ معاملاته فورية ورصيده دائمًا صفر"
          : "Cannot issue payment voucher for cash supplier",
      );
      onOpenChange(false);
      return;
    }
    setSelectedSupplierId(supplier?.id ?? "");
    setAmount("");
    payment.reset();
    setPaymentDate(todayKey());
    setNotes("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, supplier, isAr, onOpenChange]);

  const currentSupplier = useMemo(
    () =>
      supplierOptions.find((s) => s.id === selectedSupplierId) ??
      (supplier && supplier.id === selectedSupplierId ? supplier : null),
    [supplierOptions, selectedSupplierId, supplier],
  );

  const resolveVoucherVessel = (input: {
    cashbox_id?: string | null;
    bank_account_id?: string | null;
    payment_method?: string;
  }) => {
    const cb = input.cashbox_id ? cashboxes.find((c) => c.id === input.cashbox_id) : null;
    const ba = input.bank_account_id
      ? bankAccounts.find((b) => b.id === input.bank_account_id)
      : null;

    let cashboxName: string | null = cb ? (cb as any).name || cb.name_ar || null : null;
    let bankName: string | null = ba
      ? (ba as any).name || ba.bank_name || ba.name_ar || null
      : null;

    if (!cashboxName && !bankName) {
      const fallback = defaultVesselLabel(input.payment_method || "cash", isAr ? "ar" : "en");
      if (input.payment_method === "bank" || input.payment_method === "transfer") {
        bankName = fallback;
      } else {
        cashboxName = fallback;
      }
    }
    return { cashboxName, bankName };
  };

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!selectedSupplierId) {
      toast.error(isAr ? "يرجى اختيار المورد أو المستفيد أولاً" : "Please select supplier");
      return;
    }

    if (currentSupplier && isSystemCashSupplierName(currentSupplier.name)) {
      toast.error(
        isAr
          ? "لا يمكن إصدار سند صرف للمورد النقدي؛ معاملاته فورية ورصيده دائمًا صفر"
          : "Cannot issue payment voucher for cash supplier",
      );
      return;
    }

    if (payment.needsReference && !payment.reference) {
      toast.error(isAr ? "أدخل رقم المرجع لطريقة الدفع المختارة" : "Reference is required");
      return;
    }

    const numAmount = toNumberOrNull(amount) ?? 0;
    if (!numAmount || numAmount <= 0) {
      toast.error(isAr ? "يرجى إدخال مبلغ صحيح أكبر من الصفر" : "Please enter a valid amount");
      return;
    }

    setSaving(true);
    try {
      const res = await recordSupplierPaymentFn({
        data: {
          supplierId: selectedSupplierId,
          amount: numAmount,
          paymentDate,
          paymentMethod: payment.legacyMethod,
          paymentMethodId: payment.methodId,
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          reference: payment.reference || null,
          notes: notes.trim() || null,
        },
      });

      if (!res || !res.voucherId) {
        throw new Error(isAr ? "فشل إنشاء السند، يرجى المحاولة ثانية" : "Failed to record voucher");
      }

      const generatedVoucherNumber = res.voucherNumber || `#PV-${res.voucherId.slice(0, 6)}`;
      toast.success(
        isAr
          ? `تم إصدار سند الصرف بنجاح (${generatedVoucherNumber})`
          : `Payment voucher issued (${generatedVoucherNumber})`,
      );

      await qc.invalidateQueries({ queryKey: supplierKeys.all });

      const remainingBal = Number(currentSupplier?.balance ?? 0) - numAmount;
      const { cashboxName, bankName } = resolveVoucherVessel({
        cashbox_id: settlement.cashboxId || null,
        bank_account_id: settlement.bankAccountId || null,
        payment_method: payment.legacyMethod,
      });

      setSuccessVoucher({
        id: res.voucherId,
        voucherNumber: generatedVoucherNumber,
        amount: numAmount,
        date: paymentDate,
        supplierName: currentSupplier?.name || (isAr ? "مورد" : "Supplier"),
        supplierPhone: currentSupplier?.phone,
        method: payment.methodName || paymentMethodLabel(payment.methodId, isAr ? "ar" : "en"),
        methodId: payment.methodId,
        cashboxName,
        bankAccountName: bankName,
        notes: notes.trim() || undefined,
        remainingBalance: remainingBal,
      });

      onOpenChange(false);
      setAmount("");
      setNotes("");
      onSuccess?.();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر حفظ سند الصرف"
            : "Failed to save payment voucher";
      console.error("Create supplier voucher error:", err);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <VortexDrawerDialog
        open={open}
        onOpenChange={onOpenChange}
        size="md"
        title={isAr ? "سند صرف مورد" : "Supplier Payment Voucher"}
        subtitle={
          isAr
            ? "يُصرف لحساب المورد ويُرحّل قيده تلقائيًا"
            : "Paid to the supplier account with automatic posting"
        }
      >
        <PartyVoucherForm
          kind="supplier_payment"
          onSubmit={handleCreateVoucher}
          onCancel={() => onOpenChange(false)}
          autoFocusAmount={Boolean(supplier)}
          header={
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-foreground">
                {isAr ? "المورد / المستفيد" : "Supplier / Beneficiary"}
              </label>
              <PartyPicker
                kind="supplier"
                lang={isAr ? "ar" : "en"}
                label={isAr ? "اختر المورد" : "Select Supplier"}
                value={selectedSupplierId}
                onChange={setSelectedSupplierId}
                options={supplierOptions.map((sup) => ({
                  id: sup.id,
                  name: sup.name,
                  phone: sup.phone ?? null,
                  balance: sup.balance,
                }))}
                className="w-full"
              />
            </div>
          }
          amount={amount}
          onAmountChange={setAmount}
          maxAmount={currentSupplier && currentSupplier.balance > 0 ? currentSupplier.balance : undefined}
          quickFill={
            currentSupplier && currentSupplier.balance > 0
              ? {
                  label: isAr ? "صرف كامل المستحق" : "Pay full due",
                  amount: currentSupplier.balance,
                }
              : null
          }
          balancePreview={
            currentSupplier
              ? (() => {
                  const after = currentSupplier.balance - (toNumberOrNull(amount) ?? 0);
                  if (after > 0.001)
                    return {
                      label: isAr ? "المتبقي للمورد بعد السند" : "Remaining due",
                      value: after,
                      tone: "due" as const,
                    };
                  if (after < -0.001)
                    return {
                      label: isAr ? "رصيد مدفوع مقدمًا للمورد" : "Prepaid to supplier",
                      value: after,
                      tone: "credit" as const,
                    };
                  return {
                    label: isAr ? "تُسوّى مستحقات المورد بالكامل" : "Fully settled",
                    value: 0,
                    tone: "settled" as const,
                  };
                })()
              : null
          }
          payment={payment}
          date={paymentDate}
          onDateChange={setPaymentDate}
          notes={notes}
          onNotesChange={setNotes}
          submitLabel={isAr ? "اعتماد سند الصرف" : "Confirm Voucher"}
          isSubmitting={saving}
          disabled={
            !selectedSupplierId ||
            (toNumberOrNull(amount) ?? 0) <= 0 ||
            (payment.needsReference && !payment.reference)
          }
        />
      </VortexDrawerDialog>

      {successVoucher && (
        <OperationSuccessModal
          open={Boolean(successVoucher)}
          onClose={() => setSuccessVoucher(null)}
          title={isAr ? "تم إصدار سند الصرف بنجاح" : "Payment Voucher Issued"}
          amount={successVoucher.amount}
          currency={currencySymbol}
          referenceNumber={successVoucher.voucherNumber}
          customer={{
            id: "",
            name: successVoucher.supplierName,
            phone: successVoucher.supplierPhone,
            balance: successVoucher.remainingBalance,
          }}
          payment={{
            id: successVoucher.voucherNumber,
            receiptNumber: successVoucher.voucherNumber,
            date: successVoucher.date,
            amount: successVoucher.amount,
            method: successVoucher.method,
            methodId: successVoucher.methodId,
            remainingBalance: successVoucher.remainingBalance,
            notes: successVoucher.notes,
          }}
          eventType="supplier_payment_voucher"
          onPrint={() => {
            const doc = buildSupplierVoucherDocument(
              {
                id: successVoucher.voucherNumber,
                voucherNumber: successVoucher.voucherNumber,
                date: successVoucher.date,
                amount: successVoucher.amount,
                currency: currencySymbol,
                method: successVoucher.method,
                supplier: {
                  name: successVoucher.supplierName,
                  phone: successVoucher.supplierPhone,
                  balance: successVoucher.remainingBalance,
                },
                cashboxName: successVoucher.cashboxName,
                bankAccountName: successVoucher.bankAccountName,
                notes: successVoucher.notes,
                remainingBalance: successVoucher.remainingBalance,
              },
              "فورتيكس ERP",
              currencySymbol,
            );
            setSuccessVoucher(null);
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
