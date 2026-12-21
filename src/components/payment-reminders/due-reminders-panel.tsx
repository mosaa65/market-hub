/**
 * سجل تذكيرات الاستحقاق في مركز التنبيهات.
 *
 * كل بطاقة تجمع: العميل، الفاتورة ومصدرها، الموعد ومسافته، المبلغ المتفق عليه
 * وما حُصّل منه منذ الاتفاق، والملاحظة. تتوسع البطاقة لعرض أصناف الفاتورة.
 * الإجراءات: تذكير عبر واتساب (رسالة المحرك الموحد)، تأجيل، إغلاق، إلغاء.
 * التذكير لا يحرك أموالاً؛ التحصيل الفعلي يبقى عبر سند القبض.
 */

import { FitNumber } from "@/components/fit-number";
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlarmClock,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CircleSlash,
  Factory,
  FileText,
  Loader2,
  ReceiptText,
  RotateCcw,
  Search,
  ShoppingCart,
  StickyNote,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useMillingMode } from "@/lib/milling-mode";
import { money, num } from "@/lib/format";
import { formatFormalDate } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { toast } from "@/components/ui/sonner";
import { Modal } from "@/components/ui/modal";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { useRealtimeTable } from "@/lib/realtime";
import { buildUnifiedContext } from "@/lib/communication/context-builder";
import { renderMessage } from "@/lib/communication/template-engine";
import {
  PAYMENT_REMINDERS_QUERY_KEY,
  cancelReminder,
  completeReminder,
  fetchPaymentReminders,
  fetchReminderInvoiceLines,
  markReminderSent,
  reopenReminder,
  rescheduleReminder,
  type ReminderRecord,
} from "@/lib/payment-reminders/api";
import {
  QUICK_DUE_DAYS,
  addDaysKey,
  daysUntil,
  describeDueDistance,
  resolveDueBucket,
  type DueBucket,
} from "@/lib/payment-reminders/schedule";

type BucketFilter = "open" | DueBucket;

const BUCKET_STYLE: Record<DueBucket, { chip: string; rail: string; label: [string, string] }> = {
  overdue: {
    chip: "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25",
    rail: "bg-rose-500",
    label: ["متأخر", "Overdue"],
  },
  today: {
    chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    rail: "bg-amber-500",
    label: ["اليوم", "Today"],
  },
  soon: {
    chip: "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25",
    rail: "bg-sky-500",
    label: ["قريب", "Soon"],
  },
  upcoming: {
    chip: "bg-primary/10 text-primary border-primary/20",
    rail: "bg-primary/60",
    label: ["قادم", "Upcoming"],
  },
  settled: {
    chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
    rail: "bg-emerald-500",
    label: ["حُصِّل", "Collected"],
  },
  closed: {
    chip: "bg-muted text-muted-foreground border-border",
    rail: "bg-muted-foreground/30",
    label: ["مغلق", "Closed"],
  },
};

const SOURCE_META = {
  sales_invoice: { icon: FileText, ar: "فاتورة مبيعات", en: "Sales invoice" },
  pos: { icon: ShoppingCart, ar: "نقطة البيع", en: "POS" },
  milling: { icon: Factory, ar: "أجور طحن", en: "Milling fees" },
} as const;

interface Enriched extends ReminderRecord {
  bucket: DueBucket;
  days: number;
}

export function useDueReminderStats(enabled = true) {
  const query = useQuery({
    queryKey: [...PAYMENT_REMINDERS_QUERY_KEY, "open"],
    queryFn: () => fetchPaymentReminders(),
    staleTime: 30_000,
    enabled,
  });
  return useMemo(() => {
    const today = todayKey();
    let urgent = 0;
    let open = 0;
    for (const r of query.data ?? []) {
      const bucket = resolveDueBucket(r.status, r.due_date, r.progress.fulfilled, today);
      if (bucket === "closed") continue;
      open += 1;
      if (bucket === "overdue" || bucket === "today") urgent += 1;
    }
    return { open, urgent, isLoading: query.isLoading };
  }, [query.data, query.isLoading]);
}

