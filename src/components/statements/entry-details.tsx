/**
 * StatementEntryDetails — نافذة تفاصيل السند والحركة في الكشوفات
 *
 * مصممة بنفس لغة التصميم المعتمدة في نوافذ تفاصيل المبيعات والمشتريات والسندات
 * (VortexInvoiceDetailsSheet / VoucherDetailsSheet):
 *   - ترويسة واضحة بأيقونة دلالية ورقم المرجع ونسخه وحالة المستند المترجمة.
 *   - بطاقة مالية بارزة (الوارد بالأخضر / الصادر بالأحمر / الرصيد السالب بتحذير عنبري).
 *   - بطاقة تفاصيل كاملة للمستند والوعاء المالي وطريقة الدفع المترجمة والعملة.
 *   - جدول الأصناف للفواتير والمرتجعات (مبيعات ومشتريات).
 *   - شريط أزرار سفلي للانتقال المباشر إلى شاشة سجلات المستند أو الفاتورة المرتبطة.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Building2,
  CalendarClock,
  Check,
  Clock,
  Coins,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Hash,
  Info,
  Landmark,
  Loader2,
  Package,
  Receipt,
  RotateCcw,
  Split,
  StickyNote,
  User,
  UserCheck,
  Wallet,
  Warehouse,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { VortexDateBadge } from "@/components/vortex-ui/display/vortex-date-badge";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { resolveCurrencySymbol, withCurrencySymbol } from "@/lib/format";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { rawRest } from "@/lib/statements/untyped";
import {
  directionLabel,
  fmtAmount,
  paymentMethodLabel,
  settlementLabel,
} from "@/lib/statements/format";
import {
  documentStatusMeta,
  documentTypeLabel,
  normalizePaymentMethodKey,
  resolveEntryDocumentLink,
  resolveLinkedInvoiceLink,
  type DocumentNavLink,
  type DocumentStatusTone,
} from "@/lib/statements/entry-presentation";
import { kindLabel } from "@/lib/statements/engine";
import type { StatementEntityType, StatementTransaction } from "@/lib/statements/types";

interface DetailItem {
  id: string;
  name: string;
  sku: string | null;
  quantity: number;
  unitPrice: number;
  total: number;
}

const ITEMS_SOURCE_CONFIG: Record<
  string,
  { table: string; fk: string; unitCol: "unit_price" | "unit_cost" }
> = {
  sales_invoice: { table: "sales_invoice_items", fk: "invoice_id", unitCol: "unit_price" },
  sales_invoice_payment: { table: "sales_invoice_items", fk: "invoice_id", unitCol: "unit_price" },
  purchase_invoice: { table: "purchase_invoice_items", fk: "invoice_id", unitCol: "unit_cost" },
  purchase_invoice_payment: {
    table: "purchase_invoice_items",
    fk: "invoice_id",
    unitCol: "unit_cost",
  },
  sales_return: { table: "sales_return_items", fk: "return_id", unitCol: "unit_price" },
  purchase_return: { table: "purchase_return_items", fk: "return_id", unitCol: "unit_cost" },
};

/** استخراج بنود الفاتورة/المرتجع إن كانت مرفقة في بيانات الحركة */
function itemsFromMeta(entry: StatementTransaction): DetailItem[] {
  const raw = entry.meta?.items;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, i) => {
      const row = item as Record<string, unknown>;
      const arName = (row.nameAr as string) || null;
      const enName = (row.name as string) || null;
      return {
        id: String(row.id ?? `${entry.id}-${i}`),
        name: arName || enName || "",
        sku: (row.sku as string) || null,
        quantity: Number(row.quantity ?? 0),
        unitPrice: Number(row.unitPrice ?? row.unitCost ?? 0),
        total: Number(row.total ?? 0),
      };
    })
    .filter((item) => item.quantity > 0);
}

