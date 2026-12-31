"use client";

import { withCurrencySymbol } from "@/lib/format";
import * as React from "react";
import {
  Receipt,
  CheckCircle2,
  Calendar,
  User,
  CreditCard,
  MessageCircle,
  Send,
  Copy,
  Check,
  Landmark,
  Coins,
  Repeat,
} from "lucide-react";
import { resolveCurrencySymbol } from "@/lib/format";
import { currencyDisplayName } from "@/components/communication/operation-success-summary";
import { VortexDrawerDialog } from "../form/vortex-drawer-dialog";
import { VortexDateBadge } from "../display/vortex-date-badge";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { useCommunicationSettings } from "@/lib/communication/settings-store";
import {
  AMOUNT_TONE_CLASS,
  amountSign,
  balanceTone,
  VoucherRevisionBadge,
  type AmountDirection,
} from "@/components/vouchers/voucher-display";
import { cn } from "@/lib/utils";

export interface VortexTransaction {
  id: string;
  type: "payment" | "invoice" | "debt";
  title: string;
  amount: number;
  date: string;
  customerName: string;
  customerPhone?: string | null;
  referenceNumber?: string;
  method?: string;
  notes?: string;
  remainingBalance?: number;
  cashboxName?: string | null;
  bankAccountName?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  /** رقم نسخة السند (v1 الأصلية، v2 بعد أول تعديل/عكس…). */
  revisionCount?: number | null;
  lastEditedAt?: string | null;
  lastEditReason?: string | null;
  /** اتجاه المبلغ: داخل (قبض) أخضر +، خارج (صرف) أحمر −. */
  direction?: AmountDirection;
}

export interface VortexTransactionDetailSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transaction: VortexTransaction | null;
}

