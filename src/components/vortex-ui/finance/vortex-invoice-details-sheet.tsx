"use client";

import { withCurrencySymbol } from "@/lib/format";
import { useState, useMemo, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Receipt,
  Printer,
  Copy,
  Check,
  FileDown,
  MessageSquare,
  Wallet,
  Building2,
  User,
  CreditCard,
  Banknote,
  Split,
  Clock,
  Phone,
  FileText,
  Package,
  RefreshCw,
  Pencil,
  History,
  RotateCcw,
  ExternalLink,
  TrendingUp,
  Lock,
} from "lucide-react";
import { formatPct, profitTone, PROFIT_TONE_SURFACE, PROFIT_TONE_TEXT } from "@/lib/pricing/profit";
import type { InvoiceProfitAnalysis } from "@/lib/pricing/sales-invoice-profit";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { VortexDateBadge } from "../display/vortex-date-badge";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import {
  toSystemDigits,
  formatSystemNumber,
  formatRevisionVersion,
  formatFormalDate,
} from "@/lib/format-preferences";
import {
  CATALOG_BY_LEGACY_VALUE,
  isPaymentMethodValue,
  paymentMethodLabel,
} from "@/lib/payments/payment-methods";
import {
  formatReturnSummaryLine,
  normalizeLinkedReturns,
  resolveInvoiceStatusBreakdown,
  type InvoiceReturnQuantitiesSummary,
  type LinkedReturnSummaryRow,
} from "@/lib/invoices/invoice-status";
import {
  InvoiceDocumentStatusBadge,
  InvoicePaymentStatusBadge,
} from "@/components/invoices/invoice-status-badges";
import { useI18n } from "@/lib/i18n";
import type { CurrencySettlement } from "@/lib/currency/purchase-currency";
import { InvoiceCurrencySettlementCard } from "./invoice-currency-settlement-card";
import { cn } from "@/lib/utils";

export interface VortexInvoiceItem {
  id: string;
  name: string;
  name_ar?: string | null;
  sku?: string | null;
  quantity: number | string;
  unit?: string | null;
  unitPrice: number | string;
  total: number | string;
  line_type?: string | null;
}

export interface VortexInvoiceParty {
  name: string;
  phone?: string | null;
  roleLabel?: string;
}

export interface VortexInvoiceDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  type?: "sale" | "purchase";
  /** "invoice" for standard invoice details (including return breakdown), "return" for standalone direct return documents without a source invoice */
  documentMode?: "invoice" | "return";
  invoice: {
    id: string;
    invoice_number: string;
    created_at: string;
    status: string;
    payment_status?: string | null;
    subtotal: number | string;
    discount: number | string;
    /** مقايضة أكياس العميل في فواتير الطحن — مخصومة من الإجمالي، ليست نقداً مدفوعاً. */
    inKindApplied?: number | string | null;
    tax: number | string;
    total: number | string;
    paid: number | string;
    payment_method: string;
    note?: string | null;
    warehouseName?: string | null;
    vesselName?: string | null;
    /**
     * أجزاء الدفع المجزأ مع وعاء كل جزء. عند وجودها تُعرض بدل `vesselName`،
     * لأن الفاتورة المجزأة لا تملك وعاءً واحدًا.
     */
    vesselLegs?: readonly { methodLabel: string; vesselName: string; amount: number }[] | null;
    revision_count?: number | null;
    last_edited_at?: string | null;
    last_edit_reason?: string | null;
    returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
  } | null;
  party: VortexInvoiceParty;
  items: VortexInvoiceItem[];
  loadingItems?: boolean;
  hasMultiWarehouse?: boolean;
  returnSummary?: InvoiceReturnQuantitiesSummary | null;
  /** Optional active return ID/number when details sheet is opened from a Returns Register row */
  activeReturnId?: string | null;
  activeReturnNumber?: string | null;
  /** Optional link back to original invoice when opened from Returns Register */
  onNavigateToSourceInvoice?: (invoiceId: string) => void;
  /** Optional custom navigation handler to Returns Register */
  onNavigateToReturns?: (returnId?: string) => void;
  pmLabel?: (method: string, note?: string | null) => string;
  statusLabel?: (status: string) => string;
  statusBadge?: (status: string) => ReactNode;
  onPrint?: () => void;
  onWhatsApp?: () => void;
  onSms?: () => void;
  onPdf?: () => void;
  onQuickCollect?: () => void;
  copyInvoiceNumber?: (invoiceNumber: string, id: string) => void;
  copiedInvoiceId?: string | null;
  onEditInvoice?: () => void;
  onReturnInvoice?: () => void;
  onViewRevisions?: () => void;
  /**
   * تحليل الربح لفاتورة البيع — يُمرَّر للمالك والمدير فقط؛ غيابه يُخفي
   * بطاقة هامش الربح وعمود الربح كليًا.
   */
  profit?: { loading: boolean; analysis: InvoiceProfitAnalysis | null } | null;
  /**
   * تسوية العملة (اختياري): عملة الفاتورة والدفعات بعملاتها والمتبقي بكل عملة.
   * تُعرض فقط عندما تتضمن الفاتورة عملة غير الأساسية.
   */
  currencySettlement?: CurrencySettlement | null;
}

