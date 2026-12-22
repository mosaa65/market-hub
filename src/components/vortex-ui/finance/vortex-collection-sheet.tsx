"use client";

/**
 * VortexCollectionSheet — سندات العميل في نافذة واحدة:
 *   • voucherKind="receipt"  → سند قبض عميل (الافتراضي)
 *   • voucherKind="payout"   → سند صرف عميل من رصيده الدائن
 *
 * الجسم مشترك مع سند صرف المورد عبر `PartyVoucherForm`، والترحيل لكل نوع:
 *   - القبض: خدمة سند القبض (تسديد الفواتير من الأقدم، وأي فائض يصبح رصيدًا دائنًا).
 *   - الصرف: خدمة سند صرف العميل (قيد Dr ذمم العملاء / Cr الصندوق أو البنك).
 */
import * as React from "react";
import { useMemo, useState } from "react";
import { CheckCircle2, HandCoins, Receipt, Wallet } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/sonner";
import { VortexDrawerDialog } from "../form/vortex-drawer-dialog";
import { VortexTransactionDetailContent } from "./vortex-transaction-detail-sheet";
import { PartyAvatar } from "@/components/commerce/party-picker";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
  type VoucherVesselPreset,
} from "@/components/vouchers/party-voucher-form";
import { useFinancialPosting } from "@/hooks/use-financial-posting";
import { refundCustomerCreditFn } from "@/functions/treasury/refund-customer-credit";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";

/** Catalogue id from the business's configured payment-method list. */
export type PaymentMethod = string;
type CollectionMode = "receivable" | "refund";
export type CustomerVoucherKind = "receipt" | "payout";

export interface CollectionCustomer {
  id: string;
  name: string;
  phone?: string | null;
  balance: number;
}

export interface CollectionReceipt {
  receiptNumber: string;
  customerName: string;
  customerPhone?: string;
  amount: number;
  remainingBalance: number;
  method: PaymentMethod;
  collectionMode: CollectionMode;
  date: string;
  paymentDate: string;
  notes?: string;
  cashboxName?: string | null;
  bankAccountName?: string | null;
}

export interface VortexCollectionSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customer: CollectionCustomer | null;
  /** نوع السند: قبض (افتراضي) أو صرف من الرصيد الدائن. */
  voucherKind?: CustomerVoucherKind;
  onSuccess?: (receipt: CollectionReceipt) => void;
  /** Kept for legacy callers that own their own posting workflow (receipts only). */
  onSavePayment?: (data: {
    customerId: string;
    amount: number;
    method: PaymentMethod;
    collectionMode?: "receivable";
    paymentDate?: string;
    currencyCode?: string | null;
    exchangeRate?: number | null;
    reference?: string;
    cashboxId?: string | null;
    bankAccountId?: string | null;
    notes?: string;
  }) => Promise<{ receiptNumber: string }>;
  /** A preselected invoice may be supplied by the sales screen. */
  initialInvoiceId?: string | null;
  invoices?: Array<{ id: string; total: number; paid: number }>;
  /** Optional slot to pick a customer directly inside the sheet (e.g. Receipts page). */
  partySelection?: React.ReactNode;
  /** Optional slot to pick/allocate an invoice directly inside the sheet. */
  invoiceSelection?: React.ReactNode;
  /** وعاء مالي محدد مسبقًا (يُفتح السند من شاشة الصناديق والخزينة). */
  presetVessel?: VoucherVesselPreset | null;
}