export function DueRemindersPanel({ isAr }: { isAr: boolean }) {
  const qc = useQueryClient();
  const { isMillingActive } = useMillingMode();
  const [filter, setFilter] = useState<BucketFilter>("open");
  const [search, setSearch] = useState("");
  const includeClosed = filter === "closed";

  useRealtimeTable(
    { table: "payment_due_reminders", queryKey: PAYMENT_REMINDERS_QUERY_KEY, mode: "invalidate" },
    qc,
  );
  useRealtimeTable(
    {
      table: "sales_invoices",
      queryKey: PAYMENT_REMINDERS_QUERY_KEY,
      mode: "invalidate",
      debounceMs: 800,
    },
    qc,
  );

  const query = useQuery({
    queryKey: [...PAYMENT_REMINDERS_QUERY_KEY, includeClosed ? "all" : "open"],
    queryFn: () => fetchPaymentReminders({ includeClosed }),
    staleTime: 30_000,
  });

  const records = useMemo<Enriched[]>(() => {
    const today = todayKey();
    return (query.data ?? []).map((r) => ({
      ...r,
      bucket: resolveDueBucket(r.status, r.due_date, r.progress.fulfilled, today),
      days: daysUntil(r.due_date, today),
    }));
  }, [query.data]);

  const stats = useMemo(() => {
    const base = { overdue: 0, today: 0, soon: 0, upcoming: 0, settled: 0, closed: 0 } as Record<
      DueBucket,
      number
    >;
    let outstanding = 0;
    let overdueAmount = 0;
    for (const r of records) {
      base[r.bucket] += 1;
      if (r.bucket !== "closed" && r.bucket !== "settled") outstanding += r.progress.outstanding;
      if (r.bucket === "overdue") overdueAmount += r.progress.outstanding;
    }
    return {
      ...base,
      outstanding,
      overdueAmount,
      open: base.overdue + base.today + base.soon + base.upcoming,
    };
  }, [records]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .filter((r) => isMillingActive || r.source_kind !== "milling")
      .filter((r) => {
        if (filter === "open") return r.bucket !== "closed";
        return r.bucket === filter;
      })
      .filter((r) => {
        if (!q) return true;
        return [
          r.customer?.name,
          r.customer?.phone,
          r.invoice?.invoice_number,
          r.source_document_number,
          r.note,
        ]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => {
        const rank = (x: Enriched) =>
          ({ overdue: 0, today: 1, soon: 2, upcoming: 3, settled: 4, closed: 5 })[x.bucket];
        return rank(a) - rank(b) || a.due_date.localeCompare(b.due_date);
      });
  }, [records, filter, search, isMillingActive]);

  const filters: Array<{ key: BucketFilter; label: string; count?: number }> = [
    { key: "open", label: isAr ? "المفتوحة" : "Open", count: stats.open + stats.settled },
    { key: "overdue", label: isAr ? "متأخرة" : "Overdue", count: stats.overdue },
    { key: "today", label: isAr ? "اليوم" : "Today", count: stats.today },
    { key: "soon", label: isAr ? "خلال ٣ أيام" : "Next 3 days", count: stats.soon },
    { key: "upcoming", label: isAr ? "قادمة" : "Upcoming", count: stats.upcoming },
    { key: "settled", label: isAr ? "حُصّلت" : "Collected", count: stats.settled },
    { key: "closed", label: isAr ? "المغلقة" : "Closed" },
  ];

  return (
    <section className="space-y-3">
      {/* ملخص الاستحقاقات */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <SummaryTile
          tone="rose"
          icon={<AlarmClock className="size-4" />}
          label={isAr ? "متأخرة" : "Overdue"}
          value={num(stats.overdue)}
          hint={stats.overdueAmount > 0 ? money(stats.overdueAmount) : undefined}
        />
        <SummaryTile
          tone="amber"
          icon={<CalendarClock className="size-4" />}
          label={isAr ? "تستحق اليوم" : "Due today"}
          value={num(stats.today)}
        />
        <SummaryTile
          tone="sky"
          icon={<CalendarClock className="size-4" />}
          label={isAr ? "قادمة" : "Upcoming"}
          value={num(stats.soon + stats.upcoming)}
        />
        <SummaryTile
          tone="primary"
          icon={<Wallet className="size-4" />}
          label={isAr ? "إجمالي المنتظر" : "Awaiting"}
          value={money(stats.outstanding)}
        />
      </div>

      {/* الفلاتر والبحث */}
      <div className="flex flex-col gap-2 rounded-2xl border border-border/80 bg-card p-2 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition",
                filter === f.key
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
              )}
            >
              {f.label}
              {f.count != null && f.count > 0 ? (
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10px] tabular-nums",
                    filter === f.key ? "bg-white/20" : "bg-muted",
                  )}
                >
                  {num(f.count)}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <div className="relative sm:w-64">
          <Search className="absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isAr ? "عميل، رقم فاتورة، ملاحظة…" : "Customer, invoice, note…"}
            className="h-8 w-full rounded-xl border border-border/80 bg-surface-2/60 ps-8 pe-3 text-xs focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30"
          />
        </div>
      </div>

      {/* السجل */}
      {query.isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-[92px] animate-pulse rounded-2xl border border-border/60 bg-muted/40"
            />
          ))}
        </div>
      ) : query.isError ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-center text-xs text-destructive">
          {isAr
            ? "تعذر تحميل تذكيرات الاستحقاق. تأكد من تطبيق ترحيل قاعدة البيانات ثم أعد المحاولة."
            : "Could not load due reminders. Make sure the database migration is applied."}
          <button
            type="button"
            onClick={() => query.refetch()}
            className="ms-2 font-bold underline"
          >
            {isAr ? "إعادة المحاولة" : "Retry"}
          </button>
        </div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card px-4 py-10 text-center">
          <div className="mb-2 grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
            <CalendarClock className="size-5" />
          </div>
          <p className="text-sm font-bold">{isAr ? "لا توجد تذكيرات هنا" : "No reminders here"}</p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
            {isAr
              ? "عند البيع بالآجل أو بقاء مبلغ، اضغط «تذكير بموعد السداد» تحت المبلغ المدفوع في الفاتورة أو نقطة البيع أو استلام الحبوب."
              : "When a balance remains, tap “Payment reminder” under the paid amount in the invoice, POS or milling intake."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {visible.map((r) => (
            <ReminderCard key={r.id} record={r} isAr={isAr} />
          ))}
        </div>
      )}
    </section>
  );
}