export function VortexInvoiceDetailsSheet({
  open,
  onOpenChange,
  type = "sale",
  documentMode = "invoice",
  invoice,
  party,
  items,
  loadingItems = false,
  returnSummary = null,
  activeReturnId = null,
  activeReturnNumber = null,
  onNavigateToSourceInvoice,
  onNavigateToReturns,
  pmLabel,
  onPrint,
  onWhatsApp,
  onSms,
  onPdf,
  onQuickCollect,
  copyInvoiceNumber,
  copiedInvoiceId,
  onEditInvoice,
  onReturnInvoice,
  onViewRevisions,
  profit = null,
  currencySettlement = null,
}: VortexInvoiceDetailsSheetProps) {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const resolvedLang: "ar" | "en" = isRtl ? "ar" : "en";
  const { currencySymbol } = useCompanyCurrency();

  const closeAfter = (fn?: () => void | Promise<void>) => () => {
    if (!fn) return;
    void fn();
    onOpenChange(false);
  };

  const [localCopied, setLocalCopied] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);

  const totalQuantity = useMemo(() => {
    return items.reduce((acc, item) => acc + (Number(item.quantity) || 0), 0);
  }, [items]);

  if (!invoice) return null;

  const isSale = type === "sale";
  const profitLines = isSale ? (profit?.analysis?.lines ?? null) : null;
  const isStandaloneReturn = documentMode === "return";
  const subtotal = Number(invoice.subtotal) || 0;
  const discount = Number(invoice.discount) || 0;
  const tax = Number(invoice.tax) || 0;
  const inKindApplied = Number(invoice.inKindApplied) || 0;

  const linkedReturns = normalizeLinkedReturns(invoice.returns);
  const breakdown = resolveInvoiceStatusBreakdown({
    status: invoice.status,
    payment_status: invoice.payment_status,
    total: invoice.total,
    paid: invoice.paid,
    returns: linkedReturns,
    returnsTotal: returnSummary ? returnSummary.returnsTotal : undefined,
    returnsCount: returnSummary ? returnSummary.returnsCount : undefined,
    exactQuantities: returnSummary,
  });

  const { financials } = breakdown;
  const returnsRegisterRoute = isSale ? "/sales-returns" : "/purchase-returns";
  const sourceInvoiceRoute = isSale ? "/sales" : "/purchases";

  const returnSummaryText = !isStandaloneReturn
    ? formatReturnSummaryLine({
        documentStatus: breakdown.documentStatus,
        summary: returnSummary,
        lang: resolvedLang,
        formatNumber: (n) => toSystemDigits(formatSystemNumber(n)),
        formatAmount: (n) =>
          `${withCurrencySymbol(toSystemDigits(formatSystemNumber(n)), currencySymbol)}`.trim(),
      })
    : null;

  const handleCopyInvoiceNumber = () => {
    if (copyInvoiceNumber) {
      copyInvoiceNumber(invoice.invoice_number, invoice.id);
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(invoice.invoice_number);
      setLocalCopied(true);
      setTimeout(() => setLocalCopied(false), 2000);
    }
  };

  const handleCopyPhone = () => {
    if (!party.phone) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(party.phone);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 2000);
    }
  };

  const isCopied = copiedInvoiceId ? copiedInvoiceId === invoice.id : localCopied;

  const getPaymentMethodInfo = () => {
    const raw = (invoice.payment_method || "").trim().toLowerCase();
    const label = pmLabel ? pmLabel(invoice.payment_method, invoice.note) : null;

    if (raw === "split" || raw === "مقسم") {
      return {
        icon: <Split className="size-4 shrink-0 text-indigo-500" />,
        label: label || (isRtl ? "دفع مقسم / متعدد" : "Split payment"),
      };
    }

    if (isPaymentMethodValue(raw)) {
      const definition = CATALOG_BY_LEGACY_VALUE.get(raw);
      const kind = definition?.ledgerKind ?? "OTHER";
      const Icon =
        kind === "CASH"
          ? Banknote
          : kind === "BANK"
            ? Building2
            : kind === "CREDIT"
              ? Clock
              : CreditCard;
      const tone =
        kind === "CASH"
          ? "text-emerald-500"
          : kind === "CREDIT"
            ? "text-amber-500"
            : kind === "BANK"
              ? "text-purple-500"
              : "text-blue-500";
      return {
        icon: <Icon className={`size-4 shrink-0 ${tone}`} />,
        label: label || paymentMethodLabel(raw, resolvedLang),
      };
    }

    return {
      icon: <CreditCard className="size-4 shrink-0 text-muted-foreground" />,
      label: label || invoice.payment_method || "—",
    };
  };

  const pmInfo = getPaymentMethodInfo();
  const defaultRoleLabel = isSale ? (isRtl ? "العميل" : "Customer") : isRtl ? "المورد" : "Supplier";
  const partyRole = party.roleLabel || defaultRoleLabel;
  const partyPhone = party.phone?.trim() || null;

  const showDualStatuses =
    breakdown.documentStatus !== "draft" && breakdown.documentStatus !== "cancelled";

  const canEdit = Boolean(onEditInvoice) && breakdown.canEdit && !isStandaloneReturn;
  const canReturn = Boolean(onReturnInvoice) && breakdown.canReturn && !isStandaloneReturn;
  const canCollect = Boolean(onQuickCollect) && breakdown.canCollect && !isStandaloneReturn;

  const targetReturnId = activeReturnId || linkedReturns[0]?.id;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden"
        dir={isRtl ? "rtl" : "ltr"}
      >
        <div className="absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl pointer-events-none" />

        {/* ─── Header ─── */}
        <div className="shrink-0 p-5 sm:p-6 border-b border-border/60 bg-muted/20">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={cn(
                  "grid size-12 shrink-0 place-items-center rounded-2xl border shadow-xs",
                  isStandaloneReturn
                    ? "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-400"
                    : isSale
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
                )}
              >
                {isStandaloneReturn ? (
                  <RotateCcw className="size-6 stroke-[2.2]" />
                ) : (
                  <Receipt className="size-6 stroke-[2.2]" />
                )}
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight font-mono">
                    {invoice.invoice_number}
                  </SheetTitle>
                  {activeReturnNumber && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-violet-700 dark:text-violet-300">
                      <RotateCcw className="size-3" />
                      {activeReturnNumber}
                    </span>
                  )}
                  {(invoice.revision_count ?? 1) > 1 && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
                      <History className="size-3" />
                      {isRtl
                        ? `نسخة معدّلة ${formatRevisionVersion(invoice.revision_count)}`
                        : `Edited ${formatRevisionVersion(invoice.revision_count)}`}
                    </span>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleCopyInvoiceNumber}
                    className="h-7 px-2 gap-1 text-[11px] rounded-lg"
                    title={isRtl ? "نسخ الرقم" : "Copy number"}
                  >
                    {isCopied ? (
                      <>
                        <Check className="size-3 text-emerald-500 stroke-[3]" />
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          {isRtl ? "تم النسخ" : "Copied"}
                        </span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3 text-muted-foreground" />
                        <span>{isRtl ? "نسخ" : "Copy"}</span>
                      </>
                    )}
                  </Button>
                </div>

                <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                  <span className="font-semibold text-foreground">
                    {isStandaloneReturn
                      ? isSale
                        ? isRtl
                          ? "إشعار مرتجع مبيعات مباشر"
                          : "Direct Sales Return Notice"
                        : isRtl
                          ? "إشعار مرتجع مشتريات مباشر"
                          : "Direct Purchase Return Notice"
                      : isSale
                        ? isRtl
                          ? "فاتورة مبيعات"
                          : "Sales Invoice"
                        : isRtl
                          ? "فاتورة مشتريات"
                          : "Purchase Invoice"}
                  </span>
                  <span>•</span>
                  <VortexDateBadge date={invoice.created_at} variant="formal" showTime />
                </SheetDescription>
              </div>
            </div>
          </div>
        </div>

        {/* ─── Scrollable Body ─── */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
          {/* Independent Dual Statuses Bar */}
          {!isStandaloneReturn ? (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border/70 bg-card/80 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    {isRtl ? "حالة الفاتورة / المرتجع:" : "Invoice / Return:"}
                  </span>
                  <InvoiceDocumentStatusBadge
                    status={breakdown.documentStatus}
                    lang={resolvedLang}
                    size="md"
                  />
                </div>
                {showDualStatuses && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      {isRtl ? "حالة السداد:" : "Payment:"}
                    </span>
                    <InvoicePaymentStatusBadge
                      status={breakdown.paymentStatus}
                      lang={resolvedLang}
                      size="md"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeReturnId &&
                  (onNavigateToSourceInvoice ? (
                    <button
                      type="button"
                      onClick={closeAfter(() => onNavigateToSourceInvoice(invoice.id))}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary hover:bg-primary/20 transition"
                    >
                      <ExternalLink className="size-3.5" />
                      <span>{isRtl ? "فتح الفاتورة الأصلية" : "Open Original Invoice"}</span>
                    </button>
                  ) : (
                    <Link
                      to={sourceInvoiceRoute}
                      search={{ invoiceId: invoice.id } as any}
                      onClick={() => onOpenChange(false)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary hover:bg-primary/20 transition"
                    >
                      <ExternalLink className="size-3.5" />
                      <span>{isRtl ? "فتح الفاتورة الأصلية" : "Open Original Invoice"}</span>
                    </Link>
                  ))}

                {(invoice.revision_count ?? 1) > 1 && onViewRevisions && (
                  <button
                    type="button"
                    onClick={closeAfter(onViewRevisions)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 transition"
                  >
                    <History className="size-3.5" />
                    <span>
                      {isRtl
                        ? `سجل التعديلات (${toSystemDigits((invoice.revision_count ?? 1) - 1)})`
                        : `Revisions (${(invoice.revision_count ?? 1) - 1})`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-500/30 bg-violet-500/10 px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-violet-700 dark:text-violet-300">
                <RotateCcw className="size-4" />
                <span>
                  {isRtl
                    ? "مرتجع مستقل بدون فاتورة أصلية مرتبطة"
                    : "Direct return without linked original invoice"}
                </span>
              </div>
            </div>
          )}

          {/* Return Summary Banner + Link to Returns Register (Strict Non-Guessing) */}
          {!isStandaloneReturn &&
            (breakdown.documentStatus === "partial_return" ||
              breakdown.documentStatus === "fully_returned") && (
              <div
                className={cn(
                  "rounded-2xl border p-3.5 space-y-2.5",
                  breakdown.documentStatus === "fully_returned"
                    ? "border-violet-500/35 bg-violet-500/10"
                    : "border-orange-500/35 bg-orange-500/10",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <RotateCcw
                      className={cn(
                        "size-4 shrink-0 mt-0.5",
                        breakdown.documentStatus === "fully_returned"
                          ? "text-violet-600 dark:text-violet-300"
                          : "text-orange-600 dark:text-orange-300",
                      )}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-bold text-foreground leading-relaxed">
                        {returnSummaryText}
                      </p>
                      {breakdown.documentStatus === "fully_returned" && (
                        <p className="text-[11px] text-muted-foreground">
                          {isRtl
                            ? "أُرجعت كل كميات الأصناف القابلة للإرجاع؛ وتظل التسوية المالية للفاتورة مستقلة ضمن الملخص أدناه."
                            : "All returnable quantities have been returned; financial settlement remains independently visible below."}
                        </p>
                      )}
                    </div>
                  </div>

                  {!activeReturnId &&
                    (onNavigateToReturns ? (
                      <button
                        type="button"
                        onClick={closeAfter(() => onNavigateToReturns(targetReturnId))}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-primary/35 bg-background/90 px-3 py-1.5 text-xs font-bold text-primary shadow-xs hover:bg-primary hover:text-primary-foreground transition"
                      >
                        <span>
                          {isRtl ? "الانتقال إلى سجل المرتجعات" : "Open Returns Register"}
                        </span>
                        <ExternalLink className="size-3.5" />
                      </button>
                    ) : (
                      <Link
                        to={returnsRegisterRoute}
                        search={
                          {
                            invoiceId: invoice.id,
                            ...(targetReturnId ? { returnId: targetReturnId } : {}),
                          } as any
                        }
                        onClick={() => onOpenChange(false)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-primary/35 bg-background/90 px-3 py-1.5 text-xs font-bold text-primary shadow-xs hover:bg-primary hover:text-primary-foreground transition"
                      >
                        <span>
                          {isRtl ? "الانتقال إلى سجل المرتجعات" : "Open Returns Register"}
                        </span>
                        <ExternalLink className="size-3.5" />
                      </Link>
                    ))}
                </div>

                {linkedReturns.length > 0 && (
                  <div className="space-y-1.5 border-t border-border/50 pt-2">
                    <span className="text-[11px] font-bold text-muted-foreground block">
                      {isRtl
                        ? `سجلات المرتجع المرتبطة (${toSystemDigits(linkedReturns.length)}):`
                        : `Linked Returns (${linkedReturns.length}):`}
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {linkedReturns.map((ret) => {
                        const isActiveRow = activeReturnId === ret.id;
                        const content = (
                          <div
                            className={cn(
                              "flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs transition",
                              isActiveRow
                                ? "border-primary bg-primary/15 text-foreground shadow-xs"
                                : "border-border/70 bg-background/80 hover:border-primary/40 hover:bg-background",
                            )}
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-foreground block truncate">
                                {ret.return_number || ret.id.slice(0, 8)}
                              </span>
                              {ret.created_at && (
                                <span className="text-[10px] text-muted-foreground">
                                  {formatFormalDate(ret.created_at, { isRtl })}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono font-bold text-foreground">
                                {withCurrencySymbol(
                                  toSystemDigits(formatSystemNumber(Number(ret.total) || 0)),
                                  currencySymbol,
                                )}
                              </span>
                              {!isActiveRow && <ExternalLink className="size-3 text-primary" />}
                            </div>
                          </div>
                        );

                        if (onNavigateToReturns) {
                          return (
                            <button
                              key={ret.id}
                              type="button"
                              onClick={closeAfter(() => onNavigateToReturns(ret.id))}
                              className="text-start"
                            >
                              {content}
                            </button>
                          );
                        }

                        return (
                          <Link
                            key={ret.id}
                            to={returnsRegisterRoute}
                            search={{ invoiceId: invoice.id, returnId: ret.id } as any}
                            onClick={() => onOpenChange(false)}
                          >
                            {content}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

          {(invoice.revision_count ?? 1) > 1 && invoice.last_edit_reason && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3.5 py-2.5 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                <span className="flex items-center gap-1.5">
                  <History className="size-3.5" />
                  {isRtl ? "آخر تعديل معتمد على الفاتورة" : "Last Approved Edit"}
                </span>
                {invoice.last_edited_at && (
                  <VortexDateBadge
                    date={invoice.last_edited_at}
                    variant="subtle"
                    size="sm"
                    showTime
                  />
                )}
              </div>
              <p className="text-foreground/90">{invoice.last_edit_reason}</p>
            </div>
          )}

          {/* 1. Unified Accounting Overview Cards */}
          {!isStandaloneReturn && breakdown.hasReturns ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-2xl border border-border/70 bg-card p-3 space-y-0.5">
                  <span className="text-[11px] font-bold text-muted-foreground block">
                    {isRtl ? "إجمالي الفاتورة" : "Invoice Total"}
                  </span>
                  <p className="font-mono text-base sm:text-lg font-black text-foreground">
                    {withCurrencySymbol(
                      toSystemDigits(formatSystemNumber(financials.originalTotal)),
                      currencySymbol,
                    )}
                  </p>
                </div>

                <div className="rounded-2xl border border-orange-500/30 bg-orange-500/5 p-3 space-y-0.5">
                  <span className="text-[11px] font-bold text-orange-700 dark:text-orange-300 block">
                    {isRtl ? "مبلغ المرتجعات" : "Returns Amount"}
                  </span>
                  <p className="font-mono text-base sm:text-lg font-black text-orange-600 dark:text-orange-400">
                    -
                    {withCurrencySymbol(
                      toSystemDigits(formatSystemNumber(financials.returnsTotal)),
                      currencySymbol,
                    )}
                  </p>
                </div>

                <div className="rounded-2xl border border-border/70 bg-card p-3 space-y-0.5">
                  <span className="text-[11px] font-bold text-muted-foreground block">
                    {isRtl ? "الصافي بعد المرتجع" : "Net After Return"}
                  </span>
                  <p className="font-mono text-base sm:text-lg font-black text-foreground">
                    {withCurrencySymbol(
                      toSystemDigits(formatSystemNumber(financials.netAfterReturn)),
                      currencySymbol,
                    )}
                  </p>
                </div>

                <div className="rounded-2xl border border-border/70 bg-card p-3 space-y-0.5">
                  {financials.remainingDue > 0.005 &&
                  breakdown.documentStatus !== "fully_returned" ? (
                    <>
                      <span className="text-[11px] font-bold text-muted-foreground block">
                        {isRtl ? "المبلغ المستحق" : "Remaining Due"}
                      </span>
                      <p className="font-mono text-base sm:text-lg font-black text-amber-500">
                        {withCurrencySymbol(
                          toSystemDigits(formatSystemNumber(financials.remainingDue)),
                          currencySymbol,
                        )}
                      </p>
                    </>
                  ) : (
                    <>
                      <span className="text-[11px] font-bold text-muted-foreground block">
                        {breakdown.documentStatus === "fully_returned"
                          ? isRtl
                            ? "صافي المستحق"
                            : "Remaining Due"
                          : isRtl
                            ? "صافي المسدد"
                            : "Net Settled"}
                      </span>
                      <p
                        className={cn(
                          "font-mono text-base sm:text-lg font-black",
                          breakdown.documentStatus === "fully_returned"
                            ? "text-violet-600 dark:text-violet-400"
                            : "text-emerald-500",
                        )}
                      >
                        {withCurrencySymbol(
                          toSystemDigits(
                            formatSystemNumber(
                              breakdown.documentStatus === "fully_returned"
                                ? financials.remainingDue
                                : financials.netSettled,
                            ),
                          ),
                          currencySymbol,
                        )}
                      </p>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/25 px-3 py-2 text-[11px] text-muted-foreground">
                <span>
                  {isRtl ? "صافي المسدد على الفاتورة:" : "Net Settled:"}{" "}
                  <strong className="font-mono text-foreground">
                    {withCurrencySymbol(
                      toSystemDigits(formatSystemNumber(financials.netSettled)),
                      currencySymbol,
                    )}
                  </strong>
                </span>
                <span>
                  {isRtl
                    ? "إجمالي التسوية المسجلة (دفعات + تخفيض مرتجع):"
                    : "Gross Ledger Settled:"}{" "}
                  <strong className="font-mono text-foreground">
                    {withCurrencySymbol(
                      toSystemDigits(formatSystemNumber(financials.grossSettled)),
                      currencySymbol,
                    )}
                  </strong>
                </span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                <span className="text-[11px] font-bold text-muted-foreground block">
                  {isStandaloneReturn
                    ? isRtl
                      ? "إجمالي المرتجع"
                      : "Return Total"
                    : isRtl
                      ? "إجمالي الفاتورة"
                      : "Total Amount"}
                </span>
                <p className="font-mono text-lg sm:text-xl font-black text-foreground">
                  {withCurrencySymbol(
                    toSystemDigits(formatSystemNumber(financials.originalTotal)),
                    currencySymbol,
                  )}
                </p>
              </div>

              <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                <span className="text-[11px] font-bold text-muted-foreground block">
                  {isStandaloneReturn
                    ? isRtl
                      ? "الضريبة"
                      : "Tax"
                    : isRtl
                      ? "المبلغ المسدد"
                      : "Amount Paid"}
                </span>
                <p className="font-mono text-lg sm:text-xl font-black text-emerald-500">
                  {withCurrencySymbol(
                    toSystemDigits(
                      formatSystemNumber(isStandaloneReturn ? tax : financials.grossSettled),
                    ),
                    currencySymbol,
                  )}
                </p>
              </div>

              <div className="col-span-2 sm:col-span-1 rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                <span className="text-[11px] font-bold text-muted-foreground block">
                  {isStandaloneReturn
                    ? isRtl
                      ? "المجموع الفرعي"
                      : "Subtotal"
                    : isRtl
                      ? "المتبقي المستحق"
                      : "Remaining Due"}
                </span>
                <p
                  className={cn(
                    "font-mono text-lg sm:text-xl font-black",
                    !isStandaloneReturn && financials.remainingDue > 0
                      ? "text-amber-500"
                      : "text-muted-foreground",
                  )}
                >
                  {withCurrencySymbol(
                    toSystemDigits(
                      formatSystemNumber(isStandaloneReturn ? subtotal : financials.remainingDue),
                    ),
                    currencySymbol,
                  )}
                </p>
              </div>
            </div>
          )}

          {/* Subtotal / Discount / Tax breakdown */}
          {!isStandaloneReturn && (
            <div
              className={cn(
                "grid gap-2 p-3 rounded-2xl bg-muted/30 border border-border/60 text-xs text-center",
                inKindApplied > 0 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3",
              )}
            >
              <div>
                <span className="text-[10px] text-muted-foreground block font-medium">
                  {isRtl ? "المجموع الفرعي" : "Subtotal"}
                </span>
                <span className="font-mono font-bold text-foreground">
                  {withCurrencySymbol(toSystemDigits(formatSystemNumber(subtotal)), currencySymbol)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground block font-medium">
                  {isRtl ? "الخصم" : "Discount"}
                </span>
                <span
                  className={cn(
                    "font-mono font-bold",
                    discount > 0 ? "text-emerald-500" : "text-muted-foreground",
                  )}
                >
                  {withCurrencySymbol(
                    discount > 0 ? `-${toSystemDigits(formatSystemNumber(discount))}` : "٠",
                    currencySymbol,
                  )}
                </span>
              </div>
              {inKindApplied > 0 && (
                <div>
                  <span className="text-[10px] text-muted-foreground block font-medium">
                    {isRtl ? "أكياس العميل (مقايضة)" : "Customer bags (barter)"}
                  </span>
                  <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                    -
                    {withCurrencySymbol(
                      toSystemDigits(formatSystemNumber(inKindApplied)),
                      currencySymbol,
                    )}
                  </span>
                </div>
              )}
              <div>
                <span className="text-[10px] text-muted-foreground block font-medium">
                  {isRtl ? "الضريبة" : "Tax"}
                </span>
                <span className="font-mono font-bold text-foreground">
                  {withCurrencySymbol(toSystemDigits(formatSystemNumber(tax)), currencySymbol)}
                </span>
              </div>
            </div>
          )}

          {/* 1.b Profit margin card — owner/manager only */}
          {isSale && !isStandaloneReturn && profit && (
            <InvoiceProfitCard
              isRtl={isRtl}
              currencySymbol={currencySymbol}
              loading={profit.loading}
              analysis={profit.analysis}
              hasReturns={breakdown.hasReturns}
            />
          )}

          {/* 2. Party & Logistics Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  {isSale ? (
                    <User className="size-4 text-primary" />
                  ) : (
                    <Building2 className="size-4 text-primary" />
                  )}
                  {partyRole}
                </span>
                {partyPhone && (
                  <span className="text-[10px] rounded-md bg-primary/10 text-primary px-1.5 py-0.5 font-bold">
                    {isRtl ? "مسجل" : "Registered"}
                  </span>
                )}
              </div>
              <p className="text-sm font-bold text-foreground truncate">{party.name}</p>
              {partyPhone ? (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/40 text-xs">
                  <a
                    href={`tel:${partyPhone}`}
                    className="flex items-center gap-1 font-mono text-muted-foreground hover:text-foreground font-medium dir-ltr"
                  >
                    <Phone className="size-3.5" />
                    <span>{toSystemDigits(partyPhone)}</span>
                  </a>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleCopyPhone}
                      title={isRtl ? "نسخ الهاتف" : "Copy phone"}
                      className="p-1 rounded text-muted-foreground hover:text-foreground"
                    >
                      {copiedPhone ? (
                        <Check className="size-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </button>
                    {onWhatsApp && (
                      <button
                        type="button"
                        onClick={closeAfter(onWhatsApp)}
                        title={isRtl ? "محادثة واتساب" : "WhatsApp"}
                        className="p-1 rounded text-emerald-600 hover:bg-emerald-500/10"
                      >
                        <WhatsAppIcon className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground/60 pt-1.5 border-t border-border/40">
                  {isRtl ? "لا يوجد رقم هاتف مسجل" : "No phone registered"}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  <CreditCard className="size-4 text-primary" />
                  {isStandaloneReturn
                    ? isRtl
                      ? "الاسترداد والمستودع"
                      : "Refund & Branch"
                    : isRtl
                      ? "الدفع والمستودع"
                      : "Payment & Branch"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {pmInfo.icon}
                <span className="text-xs font-bold text-foreground">{pmInfo.label}</span>
              </div>
              {invoice.vesselLegs && invoice.vesselLegs.length > 0 ? (
                <div className="pt-2 border-t border-border/40 space-y-1.5 text-xs">
                  <span className="text-muted-foreground">
                    {isRtl ? "الأوعية المالية:" : "Settlement vessels:"}
                  </span>
                  <ul className="space-y-1">
                    {invoice.vesselLegs.map((leg, i) => (
                      <li
                        key={`${leg.vesselName}-${i}`}
                        className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-foreground">
                            {leg.vesselName}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {leg.methodLabel}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono font-bold text-foreground">
                          {withCurrencySymbol(
                            toSystemDigits(formatSystemNumber(leg.amount)),
                            currencySymbol,
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : invoice.vesselName ? (
                <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{isRtl ? "الوعاء المالي:" : "Settlement Vessel:"}</span>
                  <span className="font-semibold text-foreground truncate max-w-[150px]">
                    {invoice.vesselName}
                  </span>
                </div>
              ) : null}
              <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                <span>{isRtl ? "المستودع:" : "Warehouse:"}</span>
                <span className="font-semibold text-foreground truncate max-w-[150px]">
                  {invoice.warehouseName || (isRtl ? "المستودع الرئيسي" : "Main Warehouse")}
                </span>
              </div>
            </div>
          </div>

          {currencySettlement?.involvesForeign && (
            <InvoiceCurrencySettlementCard settlement={currencySettlement} isRtl={isRtl} />
          )}

          {invoice.note && (
            <div className="p-3.5 rounded-2xl bg-card border border-border/70 text-xs space-y-1">
              <span className="font-bold text-foreground flex items-center gap-1.5">
                <FileText className="size-3.5 text-primary" />
                {isRtl ? "ملاحظات:" : "Notes:"}
              </span>
              <p className="text-muted-foreground ps-5 whitespace-pre-line leading-relaxed">
                {invoice.note}
              </p>
            </div>
          )}

          {/* 3. Items Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Package className="size-4 text-primary" />
                {isStandaloneReturn
                  ? isRtl
                    ? "أصناف المرتجع"
                    : "Return Items"
                  : isRtl
                    ? "أصناف الفاتورة"
                    : "Invoice Items"}
              </span>
              <span className="text-[11px] font-mono font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-md border border-border/50">
                {toSystemDigits(items.length)} {isRtl ? "أصناف" : "items"} •{" "}
                {toSystemDigits(totalQuantity)} {isRtl ? "وحدة" : "units"}
              </span>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 border-b border-border/60 text-muted-foreground">
                    <tr>
                      <th className="px-3.5 py-2.5 text-start font-semibold w-8">م</th>
                      <th className="px-3.5 py-2.5 text-start font-semibold">
                        {isRtl ? "الصنف" : "Item"}
                      </th>
                      <th className="px-3.5 py-2.5 text-center font-semibold w-16">
                        {isRtl ? "الكمية" : "Qty"}
                      </th>
                      <th className="px-3.5 py-2.5 text-end font-semibold w-24">
                        {isRtl ? "السعر" : "Price"}
                      </th>
                      <th className="px-3.5 py-2.5 text-end font-semibold w-28">
                        {isRtl ? "الإجمالي" : "Total"}
                      </th>
                      {profitLines && (
                        <th className="px-3.5 py-2.5 text-end font-semibold w-28">
                          {isRtl ? "الربح" : "Profit"}
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {loadingItems ? (
                      <tr>
                        <td
                          colSpan={profitLines ? 6 : 5}
                          className="py-8 text-center text-muted-foreground"
                        >
                          <RefreshCw className="mx-auto size-4 animate-spin mb-1.5 text-primary" />
                          <span>{isRtl ? "جاري جلب البنود..." : "Loading items..."}</span>
                        </td>
                      </tr>
                    ) : items.length === 0 ? (
                      <tr>
                        <td
                          colSpan={profitLines ? 6 : 5}
                          className="py-8 text-center text-muted-foreground"
                        >
                          <Package className="mx-auto size-6 mb-1 opacity-40" />
                          <span>{isRtl ? "لا توجد بنود مسجلة" : "No items recorded"}</span>
                        </td>
                      </tr>
                    ) : (
                      items.map((item, idx) => {
                        const displayName = item.name_ar || item.name || "—";
                        const isService = item.line_type === "SERVICE";
                        return (
                          <tr key={item.id || idx} className="hover:bg-muted/20 transition-colors">
                            <td className="px-3.5 py-2.5 font-mono text-muted-foreground">
                              {toSystemDigits(idx + 1)}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <span className="font-bold text-foreground block">{displayName}</span>
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                {item.sku && (
                                  <span className="font-mono text-[10px] text-muted-foreground">
                                    SKU: {item.sku}
                                  </span>
                                )}
                                {isService && (
                                  <span className="text-[10px] font-bold text-amber-500 bg-amber-500/10 px-1 rounded">
                                    {isRtl ? "خدمة" : "Service"}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5 text-center font-mono font-bold text-foreground">
                              {toSystemDigits(item.quantity.toString())}
                              {item.unit && (
                                <span className="ms-1 text-xs font-normal text-muted-foreground">
                                  {item.unit}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono text-muted-foreground">
                              {toSystemDigits(formatSystemNumber(Number(item.unitPrice)))}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono font-bold text-foreground">
                              {toSystemDigits(formatSystemNumber(Number(item.total)))}
                            </td>
                            {profitLines && (
                              <td className="px-3.5 py-2.5 text-end">
                                {(() => {
                                  const row = profitLines[item.id];
                                  if (!row || row.source === "unknown") {
                                    return <span className="text-muted-foreground/60">—</span>;
                                  }
                                  const tone = profitTone(row.marginPct);
                                  return (
                                    <span className="inline-flex flex-col items-end leading-tight">
                                      <span
                                        className={cn(
                                          "font-mono font-bold tabular-nums",
                                          PROFIT_TONE_TEXT[tone],
                                        )}
                                      >
                                        {toSystemDigits(formatSystemNumber(row.profit))}
                                      </span>
                                      <span
                                        className={cn(
                                          "font-mono text-[10px] font-semibold",
                                          PROFIT_TONE_TEXT[tone],
                                        )}
                                      >
                                        {toSystemDigits(formatPct(row.marginPct))}
                                        {row.source === "estimate" && (
                                          <span className="ms-1 text-muted-foreground">
                                            {isRtl ? "تقديري" : "est."}
                                          </span>
                                        )}
                                        {row.source === "milling" && (
                                          <span className="ms-1 text-muted-foreground">
                                            {isRtl ? "بعد التشغيل" : "after costs"}
                                          </span>
                                        )}
                                      </span>
                                    </span>
                                  );
                                })()}
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {/* ─── Adaptive Action Footer ─── */}
        <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="grid grid-cols-3 sm:flex items-center gap-2">
              {onWhatsApp && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!partyPhone}
                  onClick={closeAfter(onWhatsApp)}
                  className="rounded-xl h-9 gap-1.5 text-xs border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                >
                  <WhatsAppIcon className="size-3.5 shrink-0" />
                  <span>{isRtl ? "واتساب" : "WhatsApp"}</span>
                </Button>
              )}

              {onSms && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!partyPhone}
                  onClick={closeAfter(onSms)}
                  className="rounded-xl h-9 gap-1.5 text-xs border-blue-500/30 text-blue-600 hover:bg-blue-500/10"
                >
                  <MessageSquare className="size-3.5 shrink-0" />
                  <span>{isRtl ? "رسالة" : "SMS"}</span>
                </Button>
              )}

              {onPdf && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={closeAfter(onPdf)}
                  className="rounded-xl h-9 gap-1.5 text-xs"
                >
                  <FileDown className="size-3.5 text-primary shrink-0" />
                  <span>PDF</span>
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 justify-end">
              {canEdit && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={closeAfter(onEditInvoice)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold border-amber-500/35 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                >
                  <Pencil className="size-3.5 shrink-0" />
                  <span>{isRtl ? "تعديل الفاتورة" : "Edit Invoice"}</span>
                </Button>
              )}

              {canReturn && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={closeAfter(onReturnInvoice)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                >
                  <RotateCcw className="size-3.5 shrink-0" />
                  <span>{isRtl ? "مرتجع" : "Return"}</span>
                </Button>
              )}

              {onViewRevisions && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={closeAfter(onViewRevisions)}
                  className="rounded-xl h-9 gap-1.5 text-xs"
                >
                  <History className="size-3.5 shrink-0" />
                  <span>{isRtl ? "سجل التعديلات" : "Revisions"}</span>
                </Button>
              )}

              {canCollect && (
                <Button
                  size="sm"
                  onClick={closeAfter(onQuickCollect)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white flex-1 sm:flex-initial"
                >
                  <Wallet className="size-3.5 shrink-0" />
                  <span>{isRtl ? "تحصيل دفعة" : "Collect"}</span>
                </Button>
              )}

              {onPrint && (
                <Button
                  size="sm"
                  onClick={closeAfter(onPrint)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold flex-1 sm:flex-initial"
                >
                  <Printer className="size-3.5 shrink-0" />
                  <span>{isRtl ? "طباعة" : "Print"}</span>
                </Button>
              )}

              <Button
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                className="rounded-xl h-9 text-xs"
              >
                {t("common.close") || (isRtl ? "إغلاق" : "Close")}
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function InvoiceProfitCard({
  isRtl,
  currencySymbol,
  loading,
  analysis,
  hasReturns,
}: {
  isRtl: boolean;
  currencySymbol: string;
  loading: boolean;
  analysis: InvoiceProfitAnalysis | null;
  hasReturns: boolean;
}) {
  const summary = analysis?.summary ?? null;
  const tone = profitTone(summary?.marginPct ?? null);
  const costShare =
    summary && summary.revenue > 0
      ? Math.max(0, Math.min(100, (summary.cost / summary.revenue) * 100))
      : 0;
  const fmt = (value: number) =>
    `${withCurrencySymbol(toSystemDigits(formatSystemNumber(value)), currencySymbol)}`;
  const milling = analysis?.milling ?? null;
  const goodsCost = summary && milling ? Math.max(0, summary.cost - milling.total) : 0;
  const millingParts = milling
    ? [
        { key: "diesel", label: isRtl ? "الديزل" : "Diesel", value: milling.diesel },
        {
          key: "labor",
          label: isRtl ? "أجور العمال المباشرة" : "Direct labor",
          value: milling.labor,
        },
        {
          key: "packaging",
          label: isRtl ? "مواد تعبئة ضمن الخدمة" : "Included packaging",
          value: milling.packaging,
        },
        ...(goodsCost > 0.004
          ? [{ key: "goods", label: isRtl ? "مواد مفوترة" : "Billed goods", value: goodsCost }]
          : []),
      ].filter((part) => part.value > 0.004)
    : [];

  return (
    <section
      className={cn("rounded-2xl border p-3.5 space-y-3", PROFIT_TONE_SURFACE[tone])}
      aria-label={isRtl ? "هامش الربح" : "Profit margin"}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
          <TrendingUp className={cn("size-4", PROFIT_TONE_TEXT[tone])} />
          {analysis?.hasEstimates || analysis?.hasUnknown
            ? isRtl
              ? "هامش الربح المؤكد"
              : "Confirmed profit margin"
            : isRtl
              ? "هامش الربح"
              : "Profit margin"}
        </span>
        <span className="inline-flex items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
          <Lock className="size-3" />
          {isRtl ? "للمالك والمدير" : "Owner & manager"}
        </span>
      </div>

      {loading && !summary ? (
        <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
          <RefreshCw className="size-3.5 animate-spin text-primary" />
          {isRtl ? "جارٍ حساب التكلفة والربح…" : "Calculating cost and profit…"}
        </div>
      ) : !summary ? (
        <p className="py-2 text-xs text-muted-foreground">
          {isRtl ? "تعذّر حساب الربح لهذه الفاتورة." : "Profit could not be calculated."}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <ProfitStat
              label={isRtl ? "صافي المبيعات" : "Net sales"}
              value={fmt(summary.revenue)}
            />
            <ProfitStat
              label={
                milling
                  ? isRtl
                    ? "تكلفة التشغيل"
                    : "Operating cost"
                  : isRtl
                    ? "تكلفة البضاعة"
                    : "Cost of goods"
              }
              value={fmt(summary.cost)}
              muted
            />
            <ProfitStat
              label={isRtl ? "مجمل الربح" : "Gross profit"}
              value={fmt(summary.profit)}
              className={PROFIT_TONE_TEXT[tone]}
            />
            <ProfitStat
              label={isRtl ? "هامش الربح" : "Margin"}
              value={toSystemDigits(formatPct(summary.marginPct))}
              hint={
                summary.markupPct != null
                  ? `${isRtl ? "فوق التكلفة" : "Markup"} ${toSystemDigits(formatPct(summary.markupPct))}`
                  : undefined
              }
              className={PROFIT_TONE_TEXT[tone]}
            />
          </div>

          {milling && millingParts.length > 0 && (
            <div className="rounded-xl border border-border/60 bg-card/80 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-muted-foreground">
                <span>{isRtl ? "تفصيل تكلفة الطحن" : "Milling cost breakdown"}</span>
                <span dir="ltr" className="truncate font-mono">
                  {toSystemDigits(milling.operationNumbers.join("، "))}
                </span>
              </div>
              <ul className="space-y-1">
                {millingParts.map((part) => (
                  <li key={part.key} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">{part.label}</span>
                    <span className="font-mono font-semibold tabular-nums text-foreground">
                      {fmt(part.value)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {analysis?.estimatedSummary && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                <span>
                  {isRtl
                    ? "أرباح تقديرية (مفصولة عن الإجمالي المؤكد)"
                    : "Estimated profit (excluded from confirmed total)"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="block text-[10px] text-muted-foreground">
                    {isRtl ? "مبيعات تقديرية" : "Est. sales"}
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {fmt(analysis.estimatedSummary.revenue)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-muted-foreground">
                    {isRtl ? "تكلفة حالية" : "Est. cost"}
                  </span>
                  <span className="font-mono font-bold tabular-nums text-muted-foreground">
                    {fmt(analysis.estimatedSummary.cost)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-muted-foreground">
                    {isRtl ? "ربح تقديري" : "Est. profit"}
                  </span>
                  <span className="font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300">
                    {fmt(analysis.estimatedSummary.profit)}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
              <span className="h-full bg-muted-foreground/40" style={{ width: `${costShare}%` }} />
              <span
                className={cn(
                  "h-full",
                  tone === "loss"
                    ? "bg-rose-500"
                    : tone === "thin"
                      ? "bg-amber-500"
                      : "bg-emerald-500",
                )}
                style={{ width: `${Math.max(0, 100 - costShare)}%` }}
              />
            </div>
            <ul className="space-y-0.5 text-[10px] leading-relaxed text-muted-foreground">
              <li>
                {milling
                  ? isRtl
                    ? "فاتورة أجور طحن: التكلفة هي تكلفة تشغيل عملية الطحن الفعلية (الديزل المصروف وأجور العمال ومواد التعبئة ضمن الخدمة) مع تكلفة أي مواد مفوترة."
                    : "Milling fee invoice: cost is the operation's actual running cost (diesel, direct labor, included packaging) plus any billed materials."
                  : isRtl
                    ? "التكلفة الفعلية من حركات صرف المخزون لهذه الفاتورة — نفس مصدر قيد تكلفة البضاعة المباعة."
                    : "Actual cost from this invoice's stock issues — the same source as the COGS entry."}
                {milling &&
                  milling.billedQuantity + 0.0005 < milling.milledQuantity &&
                  (isRtl
                    ? ` حُمّلت الفاتورة بحصتها فقط (${toSystemDigits(formatSystemNumber(milling.billedQuantity))} من ${toSystemDigits(formatSystemNumber(milling.milledQuantity))}) ${milling.stage === "intake" ? "والباقي على فاتورة أجور الطحن." : "لأن الباقي مسدّدة أجوره مسبقاً في سند الاستلام."}`
                    : ` Only this invoice's share is charged (${formatSystemNumber(milling.billedQuantity)} of ${formatSystemNumber(milling.milledQuantity)}); ${milling.stage === "intake" ? "the rest is on the milling fee invoice." : "the rest was prepaid at intake."}`)}
                {analysis &&
                  analysis.discount > 0 &&
                  (isRtl
                    ? " صافي المبيعات بعد خصم الفاتورة وقبل الضريبة."
                    : " Net of invoice discount, before tax.")}
              </li>
              {analysis?.hasEstimates && (
                <li className="text-amber-700 dark:text-amber-300">
                  {isRtl
                    ? "بعض البنود بلا حركة مخزون فقُدّرت تكلفتها بسعر التكلفة الحالي وفُصلت عن إجمالي الربح المؤكد."
                    : "Some lines have no stock movement; their estimated profit is separated from the confirmed total."}
                </li>
              )}
              {analysis?.hasUnknown && analysis.unknownRevenue > 0 && (
                <li className="text-muted-foreground">
                  {isRtl
                    ? `توجد بنود بقيمة ${fmt(analysis.unknownRevenue)} بلا تكلفة مسجلة ومستبعدة من الربح المؤكد.`
                    : `Lines totaling ${fmt(analysis.unknownRevenue)} have no recorded cost and are excluded from confirmed profit.`}
                </li>
              )}
              {hasReturns && (
                <li className="text-orange-700 dark:text-orange-300">
                  {isRtl
                    ? "الربح محسوب على الفاتورة الأصلية قبل خصم المرتجعات."
                    : "Profit is for the original invoice, before returns."}
                </li>
              )}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}

function ProfitStat({
  label,
  value,
  hint,
  muted,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  muted?: boolean;
  className?: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border/60 bg-card/80 px-2.5 py-2">
      <span className="block truncate text-[10px] font-bold text-muted-foreground">{label}</span>
      <p
        className={cn(
          "truncate font-mono text-sm font-black tabular-nums sm:text-base",
          muted ? "text-muted-foreground" : "text-foreground",
          className,
        )}
      >
        {value}
      </p>
      {hint && <span className="block truncate text-[9px] text-muted-foreground">{hint}</span>}
    </div>
  );
}