/** جلب بنود الفاتورة أو المرتجع من قاعدة البيانات عند الحاجة */
async function fetchDocumentItems(
  referenceType: string,
  documentId: string,
): Promise<DetailItem[]> {
  const cfg = ITEMS_SOURCE_CONFIG[referenceType];
  if (!cfg) return [];
  const columns = `id,quantity,${cfg.unitCol},total,products(name,name_ar,sku)`;
  const rows = await rawRest<Record<string, unknown>>(cfg.table, {
    columns,
    query: `select=${columns}&${cfg.fk}=eq.${documentId}`,
  });
  return rows.map((row, i) => {
    const product = (row.products ?? {}) as Record<string, unknown>;
    return {
      id: String(row.id ?? i),
      name: (product.name_ar as string) || (product.name as string) || "",
      sku: (product.sku as string) || null,
      quantity: Number(row.quantity ?? 0),
      unitPrice: Number(row[cfg.unitCol] ?? 0),
      total: Number(row.total ?? 0),
    };
  });
}

const STATUS_TONE_CLASS: Record<DocumentStatusTone, string> = {
  success:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  danger: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  info: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  neutral: "border-border bg-muted text-muted-foreground",
};

function DetailRow({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/50 pb-2.5 text-xs last:border-0 last:pb-0">
      <span className="flex shrink-0 items-center gap-1.5 font-semibold text-muted-foreground">
        {icon}
        <span>{label}</span>
      </span>
      <span className="min-w-0 text-end font-bold text-foreground break-words">{value}</span>
    </div>
  );
}

function getPaymentMethodIcon(raw: string | null | undefined): ReactNode {
  const key = normalizePaymentMethodKey(raw);
  if (key === "split") return <Split className="size-3.5 text-indigo-500" />;
  if (key === "cash") return <Banknote className="size-3.5 text-emerald-500" />;
  if (key === "bank_transfer") return <Building2 className="size-3.5 text-purple-500" />;
  if (key === "mobile_money") return <Wallet className="size-3.5 text-sky-500" />;
  if (key === "credit") return <Clock className="size-3.5 text-amber-500" />;
  return <CreditCard className="size-3.5 text-primary" />;
}

function getHeaderVisual(
  entry: StatementTransaction,
  entityType: StatementEntityType,
): { icon: ReactNode; boxClass: string } {
  const refType = String(entry.referenceType ?? "").toLowerCase();
  if (refType === "sales_return" || refType === "purchase_return") {
    return {
      icon: <RotateCcw className="size-6 stroke-[2.2]" />,
      boxClass:
        "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-400",
    };
  }
  if (refType === "treasury_transfer") {
    return {
      icon: <ArrowLeftRight className="size-6 stroke-[2.2]" />,
      boxClass: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
    };
  }
  if (refType === "sales_invoice" || refType === "purchase_invoice") {
    return {
      icon: <Receipt className="size-6 stroke-[2.2]" />,
      boxClass:
        refType === "sales_invoice"
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          : "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
    };
  }
  if (entityType === "cash") {
    if (entry.debit > 0) {
      return {
        icon: <ArrowDownLeft className="size-6 stroke-[2.2]" />,
        boxClass:
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      };
    }
    if (entry.credit > 0) {
      return {
        icon: <ArrowUpRight className="size-6 stroke-[2.2]" />,
        boxClass: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
      };
    }
  }
  return {
    icon: <FileText className="size-6 stroke-[2.2]" />,
    boxClass: "border-primary/30 bg-primary/10 text-primary",
  };
}

export interface StatementEntryDetailsProps {
  entry: StatementTransaction | null;
  entityType: StatementEntityType;
  treasuryKind?: "cashbox" | "bank" | "wallet" | "all" | "unassigned";
  onClose: () => void;
}

