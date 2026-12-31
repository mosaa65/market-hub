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

import { AutoFitText } from "@/components/ui/auto-fit-text";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { getCommunicationSettings } from "@/lib/communication/settings";
import { prepareCommunicationSend } from "@/lib/communication/send-policy";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/lib/auth";
import { money, moneyCell } from "@/lib/format";
import { formatFormalDate, formatFormalDateTime, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FieldInput } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { VortexDateBadge, VortexDrawerDialog } from "@/components/vortex-ui";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { paymentMethodLabel, isPaymentMethodValue } from "@/lib/payments/payment-methods";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { ExpenseStatusBadge } from "./expense-status-badge";
import { useExpenseDetail, useExpenseLookups, useExpenseMutations } from "@/hooks/use-expenses";
import { isOverdue, parseAmount, roundMoney, today } from "@/lib/expenses/query-keys";
import type { ExpenseApproval, ExpenseDetail } from "@/lib/expenses/types";
import {
  AlertTriangle,
  Ban,
  Check,
  CircleDollarSign,
  Clock,
  Copy,
  FileText,
  Package,
  Pencil,
  Printer,
  Receipt,
  RotateCcw,
  Send,
  Share2,
  ShieldCheck,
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
  initialAction = null,
  onInitialActionHandled,
}: {
  entryId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit?: (detail: ExpenseDetail) => void;
  initialAction?: "pay" | "reject" | null;
  onInitialActionHandled?: () => void;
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

  useEffect(() => {
    if (!open || !entry || !initialAction) return;
    if (initialAction === "pay") {
      const canPayNow = entry.status === "APPROVED" ? entry.can_post : entry.can_pay;
      if (canPayNow) {
        setPayAttemptKey(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
        setPayOpen(true);
      }
    } else if (initialAction === "reject" && entry.status === "SUBMITTED" && canApprove) {
      setRejectOpen(true);
    }
    onInitialActionHandled?.();
  }, [open, entry, initialAction, canApprove, onInitialActionHandled]);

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
                    {entry?.created_by_name && (
                      <>
                        <span>•</span>
                        <span className="flex items-center gap-1 font-medium text-foreground/85">
                          <User className="size-3 text-muted-foreground" />
                          {ar ? `أنشأه ${entry.created_by_name}` : `By ${entry.created_by_name}`}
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

                {/* 1. Financial Overview Cards (Matching VortexInvoiceDetailsSheet) */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5 min-w-0 col-span-2 sm:col-span-1">
                    <span className="text-[11px] font-bold text-muted-foreground block truncate">
                      {ar ? "إجمالي المصروف" : "Total Expense"}
                    </span>
                    <div className="flex min-w-0 items-baseline gap-1">
                      <AutoFitText
                        className={
                          "min-w-0 font-mono text-lg sm:text-xl font-black text-foreground tabular-nums"
                        }
                      >
                        {moneyCell(entry.total_amount)}
                      </AutoFitText>
                      <span className="text-[10px] sm:text-xs shrink-0 font-normal text-muted-foreground">
                        {entry.currency_symbol || currencySymbol}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5 min-w-0">
                    <span className="text-[11px] font-bold text-muted-foreground block truncate">
                      {ar ? "المدفوع نقداً" : "Amount Paid"}
                    </span>
                    <div className="flex min-w-0 items-baseline gap-1">
                      <AutoFitText
                        className={
                          "min-w-0 font-mono text-lg sm:text-xl font-black text-emerald-500 tabular-nums"
                        }
                      >
                        {moneyCell(entry.paid_amount)}
                      </AutoFitText>
                      <span className="text-[10px] sm:text-xs shrink-0 font-normal text-muted-foreground">
                        {entry.currency_symbol || currencySymbol}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5 min-w-0">
                    <span className="text-[11px] font-bold text-muted-foreground block truncate">
                      {ar ? "المتبقي المستحق" : "Remaining Due"}
                    </span>
                    <div className="flex min-w-0 items-baseline gap-1">
                      <AutoFitText
                        className={cn(
                          "min-w-0",
                          "font-mono text-lg sm:text-xl font-black tabular-nums",
                          Number(entry.remaining_amount) > 0
                            ? "text-amber-500"
                            : "text-muted-foreground",
                        )}
                      >
                        {moneyCell(entry.remaining_amount)}
                      </AutoFitText>
                      <span className="text-[10px] sm:text-xs shrink-0 font-normal text-muted-foreground">
                        {entry.currency_symbol || currencySymbol}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 2. Description & Audit Cards (Matching VortexInvoiceDetailsSheet) */}
                {(() => {
                  const uniqueCategories = Array.from(
                    new Set(
                      (data?.lines ?? [])
                        .map((l) => (ar ? l.category_name_ar || l.category_name : l.category_name))
                        .filter((c): c is string => Boolean(c && c.trim())),
                    ),
                  );
                  const displayDescription =
                    entry.description?.trim() || uniqueCategories.join(" · ") || "—";
                  const latestPayment = (data?.payments ?? []).find(
                    (p) => !p.reversal_of && !p.reversed_by,
                  );
                  const methodDisplay = latestPayment
                    ? isPaymentMethodValue(latestPayment.payment_method)
                      ? paymentMethodLabel(latestPayment.payment_method, ar ? "ar" : "en")
                      : latestPayment.payment_method
                    : null;

                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* Card 1: البيان والتصنيف */}
                      <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2.5">
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                            <FileText className="size-4 text-primary" />
                            {ar ? "البيان والتفاصيل" : "Description & Details"}
                          </span>
                          {uniqueCategories[0] && (
                            <span className="text-[10px] rounded-md bg-primary/10 text-primary px-1.5 py-0.5 font-bold truncate max-w-[140px]">
                              {uniqueCategories[0]}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-foreground leading-relaxed">
                          {displayDescription}
                        </p>
                        <div className="space-y-1.5 pt-2 border-t border-border/40 text-xs">
                          {entry.warehouse_name && (
                            <div className="flex items-center justify-between gap-2 text-muted-foreground">
                              <span>{t("expenses.field.warehouse")}:</span>
                              <span className="font-semibold text-foreground truncate max-w-[160px]">
                                {entry.warehouse_name}
                              </span>
                            </div>
                          )}
                          {entry.project_name && (
                            <div className="flex items-center justify-between gap-2 text-muted-foreground">
                              <span>{t("expenses.field.project")}:</span>
                              <span className="font-semibold text-foreground truncate max-w-[160px]">
                                {entry.project_name}
                              </span>
                            </div>
                          )}
                          {entry.cost_center_name && (
                            <div className="flex items-center justify-between gap-2 text-muted-foreground">
                              <span>{ar ? "مركز التكلفة:" : "Cost Center:"}</span>
                              <span className="font-semibold text-foreground truncate max-w-[160px]">
                                {entry.cost_center_name}
                              </span>
                            </div>
                          )}
                          {entry.supplier_invoice_number && (
                            <div className="flex items-center justify-between gap-2 text-muted-foreground">
                              <span>{ar ? "رقم فاتورة المورد:" : "Supplier Inv #:"}</span>
                              <span className="font-mono font-semibold text-foreground truncate">
                                {entry.supplier_invoice_number}
                              </span>
                            </div>
                          )}
                          {entry.tax_mode !== "NONE" && (
                            <div className="flex items-center justify-between gap-2 text-muted-foreground">
                              <span>{ar ? "الضريبة:" : "Tax:"}</span>
                              <span className="font-semibold text-foreground">
                                {entry.tax_recoverable
                                  ? ar
                                    ? "قابلة للاسترداد"
                                    : "Recoverable"
                                  : ar
                                    ? "ضمن التكلفة"
                                    : "Included"}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Card 2: التوثيق والاعتماد */}
                      <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2.5">
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                            <ShieldCheck className="size-4 text-primary" />
                            {ar ? "التوثيق والاعتماد" : "Record & Approval"}
                          </span>
                          {entry.approval_required_rank >= 50 && (
                            <span className="text-[10px] rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 px-1.5 py-0.5 font-bold">
                              {ar ? "اعتماد المالك" : "Owner level"}
                            </span>
                          )}
                        </div>
                        <div className="space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2 text-muted-foreground">
                            <span>{ar ? "أنشأه:" : "Created by:"}</span>
                            <span className="font-bold text-foreground truncate max-w-[160px]">
                              {entry.created_by_name || "—"}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/40 text-muted-foreground">
                            <span>{ar ? "تاريخ المستند:" : "Expense Date:"}</span>
                            <span className="font-mono font-semibold text-foreground">
                              {formatFormalDate(entry.expense_date, { isRtl: ar })}
                            </span>
                          </div>
                          {entry.approved_by_name && (
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/40 text-muted-foreground">
                              <span>{ar ? "اعتمده:" : "Approved by:"}</span>
                              <span className="font-semibold text-foreground truncate max-w-[160px]">
                                {entry.approved_by_name}
                              </span>
                            </div>
                          )}
                          {entry.posted_by_name && (
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/40 text-muted-foreground">
                              <span>{ar ? "رحّله:" : "Posted by:"}</span>
                              <span className="font-semibold text-foreground truncate max-w-[160px]">
                                {entry.posted_by_name}
                              </span>
                            </div>
                          )}
                          {methodDisplay && (
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/40 text-muted-foreground">
                              <span>{ar ? "طريقة السداد:" : "Payment method:"}</span>
                              <span className="font-semibold text-foreground truncate max-w-[160px]">
                                {methodDisplay}
                                {latestPayment?.account_label
                                  ? ` (${latestPayment.account_label})`
                                  : ""}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Notes card (only when distinct note exists) */}
                {entry.note && entry.note.trim() !== (entry.description ?? "").trim() ? (
                  <div className="p-3.5 rounded-2xl bg-card border border-border/70 text-xs space-y-1">
                    <span className="font-bold text-foreground flex items-center gap-1.5">
                      <FileText className="size-3.5 text-primary" />
                      {ar ? "ملاحظات:" : "Notes:"}
                    </span>
                    <p className="text-muted-foreground ps-5 whitespace-pre-line leading-relaxed">
                      {entry.note}
                    </p>
                  </div>
                ) : null}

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

          {/* ─── Footer actions (matching Invoice Details footer style) ─── */}
          {entry ? (
            <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                {/* المجموعة الأولى: الطباعة والمشاركة */}
                <div className="grid grid-cols-3 sm:flex items-center gap-2">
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
                            (ar
                              ? line.category_name_ar || line.category_name
                              : line.category_name) ||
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
                    className="rounded-xl h-9 gap-1.5 text-xs"
                  >
                    <Printer className="size-3.5 shrink-0 text-primary" />
                    <span>{ar ? "طباعة" : "Print"}</span>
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
                              entry.supplier_name ??
                              entry.employee_name ??
                              entry.payee_name ??
                              null,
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
                            currencyCode:
                              (entry as any).currency_code ?? (entry as any).currencyCode ?? null,
                            exchangeRate:
                              Number(
                                (entry as any).exchange_rate ?? (entry as any).exchangeRate ?? 0,
                              ) || null,
                          },
                        }),
                      );
                      /* عبر سياسة الإرسال الموحدة: لا مشاركة/نسخ إن كان الحدث أو القناة معطلاً. */
                      const prepared = prepareCommunicationSend(
                        buildUnifiedContext({
                          event: "expense_voucher_share",
                          language: ar ? "ar" : "en",
                          expense: {
                            id: entry.id,
                            reference: entry.reference,
                            date: entry.expense_date,
                            payeeName:
                              entry.supplier_name ??
                              entry.employee_name ??
                              entry.payee_name ??
                              null,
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
                            currencyCode:
                              (entry as any).currency_code ?? (entry as any).currencyCode ?? null,
                            exchangeRate:
                              Number(
                                (entry as any).exchange_rate ?? (entry as any).exchangeRate ?? 0,
                              ) || null,
                          },
                        }),
                      );
                      if (!prepared.canSendWhatsApp) {
                        toast.warning(
                          ar
                            ? "تم إيقاف سندات المصروفات أو قناة واتساب من إعدادات المراسلات."
                            : "Expense vouchers or WhatsApp channel are disabled in settings.",
                        );
                        return;
                      }
                      if (typeof navigator !== "undefined" && navigator.share) {
                        void navigator
                          .share({ title: entry.reference, text: prepared.rendered.text })
                          .catch(() => undefined);
                      } else if (typeof navigator !== "undefined" && navigator.clipboard) {
                        void navigator.clipboard.writeText(prepared.rendered.text);
                      }
                    }}
                    className="rounded-xl h-9 gap-1.5 text-xs border-blue-500/30 text-blue-600 hover:bg-blue-500/10"
                  >
                    <Share2 className="size-3.5 shrink-0" />
                    <span>{ar ? "مشاركة" : "Share"}</span>
                  </Button>
                </div>

                {/* المجموعة الثانية: إجراءات سير العمل + الإغلاق */}
                <div className="flex flex-wrap items-center gap-2 justify-end">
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
                      className="rounded-xl h-9 gap-1.5 text-xs font-bold border-primary/30 text-primary hover:bg-primary/10"
                    >
                      <Send className="size-3.5 shrink-0" />
                      <span>{t("expenses.submit")}</span>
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
                        className="rounded-xl h-9 gap-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        <Check className="size-3.5 shrink-0" />
                        <span>{t("expenses.approve")}</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!canApprove || mutations.isBusy}
                        onClick={() => setRejectOpen(true)}
                        className="rounded-xl h-9 gap-1.5 text-xs font-bold border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                      >
                        <X className="size-3.5 shrink-0" />
                        <span>{t("expenses.reject")}</span>
                      </Button>
                    </>
                  ) : null}

                  {entry.status === "APPROVED" ? (
                    <>
                      <Button
                        size="sm"
                        disabled={!entry.can_post || mutations.isBusy}
                        onClick={() => setPayOpen(true)}
                        className="rounded-xl h-9 gap-1.5 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white flex-1 sm:flex-initial"
                      >
                        <CircleDollarSign className="size-3.5 shrink-0" />
                        <span>{ar ? "سداد المصروف الآن" : "Pay Expense Now"}</span>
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
                        className="rounded-xl h-9 gap-1.5 text-xs"
                      >
                        <Clock className="size-3.5 shrink-0" />
                        <span>{ar ? "ترحيل كمستحق (آجل)" : "Post as payable"}</span>
                      </Button>
                    </>
                  ) : null}

                  {entry.status === "POSTED" || entry.status === "PARTIALLY_PAID" ? (
                    <Button
                      size="sm"
                      disabled={!entry.can_pay || mutations.isBusy}
                      onClick={() => setPayOpen(true)}
                      className="rounded-xl h-9 gap-1.5 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white flex-1 sm:flex-initial"
                    >
                      <CircleDollarSign className="size-3.5 shrink-0" />
                      <span>{t("expenses.pay")}</span>
                    </Button>
                  ) : null}

                  {entry.status === "PAID" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!entry.can_post || mutations.isBusy}
                      onClick={() => void run(() => mutations.close.mutateAsync({ id: entry.id }))}
                      className="rounded-xl h-9 gap-1.5 text-xs"
                    >
                      <Check className="size-3.5 shrink-0" />
                      <span>{t("expenses.close")}</span>
                    </Button>
                  ) : null}

                  {entry.can_edit && onEdit ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        onEdit(data as ExpenseDetail);
                        onOpenChange(false);
                      }}
                      className="rounded-xl h-9 gap-1.5 text-xs font-bold border-amber-500/35 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                    >
                      <Pencil className="size-3.5 shrink-0" />
                      <span>{t("common.edit")}</span>
                    </Button>
                  ) : null}

                  {entry.can_reverse ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setReverseOpen(true)}
                      className="rounded-xl h-9 gap-1.5 text-xs"
                    >
                      <RotateCcw className="size-3.5 shrink-0" />
                      <span>{t("expenses.reverse")}</span>
                    </Button>
                  ) : null}

                  {entry.can_cancel ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="rounded-xl h-9 gap-1.5 text-xs text-destructive hover:bg-destructive/10"
                      onClick={() => setCancelOpen(true)}
                    >
                      <Ban className="size-3.5 shrink-0" />
                      <span>{t("expenses.cancel_expense")}</span>
                    </Button>
                  ) : null}

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenChange(false)}
                    className="rounded-xl h-9 text-xs"
                  >
                    {t("common.close") || (ar ? "إغلاق" : "Close")}
                  </Button>
                </div>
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
      <div className="rounded-2xl border border-border/70 bg-card py-10 text-center text-muted-foreground">
        <Package className="mx-auto size-6 mb-1.5 opacity-40" />
        <p className="text-xs">{t("expenses.lines_empty")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
          <Package className="size-4 text-primary" />
          {ar ? "بنود المصروف" : "Expense Lines"}
        </span>
        <span className="text-[11px] font-mono font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-md border border-border/50">
          {toSystemDigits(detail.lines.length)} {ar ? "بند" : "lines"}
        </span>
      </div>

      <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 border-b border-border/60 text-muted-foreground">
              <tr>
                <th className="px-3.5 py-2.5 text-start font-semibold w-8">م</th>
                <th className="px-3.5 py-2.5 text-start font-semibold">
                  {t("expenses.field.description")}
                </th>
                <th className="px-3.5 py-2.5 text-start font-semibold">
                  {t("expenses.field.category")}
                </th>
                <th className="hidden px-3.5 py-2.5 text-end font-semibold md:table-cell">
                  {t("common.tax")}
                </th>
                <th className="px-3.5 py-2.5 text-end font-semibold w-28">{t("common.total")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {detail.lines.map((line, idx) => (
                <tr key={line.id} className="hover:bg-muted/20 transition-colors">
                  <td className="px-3.5 py-2.5 font-mono text-muted-foreground">
                    {toSystemDigits(idx + 1)}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span className="font-bold text-foreground block">
                      {line.description ||
                        (ar ? line.category_name_ar || line.category_name : line.category_name) ||
                        "—"}
                    </span>
                    {Number(line.quantity) !== 1 && (
                      <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">
                        {toSystemDigits(line.quantity)} × {moneyCell(line.unit_price)}
                      </span>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span className="inline-flex rounded-md border border-border/60 bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-foreground/85">
                      {ar
                        ? line.category_name_ar || line.category_name || "—"
                        : line.category_name || "—"}
                    </span>
                  </td>
                  <td className="hidden px-3.5 py-2.5 text-end font-mono tabular-nums text-muted-foreground md:table-cell">
                    {Number(line.tax_amount) > 0 ? moneyCell(line.tax_amount) : "—"}
                  </td>
                  <td className="px-3.5 py-2.5 text-end font-mono font-bold tabular-nums text-foreground">
                    {moneyCell(line.gross_amount)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border/70 bg-muted/30">
              <tr>
                <td
                  colSpan={3}
                  className="px-3.5 py-2.5 text-end text-[11px] font-bold text-muted-foreground md:hidden"
                >
                  {t("common.total")}
                </td>
                <td
                  colSpan={4}
                  className="hidden px-3.5 py-2.5 text-end text-[11px] font-bold text-muted-foreground md:table-cell"
                >
                  {t("common.total")}
                </td>
                <td className="px-3.5 py-2.5 text-end font-mono text-sm font-black tabular-nums text-foreground">
                  {moneyCell(detail.entry.total_amount)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
          <PosDatePicker
            value={date}
            onChange={setDate}
            lang={lang}
            label={t("common.date")}
            compactMobile={false}
            className="w-full"
          />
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
