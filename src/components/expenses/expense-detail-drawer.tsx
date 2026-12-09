/**
 * Expense detail drawer.
 *
 * The single place where a document's whole life is visible: its lines, its
 * payments, its approval trail and — most importantly — exactly which actions
 * the CURRENT user is allowed to take. Those permissions are computed by the
 * database (`expense_detail` returns `can_edit`, `can_approve`, `can_post`…),
 * so a button can never appear for an action the server would refuse.
 *
 * Structure:
 *   header    reference, amount, status, settlement, due-date warning
 *   actions   the workflow bar — only the transitions currently legal
 *   tabs      Lines · Payments · Timeline
 *
 * Modals for the three decisions that need input (payment amount, rejection
 * reason, reversal reason) live here rather than in a generic dialog component,
 * because each has a different shape and forcing them into one form would make
 * all three worse.
 */

import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { useAuth } from "@/lib/auth";
import { money, moneyCell } from "@/lib/format";
import { formatFormalDate, formatFormalDateTime } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FieldInput } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { VortexDateBadge, VortexDrawerDialog } from "@/components/vortex-ui";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { ExpenseStatusBadge, ExpensePaymentBadge } from "./expense-status-badge";
import { useExpenseDetail, useExpenseLookups, useExpenseMutations } from "@/hooks/use-expenses";
import {
  isOverdue,
  paymentProgress,
  parseAmount,
  roundMoney,
  today,
} from "@/lib/expenses/query-keys";
import type { ExpenseApproval, ExpenseDetail } from "@/lib/expenses/types";
import {
  AlertTriangle,
  Ban,
  Check,
  CircleDollarSign,
  Clock,
  Copy,
  FileText,
  Lock,
  Printer,
  Receipt,
  RotateCcw,
  Send,
  Share2,
  Undo2,
  Upload,
  User,
  X,
} from "lucide-react";
import { printInvoice } from "@/lib/invoice-print";
import type { InvoiceDoc } from "@/lib/pdf";
import { useToastSetter } from "@/hooks/use-toast-message";

type TabKey = "lines" | "payments" | "timeline" | "files";