export function StatementEntryDetails({
  entry,
  entityType,
  treasuryKind,
  onClose,
}: StatementEntryDetailsProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const { currencySymbol, currencyCode: baseCurrencyCode } = useCompanyCurrency();
  const [fallbackItems, setFallbackItems] = useState<DetailItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);

  const refType = String(entry?.referenceType ?? "").toLowerCase();
  const refId = entry?.referenceId ? String(entry.referenceId) : null;
  const supportsItems = Boolean(refType && refId && ITEMS_SOURCE_CONFIG[refType]);

  useEffect(() => {
    setFallbackItems([]);
    setCopiedRef(false);
    const metaItems = entry ? itemsFromMeta(entry) : [];
    if (!entry || !supportsItems || !refId || metaItems.length > 0) return;

    let cancelled = false;
    setLoadingItems(true);
    fetchDocumentItems(refType, refId)
      .then((loaded) => {
        if (!cancelled) setFallbackItems(loaded.filter((item) => item.quantity > 0));
      })
      .catch(() => {
        if (!cancelled) setFallbackItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingItems(false);
      });

    return () => {
      cancelled = true;
    };
  }, [entry, supportsItems, refType, refId]);

  const handleNavigate = (link: DocumentNavLink) => {
    onClose();
    void navigate({
      to: link.to as string,
      ...(link.search ? { search: link.search } : {}),
    } as never);
  };

  const handleCopyRef = () => {
    const text = entry?.reference?.trim();
    if (!text || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text);
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 2000);
  };

  const fmtMoney = (n: number) =>
    withCurrencySymbol(toSystemDigits(formatSystemNumber(n)), currencySymbol).trim();

  if (!entry) {
    return (
      <Sheet open={false} onOpenChange={(open) => !open && onClose()}>
        <SheetContent side="left" className="w-full sm:max-w-xl" />
      </Sheet>
    );
  }

  const isCash = entityType === "cash";
  const isInflow = entry.debit > 0;
  const isOutflow = entry.credit > 0;
  const movementAmount = isInflow ? entry.debit : entry.credit;
  const isNegCashBalance = isCash && entry.runningBalance < -0.004;
  const isInformational = entry.sourceKind === "informational";

  const baseCode = String(baseCurrencyCode || "YER")
    .trim()
    .toUpperCase();
  const entryCurrency = String(entry.currencyCode || "")
    .trim()
    .toUpperCase();
  const isForeign = Boolean(
    entryCurrency &&
      entryCurrency !== baseCode &&
      entry.exchangeRate != null &&
      Number(entry.exchangeRate) > 0 &&
      Number(entry.exchangeRate) !== 1,
  );
  const foreignSymbol = isForeign ? resolveCurrencySymbol(entryCurrency) : currencySymbol;

  const docTitle = documentTypeLabel(entry.referenceType, lang, entry.meta);
  const headerVisual = getHeaderVisual(entry, entityType);
  const rawStatus =
    entry.details?.documentStatus ?? entry.status ?? (entry.meta?.status as string | null) ?? null;
  const statusInfo = documentStatusMeta(rawStatus, lang);
  const rawPaymentMethod =
    (entry.meta?.paymentMethod as string | null | undefined) ??
    entry.details?.paymentMethod ??
    null;
  const translatedPaymentMethod = rawPaymentMethod
    ? paymentMethodLabel(rawPaymentMethod, lang)
    : null;
  const paymentBreakdown = (entry.meta?.paymentBreakdown as string | null | undefined) || null;
  const counterparty =
    entry.details?.counterparty ||
    (entry.meta?.counterparty as string | null | undefined) ||
    null;
  const treasuryName = entry.details?.treasury || null;
  const paymentReference = entry.details?.paymentReference || null;
  const warehouseName = entry.details?.warehouse || null;
  const createdBy = entry.details?.createdBy || null;
  const notes = entry.details?.notes || (entry.meta?.note as string | null | undefined) || null;
  const vesselInferred = Boolean(entry.meta?.vesselInferred);

  const metaItems = itemsFromMeta(entry);
  const items = metaItems.length > 0 ? metaItems : fallbackItems;
  const hasDocumentFinancials =
    entry.details?.documentTotal != null &&
    (entry.details?.subtotal != null ||
      entry.details?.discount != null ||
      entry.details?.tax != null ||
      entry.details?.paidAmount != null ||
      entry.details?.remainingAmount != null);

  const docLink = resolveEntryDocumentLink(entry, lang);
  const linkedInvoiceLink = resolveLinkedInvoiceLink(entry, lang);

  return (
    <Sheet open={Boolean(entry)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="left"
        dir={ar ? "rtl" : "ltr"}
        className="flex h-full w-full flex-col overflow-hidden border-s border-border/80 bg-background/95 p-0 shadow-2xl backdrop-blur-xl sm:max-w-xl md:max-w-2xl"
      >
        <div className="pointer-events-none absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl" />

        {/* ─── الترويسة ─── */}
        <div className="shrink-0 border-b border-border/60 bg-muted/20 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div
                className={cn(
                  "grid size-12 shrink-0 place-items-center rounded-2xl border shadow-xs",
                  headerVisual.boxClass,
                )}
              >
                {headerVisual.icon}
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle className="font-mono text-lg font-black tracking-tight text-foreground sm:text-xl">
                    {entry.reference?.trim() || docTitle}
                  </SheetTitle>
                  {statusInfo && (
                    <span
                      className={cn(
                        "inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold",
                        STATUS_TONE_CLASS[statusInfo.tone],
                      )}
                    >
                      {statusInfo.label}
                    </span>
                  )}
                  {isInformational && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      <Info className="size-3" />
                      {ar ? "معلوماتي" : "Informational"}
                    </span>
                  )}
                  {entry.reference?.trim() && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleCopyRef}
                      className="h-7 gap-1 rounded-lg px-2 text-[11px]"
                      title={ar ? "نسخ رقم المرجع" : "Copy reference"}
                    >
                      {copiedRef ? (
                        <>
                          <Check className="size-3 stroke-[3] text-emerald-500" />
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            {ar ? "تم النسخ" : "Copied"}
                          </span>
                        </>
                      ) : (
                        <>
                          <Copy className="size-3 text-muted-foreground" />
                          <span>{ar ? "نسخ" : "Copy"}</span>
                        </>
                      )}
                    </Button>
                  )}
                </div>

                <SheetDescription className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{docTitle}</span>
                  <span>•</span>
                  <span>{kindLabel(entry.kind, entityType, lang)}</span>
                  <span>•</span>
                  <VortexDateBadge date={entry.occurredAt} variant="formal" showTime />
                </SheetDescription>
              </div>
            </div>
          </div>
        </div>

        {/* ─── المحتوى القابل للتمرير ─── */}
        <div className="custom-scrollbar flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
          {/* البطاقة المالية الرئيسية */}
          <div className="space-y-2 rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-muted/40 p-5 text-center shadow-sm">
            <span className="text-xs font-bold text-muted-foreground">
              {isCash
                ? isInflow
                  ? ar
                    ? "مبلغ وارد (مدين للحساب)"
                    : "Inflow amount (debit)"
                  : ar
                    ? "مبلغ صادر (دائن من الحساب)"
                    : "Outflow amount (credit)"
                : isInflow
                  ? ar
                    ? "مبلغ مدين"
                    : "Debit amount"
                  : ar
                    ? "مبلغ دائن"
                    : "Credit amount"}
            </span>

            <div
              className={cn(
                "font-mono text-3xl font-black tracking-tight sm:text-4xl",
                isCash
                  ? isInflow
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                  : isInflow
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-emerald-600 dark:text-emerald-400",
              )}
            >
              <span dir="ltr" className="[unicode-bidi:isolate]">
                {isCash ? (isInflow ? "+" : "−") : ""}
                {toSystemDigits(formatSystemNumber(movementAmount))}
              </span>{" "}
              <span className="text-sm font-bold text-muted-foreground">{currencySymbol}</span>
            </div>

            {isForeign && entry.originalAmount != null && (
              <p className="text-[11px] font-bold text-muted-foreground">
                <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                  {toSystemDigits(formatSystemNumber(entry.originalAmount))} {foreignSymbol}
                </span>
                {" · "}
                <span>
                  {ar ? "سعر الصرف:" : "Rate:"}{" "}
                  <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                    {entry.exchangeRate}
                  </span>
                </span>
              </p>
            )}

            {/* الرصيد بعد الحركة */}
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2 border-t border-border/50 pt-3 text-xs">
              <span className="font-semibold text-muted-foreground">
                {ar ? "الرصيد بعد الحركة:" : "Balance after:"}
              </span>
              <span
                dir="ltr"
                className={cn(
                  "rounded-lg border px-2.5 py-0.5 font-mono font-black [unicode-bidi:isolate]",
                  isNegCashBalance
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-border/70 bg-background text-foreground",
                )}
              >
                {fmtMoney(entry.runningBalance)}
              </span>
              {isNegCashBalance && (
                <span className="w-full text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  {directionLabel("credit", "cash", lang, treasuryKind)}
                </span>
              )}
            </div>
          </div>

          {isInformational && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              <Info className="mt-0.5 size-4 shrink-0" />
              <span>
                {ar
                  ? "هذا التحويل الداخلي معروض للتوضيح فقط ضمن التقرير المجمّع ولا يدخل في إجمالي الوارد أو الصادر حتى لا تتضخم الأرقام."
                  : "This internal transfer is shown for visibility in the consolidated report and is excluded from totals to avoid double counting."}
              </span>
            </div>
          )}

          {/* بطاقة تفاصيل السند والمستند */}
          <div className="space-y-2.5 rounded-2xl border border-border/70 bg-card p-4">
            <h4 className="mb-1 text-xs font-black text-foreground">
              {ar ? "بيانات المستند والحركة" : "Document & movement details"}
            </h4>

            {counterparty && (
              <DetailRow
                icon={<User className="size-3.5 text-primary" />}
                label={ar ? "الطرف المعني:" : "Counterparty:"}
                value={counterparty}
              />
            )}

            {treasuryName && (
              <DetailRow
                icon={<Landmark className="size-3.5 text-primary" />}
                label={ar ? "الحساب / الوعاء المالي:" : "Treasury account:"}
                value={
                  <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                    <span>{treasuryName}</span>
                    {vesselInferred && (
                      <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        {ar ? "مستنتج من القناة الافتراضية" : "Inferred default"}
                      </span>
                    )}
                  </span>
                }
              />
            )}

            {translatedPaymentMethod && (
              <DetailRow
                icon={getPaymentMethodIcon(rawPaymentMethod)}
                label={ar ? "طريقة الدفع:" : "Payment method:"}
                value={translatedPaymentMethod}
              />
            )}

            {paymentBreakdown && (
              <DetailRow
                icon={<Split className="size-3.5 text-indigo-500" />}
                label={ar ? "تفاصيل الدفع المجزأ:" : "Split breakdown:"}
                value={paymentBreakdown}
              />
            )}

            {paymentReference && paymentReference !== entry.reference && (
              <DetailRow
                icon={<Hash className="size-3.5 text-primary" />}
                label={ar ? "مرجع الدفع / الحوالة:" : "Payment reference:"}
                value={
                  <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                    {paymentReference}
                  </span>
                }
              />
            )}

            {linkedInvoiceLink && (
              <DetailRow
                icon={<Receipt className="size-3.5 text-primary" />}
                label={ar ? "الفاتورة المرتبطة:" : "Linked invoice:"}
                value={
                  <button
                    type="button"
                    onClick={() => handleNavigate(linkedInvoiceLink)}
                    className="inline-flex items-center gap-1 font-mono text-primary underline-offset-2 hover:underline"
                  >
                    <span>{linkedInvoiceLink.invoiceNumber}</span>
                    <ExternalLink className="size-3" />
                  </button>
                }
              />
            )}

            {warehouseName && (
              <DetailRow
                icon={<Warehouse className="size-3.5 text-primary" />}
                label={ar ? "المخزن:" : "Warehouse:"}
                value={warehouseName}
              />
            )}

            {entryCurrency && (
              <DetailRow
                icon={<Coins className="size-3.5 text-primary" />}
                label={ar ? "العملة وسعر الصرف:" : "Currency & rate:"}
                value={
                  <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                    {entryCurrency}
                    {entry.exchangeRate && entry.exchangeRate !== 1
                      ? ` @ ${entry.exchangeRate}`
                      : ""}
                  </span>
                }
              />
            )}

            {entry.details?.dueDate && (
              <DetailRow
                icon={<CalendarClock className="size-3.5 text-primary" />}
                label={ar ? "تاريخ الاستحقاق:" : "Due date:"}
                value={
                  <span>
                    <VortexDateBadge date={entry.details.dueDate} variant="formal" size="sm" />
                    {entry.details.ageDays != null && entry.details.ageDays > 0 && (
                      <span className="ms-2 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                        ({ar ? `متأخر ${entry.details.ageDays} يوم` : `${entry.details.ageDays}d overdue`})
                      </span>
                    )}
                  </span>
                }
              />
            )}

            {createdBy && (
              <DetailRow
                icon={<UserCheck className="size-3.5 text-primary" />}
                label={ar ? "أُنشئ بواسطة:" : "Created by:"}
                value={createdBy}
              />
            )}

            {entry.description && (
              <DetailRow
                icon={<FileText className="size-3.5 text-primary" />}
                label={ar ? "البيان:" : "Description:"}
                value={<span className="font-medium text-foreground">{entry.description}</span>}
              />
            )}

            {notes && notes !== entry.description && (
              <DetailRow
                icon={<StickyNote className="size-3.5 text-primary" />}
                label={ar ? "ملاحظات المستند:" : "Notes:"}
                value={<span className="font-medium text-muted-foreground">{notes}</span>}
              />
            )}
          </div>

          {/* ملخص قيم المستند الأصلي (إن وُجدت) */}
          {hasDocumentFinancials && (
            <div className="space-y-2.5 rounded-2xl border border-border/70 bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-black text-foreground">
                  {ar ? "ملخص مبالغ المستند الأصلي" : "Document financial summary"}
                </h4>
                {entry.details?.settlementStatus && (
                  <span className="rounded-md border border-border bg-muted/60 px-2 py-0.5 text-[10px] font-bold text-foreground">
                    {settlementLabel(entry.details.settlementStatus, lang)}
                  </span>
                )}
              </div>

              {entry.details?.subtotal != null && (
                <DetailRow
                  icon={<Receipt className="size-3.5 text-muted-foreground" />}
                  label={ar ? "الإجمالي قبل الخصم والضريبة:" : "Subtotal:"}
                  value={
                    <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                      {fmtMoney(entry.details.subtotal)}
                    </span>
                  }
                />
              )}
              {entry.details?.discount != null && entry.details.discount > 0 && (
                <DetailRow
                  icon={<Receipt className="size-3.5 text-amber-500" />}
                  label={ar ? "الخصم:" : "Discount:"}
                  value={
                    <span
                      dir="ltr"
                      className="font-mono text-amber-600 dark:text-amber-400 [unicode-bidi:isolate]"
                    >
                      −{fmtMoney(entry.details.discount)}
                    </span>
                  }
                />
              )}
              {entry.details?.tax != null && entry.details.tax > 0 && (
                <DetailRow
                  icon={<Receipt className="size-3.5 text-sky-500" />}
                  label={ar ? "الضريبة:" : "Tax:"}
                  value={
                    <span dir="ltr" className="font-mono [unicode-bidi:isolate]">
                      +{fmtMoney(entry.details.tax)}
                    </span>
                  }
                />
              )}
              {entry.details?.documentTotal != null && (
                <DetailRow
                  icon={<Receipt className="size-3.5 text-primary" />}
                  label={ar ? "إجمالي المستند:" : "Document total:"}
                  value={
                    <span dir="ltr" className="font-mono font-black [unicode-bidi:isolate]">
                      {fmtMoney(entry.details.documentTotal)}
                    </span>
                  }
                />
              )}
              {entry.details?.paidAmount != null && (
                <DetailRow
                  icon={<Banknote className="size-3.5 text-emerald-500" />}
                  label={ar ? "المدفوع من المستند:" : "Paid:"}
                  value={
                    <span
                      dir="ltr"
                      className="font-mono text-emerald-600 dark:text-emerald-400 [unicode-bidi:isolate]"
                    >
                      {fmtMoney(entry.details.paidAmount)}
                    </span>
                  }
                />
              )}
              {entry.details?.remainingAmount != null && entry.details.remainingAmount > 0 && (
                <DetailRow
                  icon={<Clock className="size-3.5 text-rose-500" />}
                  label={ar ? "المتبقي (آجل):" : "Remaining:"}
                  value={
                    <span
                      dir="ltr"
                      className="font-mono text-rose-600 dark:text-rose-400 [unicode-bidi:isolate]"
                    >
                      {fmtMoney(entry.details.remainingAmount)}
                    </span>
                  }
                />
              )}
            </div>
          )}

          {/* بنود الفاتورة أو المرتجع */}
          {(supportsItems || items.length > 0) && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="flex items-center gap-1.5 text-xs font-black text-foreground">
                  <Package className="size-3.5 text-primary" />
                  <span>
                    {refType.includes("return")
                      ? ar
                        ? "أصناف المرتجع"
                        : "Returned items"
                      : ar
                        ? "أصناف الفاتورة"
                        : "Invoice items"}
                  </span>
                </h4>
                {items.length > 0 && (
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                    {items.length} {ar ? "صنف" : "items"}
                  </span>
                )}
              </div>

              {loadingItems ? (
                <div className="grid place-items-center rounded-2xl border border-border/70 bg-card py-8">
                  <Loader2 className="size-5 animate-spin text-muted-foreground" />
                </div>
              ) : items.length > 0 ? (
                <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
                  <table className="w-full text-xs">
                    <thead className="border-b border-border/60 bg-muted/40 text-[10px] font-bold text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-start">{ar ? "الصنف" : "Item"}</th>
                        <th className="px-2 py-2 text-end">{ar ? "الكمية" : "Qty"}</th>
                        <th className="px-2 py-2 text-end">{ar ? "السعر" : "Price"}</th>
                        <th className="px-3 py-2 text-end">{ar ? "الإجمالي" : "Total"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {items.map((item) => (
                        <tr key={item.id}>
                          <td className="px-3 py-2">
                            <div className="font-semibold text-foreground">
                              {item.name || (ar ? "صنف بلا اسم" : "Unnamed item")}
                            </div>
                            {item.sku && (
                              <div className="font-mono text-[10px] text-muted-foreground">
                                {item.sku}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-2 text-end font-mono font-semibold">
                            {toSystemDigits(formatSystemNumber(item.quantity))}
                          </td>
                          <td className="px-2 py-2 text-end font-mono text-muted-foreground">
                            {fmtAmount(item.unitPrice)}
                          </td>
                          <td className="px-3 py-2 text-end font-mono font-bold text-foreground">
                            {fmtMoney(item.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-border/70 bg-muted/20 px-4 py-5 text-center text-xs text-muted-foreground">
                  {ar
                    ? "لم يتم العثور على سطور أصناف مرتبطة بهذا المستند."
                    : "No item lines were found for this document."}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ─── شريط الإجراءات السفلي ─── */}
        <div className="shrink-0 border-t border-border/60 bg-muted/20 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            {docLink && (
              <Button
                type="button"
                onClick={() => handleNavigate(docLink)}
                className="flex-1 gap-2 rounded-xl font-bold"
              >
                <ExternalLink className="size-4" />
                <span>{docLink.label}</span>
              </Button>
            )}
            {linkedInvoiceLink && (
              <Button
                type="button"
                variant="outline"
                onClick={() => handleNavigate(linkedInvoiceLink)}
                className="gap-1.5 rounded-xl font-bold"
              >
                <Receipt className="size-4" />
                <span>{linkedInvoiceLink.invoiceNumber}</span>
              </Button>
            )}
            <Button
              type="button"
              variant={docLink ? "ghost" : "outline"}
              onClick={onClose}
              className={cn("rounded-xl font-bold", !docLink && "flex-1")}
            >
              {ar ? "إغلاق" : "Close"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
