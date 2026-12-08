"use client";

import * as React from "react";
import { useState, useMemo } from "react";
import {
  CheckCircle2,
  MessageCircle,
  Send,
  Copy,
  Receipt,
  Check,
  Sparkles,
  Edit3,
  Phone,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { VortexDrawerDialog } from "../form/vortex-drawer-dialog";
import { VortexTransactionDetailContent } from "./vortex-transaction-detail-sheet";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { useFinancialPosting } from "@/hooks/use-financial-posting";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { PaymentMethodPicker } from "@/components/ui/payment-method";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { useI18n } from "@/lib/i18n";
import { todayKey } from "@/lib/time/business-date";
import { useQueryClient } from "@tanstack/react-query";
import { refundCustomerCreditFn } from "@/functions/treasury/refund-customer-credit";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { paymentMethodLabel, requiresPaymentReference } from "@/lib/payments/payment-methods";
import {
  buildUnifiedContext,
  buildWhatsAppLink,
  buildSmsLink,
  renderMessage,
  type MessageStyle,
} from "@/lib/communication";

/** Catalogue id from the business's configured payment-method list. */
export type PaymentMethod = string;
type CollectionMode = "receivable" | "advance" | "refund";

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
  onSuccess?: (receipt: CollectionReceipt) => void;
  /** Kept for legacy callers that own their own posting workflow. */
  onSavePayment?: (data: {
    customerId: string;
    amount: number;
    method: PaymentMethod;
    collectionMode?: CollectionMode;
    paymentDate?: string;
    reference?: string;
    cashboxId?: string | null;
    bankAccountId?: string | null;
    notes?: string;
  }) => Promise<{ receiptNumber: string }>;
  /** A preselected invoice may be supplied by the sales screen without changing the old sheet UI. */
  initialInvoiceId?: string | null;
  invoices?: Array<{ id: string; total: number; paid: number }>;
  /** Optional slot to pick a customer directly inside the sheet (e.g. Receipts page). */
  partySelection?: React.ReactNode;
  /** Optional slot to pick/allocate an invoice directly inside the sheet. */
  invoiceSelection?: React.ReactNode;
}

type MessageTemplateType = "official" | "reminder" | "short";

