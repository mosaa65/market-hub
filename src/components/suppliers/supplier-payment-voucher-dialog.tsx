import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/sonner";

import { VortexDrawerDialog } from "@/components/vortex-ui";
import { PartyPicker } from "@/components/commerce/party-picker";
import { InvoicePicker } from "@/components/commerce/invoice-picker";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
  type VoucherVesselPreset,
} from "@/components/vouchers/party-voucher-form";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { recordSupplierPaymentFn } from "@/functions/treasury/record-supplier-payment";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { Wallet } from "lucide-react";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useCurrencies } from "@/hooks/use-currencies";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
import {
  computeVoucherSettlementInBase,
  convertBaseToVoucherCurrency,
  isAmountExceedingBaseLimit,
  resolveVoucherCurrencyContext,
} from "@/lib/currency/voucher-currency";
import { money, resolveCurrencySymbol } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { isSystemCashSupplierName } from "@/components/contacts/supplier-form-dialog";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
import { buildSupplierVoucherDocument } from "@/lib/printing/voucher-document";
import { supplierKeys } from "@/lib/query-keys";
import { todayKey } from "@/lib/time/business-date";
import { supabase } from "@/integrations/supabase/client";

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
  currencyCode: string;
  /** 1 وحدة من عملة السند = exchangeRate من الأساسية. */
  exchangeRate: number;
  baseCurrencyCode: string;
  reference?: string | null;
  currencySymbol: string;
}

export interface SupplierPaymentVoucherDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supplier: PaymentVoucherSupplier | null;
  suppliers?: PaymentVoucherSupplier[];
  initialInvoiceId?: string | null;
  invoices?: SupplierPaymentInvoice[];
  onSuccess?: () => void;
  /** وعاء مالي محدد مسبقًا (يُفتح السند من شاشة الصناديق والخزينة). */
  presetVessel?: VoucherVesselPreset | null;
}

