import * as React from "react";
import {
  Check,
  Printer,
  FileText,
  AlertCircle,
  MessageSquareText,
  CheckCircle2,
  User,
  CreditCard,
  Copy,
  Send,
  Sparkles,
  Package,
  Coins,
  Landmark,
  Hash,
  Link2,
  Layers,
} from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { playSuccessChime } from "@/lib/communication/audio";
import {
  buildUnifiedContext,
  renderMessage,
  type CommunicationEventType,
  type CustomerContext,
  type InvoiceContext,
  type PaymentContext,
  type MillingCommunicationContext,
  type PayrollCommunicationContext,
  translatePaymentMethodForLanguage,
  reconcileSettlementAmounts,
} from "@/lib/communication";
import { useCommunicationSettings } from "@/lib/communication/settings-store";
import { useI18n } from "@/lib/i18n";
import { getCompanyCurrencySymbol, resolveCurrencySymbol } from "@/lib/format";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import { toSystemDigits, formatAmountNumber } from "@/lib/format-preferences";
import { VortexDateBadge } from "@/components/vortex-ui/display/vortex-date-badge";
import {
  AMOUNT_TONE_CLASS,
  amountSign,
  type AmountDirection,
} from "@/components/vouchers/voucher-display";
import {
  SETTLEMENT_TONE_CLASS,
  currencyDisplayName,
  heroLabelFor,
  invoiceSettlementLine,
  partyBalanceLine,
  partyLabelFor,
  resolveDocumentKind,
  resolvePartyRole,
  type SettlementLine,
  type SuccessDocumentKind,
  type SuccessPartyRole,
} from "./operation-success-summary";
import { cn } from "@/lib/utils";
import { usePaymentMethodOverrides } from "@/hooks/use-payment-methods";

export interface OperationSuccessModalProps {
  open: boolean;
  onClose: () => void;
  operationId?: string; // unique ID to guarantee sound triggers only once per operation
  title: string;
  subtitle?: string;
  amount?: number;
  currency?: string;
  referenceNumber?: string;
  customer?: CustomerContext | null;
  invoice?: InvoiceContext | null;
  payment?: PaymentContext | null;
  eventType?: CommunicationEventType;
  millingContext?: Partial<MillingCommunicationContext> | null;
  onPrint?: () => void;
  onViewDocument?: () => void;
  soundEnabled?: boolean;
  /** سياق سندات الموظفين: يوجّه رسالة واتساب إلى صيغة الرواتب. */
  payroll?: PayrollCommunicationContext | null;
  /** اتجاه المبلغ (صرف/قبض/محايد) بدل الاستنتاج من نوع المستند. */
  amountDirection?: AmountDirection;
  /** عنوان سطر الطرف (الافتراضي «الطرف المعني»). */
  partyLabel?: string;
  /** صفوف تفاصيل إضافية تحت طريقة الدفع (الشهر، نوع العملية، رقم القيد...). */
  details?: Array<{ label: string; value: string; valueClassName?: string }>;
  /**
   * سطر الرصيد المتبقي المخصّص. `null` يخفيه، و`undefined` يُبقي السلوك الافتراضي.
   */
  remaining?: { label: string; value: number; className?: string; badge?: string } | null;
  /** نص التنبيه عند غياب رقم الهاتف. */
  missingPhoneText?: string;
  /** نوع الطرف؛ يُستنتج من eventType عند غيابه (المورد يختلف معنى رصيده عن العميل). */
  partyRole?: SuccessPartyRole;
  /** نوع المستند؛ يُستنتج من eventType ووجود فاتورة/دفعة عند غيابه. */
  documentKind?: SuccessDocumentKind;
  /**
   * عملة الدفع الفعلية عندما تختلف عن عملة المستند: المبلغ الأصلي بعملة الدفع وسعر
   * الصرف (كم وحدة أساسية لكل وحدة من عملة الدفع). للعرض فقط، لا يغيّر الرسالة.
   */
  paymentCurrency?: { code: string; amount: number; rate?: number | null } | null;
  /** الصندوق أو الحساب البنكي/المحفظة الذي دخل أو خرج منه المبلغ. */
  paymentAccount?: string | null;
  /** رقم الحوالة/المرجع. */
  paymentReference?: string | null;
  /** تفصيل الدفع بأكثر من طريقة (المبالغ بعملة المستند). */
  paymentSplits?: Array<{ method: string; methodId?: string | null; amount: number }> | null;
  /**
   * رصيد الطرف بعد العملية بدلالة دوره (المورد: موجب = مستحق له). يتقدّم على
   * payment.remainingBalance في العرض فقط.
   */
  partyBalance?: number | null;
}

