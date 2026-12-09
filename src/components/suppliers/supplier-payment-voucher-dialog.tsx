import { useEffect, useMemo, useState } from "react";
import { Receipt } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/sonner";

import { VortexDrawerDialog } from "@/components/vortex-ui";
import { PartyPicker } from "@/components/commerce/party-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import { DynamicPaymentSelector } from "@/components/ui/payment-method";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { recordSupplierPaymentFn } from "@/functions/treasury/record-supplier-payment";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { formatSystemNumber } from "@/lib/format-preferences";
import { useI18n } from "@/lib/i18n";
import { isSystemCashSupplierName } from "@/components/contacts/supplier-form-dialog";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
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
  const [method, setMethod] = useState<string>("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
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
    setMethod("cash");
    setSettlement({ method: "cash", paymentMethodId: "cash" });
    setPaymentDate(todayKey());
    setNotes("");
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

  const handleFillBalance = () => {
    if (!currentSupplier || currentSupplier.balance <= 0) return;
    setAmount(String(currentSupplier.balance));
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

    const numAmount = Number(amount);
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
          paymentMethod: settlement.method || method,
          paymentMethodId: settlement.paymentMethodId || method,
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          reference: settlement.reference?.trim() || null,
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
        payment_method: settlement.paymentMethodId || method,
      });

      setSuccessVoucher({
        id: res.voucherId,
        voucherNumber: generatedVoucherNumber,
        amount: numAmount,
        date: paymentDate,
        supplierName: currentSupplier?.name || (isAr ? "مورد" : "Supplier"),
        supplierPhone: currentSupplier?.phone,
        method: paymentMethodLabel(settlement.paymentMethodId || method, isAr ? "ar" : "en"),
        methodId: settlement.paymentMethodId || method,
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
        title={isAr ? "إصدار سند صرف مورد جديد" : "Issue Supplier Payment Voucher"}
        description={
          isAr
            ? "تسجيل دفعة صرف نقدية أو بنكية لحساب المورد مع ترحيل قيد محاسبي مزدوج آلي"
            : "Record disbursement to supplier account with automated double-entry accounting posting"
        }
      >
        <form onSubmit={handleCreateVoucher} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isAr ? "المورد / المستفيد *" : "Supplier / Beneficiary *"}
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

          {currentSupplier && (
            <div className="flex items-center justify-between rounded-xl bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200/60 dark:border-rose-900/30 px-3 py-2.5 text-xs">
              <div>
                <span className="text-muted-foreground block">
                  {isAr ? "المبلغ المستحق للمورد حالياً:" : "Current Due Balance:"}
                </span>
                <span className="text-sm font-bold font-mono text-rose-600 dark:text-rose-400">
                  {formatSystemNumber(currentSupplier.balance)} {currencySymbol}
                </span>
              </div>
              {currentSupplier.balance > 0 && (
                <button
                  type="button"
                  onClick={handleFillBalance}
                  className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200 font-semibold hover:bg-rose-200 text-xs transition-colors cursor-pointer"
                >
                  {isAr ? "صرف كامل المستحق" : "Disburse Full"}
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-start">
            <div className="min-w-0 space-y-1.5">
              <label className="block text-xs font-bold text-foreground">
                {isAr ? "طريقة ومصدر الصرف *" : "Payment Method & Source *"}
              </label>
              <DynamicPaymentSelector
                context="purchases"
                includeCredit={false}
                value={method}
                onChange={(nextMethod) => {
                  setMethod(nextMethod);
                  setSettlement((prev) => ({
                    ...prev,
                    method: nextMethod,
                    paymentMethodId: nextMethod,
                  }));
                }}
                settlement={settlement}
                onSettlementChange={setSettlement}
                disabled={saving}
              />
            </div>

            <div className="min-w-0 space-y-1.5">
              <label className="block text-xs font-bold text-foreground">
                {isAr ? "المبلغ المصروف *" : "Disbursement Amount *"}
              </label>
              <AmountInput
                value={amount === "" ? null : Number(amount)}
                onValueChange={(val) => setAmount(val != null ? String(val) : "")}
                currency={currencySymbol}
                placeholder="0.00"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isAr ? "تاريخ السند" : "Voucher Date"}
            </label>
            <PosDatePicker
              value={paymentDate}
              onChange={setPaymentDate}
              lang={isAr ? "ar" : "en"}
              label={isAr ? "تاريخ السند" : "Voucher Date"}
              compactMobile={false}
              className="w-full"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isAr ? "البيان / ملاحظات الصرف" : "Memo / Notes"}
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder={
                isAr
                  ? "مثال: سداد دفعة عن فاتورة توريد أو سداد حساب..."
                  : "e.g. Disbursement for supplier invoice..."
              }
              className="w-full rounded-xl border border-border/80 bg-card px-3.5 py-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 resize-none"
            />
          </div>

          <VoucherFormActions
            onCancel={() => onOpenChange(false)}
            cancelLabel={isAr ? "إلغاء" : "Cancel"}
            submitLabel={isAr ? "اعتماد وإصدار سند الصرف" : "Confirm & Issue Voucher"}
            submittingLabel={isAr ? "جارٍ حفظ وترحيل السند..." : "Recording..."}
            isSubmitting={saving}
            disabled={!selectedSupplierId || !Number(amount) || Number(amount) <= 0}
            submitIcon={<Receipt className="size-4 shrink-0" aria-hidden />}
          />
        </form>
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
