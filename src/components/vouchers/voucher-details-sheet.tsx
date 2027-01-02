"use client";

/**
 * لوحة تفاصيل السند (قبض / صرف) — نفس هيكل وتصميم لوحة تفاصيل الفاتورة
 * (Sheet جانبية: ترويسة · شريط حالة · بطاقات مبالغ · الطرف والدفع · الفواتير
 * المسددة · القيد المحاسبي · سجل ما حدث · شريط إجراءات).
 *
 * الحقول الأساسية تأتي من سطر السجل مباشرة فتظهر فوراً، والباقي (القيد،
 * التخصيصات، سجل التعديلات، أسماء المستخدمين) يُجلب عند فتح اللوحة. أي
 * استعلام يفشل (صلاحيات/جدول غير موجود) يُخفي قسمه فقط ولا يكسر اللوحة.
 */

import { withCurrencySymbol } from "@/lib/format";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BookOpen,
  Building2,
  Check,
  Copy,
  CreditCard,
  FileText,
  History,
  Landmark,
  Pencil,
  Phone,
  Printer,
  Receipt,
  RefreshCw,
  User,
  UserCheck,
  Undo2,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { VortexDateBadge } from "@/components/vortex-ui/display/vortex-date-badge";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { supabase } from "@/integrations/supabase/client";
import {
  formatFormalDate,
  formatRevisionVersion,
  formatSystemNumber,
  toSystemDigits,
} from "@/lib/format-preferences";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  AMOUNT_TONE_CLASS,
  amountSign,
  balanceTone,
  VoucherRevisionBadge,
  type AmountDirection,
} from "./voucher-display";

export type VoucherDetailsKind = "receipt" | "payment";

export interface VoucherDetailsAllocation {
  invoiceId?: string | null;
  invoiceNumber: string | null;
  amount: number;
}

export interface VoucherDetailsData {
  id: string;
  number: string;
  amount: number;
  /** تاريخ السند (payment_date). */
  date: string;
  /** وقت إنشاء السجل فعلياً. */
  createdAt?: string | null;
  /** لسندات القبض: تحصيل عادي / دفعة مقدمة / رد مبلغ. */
  transactionType?: "receipt" | "advance" | "refund" | null;
  partyName: string;
  partyPhone?: string | null;
  /** الرصيد الحالي للطرف (موجب = عليه للعميل / لنا عليه للمورد). */
  partyBalance?: number | null;
  methodLabel: string;
  vesselName?: string | null;
  vesselKind?: "cashbox" | "bank" | null;
  reference?: string | null;
  notes?: string | null;
  accountCode?: string | null;
  currencyCode?: string | null;
  originalAmount?: number | null;
  exchangeRate?: number | null;
  /** فاتورة مرتبطة مباشرة بالسند (قبل التخصيصات المتعددة). */
  linkedInvoiceNumber?: string | null;
  /** تخصيصات محمّلة مسبقاً من الصفحة (إن وُجدت). */
  allocations?: VoucherDetailsAllocation[] | null;
  revisionCount?: number | null;
  lastEditedAt?: string | null;
  lastEditReason?: string | null;
  /* ── حقول الدفتر الشخصي (variant="personal") ── */
  /** رمز عملة السند نفسه (الدفتر الشخصي يحفظ كل عملة كما هي بلا مصارفة). */
  currencySymbol?: string | null;
  /** حالة السند عندما لا تُستنتج من القيود (الدفتر الشخصي). */
  status?: "posted" | "reversed" | null;
  reversalReason?: string | null;
  /** وصف نوع السند عند اختلافه عن الافتراضي (رصيد افتتاحي شخصي). */
  typeLabel?: string | null;
}

export interface VoucherDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: VoucherDetailsKind;
  voucher: VoucherDetailsData | null;
  onPrint?: () => void;
  onWhatsApp?: () => void;
  onEdit?: () => void;
  /**
   * `personal`: سند من دفتر المالك الشخصي — نفس التصميم، بلا قيود محاسبية ولا
   * فواتير ولا صناديق للمنشأة، والمبلغ والرصيد بعملة السند.
   */
  variant?: "party" | "personal";
  /** عكس السند (الدفتر الشخصي). */
  onReverse?: () => void;
}

interface JournalLine {
  debit: number | string | null;
  credit: number | string | null;
  memo: string | null;
  accounts?: { code: string | null; name_ar: string | null; name?: string | null } | null;
}