function SummaryTile({
  tone,
  icon,
  label,
  value,
  hint,
}: {
  tone: "rose" | "amber" | "sky" | "primary";
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
}) {
  const tones = {
    rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
    amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    sky: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
    primary: "bg-primary/10 text-primary",
  } as const;
  return (
    <div className="flex items-center gap-2.5 rounded-2xl border border-border/70 bg-card p-2.5 shadow-xs">
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-xl", tones[tone])}>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="truncate text-[10px] font-semibold text-muted-foreground">{label}</p>
        <div className="min-w-0 text-sm font-extrabold tabular-nums">
          <FitNumber value={value} />
        </div>
        {hint ? (
          <p className="truncate text-[10px] font-semibold text-rose-600 tabular-nums">{hint}</p>
        ) : null}
      </div>
    </div>
  );
}

function ReminderCard({ record: r, isAr }: { record: Enriched; isAr: boolean }) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const style = BUCKET_STYLE[r.bucket];
  const source = SOURCE_META[r.source_kind] ?? SOURCE_META.sales_invoice;
  const SourceIcon = source.icon;
  const isOpen = r.status === "pending";
  const customerName = r.customer?.name ?? (isAr ? "عميل" : "Customer");
  const invoiceNumber = r.invoice?.invoice_number ?? "—";

  const linesQuery = useQuery({
    queryKey: [...PAYMENT_REMINDERS_QUERY_KEY, "lines", r.sales_invoice_id],
    queryFn: () => fetchReminderInvoiceLines(r.sales_invoice_id),
    enabled: expanded,
    staleTime: 5 * 60_000,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: PAYMENT_REMINDERS_QUERY_KEY });

  const action = useMutation({
    mutationFn: async (kind: "complete" | "cancel" | "reopen") => {
      if (kind === "complete") await completeReminder(r.id);
      else if (kind === "cancel") await cancelReminder(r.id);
      else await reopenReminder(r.id);
      return kind;
    },
    onSuccess: (kind) => {
      toast.success(
        kind === "complete"
          ? isAr
            ? "أُغلق التذكير"
            : "Reminder closed"
          : kind === "cancel"
            ? isAr
              ? "أُلغي التذكير"
              : "Reminder cancelled"
            : isAr
              ? "أُعيد فتح التذكير"
              : "Reminder reopened",
      );
      void invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  const sendWhatsApp = async () => {
    let lines = linesQuery.data;
    if (!lines) {
      try {
        lines = await qc.fetchQuery({
          queryKey: [...PAYMENT_REMINDERS_QUERY_KEY, "lines", r.sales_invoice_id],
          queryFn: () => fetchReminderInvoiceLines(r.sales_invoice_id),
        });
      } catch {
        lines = [];
      }
    }
    const lineList = lines ?? [];
    const invoice = r.invoice;
    const ctx = buildUnifiedContext({
      event: "payment_due_reminder",
      language: isAr ? "ar" : "en",
      moduleKey: r.source_kind === "milling" ? "milling_custody" : "debts_statements",
      customer: r.customer
        ? {
            id: r.customer.id,
            name: r.customer.name,
            phone: r.customer.phone,
            balance: r.customer.balance,
            hasLedgerActivity: true,
          }
        : null,
      invoice: invoice
        ? {
            id: invoice.id,
            invoiceNumber: invoice.invoice_number,
            date: invoice.created_at?.slice(0, 10),
            discount: invoice.discount,
            total: invoice.total,
            paid: invoice.paid,
            remaining: r.progress.invoiceRemaining,
            dueDate: r.due_date,
            linesCount: lineList.length,
            lines: lineList.map((l) => ({
              name: l.name,
              quantity: l.quantity,
              unit: l.unit,
              total: l.total,
            })),
          }
        : null,
      dueReminder: {
        dueDate: r.due_date,
        amountDue: r.progress.outstanding,
        promisedAmount: r.amount,
        mode: r.amount_mode,
        daysUntilDue: r.days,
        sourceKind: r.source_kind,
        sourceDocumentNumber: r.source_document_number,
      },
    });
    const rendered = renderMessage(ctx);
    if (!rendered.canSendWhatsApp || !rendered.whatsAppUrl) {
      toast.error(
        !r.customer?.phone
          ? isAr
            ? "لا يوجد رقم هاتف صالح لهذا العميل"
            : "This customer has no valid phone number"
          : isAr
            ? "قناة واتساب أو رسالة التذكير معطلة من إعدادات الرسائل"
            : "WhatsApp or this message type is disabled in settings",
      );
      return;
    }
    window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
    // نسجّل أن الرسالة جُهزت وفُتحت؛ الإرسال الفعلي يتم يدوياً داخل واتساب.
    try {
      await markReminderSent(r.id, r.reminded_count);
      void invalidate();
    } catch {
      /* التسجيل ثانوي ولا يمنع التذكير */
    }
  };

  return (
    <article
      className={cn(
        "relative overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs transition hover:border-border",
        !isOpen && "opacity-80",
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 start-0 w-1", style.rail)} />
      <div className="flex flex-col gap-2.5 p-3 ps-4 sm:flex-row sm:items-center">
        {/* العميل والمستند */}
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <PartyAvatar name={customerName} className="size-9 shrink-0 text-xs" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {r.customer ? (
                <Link
                  to="/customers/$customerId"
                  params={{ customerId: r.customer.id }}
                  className="truncate text-sm font-bold hover:text-primary"
                >
                  {customerName}
                </Link>
              ) : (
                <span className="truncate text-sm font-bold">{customerName}</span>
              )}
              <span
                className={cn("rounded-full border px-1.5 py-px text-[10px] font-bold", style.chip)}
              >
                {isAr ? style.label[0] : style.label[1]}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <SourceIcon className="size-3" />
                {isAr ? source.ar : source.en}
              </span>
              <span className="font-semibold text-foreground/80 tabular-nums" dir="ltr">
                {invoiceNumber}
              </span>
              {r.source_kind === "milling" && r.source_document_number ? (
                <span className="tabular-nums" dir="ltr">
                  {isAr ? "سند" : "Doc"} {r.source_document_number}
                </span>
              ) : null}
              {r.reminded_count > 0 ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <WhatsAppIcon className="size-3" />
                  {isAr ? `ذُكِّر ${num(r.reminded_count)}×` : `Reminded ${num(r.reminded_count)}×`}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {/* الموعد والمبلغ */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-4">
          <div className="min-w-0 sm:w-32 sm:text-end">
            <p className="text-[10px] font-semibold text-muted-foreground">
              {isAr ? "الاستحقاق" : "Due"}
            </p>
            <p className="text-xs font-bold tabular-nums">
              {formatFormalDate(r.due_date, { isRtl: isAr })}
            </p>
            {isOpen && r.bucket !== "settled" ? (
              <p
                className={cn(
                  "text-[10px] font-semibold",
                  r.bucket === "overdue"
                    ? "text-rose-600"
                    : r.bucket === "today"
                      ? "text-amber-600"
                      : "text-muted-foreground",
                )}
              >
                {describeDueDistance(r.days, isAr)}
              </p>
            ) : null}
          </div>
          <div className="min-w-0 text-end sm:w-36">
            <p className="text-[10px] font-semibold text-muted-foreground">
              {r.amount_mode === "full"
                ? isAr
                  ? "كامل المتبقي"
                  : "Full balance"
                : isAr
                  ? "جزء متفق عليه"
                  : "Agreed part"}
            </p>
            <p className="text-sm font-extrabold tabular-nums">
              {money(isOpen ? r.progress.outstanding : r.amount)}
            </p>
            <div
              className="mt-1 h-1 overflow-hidden rounded-full bg-muted"
              title={`${Math.round(r.progress.ratio * 100)}%`}
            >
              <div
                className={cn(
                  "h-full rounded-full",
                  r.progress.fulfilled ? "bg-emerald-500" : "bg-primary",
                )}
                style={{
                  width: `${Math.max(r.progress.ratio * 100, r.progress.ratio > 0 ? 6 : 0)}%`,
                }}
              />
            </div>
            {r.progress.collectedSince > 0 ? (
              <p className="mt-0.5 text-[10px] text-emerald-600 tabular-nums">
                {isAr ? "حُصّل" : "Collected"}{" "}
                {money(Math.min(r.progress.collectedSince, r.amount))} / {money(r.amount)}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {r.note ? (
        <p className="mx-3 ms-4 -mt-0.5 mb-2 flex items-start gap-1.5 rounded-xl bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <StickyNote className="mt-px size-3 shrink-0" />
          <span className="line-clamp-2">{r.note}</span>
        </p>
      ) : null}

      {/* الإجراءات */}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 bg-surface-2/30 px-3 py-2 ps-4">
        {isOpen ? (
          <>
            <button
              type="button"
              onClick={() => void sendWhatsApp()}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white shadow-xs transition hover:bg-emerald-700 active:scale-95"
            >
              <WhatsAppIcon className="size-3.5" />
              {isAr ? "تذكير واتساب" : "WhatsApp"}
            </button>
            {r.customer && r.progress.outstanding > 0 ? (
              <Link
                to="/customers/$customerId"
                params={{ customerId: r.customer.id }}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[11px] font-semibold transition hover:bg-surface-2"
              >
                <ReceiptText className="size-3.5" />
                {isAr ? "تحصيل" : "Collect"}
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => setRescheduleOpen(true)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[11px] font-semibold transition hover:bg-surface-2"
            >
              <CalendarClock className="size-3.5" />
              {isAr ? "تأجيل" : "Reschedule"}
            </button>
            <button
              type="button"
              disabled={action.isPending}
              onClick={() => action.mutate("complete")}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition",
                r.progress.fulfilled
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                  : "border-border bg-card hover:bg-surface-2",
              )}
            >
              <CheckCircle2 className="size-3.5" />
              {isAr ? "إغلاق" : "Close"}
            </button>
            <button
              type="button"
              disabled={action.isPending}
              onClick={() => action.mutate("cancel")}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
            >
              <CircleSlash className="size-3.5" />
              {isAr ? "إلغاء" : "Cancel"}
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={action.isPending}
            onClick={() => action.mutate("reopen")}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[11px] font-semibold transition hover:bg-surface-2"
          >
            <RotateCcw className="size-3.5" />
            {isAr ? "إعادة فتح" : "Reopen"}
          </button>
        )}
        {action.isPending ? (
          <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
        ) : null}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="ms-auto inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
        >
          {isAr ? "التفاصيل" : "Details"}
          <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
        </button>
      </div>

      {expanded ? (
        <div className="space-y-2 border-t border-border/50 px-3 py-2.5 ps-4">
          <div className="grid grid-cols-3 gap-2 text-center">
            <MiniStat
              label={isAr ? "الإجمالي" : "Total"}
              value={money(r.invoice?.total ?? r.invoice_total)}
            />
            <MiniStat
              label={isAr ? "المدفوع" : "Paid"}
              value={money(r.invoice?.paid ?? r.baseline_paid)}
            />
            <MiniStat
              label={isAr ? "المتبقي" : "Remaining"}
              value={money(r.progress.invoiceRemaining)}
              strong
            />
          </div>
          {linesQuery.isLoading ? (
            <div className="h-12 animate-pulse rounded-xl bg-muted/40" />
          ) : linesQuery.data?.length ? (
            <ul className="divide-y divide-border/50 rounded-xl border border-border/60">
              {linesQuery.data.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="min-w-0 truncate font-semibold">{l.name}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {num(l.quantity)} {l.unit ?? ""} × {money(l.unitPrice)}
                  </span>
                  <span className="w-20 shrink-0 text-end font-bold tabular-nums">
                    {money(l.total)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {isAr ? "لا توجد أصناف" : "No lines"}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span>
              {isAr ? "أُنشئ" : "Created"} {formatFormalDate(r.created_at, { isRtl: isAr })}
              {r.rescheduled_count > 0
                ? ` · ${isAr ? "أُجّل" : "Rescheduled"} ${num(r.rescheduled_count)}×`
                : ""}
            </span>
            {r.customer ? (
              <Link
                to="/sales"
                search={{ customerId: r.customer.id, invoiceId: r.sales_invoice_id }}
                className="font-bold text-primary hover:underline"
              >
                {isAr ? "فتح الفاتورة" : "Open invoice"}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      <RescheduleDialog
        open={rescheduleOpen}
        onOpenChange={setRescheduleOpen}
        currentDue={r.due_date}
        isAr={isAr}
        onSave={async (date) => {
          await rescheduleReminder(r.id, date);
          toast.success(isAr ? "تم تحديث موعد الاستحقاق" : "Due date updated");
          void invalidate();
        }}
      />
    </article>
  );
}

function MiniStat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-xl bg-muted/40 px-2 py-1.5">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p
        className={cn("text-xs tabular-nums", strong ? "font-extrabold text-primary" : "font-bold")}
      >
        {value}
      </p>
    </div>
  );
}

function RescheduleDialog({
  open,
  onOpenChange,
  currentDue,
  isAr,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentDue: string;
  isAr: boolean;
  onSave: (date: string) => Promise<void>;
}) {
  const today = todayKey();
  const [date, setDate] = useState(currentDue < today ? addDaysKey(today, 3) : currentDue);
  const [saving, setSaving] = useState(false);
  const invalid = !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today;

  return (
    <Modal
      open={open}
      onClose={() => onOpenChange(false)}
      title={isAr ? "تأجيل موعد الاستحقاق" : "Reschedule due date"}
      size="sm"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_DUE_DAYS.map((d) => {
            const key = addDaysKey(today, d);
            return (
              <button
                key={d}
                type="button"
                onClick={() => setDate(key)}
                className={cn(
                  "rounded-xl border px-2.5 py-1 text-[11px] font-bold transition",
                  date === key
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border hover:bg-surface-2",
                )}
              >
                {isAr ? `${num(d)} أيام` : `${d} days`}
              </button>
            );
          })}
        </div>
        <PosDatePicker
          value={date}
          onChange={setDate}
          lang={isAr ? "ar" : "en"}
          compactMobile={false}
        />
        {invalid ? (
          <p className="text-[11px] text-destructive">
            {isAr ? "اختر تاريخاً من اليوم فصاعداً" : "Pick today or a later date"}
          </p>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            {describeDueDistance(daysUntil(date, today), isAr)}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-9 rounded-xl border border-border px-4 text-xs font-semibold hover:bg-surface-2"
          >
            {isAr ? "رجوع" : "Back"}
          </button>
          <button
            type="button"
            disabled={invalid || saving}
            onClick={async () => {
              setSaving(true);
              try {
                await onSave(date);
                onOpenChange(false);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : String(e));
              } finally {
                setSaving(false);
              }
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-bold text-primary-foreground disabled:opacity-50"
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {isAr ? "حفظ الموعد" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
