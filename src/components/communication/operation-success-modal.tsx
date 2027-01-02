import { withCurrencySymbol } from "@/lib/format";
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
import { resolveCurrencySymbol } from "@/lib/format";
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
import {
  commonLegCurrency,
  normCode,
  normalizePaymentLegs,
  round2,
  type SuccessPaymentLeg,
  type SuccessPaymentLegInput,
} from "./operation-success-payment";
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
   * أرجل الدفع الكاملة كما في المستند المطبوع: المبلغ بعملة المستند، وعملة الرِّجل
   * والمبلغ بها وسعر صرفها. تتقدّم على paymentSplits/paymentCurrency.
   */
  paymentLegs?: SuccessPaymentLegInput[] | null;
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
  paymentLegs,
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

  const hasPhone = Boolean(customer?.phone && customer.phone.trim().length > 0);
  const displayAmount = amount ?? invoice?.total ?? payment?.amount;
  const displayRef = referenceNumber || invoice?.invoiceNumber || payment?.receiptNumber;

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

  /* ---------------- العملات ----------------
   * العملة الأساسية للمنشأة، وعملة المستند (الفاتورة أو السند)، وسعر صرفها.
   * السند المستقل (قبض/صرف) عملته هي عملة الدفع نفسها؛ الفاتورة لها عملتها الخاصة
   * وقد تُدفع بعملة أخرى (رِجل أجنبية).
   */
  const baseCurrencyCode = (() => {
    const profile = getCachedCompanyProfile();
    return normCode(
      invoice?.baseCurrencyCode ||
        payment?.baseCurrencyCode ||
        profile.currencyCode ||
        (/^[A-Za-z]{3}$/.test(profile.currency || "") ? profile.currency : ""),
      "YER",
    );
  })();
  const currencyPropIsCode = /^[A-Za-z]{3}$/.test(String(currency ?? "").trim());
  const documentCurrencyCode = normCode(
    invoice?.currencyCode ||
      (!invoice ? payment?.currencyCode : null) ||
      (currencyPropIsCode ? currency : null),
    baseCurrencyCode,
  );
  const documentRate =
    documentCurrencyCode === baseCurrencyCode
      ? 1
      : Number(invoice ? invoice.exchangeRate : payment?.exchangeRate) > 0
        ? Number(invoice ? invoice.exchangeRate : payment?.exchangeRate)
        : null;
  const symbolFor = (code: string) =>
    code === baseCurrencyCode && currency && !currencyPropIsCode && documentCurrencyCode === code
      ? currency
      : resolveCurrencySymbol(code);
  const documentSymbol = symbolFor(documentCurrencyCode);
  const baseSymbol =
    documentCurrencyCode === baseCurrencyCode
      ? documentSymbol
      : resolveCurrencySymbol(baseCurrencyCode);

  const paidInDocument = invoice ? Number(invoice.paid ?? 0) : Number(payment?.amount ?? 0);
  const settlementKnown = invoice ? invoice.paymentKnown !== false : true;
  const hasActualPayment = invoice ? settlementKnown && paidInDocument > 0.005 : Boolean(payment);

  /* ---------------- أرجل الدفع ---------------- */
  const legs: SuccessPaymentLeg[] = React.useMemo(() => {
    if (!hasActualPayment) return [];
    let input: SuccessPaymentLegInput[] = [];
    if (paymentLegs && paymentLegs.length > 0) {
      input = paymentLegs;
    } else if (paymentSplits && paymentSplits.length > 1) {
      input = paymentSplits.map((line) => ({
        method: line.method,
        methodId: line.methodId,
        amount: line.amount,
      }));
    } else {
      // رِجل واحدة: إما بعملة المستند، أو بعملة أجنبية من paymentCurrency/payment.currencyCode.
      const foreign =
        paymentCurrency ??
        (invoice && payment?.currencyCode
          ? { code: payment.currencyCode, amount: payment.amount, rate: payment.exchangeRate }
          : null);
      const foreignCode = foreign?.code ? normCode(foreign.code, documentCurrencyCode) : null;
      const isForeign = Boolean(foreignCode && foreignCode !== documentCurrencyCode);
      input = [
        {
          method: payment?.method || "cash",
          methodId: payment?.methodId ?? null,
          account: paymentAccount ?? null,
          reference: paymentReference ?? null,
          amount: paidInDocument,
          currencyCode: isForeign ? foreignCode : documentCurrencyCode,
          originalAmount: isForeign ? Number(foreign?.amount) : null,
          exchangeRate: isForeign
            ? (foreign?.rate ?? null)
            : (documentRate ?? payment?.exchangeRate ?? null),
        },
      ];
    }
    return normalizePaymentLegs({
      legs: input,
      documentCurrency: documentCurrencyCode,
      baseCurrency: baseCurrencyCode,
      documentRate,
    });
  }, [
    hasActualPayment,
    paymentLegs,
    paymentSplits,
    paymentCurrency,
    invoice,
    payment,
    paymentAccount,
    paymentReference,
    paidInDocument,
    documentCurrencyCode,
    baseCurrencyCode,
    documentRate,
  ]);
  const legsCurrency = commonLegCurrency(legs);
  const hasForeignLeg = legs.some((leg) => leg.isForeign);
  const isSplit = legs.length > 1;

  const methodName = (method: string, methodId?: string | null) =>
    translatePaymentMethodForLanguage(
      method,
      isAr ? "ar" : "en",
      paymentMethodOverrides,
      methodId ?? undefined,
    );

  // Render message via the unified Communication Engine (أرجل الدفع بعملاتها الصحيحة).
  const renderedMessage = React.useMemo(() => {
    if (!open) return null;
    const ctx = buildUnifiedContext({
      event: resolvedEvent,
      customer,
      invoice: invoice
        ? {
            ...invoice,
            currencyCode: invoice.currencyCode ?? documentCurrencyCode,
            baseCurrencyCode: invoice.baseCurrencyCode ?? baseCurrencyCode,
            exchangeRate: invoice.exchangeRate ?? documentRate,
            payments: legs.map((leg) => ({
              method: leg.method,
              methodId: leg.methodId,
              amount: leg.documentAmount,
              currencyCode: leg.currencyCode,
              originalAmount: leg.paidAmount,
              exchangeRate: leg.rate,
            })),
          }
        : invoice,
      payment:
        payment && !invoice
          ? {
              ...payment,
              currencyCode: payment.currencyCode ?? documentCurrencyCode,
              baseCurrencyCode: payment.baseCurrencyCode ?? baseCurrencyCode,
            }
          : payment,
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
    legs,
    documentCurrencyCode,
    baseCurrencyCode,
    documentRate,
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

  /* ---------------- التسوية ---------------- */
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
  // المتبقي من الفاتورة بعملتها، ورصيد الطرف بالعملة الأساسية دائماً.
  const settlementCurrency = invoice ? documentCurrencyCode : baseCurrencyCode;
  const settlementStatusChip =
    invoice && settlementLine ? { label: settlementLine.badge, tone: settlementLine.tone } : null;

  const formatAmount = (value: number) => toSystemDigits(formatAmountNumber(value));
  const formatIn = (value: number, code: string) =>
    `${formatAmount(value)} ${code === documentCurrencyCode ? documentSymbol : code === baseCurrencyCode ? baseSymbol : resolveCurrencySymbol(code)}`;
  const rateText = (code: string, rate: number) =>
    `1 ${code} = ${withCurrencySymbol(formatAmount(rate), baseSymbol)}`;

  const heroBaseEquivalent =
    displayAmount !== undefined &&
    documentCurrencyCode !== baseCurrencyCode &&
    documentRate &&
    Number.isFinite(Number(displayAmount))
      ? round2(Number(displayAmount) * documentRate)
      : null;
  const partyName = customer?.name?.trim() || null;
  const notes = payment?.notes?.trim() || null;

  const headerTitle = (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-emerald-500/12 text-emerald-600 ring-1 ring-emerald-500/25 dark:text-emerald-400">
        <CheckCircle2 className="size-[18px]" />
      </span>
      <span className="min-w-0 truncate text-[15px] font-extrabold tracking-tight text-foreground">
        {title}
      </span>
      {displayRef ? (
        <span className="shrink-0 rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-bold text-primary">
          {toSystemDigits(displayRef)}
        </span>
      ) : null}
    </span>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      dismissible={true}
      hideClose={false}
      title={headerTitle}
      description={subtitle}
      className="overflow-hidden border-border/80 bg-background/95 backdrop-blur-xl shadow-2xl"
      bodyClassName="px-4 py-4 sm:px-5"
    >
      <div ref={contentRef} className="flex flex-col space-y-3">
        {/* Hero: المبلغ بعملة المستند الصحيحة + المعادل بالأساسية + التاريخ والحالة */}
        {displayAmount !== undefined && (
          <div className="rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-muted/40 px-4 py-4 text-center shadow-xs">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              {heroLabel}
            </span>
            <div
              className={cn(
                "mt-1 text-3xl font-black tracking-tight sm:text-4xl",
                AMOUNT_TONE_CLASS[amountDirection],
              )}
            >
              <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                {amountSign(amountDirection)}
                {formatAmount(displayAmount)}
              </span>{" "}
              <span className="text-sm font-bold text-muted-foreground">{documentSymbol}</span>
            </div>
            {heroBaseEquivalent !== null && documentRate ? (
              <p className="mt-1 text-[11px] font-bold text-muted-foreground">
                <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                  ≈ {formatIn(heroBaseEquivalent, baseCurrencyCode)}
                </span>
                <span className="mx-1.5 text-border">•</span>
                <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                  {rateText(documentCurrencyCode, documentRate)}
                </span>
              </p>
            ) : null}
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
              <VortexDateBadge
                date={invoice?.date || payment?.date || new Date().toISOString()}
                showWeekday
                size="sm"
              />
              {settlementStatusChip ? (
                <span
                  className={cn(
                    "rounded-full bg-current/10 px-2.5 py-1 text-[11px] font-extrabold",
                    SETTLEMENT_TONE_CLASS[settlementStatusChip.tone],
                  )}
                >
                  {settlementStatusChip.label}
                </span>
              ) : null}
            </div>
          </div>
        )}

        {/* الطرف وطريقة الدفع وعملة الدفع */}
        <SectionCard>
          {partyName && (
            <InfoRow
              icon={<User className="size-3.5 text-primary" />}
              label={partyLabel ?? partyLabelFor(partyRole, isAr)}
              value={partyName}
            />
          )}
          {hasActualPayment && legs.length > 0 ? (
            <>
              <InfoRow
                icon={<CreditCard className="size-3.5 text-primary" />}
                label={isAr ? "طريقة الدفع" : "Payment method"}
                value={
                  isSplit
                    ? isAr
                      ? `دفع متعدد (${toSystemDigits(String(legs.length))})`
                      : `Split (${legs.length})`
                    : methodName(legs[0].method, legs[0].methodId)
                }
              />
              <InfoRow
                icon={<Coins className="size-3.5 text-primary" />}
                label={isAr ? "عملة الدفع" : "Payment currency"}
                value={
                  legsCurrency
                    ? currencyDisplayName(legsCurrency, isAr)
                    : isAr
                      ? "عملات متعددة"
                      : "Multiple currencies"
                }
              />
            </>
          ) : invoice && settlementKnown && paidInDocument <= 0.005 ? (
            <InfoRow
              icon={<CreditCard className="size-3.5 text-primary" />}
              label={isAr ? "طريقة الدفع" : "Payment method"}
              value={isAr ? "آجل" : "On credit"}
            />
          ) : null}
          {!invoice && payment?.invoiceNumber && (
            <InfoRow
              icon={<Link2 className="size-3.5 text-primary" />}
              label={isAr ? "عن الفاتورة" : "For invoice"}
              value={<span className="font-mono">{toSystemDigits(payment.invoiceNumber)}</span>}
            />
          )}
          {details?.map((row) => (
            <InfoRow
              key={row.label}
              label={row.label.replace(/[:：]\s*$/, "")}
              value={<span className={row.valueClassName}>{toSystemDigits(row.value)}</span>}
            />
          ))}
        </SectionCard>

        {/* تفاصيل الدفع: كل رِجل بعملتها ومبلغها وسعر صرفها والمصارفة */}
        {hasActualPayment &&
        legs.length > 0 &&
        (isSplit ||
          hasForeignLeg ||
          legs[0].account ||
          legs[0].reference ||
          documentCurrencyCode !== baseCurrencyCode) ? (
          <SectionCard
            title={isAr ? "تفاصيل الدفع" : "Payment details"}
            icon={<Layers className="size-3.5" />}
          >
            {legs.map((leg, index) => {
              const showBase =
                leg.baseAmount !== null &&
                (leg.currencyCode !== baseCurrencyCode ||
                  documentCurrencyCode !== baseCurrencyCode);
              return (
                <div
                  key={`${leg.methodId ?? leg.method}-${index}`}
                  className="space-y-1.5 rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate text-[12px] font-extrabold text-foreground">
                      {methodName(leg.method, leg.methodId)}
                    </span>
                    <span
                      dir="ltr"
                      className="shrink-0 font-mono text-[13px] font-black text-foreground [unicode-bidi:isolate]"
                    >
                      {formatIn(leg.paidAmount, leg.currencyCode)}
                    </span>
                  </div>
                  {leg.isForeign ? (
                    <LegRow
                      label={isAr ? "يعادل بعملة الفاتورة" : "In invoice currency"}
                      value={formatIn(leg.documentAmount, documentCurrencyCode)}
                    />
                  ) : null}
                  {leg.rate && leg.currencyCode !== baseCurrencyCode ? (
                    <LegRow
                      label={isAr ? "سعر الصرف" : "Exchange rate"}
                      value={rateText(leg.currencyCode, leg.rate)}
                    />
                  ) : null}
                  {showBase ? (
                    <LegRow
                      label={isAr ? "المصارفة بالعملة الأساسية" : "Base-currency equivalent"}
                      value={formatIn(leg.baseAmount as number, baseCurrencyCode)}
                      strong
                    />
                  ) : null}
                  {leg.account ? (
                    <LegRow
                      icon={<Landmark className="size-3 text-primary/70" />}
                      label={
                        amountDirection === "out"
                          ? isAr
                            ? "صُرف من"
                            : "Paid from"
                          : isAr
                            ? "أُودع في"
                            : "Deposited to"
                      }
                      value={leg.account}
                      plain
                    />
                  ) : null}
                  {leg.reference ? (
                    <LegRow
                      icon={<Hash className="size-3 text-primary/70" />}
                      label={isAr ? "رقم المرجع / الحوالة" : "Reference"}
                      value={toSystemDigits(leg.reference)}
                    />
                  ) : null}
                </div>
              );
            })}
          </SectionCard>
        ) : null}

        {/* الملخص المالي */}
        {(isInvoiceDocument && invoice) || remaining || settlementLine ? (
          <SectionCard
            title={isAr ? "الملخص المالي" : "Financial summary"}
            icon={<Coins className="size-3.5" />}
          >
            {isInvoiceDocument && invoice && Number(invoice.discount ?? 0) > 0.005 && (
              <InfoRow
                label={isAr ? "الخصم" : "Discount"}
                value={
                  <span className="font-mono">
                    {formatIn(Number(invoice.discount), documentCurrencyCode)}
                  </span>
                }
              />
            )}
            {isInvoiceDocument && invoice && Number(invoice.tax ?? 0) > 0.005 && (
              <InfoRow
                label={isAr ? "الضريبة" : "Tax"}
                value={
                  <span className="font-mono">
                    {formatIn(Number(invoice.tax), documentCurrencyCode)}
                  </span>
                }
              />
            )}
            {isInvoiceDocument && invoice && (
              <InfoRow
                label={isAr ? "إجمالي الفاتورة" : "Invoice total"}
                value={
                  <span className="font-mono">
                    {formatIn(Number(invoice.total ?? 0), documentCurrencyCode)}
                  </span>
                }
              />
            )}
            {invoice && settlementKnown && paidInDocument > 0.005 && (
              <InfoRow
                label={
                  partyRole === "supplier"
                    ? isAr
                      ? "المدفوع للمورد"
                      : "Paid to supplier"
                    : isAr
                      ? "المدفوع"
                      : "Paid"
                }
                value={
                  <span className="font-mono text-emerald-600 dark:text-emerald-400">
                    {formatIn(paidInDocument, documentCurrencyCode)}
                  </span>
                }
              />
            )}
            {remaining && (
              <InfoRow
                label={remaining.label.replace(/[:：]\s*$/, "")}
                value={
                  <span className={cn("flex items-center gap-1.5", remaining.className)}>
                    <span className="font-mono">
                      {formatIn(Math.abs(remaining.value), baseCurrencyCode)}
                    </span>
                    {remaining.badge && (
                      <span className="rounded-md bg-current/10 px-1.5 py-0.5 text-[10px]">
                        {remaining.badge}
                      </span>
                    )}
                  </span>
                }
              />
            )}
            {settlementLine && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2">
                <span className="text-[12px] font-extrabold text-foreground">
                  {settlementLine.label}
                </span>
                <span
                  className={cn(
                    "flex items-center gap-1.5 font-bold",
                    SETTLEMENT_TONE_CLASS[settlementLine.tone],
                  )}
                >
                  {settlementLine.value !== null && (
                    <span dir="ltr" className="font-mono text-sm font-black [unicode-bidi:isolate]">
                      {formatIn(settlementLine.value, settlementCurrency)}
                    </span>
                  )}
                  <span className="rounded-md bg-current/10 px-1.5 py-0.5 text-[10px]">
                    {settlementLine.badge}
                  </span>
                </span>
              </div>
            )}
          </SectionCard>
        ) : null}

        {notes && (
          <div className="rounded-2xl border border-border/70 bg-card p-3 text-xs">
            <span className="mb-1 block font-bold text-muted-foreground">
              {isAr ? "ملاحظات" : "Notes"}
            </span>
            <p className="font-medium text-foreground">{notes}</p>
          </div>
        )}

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

function SectionCard({
  title,
  icon,
  children,
}: {
  title?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const items = React.Children.toArray(children).filter(Boolean);
  if (items.length === 0) return null;
  return (
    <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-3.5 text-xs shadow-xs">
      {title ? (
        <div className="flex items-center gap-1.5 pb-0.5 text-[11px] font-extrabold uppercase tracking-wide text-muted-foreground">
          <span className="text-primary">{icon}</span>
          {title}
        </div>
      ) : null}
      <div className="space-y-2">{items}</div>
    </div>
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
    <div className="flex items-center justify-between gap-3 border-b border-border/50 pb-2 last:border-b-0 last:pb-0">
      <span className="flex shrink-0 items-center gap-1.5 font-bold text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="min-w-0 truncate text-end font-bold text-foreground [unicode-bidi:isolate]">
        {value}
      </span>
    </div>
  );
}

function LegRow({
  icon,
  label,
  value,
  strong,
  plain,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
  strong?: boolean;
  plain?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-[11px]">
      <span className="flex shrink-0 items-center gap-1 font-bold text-muted-foreground">
        {icon}
        {label}
      </span>
      <span
        dir={plain ? undefined : "ltr"}
        className={cn(
          "min-w-0 truncate text-end [unicode-bidi:isolate]",
          plain ? "font-bold" : "font-mono",
          strong ? "font-black text-primary" : "font-bold text-foreground",
        )}
      >
        {value}
      </span>
    </div>
  );
}