export function VortexCollectionSheet({
  open,
  onOpenChange,
  customer,
  voucherKind = "receipt",
  onSuccess,
  onSavePayment,
  initialInvoiceId,
  invoices = [],
  partySelection,
  invoiceSelection,
  presetVessel,
}: VortexCollectionSheetProps) {
  const { postPayment, isPosting } = useFinancialPosting();
  const qc = useQueryClient();
  const isPayout = voucherKind === "payout";
  const payment = useVoucherSettlement(isPayout ? "customer_payment" : "customer_receipt");
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(todayKey);
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<CollectionReceipt | null>(null);

  const resetPayment = payment.reset;
  React.useEffect(() => {
    if (!open) return;
    setAmount("");
    setPaymentDate(todayKey());
    setNotes("");
    setReceipt(null);
    resetPayment(presetVessel ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, customer?.id, voucherKind, initialInvoiceId]);

  const currentBalance = customer?.balance || 0;
  const availableCredit = currentBalance < 0 ? Math.round(-currentBalance * 100) / 100 : 0;
  const payAmount = toNumberOrNull(amount) ?? 0;
  const balanceAfter = isPayout ? currentBalance + payAmount : currentBalance - payAmount;
  const isOverPayout = isPayout && payAmount > availableCredit + 0.001;

  const isInvoiceSpecific = !isPayout && Boolean(initialInvoiceId);
  const targetInvoiceRemaining = useMemo(() => {
    if (!initialInvoiceId) return null;
    const inv = invoices.find((i) => i.id === initialInvoiceId);
    if (inv) return Math.max(0, Number(inv.total) - Number(inv.paid));
    return currentBalance > 0 ? currentBalance : null;
  }, [initialInvoiceId, invoices, currentBalance]);
  const isOverpayingInvoice =
    isInvoiceSpecific &&
    targetInvoiceRemaining != null &&
    payAmount > targetInvoiceRemaining + 0.001;

  const missingReference = payment.needsReference && !payment.reference;

  const quickFill = isPayout
    ? availableCredit > 0
      ? { label: "صرف كامل الرصيد", amount: availableCredit }
      : null
    : isInvoiceSpecific && targetInvoiceRemaining != null
      ? { label: "سداد كامل الفاتورة", amount: targetInvoiceRemaining }
      : currentBalance > 0
        ? { label: "سداد كامل المستحق", amount: currentBalance }
        : null;

  const balancePreview =
    balanceAfter < -0.001
      ? { label: "الرصيد الدائن للعميل بعد السند", value: balanceAfter, tone: "credit" as const }
      : balanceAfter > 0.001
        ? { label: "المتبقي المستحق على العميل", value: balanceAfter, tone: "due" as const }
        : { label: "الرصيد بعد السند", value: 0, tone: "settled" as const };

  const invalidateCustomer = () => {
    for (const key of ["customers", "customer", "customer-ledger", "treasury", "payments"]) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer || payAmount <= 0 || missingReference || isSubmitting) return;

    if (isOverpayingInvoice && targetInvoiceRemaining != null) {
      toast.error(
        `لا يمكن أن يتجاوز المبلغ متبقي الفاتورة (${money(targetInvoiceRemaining)}). للسداد بمبلغ أكبر، سجّل سند قبض عام من بطاقة العميل.`,
      );
      return;
    }
    if (isOverPayout) {
      toast.error(`المبلغ يتجاوز الرصيد الدائن للعميل (${money(availableCredit)}).`);
      return;
    }

    const reference = payment.reference;
    const trimmedNotes = notes.trim();
    const voucherNotes = [reference ? `مرجع: ${reference}` : null, trimmedNotes || null]
      .filter(Boolean)
      .join(" | ");
    const { settlement, methodId } = payment;

    try {
      setIsSubmitting(true);
      let voucherNumber: string | undefined;
      let remainingBalance = balanceAfter;

      if (isPayout) {
        const res = await refundCustomerCreditFn({
          data: {
            customerId: customer.id,
            amount: payAmount,
            currencyCode: settlement.currencyCode || null,
            exchangeRate: settlement.exchangeRate ?? null,
            paymentMethod: payment.legacyMethod,
            paymentMethodId: methodId,
            cashboxId: settlement.cashboxId || null,
            bankAccountId: settlement.bankAccountId || null,
            paymentDate,
            reference: reference || null,
            notes: trimmedNotes || null,
          },
        });
        voucherNumber = res.voucherNumber;
        if (typeof res.newBalance === "number") remainingBalance = res.newBalance;
        toast.success(`تم إصدار سند صرف العميل ${voucherNumber ?? ""} بمبلغ ${money(payAmount)}`);
      } else {
        const res = onSavePayment
          ? await onSavePayment({
              customerId: customer.id,
              amount: payAmount,
              method: methodId,
              collectionMode: "receivable",
              paymentDate,
              reference: reference || undefined,
              currencyCode: settlement.currencyCode || null,
              exchangeRate: settlement.exchangeRate ?? null,
              cashboxId: settlement.cashboxId || null,
              bankAccountId: settlement.bankAccountId || null,
              notes: voucherNotes || undefined,
            })
          : await postPayment({
              partyId: customer.id,
              partyType: "customer",
              type: "customer_collection",
              amount: payAmount,
              method: methodId,
              paymentMethodId: methodId,
              cashboxId: settlement.cashboxId || null,
              bankAccountId: settlement.bankAccountId || null,
              chequeNumber: settlement.chequeNumber || settlement.cheque?.chequeNumber || null,
              chequeBank: settlement.chequeBank || settlement.cheque?.bankName || null,
              chequeDueDate: settlement.chequeDueDate || settlement.cheque?.dueDate || null,
              chequeDrawer: settlement.chequeDrawer || settlement.cheque?.drawerName || null,
              invoiceId: initialInvoiceId ?? null,
              paymentDate,
              reference: reference || null,
              note: trimmedNotes || null,
              collectionMode: "receivable",
              currencyCode: settlement.currencyCode || null,
              exchangeRate: settlement.exchangeRate ?? null,
            });
        voucherNumber = res?.receiptNumber;
      }
      if (!voucherNumber?.trim()) {
        throw new Error("لم يعُد الخادم رقم السند الرسمي؛ لم يتم اعتماد التفاصيل.");
      }
      invalidateCustomer();

      const newReceipt: CollectionReceipt = {
        receiptNumber: voucherNumber || "",
        customerName: customer.name ?? "",
        customerPhone: customer.phone || undefined,
        amount: payAmount,
        remainingBalance,
        method: methodId,
        collectionMode: isPayout ? "refund" : "receivable",
        date: toSystemDigits(formatFormalDate(paymentDate)),
        paymentDate,
        notes: voucherNotes || undefined,
        cashboxName: settlement.cashboxName || null,
        bankAccountName: settlement.bankAccountName || null,
      };
      setReceipt(newReceipt);
      onSuccess?.(newReceipt);
      // تبقى نافذة التفاصيل مفتوحة بعد الاعتماد حتى تظهر بيانات السند
      // وأزرار المشاركة عبر واتساب/SMS مباشرة للمستخدم.
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ السند");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!customer && !partySelection) return null;

  const title = receipt
    ? isPayout
      ? "تفاصيل سند صرف العميل"
      : "تفاصيل سند القبض"
    : isPayout
      ? "سند صرف عميل"
      : "سند قبض عميل";

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={
        receipt ? (
          <div className="flex items-center gap-2">
            <span>{title}</span>
            <span className="rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary">
              {toSystemDigits(receipt.receiptNumber)}
            </span>
          </div>
        ) : (
          title
        )
      }
      subtitle={
        isPayout && !receipt ? "يُصرف من الرصيد الدائن للعميل ويُرحّل قيده تلقائيًا" : undefined
      }
      eyebrow={isPayout ? "الصرف المالي" : "التحصيل المالي"}
      icon={
        <div
          className={cn(
            "grid size-10 place-items-center rounded-2xl shadow-md",
            isPayout ? "bg-rose-600 text-white" : "bg-foreground text-background",
          )}
        >
          {receipt ? (
            <CheckCircle2 className="size-5 text-emerald-400" />
          ) : isPayout ? (
            <HandCoins className="size-5" />
          ) : (
            <Receipt className="size-5" />
          )}
        </div>
      }
    >
      {receipt ? (
        <VortexTransactionDetailContent
          transaction={{
            id: receipt.receiptNumber,
            type: "payment",
            direction: isPayout ? "out" : "in",
            title: isPayout ? "سند صرف عميل" : "سند قبض عميل",
            amount: receipt.amount,
            date: receipt.paymentDate,
            customerName: receipt.customerName,
            customerPhone: receipt.customerPhone,
            referenceNumber: receipt.receiptNumber,
            method: payment.methodName || paymentMethodLabel(receipt.method, "ar"),
            notes: receipt.notes,
            remainingBalance: receipt.remainingBalance,
            cashboxName: receipt.cashboxName,
            bankAccountName: receipt.bankAccountName,
          }}
        />
      ) : (
        <PartyVoucherForm
          kind={isPayout ? "customer_payment" : "customer_receipt"}
          onSubmit={handleSubmit}
          onCancel={() => onOpenChange(false)}
          header={
            <>
              {partySelection}
              {customer && !partySelection && (
                <div className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-background/80 px-2.5 py-2 shadow-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <PartyAvatar name={customer.name ?? ""} className="size-8 text-xs" />
                    <span className="truncate text-xs font-bold text-foreground">
                      {customer.name ?? ""}
                    </span>
                  </div>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-bold tabular-nums shadow-2xs [unicode-bidi:isolate]",
                      currentBalance < 0
                        ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                    )}
                    title={currentBalance < 0 ? "رصيد دائن للعميل" : "مستحق على العميل"}
                  >
                    <Wallet className="size-3 opacity-70" aria-hidden />
                    {currentBalance < 0 ? "دائن " : ""}
                    {money(Math.abs(currentBalance))}
                  </span>
                </div>
              )}
              {!isPayout && invoiceSelection}
            </>
          }
          amount={amount}
          onAmountChange={setAmount}
          maxAmount={
            isPayout
              ? availableCredit
              : isInvoiceSpecific && targetInvoiceRemaining != null
                ? targetInvoiceRemaining
                : undefined
          }
          quickFill={quickFill}
          amountHint={
            <>
              {isOverPayout && (
                <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                  المبلغ يتجاوز الرصيد الدائن للعميل ({money(availableCredit)})
                </p>
              )}
              {isPayout && availableCredit <= 0 && (
                <p className="text-[11px] font-bold text-muted-foreground">
                  لا يوجد رصيد دائن لهذا العميل لصرفه.
                </p>
              )}
              {isInvoiceSpecific && targetInvoiceRemaining != null && (
                <p className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>
                    متبقي الفاتورة:{" "}
                    <span className="font-mono font-bold text-foreground">
                      {money(targetInvoiceRemaining)}
                    </span>
                  </span>
                  {isOverpayingInvoice && (
                    <span className="font-bold text-rose-600 dark:text-rose-400">
                      المبلغ يتجاوز متبقي الفاتورة
                    </span>
                  )}
                </p>
              )}
            </>
          }
          balancePreview={customer ? balancePreview : null}
          payment={payment}
          date={paymentDate}
          onDateChange={setPaymentDate}
          notes={notes}
          onNotesChange={setNotes}
          submitLabel={isPayout ? "اعتماد سند الصرف" : "اعتماد سند القبض"}
          isSubmitting={isSubmitting || isPosting}
          disabled={
            !customer ||
            payAmount <= 0 ||
            missingReference ||
            isOverpayingInvoice ||
            isOverPayout ||
            (isPayout && availableCredit <= 0)
          }
        />
      )}
    </VortexDrawerDialog>
  );
}