interface JournalEntry {
  id: string;
  entry_number: string | null;
  entry_date: string | null;
  status: string | null;
  memo: string | null;
  created_at: string | null;
  reverses_id: string | null;
  journal_lines?: JournalLine[] | null;
}

interface VoucherRevision {
  id: string;
  revision_number: number;
  edit_kind: string | null;
  edit_reason: string | null;
  edited_by: string | null;
  edited_at: string;
  before_snapshot: Record<string, unknown> | null;
  after_snapshot: Record<string, unknown> | null;
}

interface VoucherExtras {
  createdBy: string | null;
  createdAt: string | null;
  journalEntries: JournalEntry[];
  revisions: VoucherRevision[];
  allocations: VoucherDetailsAllocation[] | null;
  userNames: Record<string, string>;
}

const db = supabase as any;

async function safe<T>(run: () => Promise<{ data: T | null; error: unknown }>): Promise<T | null> {
  try {
    const { data, error } = await run();
    if (error) return null;
    return data;
  } catch {
    return null;
  }
}

async function loadVoucherExtras(kind: VoucherDetailsKind, id: string): Promise<VoucherExtras> {
  const table = kind === "receipt" ? "customer_payments" : "supplier_payments";
  const documentType = kind === "receipt" ? "customer_payment" : "supplier_payment";

  const [row, bySource, revisions, allocations] = await Promise.all([
    safe<Record<string, any>>(() => db.from(table).select("*").eq("id", id).maybeSingle()),
    safe<JournalEntry[]>(() =>
      db
        .from("journal_entries")
        .select(
          "id, entry_number, entry_date, status, memo, created_at, reverses_id, journal_lines(debit, credit, memo, accounts(code, name_ar))",
        )
        .eq("source_id", id)
        .order("created_at", { ascending: true }),
    ),
    safe<VoucherRevision[]>(() =>
      db
        .from("voucher_revisions")
        .select(
          "id, revision_number, edit_kind, edit_reason, edited_by, edited_at, before_snapshot, after_snapshot",
        )
        .eq("document_type", documentType)
        .eq("document_id", id)
        .order("revision_number", { ascending: true }),
    ),
    kind === "receipt"
      ? safe<any[]>(() =>
          db
            .from("customer_payment_allocations")
            .select("amount, invoice_id, sales_invoices(invoice_number)")
            .eq("payment_id", id),
        )
      : safe<any[]>(() =>
          db
            .from("supplier_payment_allocations")
            .select("amount, invoice_id, purchase_invoices(invoice_number)")
            .eq("payment_id", id),
        ),
  ]);

  const journalEntries: JournalEntry[] = [...(bySource ?? [])];
  const linkedEntryId: string | null = row?.journal_entry_id ?? null;
  if (linkedEntryId && !journalEntries.some((e) => e.id === linkedEntryId)) {
    const linked = await safe<JournalEntry>(() =>
      db
        .from("journal_entries")
        .select(
          "id, entry_number, entry_date, status, memo, created_at, reverses_id, journal_lines(debit, credit, memo, accounts(code, name_ar))",
        )
        .eq("id", linkedEntryId)
        .maybeSingle(),
    );
    if (linked) journalEntries.push(linked);
  }

  const userIds = new Set<string>();
  if (row?.created_by) userIds.add(row.created_by);
  for (const rev of revisions ?? []) if (rev.edited_by) userIds.add(rev.edited_by);
  const userNames: Record<string, string> = {};
  if (userIds.size > 0) {
    const profiles = await safe<Array<{ id: string; full_name: string | null }>>(() =>
      db
        .from("profiles")
        .select("id, full_name")
        .in("id", [...userIds]),
    );
    for (const p of profiles ?? []) if (p.full_name) userNames[p.id] = p.full_name;
  }

  return {
    createdBy: row?.created_by ?? null,
    createdAt: row?.created_at ?? null,
    journalEntries,
    revisions: revisions ?? [],
    allocations: allocations
      ? allocations.map((a) => ({
          invoiceId: a.invoice_id ?? null,
          invoiceNumber:
            (kind === "receipt"
              ? a.sales_invoices?.invoice_number
              : a.purchase_invoices?.invoice_number) ?? null,
          amount: Number(a.amount) || 0,
        }))
      : null,
    userNames,
  };
}