/** The shared body used both by the transaction drawer and post-collection view. */
export function VortexTransactionDetailContent({
  transaction,
}: {
  transaction: VortexTransaction;
}) {
  const [copied, setCopied] = React.useState(false);
  const { currencySymbol, currencyCode: companyCode } = useCompanyCurrency();
  const { settings } = useCommunicationSettings();

  /*
   * عملة السند الفعلية: مبلغ السند بعملته (دولار/ريال سعودي...)، والرصيد المتبقي
   * بالعملة الأساسية دائمًا. لا يُعرض سند بالدولار برمز الريال.
   */
  const baseCode = String(companyCode || "YER")
    .trim()
    .toUpperCase();
  const voucherCode =
    String(transaction.currencyCode || baseCode)
      .trim()
      .toUpperCase() || baseCode;
  const isForeign = voucherCode !== baseCode;
  const voucherSymbol = isForeign ? resolveCurrencySymbol(voucherCode) : currencySymbol;
  const fxRate =
    isForeign && Number(transaction.exchangeRate) > 0 ? Number(transaction.exchangeRate) : null;
  const baseEquivalent =
    fxRate !== null ? Math.round(transaction.amount * fxRate * 100) / 100 : null;

  const event =
    transaction.type === "payment"
      ? "payment_received"
      : transaction.type === "invoice"
        ? "invoice_share"
        : "debt_reminder";
  const renderedMessage = renderMessage(
    buildUnifiedContext({
      event,
      customer: {
        id: "",
        name: transaction.customerName,
        phone: transaction.customerPhone,
        // رصيد الحساب بعد الحركة؛ غيابه = غير معروف (لا يُطبع «0» مضللاً).
        balance: transaction.remainingBalance ?? null,
      },
      invoice:
        transaction.type === "invoice"
          ? {
              id: transaction.id,
              invoiceNumber: transaction.referenceNumber || transaction.id.slice(-6),
              date: transaction.date,
              total: transaction.amount,
              /* remainingBalance هنا رصيد الحساب لا متبقي الفاتورة، ولا يحمل الكشف المدفوع؛
                 فلا تُستنتج «حالة سداد» للفاتورة من أرقام لا تخصها. */
              paymentKnown: false,
              currencyCode: transaction.currencyCode ?? null,
              exchangeRate: transaction.exchangeRate ?? null,
              baseCurrencyCode: baseCode,
            }
          : undefined,
      payment:
        transaction.type === "payment"
          ? {
              id: transaction.id,
              receiptNumber: transaction.referenceNumber || "",
              date: transaction.date,
              amount: transaction.amount,
              method: transaction.method,
              remainingBalance: transaction.remainingBalance,
              notes: transaction.notes,
              currencyCode: voucherCode,
              exchangeRate: fxRate ?? 1,
              baseCurrencyCode: baseCode,
            }
          : undefined,
      language: "ar",
    }),
    { settings },
  );

  const shareWhatsApp = () => {
    if (!renderedMessage.canSendWhatsApp || !renderedMessage.whatsAppUrl) return;
    window.open(renderedMessage.whatsAppUrl, "_blank", "noopener,noreferrer");
  };

  const shareSMS = () => {
    if (!renderedMessage.canSendSms || !renderedMessage.smsUrl) return;
    window.open(renderedMessage.smsUrl, "_blank", "noopener,noreferrer");
  };

  const direction: AmountDirection =
    transaction.direction ?? (transaction.type === "payment" ? "in" : "neutral");
  const remainingTone =
    transaction.remainingBalance !== undefined
      ? balanceTone(transaction.remainingBalance, { partial: transaction.type === "payment" })
      : null;

  const copyText = () => {
    navigator.clipboard.writeText(renderedMessage.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-4 py-2">
      <div className="rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-muted/40 p-5 text-center space-y-1.5 shadow-sm">
        <span className="text-xs font-bold text-muted-foreground">قيمة العملية</span>
        <div
          className={cn(
            "text-3xl sm:text-4xl font-black font-mono tracking-tight",
            AMOUNT_TONE_CLASS[direction],
          )}
        >
          <span dir="ltr" className="[unicode-bidi:isolate]">
            {amountSign(direction)}
            {formatSystemNumber(transaction.amount)}
          </span>{" "}
          <span className="text-sm font-bold text-muted-foreground">{voucherSymbol}</span>
        </div>
        {baseEquivalent !== null && fxRate !== null ? (
          <p className="text-[11px] font-bold text-muted-foreground">
            <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
              ≈ {withCurrencySymbol(formatSystemNumber(baseEquivalent), currencySymbol)}
            </span>
          </p>
        ) : null}
        <div className="pt-2">
          <VortexDateBadge date={transaction.date} showWeekday size="sm" />
        </div>
      </div>

      <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-3">
        <div className="flex items-center justify-between text-xs pb-2 border-b border-border/50">
          <span className="text-muted-foreground flex items-center gap-1.5 font-bold">
            <User className="size-3.5 text-primary" /> الطرف المعني:
          </span>
          <span className="font-bold text-foreground">{transaction.customerName}</span>
        </div>

        <div className="flex items-center justify-between text-xs pb-2 border-b border-border/50">
          <span className="text-muted-foreground flex items-center gap-1.5 font-bold">
            <CreditCard className="size-3.5 text-primary" /> طريقة السداد:
          </span>
          <span className="font-bold text-foreground">{transaction.method || "نقداً (كاش)"}</span>
        </div>

        <div className="flex items-center justify-between text-xs pb-2 border-b border-border/50">
          <span className="text-muted-foreground flex items-center gap-1.5 font-bold">
            <Coins className="size-3.5 text-primary" /> عملة السند:
          </span>
          <span className="font-bold text-foreground">
            {currencyDisplayName(voucherCode, true)}
          </span>
        </div>

        {isForeign && (
          <>
            <div className="flex items-center justify-between text-xs pb-2 border-b border-border/50">
              <span className="text-muted-foreground flex items-center gap-1.5 font-bold">
                <Repeat className="size-3.5 text-primary" /> سعر الصرف:
              </span>
              <span
                dir="ltr"
                className="font-mono font-bold text-foreground [unicode-bidi:isolate]"
              >
                {fxRate !== null
                  ? `1 ${voucherCode} = ${withCurrencySymbol(formatSystemNumber(fxRate), currencySymbol)}`
                  : "—"}
              </span>
            </div>
            {baseEquivalent !== null && (
              <div className="flex items-center justify-between text-xs pb-2 border-b border-border/50">
                <span className="text-muted-foreground font-bold">المصارفة بالعملة الأساسية:</span>
                <span
                  dir="ltr"
                  className="font-mono font-black text-primary [unicode-bidi:isolate]"
                >
                  {withCurrencySymbol(formatSystemNumber(baseEquivalent), currencySymbol)}
                </span>
              </div>
            )}
          </>
        )}

        {(transaction.cashboxName || transaction.bankAccountName) && (
          <div className="flex items-center justify-between text-xs pb-2 border-b border-border/50">
            <span className="text-muted-foreground flex items-center gap-1.5 font-bold">
              <Landmark className="size-3.5 text-primary" /> الحساب المالي / الخزينة:
            </span>
            <span className="font-bold text-foreground">
              {transaction.cashboxName || transaction.bankAccountName}
            </span>
          </div>
        )}

        {transaction.remainingBalance !== undefined && remainingTone && (
          <div className="flex items-center justify-between text-xs pb-2 border-b border-border/50">
            <span className="text-muted-foreground font-bold">الرصيد المتبقي:</span>
            <span className={cn("flex items-center gap-1.5 font-bold", remainingTone.className)}>
              <span className="font-mono">
                {formatSystemNumber(Math.abs(transaction.remainingBalance), {
                  currency: currencySymbol,
                })}
              </span>
              <span className="rounded-md bg-current/10 px-1.5 py-0.5 text-[10px]">
                {remainingTone.label}
              </span>
            </span>
          </div>
        )}

        {transaction.notes && (
          <div className="text-xs pt-1">
            <span className="text-muted-foreground font-bold block mb-1">ملاحظات:</span>
            <p className="rounded-xl bg-muted/60 p-2 text-foreground font-medium">
              {transaction.notes}
            </p>
          </div>
        )}
      </div>

      <div className="space-y-2 pt-1">
        <label className="text-xs font-bold text-foreground block">مشاركة السند والإشعار</label>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={shareWhatsApp}
            disabled={!renderedMessage.canSendWhatsApp}
            className="h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 active:scale-98 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageCircle className="size-4" />
            <span>واتساب للعميل</span>
          </button>

          <button
            type="button"
            onClick={shareSMS}
            disabled={!renderedMessage.canSendSms}
            className="h-12 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md shadow-sky-600/20 active:scale-98 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="size-4" />
            <span>رسالة SMS</span>
          </button>
        </div>

        <button
          type="button"
          onClick={copyText}
          disabled={!renderedMessage.text}
          className="w-full h-11 rounded-2xl border border-border bg-card text-foreground font-bold text-xs flex items-center justify-center gap-2 hover:bg-muted transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
        >
          {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
          <span>{copied ? "تم نسخ نص الإشعار" : "نسخ نص الإشعار كاملاً"}</span>
        </button>
      </div>
    </div>
  );
}

export function VortexTransactionDetailSheet({
  open,
  onOpenChange,
  transaction,
}: VortexTransactionDetailSheetProps) {
  if (!transaction) return null;

  const isPayment = transaction.type === "payment";

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={
        <div className="flex items-center gap-2">
          <span>تفاصيل السند المالي</span>
          <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary border border-primary/20">
            {toSystemDigits(transaction.referenceNumber || "—")}
          </span>
          <VoucherRevisionBadge revision={transaction.revisionCount} />
        </div>
      }
      subtitle={transaction.title}
      icon={
        <div className="grid size-10 place-items-center rounded-2xl bg-foreground text-background shadow-md">
          {isPayment ? (
            <CheckCircle2 className="size-5 text-emerald-500" />
          ) : (
            <Receipt className="size-5" />
          )}
        </div>
      }
    >
      <VortexTransactionDetailContent transaction={transaction} />
    </VortexDrawerDialog>
  );
}