export function VortexCollectionSheet({
  open,
  onOpenChange,
  customer,
  onSuccess,
  onSavePayment,
  initialInvoiceId,
  invoices = [],
  partySelection,
  invoiceSelection,
}: VortexCollectionSheetProps) {
  const { postPayment, isPosting } = useFinancialPosting();
  const { lang } = useI18n();
  const qc = useQueryClient();
  const [amount, setAmount] = useState<string>("");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [collectionMode, setCollectionMode] = useState<CollectionMode>("receivable");
  const [paymentDate, setPaymentDate] = useState(todayKey);
  const [notes, setNotes] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<CollectionReceipt | null>(null);
  const [copied, setCopied] = useState(false);

  // Message customization state
  const [selectedTemplate, setSelectedTemplate] = useState<MessageTemplateType>("official");
  const [customMessage, setCustomMessage] = useState<string>("");
  const [isEditingMessage, setIsEditingMessage] = useState(false);

  React.useEffect(() => {
    setAmount("");
    setSettlement({ method: "cash", paymentMethodId: "cash" });
    setCollectionMode((customer?.balance || 0) < 0 && !initialInvoiceId ? "refund" : "receivable");
    setPaymentDate(todayKey());
    setNotes("");
    setReceipt(null);
    setIsEditingMessage(false);
    setSelectedTemplate("official");
  }, [customer, open, initialInvoiceId]);

  const currentBalance = customer?.balance || 0;
  const availableCredit = currentBalance < 0 ? Math.abs(currentBalance) : 0;
  const payAmount = parseFloat(amount) || 0;
  const balanceAfterPayment =
    collectionMode === "refund" ? currentBalance + payAmount : currentBalance - payAmount;
  const isOverRefunding = collectionMode === "refund" && payAmount > availableCredit + 0.001;

  // الحماية المحاسبية الصارمة من تجاوز متبقي الفاتورة المحددة
  const isInvoiceSpecific = Boolean(initialInvoiceId);
  const targetInvoiceRemaining = useMemo(() => {
    if (!initialInvoiceId) return null;
    const inv = invoices?.find((i) => i.id === initialInvoiceId);
    if (inv) {
      return Math.max(0, Number(inv.total) - Number(inv.paid));
    }
    return customer?.balance && customer.balance > 0 ? customer.balance : null;
  }, [initialInvoiceId, invoices, customer?.balance]);

  const isOverpayingTargetInvoice =
    isInvoiceSpecific &&
    targetInvoiceRemaining != null &&
    payAmount > targetInvoiceRemaining + 0.001;
  // Settlement is the single source of truth so the visible method and the
  // method submitted to treasury cannot drift apart.
  const method = settlement.paymentMethodId || settlement.method || "cash";
  const { methods: paymentMethods, isLoading: paymentMethodsLoading } = usePaymentMethodsForContext(
    "customer_collection",
    { includeCredit: false },
  );
  const selectedPaymentMethod =
    paymentMethods.find((item) => item.id === method) ??
    paymentMethods.find((item) => item.legacyValue === method);
  const needsReference =
    selectedPaymentMethod?.requiresReference ?? requiresPaymentReference(method);

  React.useEffect(() => {
    if (paymentMethods.length === 0) return;
    const activeMethod =
      paymentMethods.find(
        (item) => item.id === settlement.paymentMethodId || item.legacyValue === settlement.method,
      ) ?? paymentMethods[0];
    if (
      settlement.paymentMethodId === activeMethod.id &&
      settlement.method === activeMethod.legacyValue
    )
      return;
    setSettlement((current) => {
      if (current.paymentMethodId === activeMethod.id) return current;
      return {
        ...current,
        method: activeMethod.legacyValue,
        paymentMethodId: activeMethod.id,
        cashboxId: null,
        cashboxName: null,
        bankAccountId: null,
        bankAccountName: null,
        chartAccountId: activeMethod.defaultAccount?.id ?? null,
        reference: "",
      };
    });
  }, [paymentMethods, settlement.method, settlement.paymentMethodId]);

  React.useEffect(() => {
    if (needsReference) return;
    setSettlement((current) => (current.reference ? { ...current, reference: "" } : current));
  }, [needsReference]);

  const labelForMethod = (methodId: string) => {
    const configuredMethod =
      paymentMethods.find((item) => item.id === methodId) ??
      paymentMethods.find((item) => item.legacyValue === methodId);
    return configuredMethod?.nameAr || paymentMethodLabel(methodId, "ar");
  };

  const methodLabel = labelForMethod(receipt?.method || method);

  const templateToStyle = (tpl: MessageTemplateType): MessageStyle => {
    switch (tpl) {
      case "official":
        return "detailed";
      case "reminder":
        return "standard";
      case "short":
        return "compact";
    }
  };

  const buildReceiptContext = (
    r: CollectionReceipt,
    tpl: MessageTemplateType = selectedTemplate,
  ) => {
    const destination = r.bankAccountName
      ? ` (${r.bankAccountName})`
      : r.cashboxName
        ? ` (${r.cashboxName})`
        : "";

    return buildUnifiedContext({
      event: "payment_received",
      moduleKey: "collections",
      style: templateToStyle(tpl),
      customer: {
        id: customer?.id || "",
        name: r.customerName,
        phone: r.customerPhone,
        balance: r.remainingBalance,
      },
      payment: {
        receiptNumber: r.receiptNumber,
        date: r.paymentDate || r.date,
        amount: r.amount,
        method: labelForMethod(r.method) + destination,
        remainingBalance: r.remainingBalance,
        notes: r.notes,
      },
      language: "ar",
    });
  };

  const renderReceiptMessage = (
    r: CollectionReceipt,
    tpl: MessageTemplateType = selectedTemplate,
  ) => renderMessage(buildReceiptContext(r, tpl));

  const buildTemplateMessage = (r: CollectionReceipt, tpl: MessageTemplateType) =>
    renderReceiptMessage(r, tpl).text;

  const handleTemplateChange = (tpl: MessageTemplateType) => {
    setSelectedTemplate(tpl);
    if (receipt) {
      setCustomMessage(buildTemplateMessage(receipt, tpl));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveReference = (settlement.reference ?? "").trim();
    const resolvedMethod =
      paymentMethods.find((item) => item.id === method) ??
      paymentMethods.find((item) => item.legacyValue === method) ??
      paymentMethods[0];
    const paymentMethodId = resolvedMethod?.id ?? settlement.paymentMethodId ?? method;
    if (!customer || payAmount <= 0 || (needsReference && !effectiveReference)) return;

    // منع تجاوز متبقي الفاتورة المحددة قطيعاً
    if (isOverpayingTargetInvoice && targetInvoiceRemaining != null) {
      toast.error(
        lang === "ar"
          ? `لا يمكن أن يتجاوز مبلغ التحصيل متبقي الفاتورة المحدد (${money(targetInvoiceRemaining)}). للتحصيل بمبلغ أكبر لسداد فواتير متعددة، سدد كتحصيل عام من بطاقة العميل.`
          : `Payment cannot exceed the target invoice remaining balance (${money(targetInvoiceRemaining)}).`,
      );
      return;
    }

    if (isOverRefunding) {
      toast.error(
        lang === "ar"
          ? `المبلغ يتجاوز الرصيد الدائن المتاح (${money(availableCredit)}).`
          : `Amount exceeds available credit (${money(availableCredit)}).`,
      );
      return;
    }

    const trimmedReference = effectiveReference;
    const trimmedNotes = notes.trim();
    const receiptNotes = [
      trimmedReference ? `مرجع: ${trimmedReference}` : null,
      trimmedNotes || null,
    ]
      .filter(Boolean)
      .join(" | ");

    try {
      setIsSubmitting(true);
      let res: { receiptNumber?: string } | undefined;
      if (collectionMode === "refund") {
        const refundRes = await refundCustomerCreditFn({
          data: {
            customerId: customer.id,
            amount: payAmount,
            paymentMethod: resolvedMethod?.legacyValue ?? paymentMethodId,
            paymentMethodId,
            cashboxId: settlement.cashboxId || null,
            bankAccountId: settlement.bankAccountId || null,
            paymentDate,
            notes: receiptNotes || null,
          },
        });
        res = { receiptNumber: refundRes.voucherNumber };
        void qc.invalidateQueries({ queryKey: ["customers"] });
        void qc.invalidateQueries({ queryKey: ["customer"] });
        void qc.invalidateQueries({ queryKey: ["customer-ledger"] });
        void qc.invalidateQueries({ queryKey: ["treasury"] });
        toast.success(
          lang === "ar"
            ? `تمت تسوية/رد ${money(payAmount)} من الرصيد الدائن بنجاح`
            : `Settled ${money(payAmount)} from customer credit`,
        );
      } else {
        res = onSavePayment
          ? await onSavePayment({
              customerId: customer.id,
              amount: payAmount,
              method: paymentMethodId,
              collectionMode,
              paymentDate,
              reference: trimmedReference || undefined,
              cashboxId: settlement.cashboxId || null,
              bankAccountId: settlement.bankAccountId || null,
              notes: receiptNotes || undefined,
            })
          : await postPayment({
              partyId: customer.id,
              partyType: "customer",
              type: "customer_collection",
              amount: payAmount,
              method: paymentMethodId,
              paymentMethodId,
              cashboxId: settlement.cashboxId || null,
              bankAccountId: settlement.bankAccountId || null,
              chequeNumber: settlement.chequeNumber || settlement.cheque?.chequeNumber || null,
              chequeBank: settlement.chequeBank || settlement.cheque?.bankName || null,
              chequeDueDate: settlement.chequeDueDate || settlement.cheque?.dueDate || null,
              chequeDrawer: settlement.chequeDrawer || settlement.cheque?.drawerName || null,
              invoiceId: collectionMode === "advance" ? null : (initialInvoiceId ?? null),
              paymentDate,
              reference: trimmedReference || null,
              note: trimmedNotes || null,
              collectionMode,
            });
      }

      const displayDate = formatFormalDate(paymentDate);

      const newReceipt: CollectionReceipt = {
        receiptNumber: res?.receiptNumber || String(Date.now()).slice(-6),
        customerName: customer?.name ?? "",
        customerPhone: customer.phone || undefined,
        amount: payAmount,
        remainingBalance:
          collectionMode === "refund"
            ? balanceAfterPayment
            : collectionMode === "advance"
              ? balanceAfterPayment
              : Math.max(0, currentBalance - payAmount),
        method: paymentMethodId,
        collectionMode,
        date: toSystemDigits(displayDate),
        paymentDate,
        notes: receiptNotes || undefined,
        cashboxName: settlement.cashboxName || null,
        bankAccountName: settlement.bankAccountName || null,
      };

      setReceipt(newReceipt);
      setCustomMessage(buildTemplateMessage(newReceipt, "official"));
      onSuccess?.(newReceipt);
      /* بعد السداد نُغلق النافذة فورًا: لا نعيد فتح فورم الإدخال مرة ثانية،
       * ولا نُظهر فورم السند/تفاصيل السند — المستخدم يكمل عمله مباشرة. */
      onOpenChange(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeMessageText =
    customMessage || (receipt ? buildTemplateMessage(receipt, selectedTemplate) : "");
  // The former success screen stays here temporarily for the message-template
  // state, but the user is now shown the shared voucher-details body instead.
  // NOTE: typed explicitly as boolean (not a bare aliased const) so TypeScript's
  // aliased-condition narrowing doesn't narrow `receipt` to `never` inside the
  // `receipt ?` branch below (which made every `receipt.x` access inside the
  // legacy block report `never`).
  const showLegacyReceiptScreen: boolean = !receipt;
  const shareWhatsApp = () => {
    if (!receipt) return;
    const rendered = renderReceiptMessage(receipt);
    const link = buildWhatsAppLink(receipt.customerPhone, activeMessageText);
    if (rendered.canSendWhatsApp && link) {
      window.open(link, "_blank", "noopener,noreferrer");
    }
  };

  const shareSMS = () => {
    if (!receipt) return;
    const rendered = renderReceiptMessage(receipt);
    const link = buildSmsLink(receipt.customerPhone, activeMessageText);
    if (rendered.canSendSms && link) {
      window.open(link, "_blank", "noopener,noreferrer");
    }
  };

  const copyReceiptText = () => {
    navigator.clipboard.writeText(activeMessageText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!customer && !partySelection) return null;

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={
        receipt ? (
          <div className="flex items-center gap-2">
            <span>تفاصيل السند المالي</span>
            <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary border border-primary/20">
              #{toSystemDigits(receipt.receiptNumber)}
            </span>
          </div>
        ) : (
          "سند قبض وتحصيل فوري"
        )
      }
      subtitle={
        receipt
          ? receipt.collectionMode === "advance"
            ? "تفاصيل دفعة مقدمة مسجلة على حساب العميل"
            : "تفاصيل سند القبض المسجل"
          : undefined
      }
      eyebrow="التحصيل المالي الذكي"
      icon={
        <div className="grid size-10 place-items-center rounded-2xl bg-foreground text-background shadow-md">
          {receipt ? (
            <CheckCircle2 className="size-5 text-emerald-400" />
          ) : (
            <Receipt className="size-5" />
          )}
        </div>
      }
    >
      {receipt ? (
        /* ─── Receipt Success & Message Review Screen ─── */
        <>
          <VortexTransactionDetailContent
            transaction={{
              id: receipt.receiptNumber,
              type: "payment",
              title:
                receipt.collectionMode === "advance" ? "دفعة مقدمة للعميل" : "سند قبض تحصيل عميل",
              amount: receipt.amount,
              date: receipt.paymentDate,
              customerName: receipt.customerName,
              customerPhone: receipt.customerPhone,
              referenceNumber: receipt.receiptNumber,
              method: methodLabel,
              notes: receipt.notes,
              remainingBalance: receipt.remainingBalance,
            }}
          />
          {showLegacyReceiptScreen && (
            <div className="space-y-4 py-2">
              {/* Summary Box */}
              <div className="rounded-3xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-center space-y-1.5 backdrop-blur-sm">
                <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                  المبلغ المستلم
                </span>
                <div className="text-3xl font-black text-foreground font-mono">
                  {money(receipt.amount)}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-xs text-muted-foreground">
                  <span className="font-semibold">سند رقم: #{receipt.receiptNumber}</span>
                  <span>•</span>
                  <span>طريقة الدفع: {methodLabel}</span>
                  <span>•</span>
                  <span className="font-semibold text-foreground">
                    {receipt.collectionMode === "advance"
                      ? "دفعة مقدمة مستقلة"
                      : `المتبقي: ${money(receipt.remainingBalance)}`}
                  </span>
                </div>
              </div>

              {/* Interactive Message Review & Customization Box */}
              <div className="rounded-2xl border border-border/80 bg-card p-4 space-y-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <Sparkles className="size-4 text-primary" />
                    <span>مراجعة وتخصيص نص الإشعار</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsEditingMessage(!isEditingMessage)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                  >
                    <Edit3 className="size-3" />
                    <span>{isEditingMessage ? "معاينة الرسالة" : "تعديل النص"}</span>
                  </button>
                </div>

                {/* Template Selector Chips */}
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: "official" as const, label: "سند رسمي متكامل" },
                    { id: "reminder" as const, label: "إشعار وتذكير بالمتبقي" },
                    { id: "short" as const, label: "شكر موجز" },
                  ].map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleTemplateChange(tpl.id)}
                      className={cn(
                        "rounded-xl px-2.5 py-1 text-[11px] font-bold transition cursor-pointer",
                        selectedTemplate === tpl.id
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground",
                      )}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>

                {/* Message Area */}
                {isEditingMessage ? (
                  <textarea
                    value={customMessage}
                    onChange={(e) => setCustomMessage(e.target.value)}
                    rows={5}
                    className="w-full rounded-xl border border-border bg-background p-3 text-xs leading-relaxed text-foreground font-sans focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    placeholder="اكتب أو عدل نص الرسالة هنا..."
                    dir="rtl"
                  />
                ) : (
                  <div className="relative rounded-xl border border-border/70 bg-muted/30 p-3.5 text-xs leading-relaxed text-foreground whitespace-pre-wrap font-sans select-all">
                    {activeMessageText}
                  </div>
                )}

                {receipt.customerPhone ? (
                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    <Phone className="size-3 text-emerald-500" />
                    <span>رقم هاتف العميل المسجل:</span>
                    <span className="font-mono font-bold text-foreground" dir="ltr">
                      {receipt.customerPhone}
                    </span>
                  </div>
                ) : (
                  <div className="text-[11px] text-amber-500 font-semibold">
                    ⚠️ العميل ليس لديه رقم هاتف مسجل، سيتم فتح نافذة الإرسال لاختيار جهة الاتصال
                    يدوياً.
                  </div>
                )}
              </div>

              {/* Action Buttons for WhatsApp & SMS */}
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={shareWhatsApp}
                    className="h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 active:scale-98 transition cursor-pointer"
                  >
                    <MessageCircle className="size-4" />
                    <span>إرسال عبر واتساب</span>
                  </button>

                  <button
                    type="button"
                    onClick={shareSMS}
                    className="h-12 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md shadow-sky-600/20 active:scale-98 transition cursor-pointer"
                  >
                    <Send className="size-4" />
                    <span>إرسال رسالة SMS</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={copyReceiptText}
                  className="w-full h-11 rounded-2xl border border-border bg-card text-foreground font-bold text-xs flex items-center justify-center gap-2 hover:bg-muted transition cursor-pointer"
                >
                  {copied ? (
                    <Check className="size-4 text-emerald-500" />
                  ) : (
                    <Copy className="size-4" />
                  )}
                  <span>{copied ? "تم نسخ نص الإشعار بنجاح" : "نسخ نص الإشعار للحافظة"}</span>
                </button>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="w-full h-12 rounded-2xl bg-foreground text-background font-bold text-xs sm:text-sm shadow-md hover:opacity-95 transition cursor-pointer"
                >
                  إتمام وإغلاق النافذة
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        /* ─── Collection Input Form ─── */
        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          {partySelection}

          {/* Balance card (hidden when external partySelection handles customer display) */}
          {customer && !partySelection && (
            <div className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-background/80 px-2.5 py-2 shadow-xs">
              <div className="flex min-w-0 items-center gap-2">
                <PartyAvatar name={customer?.name ?? ""} className="size-8 text-xs" />
                <span className="truncate text-xs font-bold text-foreground">
                  {customer?.name ?? ""}
                </span>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2 py-1 font-mono text-[10px] font-bold tabular-nums text-amber-700 shadow-2xs [unicode-bidi:isolate] dark:text-amber-300">
                <Wallet className="size-3 opacity-70" aria-hidden />
                {money(currentBalance)}
              </span>
            </div>
          )}

          {invoiceSelection}

          <div className="rounded-2xl border border-border/70 bg-card p-2">
            {currentBalance < 0 && !isInvoiceSpecific ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCollectionMode("refund");
                      setAmount("");
                    }}
                    className={cn(
                      "rounded-xl px-3 py-2 text-xs font-bold transition",
                      collectionMode === "refund"
                        ? "bg-amber-600 text-white shadow-sm"
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    تسوية / رد رصيد دائن
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCollectionMode("advance");
                      setAmount("");
                    }}
                    className={cn(
                      "rounded-xl px-3 py-2 text-xs font-bold transition",
                      collectionMode === "advance"
                        ? "bg-emerald-600 text-white shadow-sm"
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    دفعة مقدمة جديدة
                  </button>
                </div>
                <p className="px-1 pt-2 text-[11px] text-muted-foreground">
                  {collectionMode === "refund"
                    ? `يخصم المبلغ من الرصيد الدائن القائم للعميل (${money(availableCredit)}) ويُسجّل كسند صرف / تسوية.`
                    : "يُضاف المبلغ كرصيد دائن جديد لصالح العميل فوق رصيده الحالي."}
                </p>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCollectionMode("receivable")}
                    className={cn(
                      "rounded-xl px-3 py-2 text-xs font-bold transition",
                      collectionMode === "receivable"
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    تحصيل مستحق
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCollectionMode("advance");
                      setAmount("");
                    }}
                    className={cn(
                      "rounded-xl px-3 py-2 text-xs font-bold transition",
                      collectionMode === "advance"
                        ? "bg-emerald-600 text-white shadow-sm"
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    دفعة مقدمة
                  </button>
                </div>
                <p className="px-1 pt-2 text-[11px] text-muted-foreground">
                  {collectionMode === "advance"
                    ? "تسدد الفواتير المستحقة من الأقدم إلى الأحدث، ويُسجل أي فائض كرصيد مقدم للعميل."
                    : "يتحقق النظام من الفواتير المفتوحة والرصيد الدائن، ثم يوزع السداد من الأقدم إلى الأحدث."}
                </p>
              </>
            )}
          </div>

          <div className="grid grid-cols-2 items-start gap-3">
            <div className="min-w-0 space-y-1.5">
              <label className="block truncate text-xs font-bold text-foreground">
                طريقة الدفع ومصدر التحصيل
              </label>
              <PaymentMethodSelect
                context="customer_collection"
                methods={paymentMethods}
                loading={paymentMethodsLoading}
                value={method}
                onChange={(selectedMethod) =>
                  setSettlement((current) => ({
                    ...current,
                    method: selectedMethod.legacyValue,
                    paymentMethodId: selectedMethod.id,
                    cashboxId: null,
                    cashboxName: null,
                    bankAccountId: null,
                    bankAccountName: null,
                    chartAccountId: selectedMethod.defaultAccount?.id ?? null,
                    reference: "",
                    paymentReference: null,
                    chequeNumber: null,
                    chequeBank: null,
                    chequeDueDate: null,
                    chequeDrawer: null,
                    cheque: null,
                  }))
                }
                settlement={settlement}
                onSettlementChange={(next) =>
                  setSettlement(
                    method !== next.paymentMethodId
                      ? {
                          ...next,
                          reference: "",
                          paymentReference: null,
                          chequeNumber: null,
                          chequeBank: null,
                          chequeDueDate: null,
                          chequeDrawer: null,
                        }
                      : next,
                  )
                }
                includeCredit={false}
                className="w-full min-w-0"
                triggerClassName="h-9"
              />
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex min-h-5 items-center justify-between gap-1">
                <label className="truncate text-xs font-bold text-foreground">
                  {collectionMode === "refund"
                    ? "مبلغ التسوية / الرد"
                    : collectionMode === "advance"
                      ? "قيمة الدفعة المقدمة"
                      : "المبلغ المحصل"}
                </label>
                {collectionMode === "refund" && availableCredit > 0 && (
                  <button
                    type="button"
                    onClick={() => setAmount(String(availableCredit))}
                    className="shrink-0 text-[10px] font-bold text-amber-600 hover:underline cursor-pointer"
                  >
                    كامل الرصيد الدائن
                  </button>
                )}
                {collectionMode === "receivable" && currentBalance > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setAmount(
                        String(
                          isInvoiceSpecific && targetInvoiceRemaining != null
                            ? targetInvoiceRemaining
                            : currentBalance,
                        ),
                      )
                    }
                    className="shrink-0 text-[10px] font-bold text-primary hover:underline cursor-pointer"
                  >
                    {isInvoiceSpecific ? "سداد كامل الفاتورة" : "سداد كامل المستحق"}
                  </button>
                )}
              </div>
              <AmountInput
                min={0.01}
                max={
                  collectionMode === "refund"
                    ? availableCredit
                    : isInvoiceSpecific && targetInvoiceRemaining != null
                      ? targetInvoiceRemaining
                      : undefined
                }
                value={toNumberOrNull(amount)}
                onValueChange={(v) => setAmount(v == null ? "" : String(v))}
                placeholder="0"
                aria-label={
                  collectionMode === "refund"
                    ? "مبلغ التسوية / الرد"
                    : collectionMode === "advance"
                      ? "قيمة الدفعة المقدمة"
                      : "المبلغ المحصل"
                }
                wordsClassName="text-[10px]"
                containerClassName="min-w-0 [&_input]:h-9 [&_input]:rounded-xl [&_input]:bg-card [&_input]:text-sm [&_input]:font-black"
              />
              {isOverRefunding && (
                <div className="pt-1 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                  المبلغ يتجاوز الرصيد الدائن المتاح ({money(availableCredit)})!
                </div>
              )}
              {isInvoiceSpecific && targetInvoiceRemaining != null && (
                <div className="pt-1 text-[10px] flex items-center justify-between">
                  <span className="text-muted-foreground">
                    متبقي الفاتورة:{" "}
                    <span className="font-mono font-bold text-foreground">
                      {money(targetInvoiceRemaining)}
                    </span>
                  </span>
                  {isOverpayingTargetInvoice && (
                    <span className="font-bold text-rose-600 dark:text-rose-400 animate-pulse">
                      المبلغ يتجاوز متبقي الفاتورة!
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div>
            {payAmount > 0 && (
              <div
                className={`flex justify-between px-1 text-[11px] ${balanceAfterPayment < 0 ? "text-rose-600 dark:text-rose-300" : "text-amber-700 dark:text-amber-300"}`}
              >
                <span>
                  {balanceAfterPayment < 0
                    ? "الرصيد الدائن المتوقع للعميل:"
                    : balanceAfterPayment > 0
                      ? "المتبقي المستحق على العميل:"
                      : "الرصيد المتوقع بعد السداد:"}
                </span>
                <span className="font-bold font-mono">{money(Math.abs(balanceAfterPayment))}</span>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">تاريخ السند</label>
            <PosDatePicker
              value={paymentDate}
              onChange={setPaymentDate}
              lang={lang}
              label="تاريخ السند"
              compactMobile={false}
              className="w-full"
            />
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">ملاحظات (اختياري)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="تفاصيل إضافية عن سند القبض..."
              className="w-full h-11 rounded-2xl border border-border bg-card px-4 text-xs font-medium text-foreground focus:border-primary focus:outline-none transition"
            />
          </div>

          <VoucherFormActions
            onCancel={() => onOpenChange(false)}
            cancelLabel={lang === "ar" ? "إلغاء" : "Cancel"}
            submitLabel={
              collectionMode === "refund"
                ? lang === "ar"
                  ? "تأكيد تسوية / رد الرصيد"
                  : "Confirm Credit Refund"
                : lang === "ar"
                  ? "اعتماد وإصدار سند القبض"
                  : "Confirm & Issue Receipt"
            }
            submittingLabel={lang === "ar" ? "جاري الحفظ..." : "Saving..."}
            isSubmitting={isSubmitting || isPosting}
            disabled={!customer || payAmount <= 0 || isOverpayingTargetInvoice || isOverRefunding}
            submitIcon={<Receipt className="size-4 shrink-0" aria-hidden />}
          />
        </form>
      )}
    </VortexDrawerDialog>
  );
}

/**
 * حالة النموذج تحتفظ بالمبلغ كسلسلة، بينما `AmountInput` يعمل بقيمة
 * `number | null`. النص الفارغ أو غير الرقمي يصبح null بدل NaN.
 */
function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}