export function OperationSuccessModal({
  open,
  onClose,
  operationId,
  title,
  subtitle,
  amount,
  currency,
  referenceNumber,
  customer,
  invoice,
  payment,
  eventType,
  millingContext,
  onPrint,
  onViewDocument,
  soundEnabled = true,
  payroll,
  amountDirection: amountDirectionProp,
  partyLabel,
  details,
  remaining,
  missingPhoneText,
  partyRole: partyRoleProp,
  documentKind: documentKindProp,
  paymentCurrency,
  paymentAccount,
  paymentReference,
  paymentSplits,
  partyBalance,
}: OperationSuccessModalProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const soundPlayedRef = React.useRef<string | null>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const [copied, setCopied] = React.useState(false);
  const { settings } = useCommunicationSettings();
  const paymentMethodOverrides = usePaymentMethodOverrides();

  // Focus the header X close button reliably (even if a parent drawer/input steals focus)
  // and allow pressing Enter to close the modal quickly unless another action is focused.
  React.useEffect(() => {
    if (!open) return;

    const focusCloseButton = () => {
      const dialog = contentRef.current?.closest('[role="dialog"]');
      if (!dialog) return;
      const closeBtn = dialog.querySelector<HTMLElement>('[data-modal-close="true"]');
      closeBtn?.focus();
    };

    const raf = requestAnimationFrame(focusCloseButton);
    const timer = setTimeout(focusCloseButton, 60);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const dialog = contentRef.current?.closest('[role="dialog"]');
      const active = document.activeElement as HTMLElement | null;
      if (
        dialog &&
        active &&
        dialog.contains(active) &&
        !active.hasAttribute("data-modal-close") &&
        active.matches("button, a, input, select, textarea, [role='button']")
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose]);

  // Play chime once per operation
  React.useEffect(() => {
    if (!open || !soundEnabled) return;
    const currentOp = operationId || `${title}-${Date.now()}`;
    if (soundPlayedRef.current !== currentOp) {
      soundPlayedRef.current = currentOp;
      const timer = setTimeout(() => {
        playSuccessChime({ volume: 0.25 });
      }, 40);
      return () => clearTimeout(timer);
    }
  }, [open, operationId, soundEnabled, title]);

  // Reset sound state when modal closes
  React.useEffect(() => {
    if (!open) {
      soundPlayedRef.current = null;
      setCopied(false);
    }
  }, [open]);

  const [includeCustodyStatement, setIncludeCustodyStatement] = React.useState<boolean>(true);
  const hasRemainingBalances = Boolean(
    millingContext?.fullRemainingBalances && millingContext.fullRemainingBalances.length >= 0,
  );

  const effectiveMillingContext = React.useMemo(() => {
    if (!millingContext) return null;
    return {
      ...millingContext,
      includeCustodyStatement: hasRemainingBalances
        ? includeCustodyStatement
        : millingContext.includeCustodyStatement,
    };
  }, [millingContext, hasRemainingBalances, includeCustodyStatement]);

  // Determine appropriate communication event
  const resolvedEvent: CommunicationEventType =
    eventType ||
    (payment ? "payment_received" : invoice ? "invoice_created" : "general_customer_notice");

  // Render message via the unified Communication Engine
  const renderedMessage = React.useMemo(() => {
    if (!open) return null;
    const ctx = buildUnifiedContext({
      event: resolvedEvent,
      customer,
      invoice,
      payment,
      payroll,
      paymentMethodOverrides,
      milling: effectiveMillingContext,
      language: lang === "ar" ? "ar" : "en",
    });
    return renderMessage(ctx, { settings });
  }, [
    open,
    resolvedEvent,
    customer,
    invoice,
    payment,
    payroll,
    paymentMethodOverrides,
    effectiveMillingContext,
    lang,
    settings,
  ]);

  const handleWhatsAppClick = () => {
    if (!renderedMessage?.canSendWhatsApp || !renderedMessage.whatsAppUrl) return;
    window.open(renderedMessage.whatsAppUrl, "_blank", "noopener,noreferrer");
  };

  const handleSmsClick = () => {
    if (!renderedMessage?.canSendSms || !renderedMessage.smsUrl) return;
    window.open(renderedMessage.smsUrl, "_blank", "noopener,noreferrer");
  };

  const handleCopyText = () => {
    if (!renderedMessage?.eventEnabled || !renderedMessage.text) return;
    void navigator.clipboard.writeText(renderedMessage.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const hasPhone = Boolean(customer?.phone && customer.phone.trim().length > 0);
  const displayAmount = amount ?? invoice?.total ?? payment?.amount;
  const displayRef = referenceNumber || invoice?.invoiceNumber || payment?.receiptNumber;
  const displayCurrency = currency || getCompanyCurrencySymbol();

  const partyRole: SuccessPartyRole = partyRoleProp ?? resolvePartyRole(resolvedEvent);
  const documentKind: SuccessDocumentKind =
    documentKindProp ??
    resolveDocumentKind({
      event: resolvedEvent,
      hasInvoice: Boolean(invoice),
      hasPayment: Boolean(payment),
    });
  const amountDirection: AmountDirection =
    amountDirectionProp ??
    (documentKind === "supplier_payment"
      ? "out"
      : documentKind === "receipt"
        ? "in"
        : payment && !invoice
          ? "in"
          : "neutral");
  const heroLabel = heroLabelFor(documentKind, amountDirection, isAr);
  const isInvoiceDocument = documentKind === "sale" || documentKind === "purchase";

  // عملة المستند (الأساسية) وعملة الدفع الفعلية.
  const baseCurrencyCode = (() => {
    const profile = getCachedCompanyProfile();
    const raw = String(
      invoice?.baseCurrencyCode ||
        payment?.baseCurrencyCode ||
        profile.currencyCode ||
        (/^[A-Za-z]{3}$/.test(profile.currency || "") ? profile.currency : "") ||
        "YER",
    );
    return raw.trim().toUpperCase();
  })();
  const paidInDocument = invoice ? Number(invoice.paid ?? 0) : Number(payment?.amount ?? 0);
  const settlementKnown = invoice ? invoice.paymentKnown !== false : true;
  const hasActualPayment = invoice ? settlementKnown && paidInDocument > 0.005 : Boolean(payment);
  // عملة المستند المعروضة مبالغه بها (فاتورة بعملة أجنبية تبقى بعملتها).
  const documentCurrencyCode = String(invoice?.currencyCode || baseCurrencyCode)
    .trim()
    .toUpperCase();
  const foreignPayment = (() => {
    const candidate =
      paymentCurrency ??
      (invoice && payment?.currencyCode
        ? { code: payment.currencyCode, amount: payment.amount, rate: payment.exchangeRate }
        : null);
    if (!candidate?.code) return null;
    const code = candidate.code.trim().toUpperCase();
    if (code === documentCurrencyCode || !(Number(candidate.amount) > 0)) return null;
    return {
      code,
      amount: Number(candidate.amount),
      rate:
        Number(candidate.rate) > 0 && Number(candidate.rate) !== 1 ? Number(candidate.rate) : null,
    };
  })();
  const paymentCurrencyCode = foreignPayment?.code ?? documentCurrencyCode;

  const methodLabel = (() => {
    if (paymentSplits && paymentSplits.length > 1) return isAr ? "دفع متعدد" : "Split payment";
    if (payment?.method) {
      return translatePaymentMethodForLanguage(
        payment.method,
        isAr ? "ar" : "en",
        paymentMethodOverrides,
        payment.methodId,
      );
    }
    if (invoice && settlementKnown && paidInDocument <= 0.005) {
      return isAr ? "آجل" : "On credit";
    }
    return null;
  })();

  // سطر المتبقي بدلالة الطرف الصحيحة.
  const settlementLine: SettlementLine | null = (() => {
    if (remaining !== undefined) return null; // سطر مخصص من الشاشة أو مخفي صراحةً.
    if (invoice) {
      if (!settlementKnown) return null;
      const r = reconcileSettlementAmounts({
        total: invoice.total,
        paid: invoice.paid,
        remaining: invoice.remaining,
      });
      return invoiceSettlementLine({
        total: Number(invoice.total ?? 0),
        paid: Number(invoice.paid ?? 0),
        remaining: Number(r.remaining ?? 0),
        role: partyRole,
        isAr,
      });
    }
    const balance =
      partyBalance ??
      (payment ? (payment.remainingBalance ?? customer?.balance) : customer?.balance);
    if (balance === undefined || balance === null || !Number.isFinite(Number(balance))) return null;
    return partyBalanceLine({
      balance: Number(balance),
      role: partyRole,
      isAr,
      afterOperation: Boolean(payment),
    });
  })();
  const formatAmount = (value: number) => toSystemDigits(formatAmountNumber(value));
  const formatIn = (value: number, code: string) =>
    `${formatAmount(value)} ${code === documentCurrencyCode ? displayCurrency : resolveCurrencySymbol(code)}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      dismissible={true}
      hideClose={false}
      className="overflow-hidden border-border/80 bg-background/95 backdrop-blur-xl shadow-2xl"
    >
      <div ref={contentRef} className="flex flex-col p-6 space-y-4">
        {/* Header Bar matching Vortex styling */}
        <div className="flex items-center justify-between pb-1 border-b border-border/60">
          <div className="flex items-center gap-2.5">
            <div className="grid size-10 place-items-center rounded-2xl bg-foreground text-background shadow-md">
              <CheckCircle2 className="size-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold tracking-tight text-foreground">{title}</h2>
                {displayRef && (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-bold text-primary border border-primary/20">
                    {toSystemDigits(displayRef)}
                  </span>
                )}
              </div>
              {subtitle && (
                <p className="text-xs text-muted-foreground leading-relaxed mt-0.5">{subtitle}</p>
              )}
            </div>
          </div>
        </div>

        {/* Hero Amount & Date Card (matching Vortex Collection Voucher style) */}
        {displayAmount !== undefined && (
          <div className="rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-muted/40 p-5 text-center space-y-1.5 shadow-xs">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              {heroLabel}
            </span>
            <div
              className={cn(
                "text-3xl sm:text-4xl font-black font-mono tracking-tight",
                AMOUNT_TONE_CLASS[amountDirection],
              )}
            >
              <span dir="ltr" className="[unicode-bidi:isolate]">
                {amountSign(amountDirection)}
                {formatAmount(displayAmount)}
              </span>{" "}
              <span className="text-sm font-bold text-muted-foreground">{displayCurrency}</span>
            </div>
            <div className="pt-1.5 flex items-center justify-center">
              <VortexDateBadge
                date={invoice?.date || payment?.date || new Date().toISOString()}
                showWeekday
                size="sm"
              />
            </div>
          </div>
        )}

        {/* Key Transaction Details Card */}
        <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2.5 text-xs shadow-xs">
          {customer?.name && (
            <InfoRow
              icon={<User className="size-3.5 text-primary" />}
              label={partyLabel ?? `${partyLabelFor(partyRole, isAr)}:`}
              value={customer.name}
            />
          )}

          {methodLabel && (
            <InfoRow
              icon={<CreditCard className="size-3.5 text-primary" />}
              label={isAr ? "طريقة الدفع:" : "Payment method:"}
              value={methodLabel}
            />
          )}

          {paymentSplits && paymentSplits.length > 1 && (
            <div className="space-y-1 rounded-xl bg-muted/50 p-2 pb-2">
              {paymentSplits.map((line, index) => (
                <div
                  key={`${line.methodId ?? line.method}-${index}`}
                  className="flex items-center justify-between gap-3 text-[11px]"
                >
                  <span className="flex items-center gap-1.5 text-muted-foreground font-bold">
                    <Layers className="size-3 text-primary/70" />
                    {translatePaymentMethodForLanguage(
                      line.method,
                      isAr ? "ar" : "en",
                      paymentMethodOverrides,
                      line.methodId,
                    )}
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    {formatIn(line.amount, documentCurrencyCode)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {hasActualPayment && (
            <InfoRow
              icon={<Coins className="size-3.5 text-primary" />}
              label={isAr ? "عملة الدفع:" : "Payment currency:"}
              value={currencyDisplayName(paymentCurrencyCode, isAr)}
            />
          )}

          {hasActualPayment && foreignPayment && (
            <InfoRow
              label={isAr ? "المبلغ بعملة الدفع:" : "Amount in payment currency:"}
              value={
                <span className="font-mono">
                  {formatIn(foreignPayment.amount, foreignPayment.code)}
                  {foreignPayment.rate ? (
                    <span className="ms-1.5 text-[10px] font-bold text-muted-foreground">
                      {isAr ? "سعر الصرف" : "Rate"} {formatAmount(foreignPayment.rate)}
                    </span>
                  ) : null}
                </span>
              }
            />
          )}

          {hasActualPayment && paymentAccount && (
            <InfoRow
              icon={<Landmark className="size-3.5 text-primary" />}
              label={
                amountDirection === "out"
                  ? isAr
                    ? "صُرف من:"
                    : "Paid from:"
                  : isAr
                    ? "أُودع في:"
                    : "Deposited to:"
              }
              value={paymentAccount}
            />
          )}

          {paymentReference && (
            <InfoRow
              icon={<Hash className="size-3.5 text-primary" />}
              label={isAr ? "رقم المرجع / الحوالة:" : "Reference:"}
              value={<span className="font-mono">{toSystemDigits(paymentReference)}</span>}
            />
          )}

          {!invoice && payment?.invoiceNumber && (
            <InfoRow
              icon={<Link2 className="size-3.5 text-primary" />}
              label={isAr ? "عن الفاتورة:" : "For invoice:"}
              value={<span className="font-mono">{toSystemDigits(payment.invoiceNumber)}</span>}
            />
          )}

          {isInvoiceDocument && invoice && Number(invoice.discount ?? 0) > 0.005 && (
            <InfoRow
              label={isAr ? "الخصم:" : "Discount:"}
              value={
                <span className="font-mono">
                  {formatIn(Number(invoice.discount), documentCurrencyCode)}
                </span>
              }
            />
          )}

          {isInvoiceDocument && invoice && Number(invoice.tax ?? 0) > 0.005 && (
            <InfoRow
              label={isAr ? "الضريبة:" : "Tax:"}
              value={
                <span className="font-mono">
                  {formatIn(Number(invoice.tax), documentCurrencyCode)}
                </span>
              }
            />
          )}

          {invoice && settlementKnown && paidInDocument > 0.005 && (
            <InfoRow
              label={
                partyRole === "supplier"
                  ? isAr
                    ? "المدفوع للمورد:"
                    : "Paid to supplier:"
                  : isAr
                    ? "المدفوع:"
                    : "Paid:"
              }
              value={
                <span className="font-mono text-emerald-600 dark:text-emerald-400">
                  {formatIn(paidInDocument, documentCurrencyCode)}
                </span>
              }
            />
          )}

          {details?.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-3 pb-2 border-b border-border/50"
            >
              <span className="shrink-0 text-muted-foreground font-bold">{row.label}</span>
              <span
                className={cn(
                  "min-w-0 truncate text-end font-bold text-foreground [unicode-bidi:isolate]",
                  row.valueClassName,
                )}
              >
                {toSystemDigits(row.value)}
              </span>
            </div>
          ))}

          {remaining && (
            <div className="flex items-center justify-between pb-2 border-b border-border/50">
              <span className="text-muted-foreground font-bold">{remaining.label}</span>
              <span className={cn("flex items-center gap-1.5 font-bold", remaining.className)}>
                <span className="font-mono">
                  {formatAmount(Math.abs(remaining.value))} {displayCurrency}
                </span>
                {remaining.badge && (
                  <span className="rounded-md bg-current/10 px-1.5 py-0.5 text-[10px]">
                    {remaining.badge}
                  </span>
                )}
              </span>
            </div>
          )}

          {settlementLine && (
            <div className="flex items-center justify-between rounded-xl bg-muted/40 px-2.5 py-2">
              <span className="text-foreground font-extrabold">{settlementLine.label}</span>
              <span
                className={cn(
                  "flex items-center gap-1.5 font-bold",
                  SETTLEMENT_TONE_CLASS[settlementLine.tone],
                )}
              >
                {settlementLine.value !== null && (
                  <span className="font-mono text-sm font-black">
                    {formatIn(settlementLine.value, documentCurrencyCode)}
                  </span>
                )}
                <span className="rounded-md bg-current/10 px-1.5 py-0.5 text-[10px]">
                  {settlementLine.badge}
                </span>
              </span>
            </div>
          )}

          {payment?.notes && (
            <div className="text-xs pt-1">
              <span className="text-muted-foreground font-bold block mb-1">
                {isAr ? "ملاحظات:" : "Notes:"}
              </span>
              <p className="rounded-xl bg-muted/60 p-2 text-foreground font-medium">
                {payment.notes}
              </p>
            </div>
          )}
        </div>

        {/* Warning if phone is missing */}
        {!hasPhone && customer && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 border border-amber-500/20 px-3 py-2 text-start text-[11px] text-amber-500 dark:text-amber-400 w-full">
            <AlertCircle className="size-4 shrink-0" />
            <span>
              {missingPhoneText ??
                (isAr
                  ? "هذا العميل لا يوجد لديه رقم هاتف مسجل في النظام."
                  : "This customer has no phone number registered in the system.")}
            </span>
          </div>
        )}

        {/* خيار إرفاق كشف رصيد الحبوب والمطحونات المتبقي */}
        {hasRemainingBalances && (
          <div className="flex items-center justify-between rounded-2xl border border-primary/20 bg-primary/[0.04] p-3 text-xs">
            <div className="flex items-center gap-2.5">
              <div className="grid size-8 place-items-center rounded-xl bg-primary/10 text-primary shrink-0">
                <FileText className="size-4" />
              </div>
              <div className="text-start">
                <span className="font-bold text-foreground block">
                  {isAr
                    ? "إرفاق كشف رصيد الحبوب والمطحونات المتبقي"
                    : "Attach remaining grain & milled stock statement"}
                </span>
                <span className="text-[11px] text-muted-foreground block">
                  {isAr
                    ? "يوضح للعميل في الإشعار كافة الأصناف المتبقية طرفنا"
                    : "Lists all items remaining with us in the message"}
                </span>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 ms-2">
              <input
                type="checkbox"
                checked={includeCustodyStatement}
                onChange={(e) => setIncludeCustodyStatement(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-10 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
            </label>
          </div>
        )}

        {/* Remaining Custody Balance Section */}
        {millingContext?.fullRemainingBalances && (
          <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-2 text-xs shadow-xs">
            <div className="flex items-center gap-2 pb-1 border-b border-primary/10">
              <Package className="size-4 text-primary" />
              <span className="font-bold text-foreground">
                {isAr ? "كشف الرصيد المتبقي" : "Remaining Balance"}
              </span>
            </div>
            {millingContext.fullRemainingBalances.length === 0 ? (
              <p className="font-bold text-emerald-600 dark:text-emerald-400">
                {isAr
                  ? "تم تسليم كامل الرصيد — لا توجد أرصدة متبقية."
                  : "All balance delivered — no remaining stock."}
              </p>
            ) : (
              <div className="space-y-1.5">
                {millingContext.fullRemainingBalances.map((balance, index) => {
                  const bags = Number(balance.remainingBags) || 0;
                  const kg = Number(balance.remainingWeightKg) || 0;
                  const isNegative = bags < -0.000001 || kg < -0.000001;
                  return (
                    <div
                      key={`${balance.name}-${index}`}
                      className="flex items-center justify-between gap-3 rounded-xl bg-background/70 px-3 py-2"
                    >
                      <span className="font-bold text-foreground">
                        {balance.name}
                        {isNegative && (
                          <span className="ms-1.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                            {isAr ? "بالسالب" : "Negative"}
                          </span>
                        )}
                      </span>
                      <span
                        className={`font-mono font-bold whitespace-nowrap ${
                          isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary"
                        }`}
                      >
                        {bags !== 0 && toSystemDigits(bags.toLocaleString("en-US"))}
                        {bags !== 0 && kg !== 0
                          ? ` (${toSystemDigits(kg.toLocaleString("en-US"))} ${isAr ? "كجم" : "kg"})`
                          : bags === 0 && kg !== 0
                            ? `${toSystemDigits(kg.toLocaleString("en-US"))} ${isAr ? "كجم" : "kg"}`
                            : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Action Buttons Section */}
        <div className="w-full space-y-2 pt-1">
          {/* WhatsApp Direct Share Button */}
          {customer && renderedMessage?.canSendWhatsApp && (
            <button
              type="button"
              onClick={handleWhatsAppClick}
              className="h-12 w-full rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 active:scale-98 transition cursor-pointer"
            >
              <WhatsAppIcon className="size-4 shrink-0" />
              <span>{isAr ? "إرسال الإشعار عبر واتساب" : "Send Notice via WhatsApp"}</span>
            </button>
          )}

          {/* Secondary Action Grid: Print, Document, SMS, Copy */}
          <div className="grid grid-cols-2 gap-2">
            {onPrint && (
              <button
                type="button"
                onClick={onPrint}
                className="h-11 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-98 transition cursor-pointer"
              >
                <Printer className="size-4" />
                <span>{isAr ? "طباعة السند / الإيصال" : "Print Voucher / Receipt"}</span>
              </button>
            )}

            {renderedMessage?.canSendSms && (
              <button
                type="button"
                onClick={handleSmsClick}
                className="h-11 rounded-2xl border border-border bg-card hover:bg-muted text-foreground font-bold text-xs flex items-center justify-center gap-2 active:scale-98 transition cursor-pointer"
              >
                <MessageSquareText className="size-4" />
                <span>{isAr ? "رسالة SMS" : "Send SMS"}</span>
              </button>
            )}

            {renderedMessage?.eventEnabled && renderedMessage.text && (
              <button
                type="button"
                onClick={handleCopyText}
                className="h-11 rounded-2xl border border-border bg-card hover:bg-muted text-foreground font-bold text-xs flex items-center justify-center gap-2 active:scale-98 transition cursor-pointer"
              >
                {copied ? (
                  <Check className="size-4 text-emerald-500" />
                ) : (
                  <Copy className="size-4" />
                )}
                <span>
                  {copied ? (isAr ? "تم النسخ" : "Copied") : isAr ? "نسخ الإشعار" : "Copy Notice"}
                </span>
              </button>
            )}

            {onViewDocument && (
              <button
                type="button"
                onClick={onViewDocument}
                className="h-11 rounded-2xl border border-border bg-card hover:bg-muted text-foreground font-bold text-xs flex items-center justify-center gap-2 active:scale-98 transition cursor-pointer"
              >
                <FileText className="size-4" />
                <span>{isAr ? "عرض المستند" : "View Document"}</span>
              </button>
            )}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="w-full rounded-2xl text-xs font-bold h-10 text-muted-foreground hover:text-foreground mt-1"
          >
            {isAr ? "إغلاق" : "Close"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function InfoRow({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 pb-2 border-b border-border/50">
      <span className="shrink-0 text-muted-foreground flex items-center gap-1.5 font-bold">
        {icon}
        {label}
      </span>
      <span className="min-w-0 truncate text-end font-bold text-foreground [unicode-bidi:isolate]">
        {value}
      </span>
    </div>
  );
}