export function ExpenseDetailDrawer({
  entryId,
  open,
  onOpenChange,
  onEdit,
}: {
  entryId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit?: (detail: ExpenseDetail) => void;
}) {
  const { t, lang } = useI18n();
  const { hasRole } = useAuth();
  const { currencySymbol } = useCompanyCurrency();
  const ar = lang === "ar";
  const { data, isLoading, error, refetch } = useExpenseDetail(open ? entryId : null);
  const mutations = useExpenseMutations();
  const lookups = useExpenseLookups();

  const [tab, setTab] = useState<TabKey>("lines");
  const [copiedRef, setCopiedRef] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  /** هوية محاولة الدفع الحالية: تبقى ثابتة عبر إعادة المحاولة وتتغير في نافذة جديدة. */
  const [payAttemptKey, setPayAttemptKey] = useState(() => Date.now().toString(36));
  const [rejectOpen, setRejectOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);

  const entry = data?.entry;
  const approvalRank = hasRole("owner") ? 50 : hasRole("manager") ? 40 : 0;
  const canApprove = Boolean(
    entry?.can_approve && approvalRank >= (entry?.approval_required_rank ?? 40),
  );

  const overdue = useMemo(
    () => (entry ? isOverdue(entry.due_date, Number(entry.remaining_amount), entry.status) : false),
    [entry],
  );

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      // The detail is refetched by the mutation's invalidation, but an immediate
      // refetch makes the drawer update on the same paint.
      void refetch();
    } catch {
      /* the hooks already raised a readable toast */
    }
  }

  const handleCopyRef = () => {
    if (!entry?.reference || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(entry.reference);
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 1800);
  };

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="left"
          className="w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-r border-border/80 shadow-2xl overflow-hidden"
          dir={ar ? "rtl" : "ltr"}
        >
          {/* Glow ambient top background */}
          <div className="absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl pointer-events-none" />

          {/* ─── Luxury Header matching Production & Invoice Sheets ─── */}
          <div className="shrink-0 p-5 sm:p-6 border-b border-border/60 bg-muted/20">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-primary/30 bg-primary/10 text-primary shadow-xs">
                  <Receipt className="size-6 stroke-[2.2]" />
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight font-mono">
                      {entry?.reference ?? (ar ? "تفاصيل المصروف" : "Expense Details")}
                    </SheetTitle>
                    {entry?.reference && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleCopyRef}
                        className="h-7 px-2 gap-1 text-[11px] rounded-lg"
                        title={ar ? "نسخ رقم المصروف" : "Copy expense #"}
                      >
                        {copiedRef ? (
                          <>
                            <Check className="size-3 text-emerald-500 stroke-[3]" />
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

                  <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                    <span className="font-semibold text-foreground">
                      {entry
                        ? t(`expenses.type.${entry.entry_type}`)
                        : ar
                          ? "سند مصروف"
                          : "Expense"}
                    </span>
                    {entry?.expense_date && (
                      <>
                        <span>•</span>
                        <VortexDateBadge date={entry.expense_date} variant="formal" />
                      </>
                    )}
                    {(entry?.supplier_name || entry?.employee_name || entry?.payee_name) && (
                      <>
                        <span>•</span>
                        <span className="flex items-center gap-1 font-medium text-foreground/80">
                          <User className="size-3 text-muted-foreground" />
                          {entry.supplier_name ?? entry.employee_name ?? entry.payee_name}
                        </span>
                      </>
                    )}
                  </SheetDescription>
                </div>
              </div>
            </div>
          </div>

          {/* ─── Scrollable Body ─── */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
            {isLoading || !entry ? (
              error ? (
                <div className="flex flex-col items-center gap-3 py-16 text-center">
                  <AlertTriangle className="size-8 text-destructive" />
                  <p className="text-sm text-muted-foreground">
                    {ar ? "تعذّر تحميل المصروف." : "The expense could not be loaded."}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => void refetch()}>
                    {t("common.retry")}
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <Skeleton className="h-24 w-full rounded-2xl" />
                  <Skeleton className="h-32 w-full rounded-2xl" />
                </div>
              )
            ) : (
              <>
                {/* Status Badge Strip */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <ExpenseStatusBadge
                      status={entry.status}
                      paid={Number(entry.paid_amount)}
                      total={Number(entry.total_amount)}
                      showLock
                    />
                    {entry.source_kind === "LEGACY" ? (
                      <span className="rounded-full border border-border/70 bg-surface-2 px-2.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                        {t("expenses.legacy_badge")}
                      </span>
                    ) : null}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {entry.due_date
                      ? `${ar ? "يستحق:" : "Due:"} ${formatFormalDate(entry.due_date, { isRtl: ar })}`
                      : ""}
                    {entry.posting_date
                      ? ` · ${ar ? "مُرحّل:" : "Posted:"} ${formatFormalDate(entry.posting_date, { isRtl: ar })}`
                      : ""}
                  </div>
                </div>

                {/* Alerts */}
                {overdue ? (
                  <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive flex items-center gap-2">
                    <AlertTriangle className="size-4 shrink-0" />
                    <span>
                      {ar
                        ? `متأخر عن تاريخ الاستحقاق (${formatFormalDate(entry.due_date, { isRtl: ar })})`
                        : `Overdue since ${formatFormalDate(entry.due_date, { isRtl: ar })}`}
                    </span>
                  </div>
                ) : null}

                {entry.rejection_reason ? (
                  <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive">
                    <span className="font-bold">{ar ? "سبب الرفض: " : "Rejection reason: "}</span>
                    {entry.rejection_reason}
                  </div>
                ) : null}

                {entry.cancel_reason ? (
                  <div className="rounded-2xl border border-border/70 bg-muted/40 p-3.5 text-xs text-muted-foreground">
                    <span className="font-bold text-foreground">
                      {ar ? "سبب الإلغاء: " : "Cancellation reason: "}
                    </span>
                    {entry.cancel_reason}
                  </div>
                ) : null}

                {/* 1. Financial Overview Cards (Matching Production / Invoice Drawer) */}
                <div className="grid grid-cols-2 gap-2 sm:gap-2.5 lg:grid-cols-3">
                  <div className="rounded-2xl border border-primary/30 bg-primary/5 p-3 space-y-0.5 min-w-0 col-span-2 lg:col-span-1">
                    <span className="text-[11px] font-bold text-primary block truncate">
                      {ar ? "إجمالي المصروف" : "Total Expense"}
                    </span>
                    <p className="font-mono text-base sm:text-lg leading-tight font-black text-primary tabular-nums truncate">
                      {moneyCell(entry.total_amount)}
                      <span className="text-[10px] sm:text-xs font-normal ms-1 text-muted-foreground">
                        {entry.currency_symbol || currencySymbol}
                      </span>
                    </p>
                  </div>

                  <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-0.5 min-w-0">
                    <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 block truncate">
                      {t("common.paid")}
                    </span>
                    <p className="font-mono text-base sm:text-lg leading-tight font-black text-emerald-600 dark:text-emerald-400 tabular-nums truncate">
                      {moneyCell(entry.paid_amount)}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-border/70 bg-card p-3 space-y-0.5 min-w-0">
                    <span className="text-[11px] font-bold text-muted-foreground block truncate">
                      {t("expenses.remaining")}
                    </span>
                    <p
                      className={cn(
                        "font-mono text-base sm:text-lg leading-tight font-black tabular-nums truncate",
                        Number(entry.remaining_amount) > 0
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-foreground",
                      )}
                    >
                      {moneyCell(entry.remaining_amount)}
                    </p>
                  </div>
                </div>

                {/* Settlement progress */}
                {Number(entry.total_amount) > 0 &&
                (entry.status === "POSTED" ||
                  entry.status === "PARTIALLY_PAID" ||
                  entry.status === "PAID") ? (
                  <div className="rounded-2xl border border-border/60 bg-card/70 p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span className="text-muted-foreground">
                        {ar ? "نسبة السداد" : "Settlement Progress"}
                      </span>
                      <span className="font-mono text-foreground">
                        {Math.round(
                          paymentProgress(Number(entry.paid_amount), Number(entry.total_amount)),
                        )}
                        %
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          "h-full rounded-full transition-[width] duration-300",
                          entry.status === "PAID" ? "bg-emerald-500" : "bg-primary",
                        )}
                        style={{
                          width: `${paymentProgress(Number(entry.paid_amount), Number(entry.total_amount))}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : null}

                {entry.description ? (
                  <div className="rounded-2xl border border-border/60 bg-muted/20 px-4 py-3 text-xs text-foreground/90 leading-relaxed">
                    <span className="text-[10px] font-bold text-muted-foreground block mb-1">
                      {ar ? "البيان / الوصف" : "Description"}
                    </span>
                    {entry.description}
                  </div>
                ) : null}

                {/* Dimensions */}
                {(() => {
                  const dims: { label: string; value: string | null | undefined }[] = [
                    { label: t("expenses.field.warehouse"), value: entry.warehouse_name },
                    { label: t("expenses.field.project"), value: entry.project_name },
                    {
                      label: ar ? "رقم فاتورة المورد" : "Supplier invoice",
                      value: entry.supplier_invoice_number,
                    },
                  ];
                  if (entry.tax_mode !== "NONE") {
                    dims.push({
                      label: ar ? "معالجة الضريبة" : "Tax treatment",
                      value: entry.tax_recoverable
                        ? ar
                          ? "قابلة للاسترداد"
                          : "Recoverable"
                        : ar
                          ? "ضمن تكلفة المصروف"
                          : "Included in expense cost",
                    });
                  }
                  if (entry.approval_required_rank >= 50) {
                    dims.push({
                      label: ar ? "مستوى الاعتماد" : "Approval level",
                      value: ar ? "المالك" : "Owner",
                    });
                  }
                  dims.push({ label: ar ? "أنشأه" : "Created by", value: entry.created_by_name });
                  const visible = dims.filter((d) => d.value && String(d.value).trim() !== "");
                  if (!visible.length) return null;
                  return (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {visible.map((d) => (
                        <Meta key={d.label} label={d.label} value={d.value} />
                      ))}
                    </div>
                  );
                })()}

                {/* Pill Tabs */}
                <div className="flex gap-1 rounded-xl bg-muted/50 p-1 border border-border/50 overflow-x-auto">
                  {(
                    [
                      [
                        "lines",
                        ar
                          ? `البنود (${data?.lines.length ?? 0})`
                          : `Lines (${data?.lines.length ?? 0})`,
                      ],
                      [
                        "payments",
                        ar
                          ? `الدفعات (${data?.payments.length ?? 0})`
                          : `Payments (${data?.payments.length ?? 0})`,
                      ],
                      ["timeline", ar ? "السجل" : "Timeline"],
                      ["files", ar ? "المرفقات" : "Attachments"],
                    ] as [TabKey, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTab(key)}
                      className={cn(
                        "flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold transition-all",
                        tab === key
                          ? "bg-background text-foreground shadow-xs border border-border/60"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {tab === "lines" ? <LinesTab detail={data as ExpenseDetail} /> : null}
                {tab === "payments" ? (
                  <PaymentsTab
                    detail={data as ExpenseDetail}
                    onReverse={(paymentId) =>
                      void run(() =>
                        mutations.reversePayment.mutateAsync({
                          paymentId,
                          entryId: entry.id,
                        }),
                      )
                    }
                    canReverse={entry.can_reverse || entry.can_pay}
                  />
                ) : null}
                {tab === "timeline" ? <TimelineTab detail={data as ExpenseDetail} /> : null}
                {tab === "files" ? (
                  <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border/70 py-10 text-center">
                    <Upload className="size-6 text-muted-foreground" />
                    {entry.can_edit ? (
                      <label className="cursor-pointer rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold hover:bg-muted">
                        {ar ? "رفع مستند" : "Upload document"}
                        <input
                          type="file"
                          className="sr-only"
                          accept="application/pdf,image/jpeg,image/png,image/webp,text/plain"
                          disabled={mutations.uploadAttachment.isPending}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.currentTarget.value = "";
                            if (file) {
                              void run(() =>
                                mutations.uploadAttachment.mutateAsync({ entryId: entry.id, file }),
                              );
                            }
                          }}
                        />
                      </label>
                    ) : null}
                    <p className="text-sm text-muted-foreground">
                      {ar
                        ? "ارفع صورة الفاتورة أو الإيصال لتوثيق المصروف."
                        : "Upload the invoice or receipt to document the expense."}
                    </p>
                    <p className="max-w-sm text-[11px] text-muted-foreground/80">
                      PDF · PNG · JPEG · WEBP · TXT — {ar ? "الحد الأقصى" : "max"} 10 MB
                    </p>
                    {data?.attachments.length ? (
                      <div className="w-full space-y-1.5 px-4 text-start">
                        {data.attachments.map((attachment) => (
                          <div
                            key={attachment.id}
                            className="flex items-center justify-between rounded-xl border border-border/60 bg-card px-3 py-2 text-xs"
                          >
                            <span className="truncate font-medium">{attachment.file_name}</span>
                            <span className="ms-2 text-muted-foreground font-mono">
                              {attachment.file_size
                                ? `${Math.ceil(attachment.file_size / 1024)} KB`
                                : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>

          {/* ─── Luxury Footer Actions ─── */}
          {entry ? (
            <div className="shrink-0 border-t border-border/60 bg-muted/20 p-4 sm:px-6 flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {entry.status === "DRAFT" || entry.status === "REJECTED" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!entry.can_submit || mutations.isBusy}
                    onClick={() =>
                      void run(() =>
                        mutations.submit.mutateAsync({ id: entry.id, version: entry.version }),
                      )
                    }
                  >
                    <Send className="size-3.5" />
                    {t("expenses.submit")}
                  </Button>
                ) : null}

                {entry.status === "SUBMITTED" ? (
                  <>
                    <Button
                      size="sm"
                      disabled={!canApprove || mutations.isBusy}
                      onClick={() =>
                        void run(() =>
                          mutations.decide.mutateAsync({
                            id: entry.id,
                            approve: true,
                            version: entry.version,
                          }),
                        )
                      }
                    >
                      <Check className="size-3.5" />
                      {t("expenses.approve")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canApprove || mutations.isBusy}
                      onClick={() => setRejectOpen(true)}
                    >
                      <X className="size-3.5" />
                      {t("expenses.reject")}
                    </Button>
                  </>
                ) : null}

                {entry.status === "APPROVED" ? (
                  <>
                    <Button
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                      disabled={!entry.can_post || mutations.isBusy}
                      onClick={() => setPayOpen(true)}
                    >
                      <CircleDollarSign className="size-3.5" />
                      {ar ? "سداد المصروف الآن" : "Pay Expense Now"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!entry.can_post || mutations.isBusy}
                      onClick={() =>
                        void run(() =>
                          mutations.post.mutateAsync({
                            id: entry.id,
                            version: entry.version,
                            payNow: false,
                          }),
                        )
                      }
                    >
                      <Clock className="size-3.5" />
                      {ar ? "ترحيل كمستحق (آجل)" : "Post as payable"}
                    </Button>
                  </>
                ) : null}

                {entry.status === "DRAFT" ? (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                    <Lock className="size-3" />
                    {ar ? "مسودة: تنتظر الإرسال والاعتماد" : "Draft: awaiting submit & approval"}
                  </span>
                ) : null}

                {entry.status === "POSTED" || entry.status === "PARTIALLY_PAID" ? (
                  <Button
                    size="sm"
                    disabled={!entry.can_pay || mutations.isBusy}
                    onClick={() => setPayOpen(true)}
                  >
                    <CircleDollarSign className="size-3.5" />
                    {t("expenses.pay")}
                  </Button>
                ) : null}

                {entry.status === "PAID" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!entry.can_post || mutations.isBusy}
                    onClick={() => void run(() => mutations.close.mutateAsync({ id: entry.id }))}
                  >
                    <Check className="size-3.5" />
                    {t("expenses.close")}
                  </Button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const doc: InvoiceDoc = {
                      title: ar ? "سند مصروف" : "Expense Voucher",
                      number: entry.reference,
                      date: entry.expense_date,
                      partyLabel: ar ? "الجهة" : "Payee",
                      partyName:
                        entry.supplier_name ?? entry.employee_name ?? entry.payee_name ?? "—",
                      payment: entry.status,
                      status: entry.status,
                      lines: (data?.lines ?? []).map((line) => ({
                        product:
                          line.description ||
                          (ar ? line.category_name_ar || line.category_name : line.category_name) ||
                          "—",
                        qty: Number(line.quantity),
                        price: Number(line.unit_price),
                        total: Number(line.gross_amount),
                      })),
                      subtotal: Number(entry.total_amount),
                      tax: 0,
                      discount: 0,
                      total: Number(entry.total_amount),
                      paid: Number(entry.paid_amount),
                      notes: entry.description ?? undefined,
                      currency: entry.currency_symbol,
                    };
                    printInvoice(
                      doc,
                      "standard",
                      {
                        invoice: ar ? "سند مصروف" : "Expense Voucher",
                        date: t("common.date"),
                        billTo: ar ? "الجهة" : "Payee",
                        warehouse: t("common.warehouse"),
                        payment: ar ? "طريقة السداد" : "Payment",
                        status: t("common.status"),
                        product: ar ? "البيان" : "Description",
                        qty: t("common.qty"),
                        price: t("common.price"),
                        total: t("common.total"),
                        subtotal: ar ? "الإجمالي الفرعي" : "Subtotal",
                        tax: t("common.tax"),
                        discount: ar ? "الخصم" : "Discount",
                        paid: t("common.paid"),
                        remaining: t("expenses.remaining"),
                        notes: t("common.note"),
                      } as any,
                      ar,
                    );
                  }}
                >
                  <Printer className="size-3.5" />
                  {ar ? "طباعة" : "Print"}
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const rendered = renderMessage(
                      buildUnifiedContext({
                        event: "expense_voucher_share",
                        language: ar ? "ar" : "en",
                        expense: {
                          id: entry.id,
                          reference: entry.reference,
                          date: entry.expense_date,
                          payeeName:
                            entry.supplier_name ?? entry.employee_name ?? entry.payee_name ?? null,
                          categoryName:
                            (ar
                              ? data?.lines?.[0]?.category_name_ar ||
                                data?.lines?.[0]?.category_name
                              : data?.lines?.[0]?.category_name) ?? null,
                          total: entry.total_amount,
                          paid: entry.paid_amount,
                          remaining: entry.remaining_amount,
                          method: data?.payments?.[0]?.payment_method ?? null,
                          description: entry.description ?? null,
                        },
                      }),
                    );
                    if (typeof navigator !== "undefined" && navigator.share) {
                      void navigator
                        .share({ title: entry.reference, text: rendered.text })
                        .catch(() => undefined);
                    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
                      void navigator.clipboard.writeText(rendered.text);
                    }
                  }}
                >
                  <Share2 className="size-3.5" />
                  {ar ? "مشاركة" : "Share"}
                </Button>

                {entry.can_edit && onEdit ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      onEdit(data as ExpenseDetail);
                      onOpenChange(false);
                    }}
                  >
                    {t("common.edit")}
                  </Button>
                ) : null}

                {entry.can_reverse ? (
                  <Button variant="ghost" size="sm" onClick={() => setReverseOpen(true)}>
                    <RotateCcw className="size-3.5" />
                    {t("expenses.reverse")}
                  </Button>
                ) : null}

                {entry.can_cancel ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:bg-destructive/10"
                    onClick={() => setCancelOpen(true)}
                  >
                    <Ban className="size-3.5" />
                    {t("expenses.cancel_expense")}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* ------------------------------------------ decision modals */}
      {entry ? (
        <>
          <PaymentModal
            open={payOpen}
            onOpenChange={(open) => {
              if (open)
                setPayAttemptKey(
                  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
                );
              setPayOpen(open);
            }}
            remaining={Number(entry.remaining_amount)}
            defaultDate={today()}
            busy={mutations.isBusy}
            financialAccounts={lookups.data?.financial_accounts}
            onSubmit={async (values) => {
              /**
               * المفتاح يُولد مرة واحدة لكل فتحة نافذة، لكنه يجب أن يتبع المبلغ أيضاً:
               * فشل شبكة بعد اعتماد الدفعة يُعيدها بنفس المفتاح (لا تكرار)، وتعديل المبلغ
               * في المحاولة نفسها يحصل على مفتاح جديد، وإلا رفض الخادم «نفس المفتاح بمبلغ
               * مختلف» ولم يستطع المستخدم تصحيح مبلغه. بعد نجاح السداد يُغلق النافذة ويُولَّد
               * مفتاح جديد عند فتحها تالياً، فلا يُبتلع دفعة تالية شرعية.
               */
              const payKeyForAmount = `pay:${entry.id}:${payAttemptKey}:${roundMoney(values.amount)}`;
              await run(() => {
                if (entry.status === "APPROVED") {
                  return mutations.post.mutateAsync({
                    id: entry.id,
                    version: entry.version,
                    payNow: true,
                    paymentDate: values.date,
                    paymentMethod: values.settlement?.paymentMethodId || values.method,
                    paymentMethodId: values.settlement?.paymentMethodId || values.method,
                    cashboxId: values.settlement?.cashboxId || null,
                    bankAccountId: values.settlement?.bankAccountId || null,
                    accountId: values.settlement?.chartAccountId || values.accountId,
                    accountLabel: values.label,
                    referenceNo: values.settlement?.reference || null,
                  });
                }
                return mutations.pay.mutateAsync({
                  id: entry.id,
                  amount: values.amount,
                  paymentDate: values.date,
                  paymentMethod: values.settlement?.paymentMethodId || values.method,
                  paymentMethodId: values.settlement?.paymentMethodId || values.method,
                  cashboxId: values.settlement?.cashboxId || null,
                  bankAccountId: values.settlement?.bankAccountId || null,
                  accountId: values.settlement?.chartAccountId || values.accountId,
                  accountLabel: values.label,
                  referenceNo: values.settlement?.reference || null,
                  note: values.note,
                  /**
                   * مفتاح الدفعة يُصدر مرة واحدة لكل نافذة دفع؛ إعادة الإرسال
                   * بعد خطأ شبكة تحمل نفس المفتاح فلا تُسجَّل دفعة مزدوجة.
                   */
                  idempotencyKey: payKeyForAmount,
                });
              });
              setPayOpen(false);
            }}
          />

          <ReasonModal
            open={rejectOpen}
            onOpenChange={setRejectOpen}
            title={t("expenses.reject")}
            busy={mutations.isBusy}
            destructive
            onSubmit={async (reason) => {
              await run(() =>
                mutations.decide.mutateAsync({
                  id: entry.id,
                  approve: false,
                  reason,
                  version: entry.version,
                }),
              );
              setRejectOpen(false);
            }}
          />

          <ReasonModal
            open={cancelOpen}
            onOpenChange={setCancelOpen}
            title={t("expenses.cancel_expense")}
            busy={mutations.isBusy}
            destructive
            onSubmit={async (reason) => {
              await run(() =>
                mutations.cancel.mutateAsync({
                  id: entry.id,
                  reason,
                  version: entry.version,
                }),
              );
              setCancelOpen(false);
            }}
          />

          <ReasonModal
            open={reverseOpen}
            onOpenChange={setReverseOpen}
            title={t("expenses.reverse")}
            busy={mutations.isBusy}
            hint={
              ar
                ? "يُنشئ مستندًا معاكسًا ويترك الأصل كما هو — لا يُحذف شيء."
                : "Creates a compensating document and leaves the original untouched."
            }
            onSubmit={async (reason) => {
              await run(() => mutations.reverse.mutateAsync({ id: entry.id, reason }));
              setReverseOpen(false);
            }}
          />
        </>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Tabs                                                               */
/* ------------------------------------------------------------------ */

function LinesTab({ detail }: { detail: ExpenseDetail }) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";

  if (!detail.lines.length) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">{t("expenses.lines_empty")}</p>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border/70">
      <table className="w-full text-sm">
        <thead className="bg-surface-2/60 text-[11px] uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-start font-medium">{t("expenses.field.description")}</th>
            <th className="px-3 py-2 text-start font-medium">{t("expenses.field.category")}</th>
            <th className="hidden px-3 py-2 text-start font-medium sm:table-cell">
              {t("expenses.field.project")}
            </th>
            <th className="hidden px-3 py-2 text-end font-medium md:table-cell">
              {t("common.tax")}
            </th>
            <th className="px-3 py-2 text-end font-medium">{t("common.total")}</th>
          </tr>
        </thead>
        <tbody>
          {detail.lines.map((line) => (
            <tr key={line.id} className="border-t border-border/60">
              <td className="px-3 py-2">
                <span className="block text-foreground">{line.description || "—"}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {line.quantity} × {moneyCell(line.unit_price)}
                </span>
              </td>
              <td className="px-3 py-2 text-muted-foreground">
                {ar
                  ? line.category_name_ar || line.category_name || "—"
                  : line.category_name || "—"}
              </td>
              <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">
                {line.project_name ?? "—"}
              </td>
              <td className="hidden px-3 py-2 text-end tabular-nums text-muted-foreground md:table-cell">
                {Number(line.tax_amount) > 0 ? moneyCell(line.tax_amount) : "—"}
              </td>
              <td className="px-3 py-2 text-end font-mono tabular-nums text-foreground">
                {moneyCell(line.gross_amount)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-border bg-surface-2/40">
          <tr>
            <td
              colSpan={4}
              className="px-3 py-2 text-end text-[11px] uppercase tracking-wider text-muted-foreground"
            >
              {t("common.total")}
            </td>
            <td className="px-3 py-2 text-end font-mono font-semibold tabular-nums text-foreground">
              {moneyCell(detail.entry.total_amount)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function PaymentsTab({
  detail,
  onReverse,
  canReverse,
}: {
  detail: ExpenseDetail;
  onReverse: (paymentId: string) => void;
  canReverse: boolean;
}) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";

  if (!detail.payments.length) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">{t("expenses.no_payments")}</p>
    );
  }

  return (
    <ul className="space-y-2">
      {detail.payments.map((payment) => {
        // A reversal row and a reversed row both stay visible: the pair is the
        // evidence, and hiding either half would make the balance look wrong.
        const isReversal = Boolean(payment.reversal_of);
        const isReversed = Boolean(payment.reversed_by);
        const netEffect = isReversal || isReversed ? 0 : 1;

        return (
          <li
            key={payment.id}
            className={cn(
              "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface/60 px-3 py-2.5",
              netEffect === 0 && "opacity-60",
            )}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "font-mono font-semibold tabular-nums",
                    isReversal ? "text-destructive line-through" : "text-foreground",
                  )}
                >
                  {moneyCell(payment.amount)}
                </span>
                <span className="rounded-full border border-border/70 bg-surface-2 px-2 py-0.5 text-[10px] text-muted-foreground">
                  {payment.payment_method}
                </span>
                {isReversed ? (
                  <span className="rounded-full bg-tone-danger px-2 py-0.5 text-[10px] text-tone-danger-fg">
                    {ar ? "معكوسة" : "reversed"}
                  </span>
                ) : null}
                {isReversal ? (
                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-muted-foreground">
                    {ar ? "قيد عكسي" : "reversal"}
                  </span>
                ) : null}
              </div>
              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                <span className="font-mono">
                  {formatFormalDate(payment.payment_date, { isRtl: ar })}
                </span>
                {payment.account_label ? ` · ${payment.account_label}` : ""}
                {payment.created_by_name ? ` · ${payment.created_by_name}` : ""}
                {payment.note ? ` · ${payment.note}` : ""}
              </span>
            </div>

            {canReverse && netEffect === 1 ? (
              <Button variant="ghost" size="sm" onClick={() => onReverse(payment.id)}>
                <Undo2 className="size-3.5" />
                {ar ? "عكس" : "Reverse"}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function TimelineTab({ detail }: { detail: ExpenseDetail }) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";

  const ACTION_LABEL: Record<string, { ar: string; en: string }> = {
    created: { ar: "أُنشئ المستند", en: "Document created" },
    updated: { ar: "عُدّلت المسودة", en: "Draft edited" },
    submitted: { ar: "أُرسل للاعتماد", en: "Sent for approval" },
    approved: { ar: "اعتُمد", en: "Approved" },
    rejected: { ar: "رُفض", en: "Rejected" },
    posted: { ar: "رُحّل محاسبيًا", en: "Posted" },
    payment: { ar: "سُجّلت دفعة", en: "Payment recorded" },
    cancelled: { ar: "أُلغي", en: "Cancelled" },
    reversed: { ar: "أُنشئ قيد عكسي", en: "Reversed" },
    closed: { ar: "أُقفل", en: "Closed" },
  };

  /** ترجمة حالة المصروف المخزّنة (DRAFT/POSTED…) لعرض عربي موحّد في السجل الزمني. */
  const STATUS_LABEL: Record<string, { ar: string; en: string }> = {
    DRAFT: { ar: "مسودة", en: "Draft" },
    SUBMITTED: { ar: "بانتظار الاعتماد", en: "Submitted" },
    APPROVED: { ar: "معتمد", en: "Approved" },
    REJECTED: { ar: "مرفوض", en: "Rejected" },
    POSTED: { ar: "مرحّل", en: "Posted" },
    PARTIALLY_PAID: { ar: "مسدد جزئياً", en: "Partially paid" },
    PAID: { ar: "مسدد", en: "Paid" },
    CLOSED: { ar: "مقفل", en: "Closed" },
    CANCELLED: { ar: "ملغى", en: "Cancelled" },
    REVERSED: { ar: "معكوس", en: "Reversed" },
  };

  function statusLabel(status: string | null, ar: boolean): string {
    if (!status) return "—";
    const found = STATUS_LABEL[status];
    return found ? (ar ? found.ar : found.en) : status;
  }

  if (!detail.approvals.length) {
    return <p className="py-8 text-center text-sm text-muted-foreground">{t("common.no_data")}</p>;
  }

  return (
    <ol className="relative space-y-3 ps-5">
      {/* The rule is drawn on the list rather than on each item, so it is a
          single element regardless of how many entries there are. */}
      <span aria-hidden className="absolute inset-y-1 start-1.5 w-px bg-border" />
      {detail.approvals.map((item: ExpenseApproval) => {
        const label = ACTION_LABEL[item.action];
        return (
          <li key={item.id} className="relative">
            <span
              aria-hidden
              className="absolute -start-[13px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary"
            />
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-sm font-medium text-foreground">
                {label ? (ar ? label.ar : label.en) : item.action}
              </span>
              {item.from_status && item.from_status !== item.to_status ? (
                <span className="text-[11px] text-muted-foreground">
                  {statusLabel(item.from_status, ar)} → {statusLabel(item.to_status, ar)}
                </span>
              ) : null}
            </div>
            <span className="block font-mono text-[11px] text-muted-foreground">
              {formatFormalDateTime(item.created_at, { isRtl: ar }).full}
              {item.actor_name ? ` · ${item.actor_name}` : ""}
            </span>
            {item.reason ? (
              <span className="mt-1 block rounded-lg bg-surface-2/70 px-2 py-1 text-[11px] text-muted-foreground">
                {item.reason}
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------------------------------------------ */
/*  Modals                                                             */
/* ------------------------------------------------------------------ */

function PaymentModal({
  open,
  onOpenChange,
  remaining,
  defaultDate,
  busy,
  financialAccounts,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  remaining: number;
  defaultDate: string;
  busy: boolean;
  financialAccounts?: { id: string; code: string; name_ar: string }[];
  onSubmit: (values: {
    amount: number;
    date: string;
    method: string;
    settlement?: PaymentSettlementSelection;
    accountId?: string | null;
    label: string;
    note: string;
  }) => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const [amount, setAmount] = useState(String(remaining));
  const [date, setDate] = useState(defaultDate);
  const [method, setMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [accountId, setAccountId] = useState("");
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [error, setErrorState] = useState<string | null>(null);
  const toastError = useToastSetter("error");
  const setError = (message: string | null) => {
    setErrorState(message);
    toastError(message);
  };

  // Re-seed the amount on open, and default it to the full remainder because
  // settling in full is what happens most of the time. An effect, not a memo:
  // a memo body must not call setState.
  useEffect(() => {
    if (open) {
      setAmount(String(remaining));
      setDate(defaultDate);
      setAccountId("");
      setLabel("");
      setError(null);
    }
  }, [open, remaining, defaultDate]);

  async function submit() {
    const parsed = parseAmount(amount);
    if (!parsed.ok || parsed.value <= 0) {
      setError(ar ? "أدخل مبلغًا صحيحًا" : "Enter a valid amount");
      return;
    }
    if (parsed.value > remaining + 0.005) {
      setError(
        ar
          ? `المبلغ يتجاوز المتبقي (${moneyCell(remaining)})`
          : `Amount exceeds the remaining ${moneyCell(remaining)}`,
      );
      return;
    }
    setError(null);
    await onSubmit({
      amount: parsed.value,
      date,
      method: settlement.paymentMethodId || method || "cash",
      settlement,
      accountId: settlement.chartAccountId || accountId || null,
      label,
      note,
    });
  }

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      icon={<CircleDollarSign className="size-5" />}
      title={t("expenses.pay")}
      subtitle={`${t("expenses.remaining")}: ${money(remaining)}`}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            {t("common.save")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("common.amount")}
            </span>
            <FieldInput
              type="decimal"
              value={amount}
              onValueChange={setAmount}
              invalid={Boolean(error)}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("common.date")}
            </span>
            <FieldInput type="date" value={date} onValueChange={setDate} />
          </label>
        </div>

        {/* One tap to settle the whole thing — the overwhelmingly common case. */}
        <button
          type="button"
          onClick={() => setAmount(String(remaining))}
          className="w-full rounded-lg border border-border/70 bg-surface px-3 py-2 text-[11px] text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
        >
          {t("expenses.pay_full")} — {money(remaining)}
        </button>

        <DynamicPaymentSelector
          context="expenses"
          value={method}
          onChange={setMethod}
          settlement={settlement}
          onSettlementChange={(s) => {
            setSettlement(s);
            if (s.chartAccountId) setAccountId(s.chartAccountId);
          }}
          includeCredit={false}
        />

        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium text-muted-foreground">{t("common.note")}</span>
          <FieldInput value={note} onValueChange={setNote} placeholder={t("common.optional")} />
        </label>
      </div>
    </VortexDrawerDialog>
  );
}

function ReasonModal({
  open,
  onOpenChange,
  title,
  hint,
  busy,
  destructive,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  hint?: string;
  busy: boolean;
  destructive?: boolean;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const [reason, setReason] = useState("");
  const setError = useToastSetter("error");

  useEffect(() => {
    if (open) {
      setReason("");
      setError(null);
    }
  }, [open]);

  async function submit() {
    if (!reason.trim()) {
      // Rejecting or cancelling without a reason produces an audit trail that
      // answers "who" but not "why", which is the half that matters later.
      setError(t("expenses.reason_required"));
      return;
    }
    setError(null);
    await onSubmit(reason.trim());
  }

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      icon={destructive ? <Ban className="size-5" /> : <RotateCcw className="size-5" />}
      title={title}
      subtitle={hint}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            onClick={() => void submit()}
            loading={busy}
          >
            {t("common.confirm")}
          </Button>
        </div>
      }
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">
          {t("expenses.reason")}
        </span>
        <textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          autoFocus
          className="w-full rounded-[12px] border border-input bg-surface/70 px-3 py-2 text-sm text-foreground focus:border-primary/60 focus:outline-none focus:ring-4 focus:ring-primary/10"
          placeholder={ar ? "اكتب السبب…" : "Write the reason…"}
        />
      </label>
    </VortexDrawerDialog>
  );
}

function Meta({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="rounded-lg border border-border/60 bg-surface/40 px-2.5 py-2">
      <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
      <span className="mt-0.5 block truncate text-[12px] text-foreground">{value || "—"}</span>
    </div>
  );
}