interface SupplierPaymentInvoice {
  id: string;
  invoiceNumber: string;
  total: number;
  paid: number;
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
  initialInvoiceId,
  invoices = [],
  onSuccess,
  presetVessel,
}: SupplierPaymentVoucherDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const qc = useQueryClient();
  const { currencySymbol } = useCompanyCurrency();
  const { baseCurrency } = useCurrencies();
  const baseCode = (baseCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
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

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>(initialInvoiceId ?? "");
  const [loadedInvoices, setLoadedInvoices] = useState<SupplierPaymentInvoice[]>([]);

  const supplierOptions = useMemo<PaymentVoucherSupplier[]>(() => {
    const list = suppliers && suppliers.length > 0 ? suppliers : supplier ? [supplier] : [];
    return list.filter((s) => !isSystemCashSupplierName(s.name));
  }, [suppliers, supplier]);

  const effectiveInvoices = invoices.length > 0 ? invoices : loadedInvoices;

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
    setSelectedInvoiceId(initialInvoiceId ?? "");
    setAmount("");
    payment.reset(presetVessel ?? null);
    setPaymentDate(todayKey());
    setNotes("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, supplier, isAr, onOpenChange, initialInvoiceId]);

  useEffect(() => {
    if (!open || !selectedSupplierId || invoices.length > 0) {
      if (invoices.length > 0) setLoadedInvoices(invoices);
      return;
    }
    let cancelled = false;
    void supabase
      .from("purchase_invoices")
      .select("id,invoice_number,total,paid,status")
      .eq("supplier_id", selectedSupplierId)
      .eq("status", "confirmed")
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setLoadedInvoices([]);
          return;
        }
        const openInvoices = (data ?? [])
          .map((row: any) => ({
            id: String(row.id),
            invoiceNumber: String(row.invoice_number ?? ""),
            total: Number(row.total) || 0,
            paid: Number(row.paid) || 0,
          }))
          .filter((invoice) => invoice.total > invoice.paid);
        setLoadedInvoices(openInvoices);
      });
    return () => {
      cancelled = true;
    };
  }, [open, selectedSupplierId, invoices]);

  const currentSupplier = useMemo(
    () =>
      supplierOptions.find((s) => s.id === selectedSupplierId) ??
      (supplier && supplier.id === selectedSupplierId ? supplier : null),
    [supplierOptions, selectedSupplierId, supplier],
  );

  const selectedInvoice = useMemo(
    () => effectiveInvoices.find((invoice) => invoice.id === selectedInvoiceId) ?? null,
    [effectiveInvoices, selectedInvoiceId],
  );
  const selectedInvoiceRemaining = selectedInvoice
    ? Math.max(
        0,
        Math.round((Number(selectedInvoice.total) - Number(selectedInvoice.paid)) * 100) / 100,
      )
    : 0;

  const effectiveRate = useEffectiveRate(settlement.currencyCode ?? "", baseCode, paymentDate);
  const currencyCtx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: settlement.currencyCode,
    baseCurrency: baseCode,
    exchangeRate: effectiveRate.rate,
    rateReady: effectiveRate.rateReady,
  });
  const rateUnavailable = currencyCtx.isForeign && !currencyCtx.rateReady;
  const formatLimitPair = (baseLimit: number) => {
    if (currencyCtx.isForeign && currencyCtx.rateReady) {
      const converted = convertBaseToVoucherCurrency(baseLimit, currencyCtx);
      if (converted != null) {
        return `${money(converted, currencyCtx.selectedCode)} (${money(baseLimit, currencyCtx.baseCode)})`;
      }
    }
    return money(baseLimit, currencyCtx.baseCode);
  };
  const numAmount = toNumberOrNull(amount) ?? 0;
  const referenceBaseForSnap = selectedInvoice
    ? selectedInvoiceRemaining
    : currentSupplier && currentSupplier.balance > 0
      ? currentSupplier.balance
      : null;
  const enteredAmountInBase =
    numAmount > 0
      ? computeVoucherSettlementInBase({
          enteredAmount: numAmount,
          ctx: currencyCtx,
          referenceBaseAmount: referenceBaseForSnap,
        })
      : 0;
  const isOverpayingInvoice = Boolean(
    selectedInvoice &&
    !rateUnavailable &&
    isAmountExceedingBaseLimit(numAmount, selectedInvoiceRemaining, currencyCtx),
  );
  const convertedSupplierBalance =
    currentSupplier && currencyCtx.isForeign && currencyCtx.rateReady
      ? convertBaseToVoucherCurrency(Math.abs(currentSupplier.balance), currencyCtx)
      : null;
  const convertedInvoiceRemaining =
    selectedInvoice && currencyCtx.isForeign && currencyCtx.rateReady
      ? convertBaseToVoucherCurrency(selectedInvoiceRemaining, currencyCtx)
      : null;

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
          : "Cannot issue payment voucher",
      );
      return;
    }

    if (payment.needsReference && !payment.reference) {
      toast.error(isAr ? "أدخل رقم المرجع لطريقة الدفع المختارة" : "Reference is required");
      return;
    }

    if (!numAmount || numAmount <= 0) {
      toast.error(isAr ? "يرجى إدخال مبلغ صحيح أكبر من الصفر" : "Please enter a valid amount");
      return;
    }
    if (rateUnavailable) {
      toast.error(
        isAr
          ? `لا يتوفر سعر صرف فعّال لعملة ${currencyCtx.selectedCode} مقابل ${currencyCtx.baseCode}.`
          : `No active exchange rate for ${currencyCtx.selectedCode} to ${currencyCtx.baseCode}.`,
      );
      return;
    }
    if (selectedInvoice && isOverpayingInvoice) {
      const formattedLimit = formatLimitPair(selectedInvoiceRemaining);
      toast.error(
        isAr
          ? `المبلغ يتجاوز متبقي الفاتورة (${formattedLimit}). للتسديد الأكبر اختر سداد عام.`
          : `Amount exceeds invoice remaining (${formattedLimit}). Choose a general payment for a larger amount.`,
      );
      return;
    }

    setSaving(true);
    try {
      const res = await recordSupplierPaymentFn({
        data: {
          supplierId: selectedSupplierId,
          invoiceId: selectedInvoiceId || null,
          amount: numAmount,
          currencyCode: currencyCtx.selectedCode,
          exchangeRate: currencyCtx.isForeign ? currencyCtx.rate : 1,
          paymentDate,
          paymentMethod: payment.legacyMethod,
          paymentMethodId: payment.methodId,
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          reference: payment.reference || null,
          notes: notes.trim() || null,
        },
      });

      const generatedVoucherNumber = res.voucherNumber;
      if (!generatedVoucherNumber?.trim()) {
        throw new Error(
          isAr
            ? "لم يعُد الخادم رقم السند الرسمي"
            : "The server did not return the official voucher number",
        );
      }
      toast.success(
        isAr
          ? `تم إصدار سند الصرف بنجاح (${generatedVoucherNumber})`
          : `Payment voucher issued (${generatedVoucherNumber})`,
      );

      await qc.invalidateQueries({ queryKey: supplierKeys.all });

      const remainingBal =
        typeof res.newBalance === "number"
          ? Number(res.newBalance)
          : (currentSupplier?.balance ?? 0) - (enteredAmountInBase ?? 0);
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
        currencyCode: currencyCtx.selectedCode,
        exchangeRate: currencyCtx.isForeign ? currencyCtx.rate : 1,
        baseCurrencyCode: currencyCtx.baseCode,
        reference: payment.reference || null,
        currencySymbol: currencyCtx.isForeign
          ? resolveCurrencySymbol(currencyCtx.selectedCode)
          : currencySymbol,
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
                defaultSort="debt"
                sortScope="supplier:payment-voucher"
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
              {currentSupplier && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-background/80 px-2.5 py-2 shadow-xs">
                  <span className="truncate text-[11px] font-semibold text-muted-foreground">
                    {currentSupplier.balance < 0
                      ? isAr
                        ? "الرصيد المدفوع مقدمًا للمورد"
                        : "Prepaid balance"
                      : isAr
                        ? "المبلغ المستحق للمورد"
                        : "Amount due to supplier"}
                  </span>
                  <span
                    className={cn(
                      "inline-flex shrink-0 flex-wrap items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-bold tabular-nums shadow-2xs [unicode-bidi:isolate]",
                      currentSupplier.balance < 0
                        ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                    )}
                  >
                    <Wallet className="size-3 opacity-70" aria-hidden />
                    {convertedSupplierBalance != null ? (
                      <>
                        <span>{money(convertedSupplierBalance, currencyCtx.selectedCode)}</span>
                        <span className="font-normal opacity-80">
                          ({money(Math.abs(currentSupplier.balance), currencyCtx.baseCode)})
                        </span>
                      </>
                    ) : (
                      <span>{money(Math.abs(currentSupplier.balance), currencyCtx.baseCode)}</span>
                    )}
                  </span>
                </div>
              )}
              {effectiveInvoices.length > 0 && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-foreground">
                    {isAr ? "فاتورة محددة (اختياري)" : "Specific invoice (optional)"}
                  </label>
                  <InvoicePicker
                    lang={isAr ? "ar" : "en"}
                    label={isAr ? "الفاتورة المحددة" : "Specific invoice"}
                    emptyLabel={
                      isAr ? "سداد عام — الأقدم أولًا" : "General payment — FIFO oldest first"
                    }
                    value={selectedInvoiceId}
                    onChange={(next) => {
                      setSelectedInvoiceId(next);
                      setAmount("");
                    }}
                    options={effectiveInvoices.map((invoice) => ({
                      id: invoice.id,
                      invoiceNumber: invoice.invoiceNumber,
                      total: invoice.total,
                      paid: invoice.paid,
                    }))}
                  />
                  {selectedInvoice && (
                    <p className="text-[11px] text-muted-foreground">
                      {isAr ? "متبقي الفاتورة المحددة:" : "Selected invoice remaining:"}{" "}
                      <span className="font-mono font-bold text-foreground [unicode-bidi:isolate]">
                        {convertedInvoiceRemaining != null
                          ? `${money(convertedInvoiceRemaining, currencyCtx.selectedCode)} (${money(selectedInvoiceRemaining, currencyCtx.baseCode)})`
                          : money(selectedInvoiceRemaining, currencyCtx.baseCode)}
                      </span>
                    </p>
                  )}
                </div>
              )}
            </div>
          }
          amount={amount}
          onAmountChange={setAmount}
          maxAmount={
            selectedInvoice
              ? selectedInvoiceRemaining
              : currentSupplier && currentSupplier.balance > 0
                ? currentSupplier.balance
                : undefined
          }
          quickFill={
            selectedInvoice && selectedInvoiceRemaining > 0
              ? {
                  label: isAr ? "سداد كامل الفاتورة" : "Pay invoice in full",
                  amount: selectedInvoiceRemaining,
                }
              : currentSupplier && currentSupplier.balance > 0
                ? {
                    label: isAr ? "صرف كامل المستحق" : "Pay full due",
                    amount: currentSupplier.balance,
                  }
                : null
          }
          amountHint={
            isOverpayingInvoice ? (
              <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                {isAr
                  ? `المبلغ يتجاوز متبقي الفاتورة (${formatLimitPair(selectedInvoiceRemaining)})`
                  : `Amount exceeds invoice remaining (${formatLimitPair(selectedInvoiceRemaining)})`}
              </p>
            ) : undefined
          }
          balancePreview={
            currentSupplier && enteredAmountInBase != null
              ? (() => {
                  const after = currentSupplier.balance - enteredAmountInBase;
                  if (after > 0.001)
                    return {
                      label: isAr ? "المتبقي المستحق للمورد" : "Remaining due to supplier",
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
            numAmount <= 0 ||
            rateUnavailable ||
            isOverpayingInvoice ||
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
          currency={successVoucher.currencySymbol}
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
            currencyCode: successVoucher.currencyCode,
            exchangeRate: successVoucher.exchangeRate,
            baseCurrencyCode: successVoucher.baseCurrencyCode,
          }}
          paymentAccount={successVoucher.cashboxName || successVoucher.bankAccountName || null}
          paymentReference={successVoucher.reference}
          eventType="supplier_payment_voucher"
          onPrint={() => {
            const doc = buildSupplierVoucherDocument(
              {
                id: successVoucher.voucherNumber,
                voucherNumber: successVoucher.voucherNumber,
                date: successVoucher.date,
                amount: successVoucher.amount,
                currency: successVoucher.currencySymbol,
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