function snapshotAmount(snapshot: Record<string, unknown> | null): number | null {
  if (!snapshot) return null;
  const value = Number(snapshot.amount);
  return Number.isFinite(value) ? value : null;
}

export function VoucherDetailsSheet({
  open,
  onOpenChange,
  kind,
  voucher,
  onPrint,
  onWhatsApp,
  onEdit,
  variant = "party",
  onReverse,
}: VoucherDetailsSheetProps) {
  const personal = variant === "personal";
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const tr = (ar: string, en: string) => (isRtl ? ar : en);
  const { currencySymbol: companySymbol } = useCompanyCurrency();
  const currencySymbol = (personal && voucher?.currencySymbol) || companySymbol;
  const [copied, setCopied] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);

  const extrasQuery = useQuery({
    queryKey: ["voucher-details", kind, voucher?.id, voucher?.revisionCount ?? 1],
    queryFn: () => loadVoucherExtras(kind, voucher!.id),
    enabled: open && Boolean(voucher?.id) && !personal,
    staleTime: 30_000,
  });

  if (!voucher) return null;

  const extras = extrasQuery.data;
  const loadingExtras = extrasQuery.isLoading;
  const isReceipt = kind === "receipt";
  const isRefund = voucher.transactionType === "refund";
  const direction: AmountDirection = isReceipt && !isRefund ? "in" : "out";
  const fmt = (n: number) => toSystemDigits(formatSystemNumber(n));
  const money = (n: number) => `${withCurrencySymbol(fmt(n), currencySymbol)}`.trim();
  const userName = (id: string | null | undefined) =>
    (id && extras?.userNames[id]) || tr("مستخدم النظام", "System user");

  const typeLabel = voucher.typeLabel
    ? voucher.typeLabel
    : personal
      ? isReceipt
        ? tr("سند قبض شخصي", "Personal receipt")
        : tr("سند صرف شخصي", "Personal payment")
      : isReceipt
        ? isRefund
          ? tr("سند رد مبلغ لعميل", "Customer refund voucher")
          : voucher.transactionType === "advance"
            ? tr("سند قبض — دفعة مقدمة", "Receipt — advance payment")
            : tr("سند قبض من عميل", "Customer receipt voucher")
        : tr("سند صرف لمورد", "Supplier payment voucher");

  const partyRole = personal
    ? tr("الشخص", "Person")
    : isReceipt
      ? tr("العميل", "Customer")
      : tr("المورد", "Supplier");
  const partyPhone = voucher.partyPhone?.trim() || null;
  const revision = Number(voucher.revisionCount ?? 1) || 1;
  const edited = revision > 1;

  const allocations: VoucherDetailsAllocation[] =
    (extras?.allocations && extras.allocations.length > 0
      ? extras.allocations
      : voucher.allocations) ?? [];
  const allocatedTotal = allocations.reduce((s, a) => s + (Number(a.amount) || 0), 0);
  const unallocated = Math.max(0, Number(voucher.amount) - allocatedTotal);

  const journalEntries = extras?.journalEntries ?? [];
  const activeEntries = journalEntries.filter((e) => e.status !== "REVERSED" && !e.reverses_id);
  const currentEntry = activeEntries[activeEntries.length - 1] ?? journalEntries.at(-1) ?? null;
  const isCancelled = personal
    ? voucher.status === "reversed"
    : journalEntries.length > 0 &&
      activeEntries.length === 0 &&
      journalEntries.every((e) => e.status === "REVERSED" || e.reverses_id);

  // ─── سجل ما حدث ───
  type TimelineEvent = {
    key: string;
    at: string;
    title: string;
    detail?: ReactNode;
    by?: string | null;
    tone: "primary" | "amber" | "emerald" | "rose";
    icon: ReactNode;
  };
  const timeline: TimelineEvent[] = [];
  const createdAt = extras?.createdAt || voucher.createdAt || voucher.date;
  timeline.push({
    key: "created",
    at: createdAt,
    title: isReceipt
      ? isRefund
        ? tr("إنشاء سند رد المبلغ", "Refund voucher created")
        : tr("إنشاء سند القبض", "Receipt voucher created")
      : tr("إنشاء سند الصرف", "Payment voucher created"),
    detail: (
      <>
        {personal
          ? isReceipt
            ? tr(
                `استلام ${money(Number(voucher.amount))} من `,
                `Received ${money(Number(voucher.amount))} from `,
              )
            : tr(
                `دفع ${money(Number(voucher.amount))} إلى `,
                `Paid ${money(Number(voucher.amount))} to `,
              )
          : isReceipt && !isRefund
            ? tr(
                `تحصيل ${money(Number(voucher.amount))} من `,
                `Collected ${money(Number(voucher.amount))} from `,
              )
            : tr(
                `صرف ${money(Number(voucher.amount))} إلى `,
                `Paid ${money(Number(voucher.amount))} to `,
              )}
        <strong className="text-foreground">{voucher.partyName}</strong>
        {" — "}
        {voucher.methodLabel}
        {!personal && voucher.vesselName ? ` (${voucher.vesselName})` : ""}
      </>
    ),
    by: extras ? userName(extras.createdBy) : null,
    tone: "primary",
    icon: <Receipt className="size-3.5" />,
  });
  for (const entry of journalEntries) {
    const reversal = Boolean(entry.reverses_id);
    timeline.push({
      key: `je-${entry.id}`,
      at: entry.created_at || entry.entry_date || createdAt,
      title: reversal
        ? tr(
            `عكس القيد المحاسبي ${entry.entry_number ?? ""}`,
            `Journal entry reversed ${entry.entry_number ?? ""}`,
          )
        : tr(
            `ترحيل القيد المحاسبي ${entry.entry_number ?? ""}`,
            `Journal entry posted ${entry.entry_number ?? ""}`,
          ),
      detail: entry.memo || undefined,
      tone: reversal ? "rose" : "emerald",
      icon: <BookOpen className="size-3.5" />,
    });
  }
  for (const rev of extras?.revisions ?? []) {
    const before = snapshotAmount(rev.before_snapshot);
    const after = snapshotAmount(rev.after_snapshot);
    const amountChanged = before !== null && after !== null && Math.abs(before - after) > 0.005;
    timeline.push({
      key: `rev-${rev.id}`,
      at: rev.edited_at,
      title: tr(
        `تعديل السند — ${formatRevisionVersion(rev.revision_number)} (${rev.edit_kind === "financial" ? "مالي" : "وصفي"})`,
        `Voucher edited — ${formatRevisionVersion(rev.revision_number)} (${rev.edit_kind === "financial" ? "financial" : "descriptive"})`,
      ),
      detail: (
        <>
          {rev.edit_reason && (
            <span className="block">
              {tr("السبب: ", "Reason: ")}
              {rev.edit_reason}
            </span>
          )}
          {amountChanged && (
            <span className="block font-mono">
              {tr("المبلغ: ", "Amount: ")}
              {money(before!)} ← {money(after!)}
            </span>
          )}
        </>
      ),
      by: userName(rev.edited_by),
      tone: "amber",
      icon: <History className="size-3.5" />,
    });
  }
  if (!extras?.revisions?.length && edited && voucher.lastEditedAt) {
    timeline.push({
      key: "last-edit",
      at: voucher.lastEditedAt,
      title: tr(
        `آخر تعديل — ${formatRevisionVersion(revision)}`,
        `Last edit — ${formatRevisionVersion(revision)}`,
      ),
      detail: voucher.lastEditReason || undefined,
      tone: "amber",
      icon: <History className="size-3.5" />,
    });
  }
  timeline.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  const handleCopy = () => {
    navigator.clipboard?.writeText(voucher.number);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const handleCopyPhone = () => {
    if (!partyPhone) return;
    navigator.clipboard?.writeText(partyPhone);
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  };
  const closeAfter = (fn?: () => void) => () => {
    if (!fn) return;
    onOpenChange(false);
    fn();
  };

  const balance = voucher.partyBalance;
  const hasBalance = balance !== undefined && balance !== null && Number.isFinite(Number(balance));
  const balanceInfo = !hasBalance
    ? null
    : personal
      ? Math.abs(Number(balance)) < 0.005
        ? { className: "text-muted-foreground", label: tr("مسدَّد", "Settled") }
        : Number(balance) > 0
          ? {
              className: "text-amber-600 dark:text-amber-400",
              label: tr("لك عنده", "Owes you"),
            }
          : {
              className: "text-emerald-600 dark:text-emerald-400",
              label: tr("له عندك", "You owe"),
            }
      : balanceTone(Number(balance), { isAr: isRtl });
  const isForeign =
    !personal &&
    voucher.currencyCode &&
    voucher.originalAmount &&
    voucher.exchangeRate &&
    Number(voucher.exchangeRate) !== 1;

  const VesselIcon = voucher.vesselKind === "bank" ? Landmark : Banknote;
  const toneDot: Record<TimelineEvent["tone"], string> = {
    primary: "bg-primary/15 text-primary border-primary/30",
    amber: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
    emerald: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    rose: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30",
  };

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
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={cn(
                "grid size-12 shrink-0 place-items-center rounded-2xl border shadow-xs",
                direction === "in"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
              )}
            >
              {direction === "in" ? (
                <ArrowDownLeft className="size-6 stroke-[2.2]" />
              ) : (
                <ArrowUpRight className="size-6 stroke-[2.2]" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight font-mono">
                  {toSystemDigits(voucher.number)}
                </SheetTitle>
                {edited && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
                    <History className="size-3" />
                    {tr(
                      `نسخة معدّلة ${formatRevisionVersion(revision)}`,
                      `Edited ${formatRevisionVersion(revision)}`,
                    )}
                  </span>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCopy}
                  className="h-7 px-2 gap-1 text-[11px] rounded-lg"
                  title={tr("نسخ الرقم", "Copy number")}
                >
                  {copied ? (
                    <>
                      <Check className="size-3 text-emerald-500 stroke-[3]" />
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        {tr("تم النسخ", "Copied")}
                      </span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3 text-muted-foreground" />
                      <span>{tr("نسخ", "Copy")}</span>
                    </>
                  )}
                </Button>
              </div>
              <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                <span className="font-semibold text-foreground">{typeLabel}</span>
                <span>•</span>
                <VortexDateBadge date={voucher.date} variant="formal" showTime={false} />
              </SheetDescription>
            </div>
          </div>
        </div>

        {/* ─── Scrollable Body ─── */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
          {/* Status bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border/70 bg-card/80 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {tr("حالة السند:", "Status:")}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold",
                    isCancelled
                      ? "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {isCancelled
                    ? personal
                      ? tr("معكوس", "Reversed")
                      : tr("ملغى (قيد معكوس)", "Cancelled (reversed)")
                    : personal
                      ? tr("ساري", "Posted")
                      : tr("معتمد ومرحّل", "Posted")}
                </span>
              </div>
              {!personal && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    {tr("النسخة:", "Version:")}
                  </span>
                  <VoucherRevisionBadge revision={revision} showOriginal size="md" />
                </div>
              )}
            </div>
            {currentEntry?.entry_number && (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
                <BookOpen className="size-3.5" />
                <span className="font-mono">{toSystemDigits(currentEntry.entry_number)}</span>
              </span>
            )}
          </div>

          {personal && isCancelled && voucher.reversalReason && (
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 px-3.5 py-2.5 text-xs space-y-1">
              <span className="block text-[11px] font-bold text-rose-600 dark:text-rose-400">
                {tr("سبب العكس", "Reversal reason")}
              </span>
              <p className="text-foreground/90">{voucher.reversalReason}</p>
            </div>
          )}

          {edited && voucher.lastEditReason && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3.5 py-2.5 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                <span className="flex items-center gap-1.5">
                  <History className="size-3.5" />
                  {tr("آخر تعديل معتمد على السند", "Last approved edit")}
                </span>
                {voucher.lastEditedAt && (
                  <VortexDateBadge
                    date={voucher.lastEditedAt}
                    variant="subtle"
                    size="sm"
                    showTime
                  />
                )}
              </div>
              <p className="text-foreground/90">{voucher.lastEditReason}</p>
            </div>
          )}

          {/* Amount cards */}
          <div className={cn("grid grid-cols-2 gap-2.5", !personal && "sm:grid-cols-3")}>
            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {tr("مبلغ السند", "Voucher amount")}
              </span>
              <p
                className={cn(
                  "font-mono text-lg sm:text-xl font-black",
                  AMOUNT_TONE_CLASS[direction],
                )}
              >
                <span dir="ltr" className="[unicode-bidi:isolate]">
                  {amountSign(direction)}
                  {fmt(Number(voucher.amount))}
                </span>{" "}
                <span className="text-xs text-muted-foreground">{currencySymbol}</span>
              </p>
            </div>
            {!personal && (
              <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                <span className="text-[11px] font-bold text-muted-foreground block">
                  {tr("المخصص على فواتير", "Allocated to invoices")}
                </span>
                <p className="font-mono text-lg sm:text-xl font-black text-foreground">
                  {loadingExtras && allocations.length === 0 ? "…" : money(allocatedTotal)}
                </p>
              </div>
            )}
            <div
              className={cn(
                "rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5",
                !personal && "col-span-2 sm:col-span-1",
              )}
            >
              <span className="text-[11px] font-bold text-muted-foreground block">
                {personal
                  ? tr("رصيد الشخص الآن", "Balance now")
                  : tr("الرصيد الحالي للطرف", "Party balance now")}
              </span>
              {balanceInfo ? (
                <p className={cn("font-mono text-lg sm:text-xl font-black", balanceInfo.className)}>
                  {money(Math.abs(Number(balance)))}
                  <span className="ms-1.5 rounded-md bg-current/10 px-1.5 py-0.5 text-[10px] font-bold align-middle">
                    {isReceipt || personal
                      ? balanceInfo.label
                      : Number(balance) > 0.005
                        ? tr("مستحق للمورد", "Owed to supplier")
                        : balanceInfo.label}
                  </span>
                </p>
              ) : (
                <p className="font-mono text-lg sm:text-xl font-black text-muted-foreground">—</p>
              )}
            </div>
          </div>

          {isForeign && (
            <div className="grid grid-cols-3 gap-2 p-3 rounded-2xl bg-muted/30 border border-border/60 text-xs text-center">
              <div>
                <span className="text-[10px] text-muted-foreground block font-medium">
                  {tr("العملة", "Currency")}
                </span>
                <span className="font-mono font-bold text-foreground">{voucher.currencyCode}</span>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground block font-medium">
                  {tr("المبلغ بالعملة", "Original amount")}
                </span>
                <span className="font-mono font-bold text-foreground">
                  {fmt(Number(voucher.originalAmount))}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground block font-medium">
                  {tr("سعر الصرف", "Rate")}
                </span>
                <span className="font-mono font-bold text-foreground">
                  {fmt(Number(voucher.exchangeRate))}
                </span>
              </div>
            </div>
          )}

          {/* Party & payment */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                {isReceipt ? (
                  <User className="size-4 text-primary" />
                ) : (
                  <Building2 className="size-4 text-primary" />
                )}
                {partyRole}
              </span>
              <p className="text-sm font-bold text-foreground truncate">{voucher.partyName}</p>
              {partyPhone ? (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/40 text-xs">
                  <a
                    href={`tel:${partyPhone}`}
                    className="flex items-center gap-1 font-mono text-muted-foreground hover:text-foreground font-medium"
                    dir="ltr"
                  >
                    <Phone className="size-3.5" />
                    <span>{toSystemDigits(partyPhone)}</span>
                  </a>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleCopyPhone}
                      title={tr("نسخ الهاتف", "Copy phone")}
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
                        title={tr("محادثة واتساب", "WhatsApp")}
                        className="p-1 rounded text-emerald-600 hover:bg-emerald-500/10"
                      >
                        <WhatsAppIcon className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground/60 pt-1.5 border-t border-border/40">
                  {tr("لا يوجد رقم هاتف مسجل", "No phone registered")}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <CreditCard className="size-4 text-primary" />
                {personal
                  ? isReceipt
                    ? tr("طريقة الاستلام", "Received via")
                    : tr("طريقة الدفع", "Paid via")
                  : isReceipt && !isRefund
                    ? tr("طريقة التحصيل", "Collection method")
                    : tr("طريقة الصرف", "Payment method")}
              </span>
              <div className="flex items-center gap-2">
                <VesselIcon className="size-4 shrink-0 text-emerald-500" />
                <span className="text-xs font-bold text-foreground">{voucher.methodLabel}</span>
              </div>
              {!personal && (
                <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    {voucher.vesselKind === "bank"
                      ? tr("الحساب البنكي:", "Bank account:")
                      : tr("الصندوق / الوعاء:", "Cashbox / vessel:")}
                  </span>
                  <span className="font-semibold text-foreground truncate max-w-[170px]">
                    {voucher.vesselName || tr("الصندوق الافتراضي", "Default cashbox")}
                  </span>
                </div>
              )}
              {voucher.reference && (
                <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{tr("رقم المرجع:", "Reference:")}</span>
                  <span className="font-mono font-semibold text-foreground truncate max-w-[170px]">
                    {toSystemDigits(voucher.reference)}
                  </span>
                </div>
              )}
              {voucher.accountCode && (
                <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{tr("حساب الصرف:", "Account:")}</span>
                  <span className="font-mono font-semibold text-foreground">
                    {toSystemDigits(voucher.accountCode)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {voucher.notes && (
            <div className="p-3.5 rounded-2xl bg-card border border-border/70 text-xs space-y-1">
              <span className="font-bold text-foreground flex items-center gap-1.5">
                <FileText className="size-3.5 text-primary" />
                {tr("البيان / الملاحظات:", "Notes:")}
              </span>
              <p className="text-muted-foreground ps-5 whitespace-pre-line leading-relaxed">
                {voucher.notes}
              </p>
            </div>
          )}

          {/* Allocated invoices */}
          {!personal && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Receipt className="size-4 text-primary" />
                  {isReceipt
                    ? tr("الفواتير المحصّلة بهذا السند", "Invoices settled")
                    : tr("الفواتير المسددة بهذا السند", "Invoices paid")}
                </span>
                {allocations.length > 0 && (
                  <span className="text-[11px] font-mono font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-md border border-border/50">
                    {toSystemDigits(allocations.length)} {tr("فاتورة", "invoices")}
                  </span>
                )}
              </div>
              <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
                {loadingExtras && allocations.length === 0 ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">
                    <RefreshCw className="mx-auto size-4 animate-spin mb-1.5 text-primary" />
                    {tr("جاري التحميل...", "Loading...")}
                  </div>
                ) : allocations.length === 0 ? (
                  <p className="px-4 py-4 text-xs text-muted-foreground">
                    {voucher.linkedInvoiceNumber
                      ? tr(
                          `مرتبط بالفاتورة ${toSystemDigits(voucher.linkedInvoiceNumber)}`,
                          `Linked to invoice ${voucher.linkedInvoiceNumber}`,
                        )
                      : isReceipt
                        ? tr(
                            "دفعة على الحساب — غير مخصصة لفاتورة محددة، وتُخصم من رصيد العميل.",
                            "On-account payment — reduces the customer balance.",
                          )
                        : tr(
                            "دفعة على الحساب — غير مخصصة لفاتورة محددة، وتُخصم من رصيد المورد.",
                            "On-account payment — reduces the supplier balance.",
                          )}
                  </p>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-muted/40 border-b border-border/60 text-muted-foreground">
                      <tr>
                        <th className="px-3.5 py-2.5 text-start font-semibold w-8">م</th>
                        <th className="px-3.5 py-2.5 text-start font-semibold">
                          {tr("رقم الفاتورة", "Invoice #")}
                        </th>
                        <th className="px-3.5 py-2.5 text-end font-semibold w-32">
                          {tr("المبلغ المخصص", "Allocated")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {allocations.map((a, idx) => (
                        <tr key={`${a.invoiceId ?? a.invoiceNumber}-${idx}`}>
                          <td className="px-3.5 py-2.5 font-mono text-muted-foreground">
                            {toSystemDigits(idx + 1)}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono font-bold text-foreground">
                            {a.invoiceNumber ? toSystemDigits(a.invoiceNumber) : "—"}
                          </td>
                          <td className="px-3.5 py-2.5 text-end font-mono font-bold text-foreground">
                            {money(a.amount)}
                          </td>
                        </tr>
                      ))}
                      {unallocated > 0.005 && (
                        <tr className="bg-muted/20">
                          <td />
                          <td className="px-3.5 py-2.5 text-muted-foreground">
                            {tr("متبقٍ على الحساب (غير مخصص)", "Unallocated on account")}
                          </td>
                          <td className="px-3.5 py-2.5 text-end font-mono font-bold text-muted-foreground">
                            {money(unallocated)}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          )}

          {/* Journal entry */}
          {!personal && (
            <section className="space-y-2">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <BookOpen className="size-4 text-primary" />
                {tr("القيد المحاسبي", "Journal entry")}
                {currentEntry?.entry_number && (
                  <span className="font-mono text-muted-foreground">
                    — {toSystemDigits(currentEntry.entry_number)}
                  </span>
                )}
              </span>
              <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
                {loadingExtras ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">
                    <RefreshCw className="mx-auto size-4 animate-spin mb-1.5 text-primary" />
                    {tr("جاري جلب القيد...", "Loading entry...")}
                  </div>
                ) : !currentEntry || !(currentEntry.journal_lines ?? []).length ? (
                  <p className="px-4 py-4 text-xs text-muted-foreground">
                    {tr(
                      "لا يوجد قيد محاسبي ظاهر لهذا السند أو لا تملك صلاحية عرضه.",
                      "No journal entry visible for this voucher.",
                    )}
                  </p>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-muted/40 border-b border-border/60 text-muted-foreground">
                      <tr>
                        <th className="px-3.5 py-2.5 text-start font-semibold">
                          {tr("الحساب", "Account")}
                        </th>
                        <th className="px-3.5 py-2.5 text-end font-semibold w-28">
                          {tr("مدين", "Debit")}
                        </th>
                        <th className="px-3.5 py-2.5 text-end font-semibold w-28">
                          {tr("دائن", "Credit")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {(currentEntry.journal_lines ?? []).map((line, idx) => {
                        const debit = Number(line.debit) || 0;
                        const credit = Number(line.credit) || 0;
                        return (
                          <tr key={idx}>
                            <td className="px-3.5 py-2.5">
                              <span className="font-bold text-foreground block">
                                {line.accounts?.name_ar || line.accounts?.name || "—"}
                              </span>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {line.accounts?.code ? toSystemDigits(line.accounts.code) : ""}
                                {line.memo ? ` · ${line.memo}` : ""}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono font-bold text-foreground">
                              {debit > 0 ? fmt(debit) : "—"}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono font-bold text-foreground">
                              {credit > 0 ? fmt(credit) : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          )}

          {/* Timeline: what happened */}
          <section className="space-y-2">
            <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <History className="size-4 text-primary" />
              {tr("سجل ما حدث على السند", "Voucher history")}
            </span>
            <ol className="rounded-2xl border border-border/70 bg-card p-4 space-y-3.5">
              {timeline.map((event) => (
                <li key={event.key} className="flex gap-3">
                  <span
                    className={cn(
                      "grid size-7 shrink-0 place-items-center rounded-full border",
                      toneDot[event.tone],
                    )}
                  >
                    {event.icon}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-2">
                      <span className="text-xs font-bold text-foreground">{event.title}</span>
                      <VortexDateBadge date={event.at} variant="subtle" size="sm" showTime />
                    </div>
                    {event.detail && (
                      <div className="text-[11px] text-muted-foreground leading-relaxed">
                        {event.detail}
                      </div>
                    )}
                    {event.by && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                        <UserCheck className="size-3" />
                        {event.by}
                      </span>
                    )}
                  </div>
                </li>
              ))}
              {loadingExtras && (
                <li className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                  <RefreshCw className="size-3 animate-spin" />
                  {tr("جاري تحميل بقية السجل...", "Loading history...")}
                </li>
              )}
            </ol>
            <p className="text-[10px] text-muted-foreground">
              {tr("تاريخ السند: ", "Voucher date: ")}
              {formatFormalDate(voucher.date, { isRtl })}
            </p>
          </section>
        </div>

        {/* ─── Action Footer ─── */}
        <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onWhatsApp && (
              <Button
                variant="outline"
                size="sm"
                onClick={closeAfter(onWhatsApp)}
                className="rounded-xl h-9 gap-1.5 text-xs border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
              >
                <WhatsAppIcon className="size-3.5 shrink-0" />
                <span>{tr("واتساب", "WhatsApp")}</span>
              </Button>
            )}
            {onReverse && !isCancelled && (
              <Button
                variant="outline"
                size="sm"
                onClick={closeAfter(onReverse)}
                className="rounded-xl h-9 gap-1.5 text-xs border-rose-500/30 text-rose-600 hover:bg-rose-500/10"
              >
                <Undo2 className="size-3.5" />
                <span>{tr("عكس السند", "Reverse voucher")}</span>
              </Button>
            )}
            {onEdit && !isCancelled && (
              <Button
                variant="outline"
                size="sm"
                onClick={closeAfter(onEdit)}
                className="rounded-xl h-9 gap-1.5 text-xs"
              >
                <Pencil className="size-3.5" />
                <span>{tr("تعديل السند", "Edit voucher")}</span>
              </Button>
            )}
            {onPrint && (
              <Button
                size="sm"
                onClick={closeAfter(onPrint)}
                className="rounded-xl h-9 gap-1.5 text-xs"
              >
                <Printer className="size-3.5" />
                <span>{tr("طباعة السند", "Print voucher")}</span>
              </Button>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
