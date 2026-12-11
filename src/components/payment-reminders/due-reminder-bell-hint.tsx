/**
 * تلميح تذكير السداد الذكي فوق زر الإشعارات.
 *
 * يلخّص أهم موعد سداد مستحق (اليوم أولاً ثم المتأخر) في جملة واحدة واضحة:
 * «اليوم موعد سداد ٢٥٬٠٠٠ ر.ي مستحقة على العميل أحمد علي».
 * يبقى ظاهراً حتى يضغط المستخدم عليه (فينتقل إلى تبويب الاستحقاقات) أو يغلقه،
 * ثم لا يعود في اليوم نفسه إلا إذا ظهر موعد مستحق جديد.
 */
import * as React from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, ChevronLeft, ChevronRight, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { money, num } from "@/lib/format";
import { todayKey } from "@/lib/time/business-date";
import { useRealtimeTable } from "@/lib/realtime";
import {
  PAYMENT_REMINDERS_QUERY_KEY,
  fetchPaymentReminders,
  type ReminderRecord,
} from "@/lib/payment-reminders/api";
import { daysUntil, resolveDueBucket } from "@/lib/payment-reminders/schedule";

const DISMISS_KEY = "vortex_due_bell_hint_dismissed";
const EDGE = 12;

interface DueItem {
  record: ReminderRecord;
  days: number;
  bucket: "today" | "overdue";
}

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

function writeDismissed(signature: string) {
  try {
    localStorage.setItem(DISMISS_KEY, signature);
  } catch {
    /* التخزين غير متاح — يكفي إخفاؤه في هذه الجلسة */
  }
}

function overdueLabel(days: number, isAr: boolean) {
  const n = Math.abs(days);
  if (!isAr) return n === 1 ? "1 day ago" : `${n} days ago`;
  if (n === 1) return "منذ يوم";
  if (n === 2) return "منذ يومين";
  return `منذ ${num(n)} ${n <= 10 ? "أيام" : "يوماً"}`;
}

export interface DueReminderBellHintProps {
  /** زر الإشعارات الذي يُثبَّت التلميح تحته. */
  anchorRef: React.RefObject<HTMLElement | null>;
  isAr: boolean;
  /** يُخفى التلميح مؤقتاً (مثلاً عند فتح البحث أو داخل صفحة الإشعارات). */
  hidden?: boolean;
  onOpen: () => void;
}

export function DueReminderBellHint({ anchorRef, isAr, hidden, onOpen }: DueReminderBellHintProps) {
  const qc = useQueryClient();
  useRealtimeTable(
    { table: "payment_due_reminders", queryKey: PAYMENT_REMINDERS_QUERY_KEY, mode: "invalidate" },
    qc,
  );

  const query = useQuery({
    queryKey: [...PAYMENT_REMINDERS_QUERY_KEY, "open"],
    queryFn: () => fetchPaymentReminders(),
    staleTime: 30_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });

  // يتغير «اليوم» عند منتصف الليل حتى لو لم تتغير البيانات.
  const [today, setToday] = React.useState(() => todayKey());
  React.useEffect(() => {
    const id = window.setInterval(() => setToday(todayKey()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const due = React.useMemo<DueItem[]>(() => {
    const items: DueItem[] = [];
    for (const record of query.data ?? []) {
      const bucket = resolveDueBucket(
        record.status,
        record.due_date,
        record.progress.fulfilled,
        today,
      );
      if (bucket !== "today" && bucket !== "overdue") continue;
      items.push({ record, bucket, days: daysUntil(record.due_date, today) });
    }
    // اليوم أولاً (هو موضوع التذكير)، ثم الأقدم تأخراً، ثم الأكبر مبلغاً.
    return items.sort((a, b) => {
      if (a.bucket !== b.bucket) return a.bucket === "today" ? -1 : 1;
      if (a.days !== b.days) return a.days - b.days;
      return b.record.progress.outstanding - a.record.progress.outstanding;
    });
  }, [query.data, today]);

  const signature = React.useMemo(
    () =>
      due.length
        ? `${today}|${due
            .map((d) => d.record.id)
            .sort()
            .join(",")}`
        : "",
    [due, today],
  );

  const [dismissed, setDismissed] = React.useState<string | null>(() =>
    typeof window === "undefined" ? null : readDismissed(),
  );

  const visible = !hidden && !!signature && dismissed !== signature;

  const [pos, setPos] = React.useState<{ top: number; left: number; arrow: number } | null>(null);
  const bubbleRef = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    if (!visible) {
      setPos(null);
      return;
    }
    const place = () => {
      const anchor = anchorRef.current?.getBoundingClientRect();
      const bubble = bubbleRef.current?.getBoundingClientRect();
      if (!anchor || !bubble || anchor.width === 0) {
        setPos(null);
        return;
      }
      const centre = anchor.left + anchor.width / 2;
      const vw = window.innerWidth;
      const left = Math.min(Math.max(EDGE, centre - bubble.width / 2), vw - bubble.width - EDGE);
      setPos({ top: anchor.bottom + 12, left, arrow: centre - left });
    };
    place();
    const ro = new ResizeObserver(place);
    if (anchorRef.current) ro.observe(anchorRef.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [visible, anchorRef, signature]);

  if (!visible || typeof document === "undefined") return null;

  const lead = due[0];
  const amount = lead.record.progress.outstanding || lead.record.amount;
  const customer = lead.record.customer?.name || (isAr ? "عميل" : "a customer");
  const invoiceNo = lead.record.invoice?.invoice_number;
  const others = due.length - 1;
  const isToday = lead.bucket === "today";

  const dismiss = () => {
    writeDismissed(signature);
    setDismissed(signature);
  };

  const open = () => {
    dismiss();
    onOpen();
  };

  const Chevron = isAr ? ChevronLeft : ChevronRight;

  return createPortal(
    <div
      ref={bubbleRef}
      dir={isAr ? "rtl" : "ltr"}
      role="status"
      aria-live="polite"
      className={cn(
        "fixed z-[55] w-[min(21rem,calc(100vw-1.5rem))] transition-[opacity,transform] duration-300 ease-out",
        pos ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0",
      )}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
    >
      {/* سهم يشير إلى زر الإشعارات */}
      <span
        aria-hidden
        className="absolute -top-1.5 h-3 w-3 -translate-x-1/2 rotate-45 rounded-[3px] border-l border-t border-primary/30 bg-primary"
        style={{ left: pos?.arrow ?? 0 }}
      />
      <div className="relative overflow-hidden rounded-2xl border border-primary/30 bg-primary text-primary-foreground shadow-xl shadow-primary/25">
        <button
          type="button"
          onClick={open}
          data-native-title
          className="block w-full px-4 pb-3 pt-3.5 text-start outline-none transition-colors hover:bg-white/5 focus-visible:bg-white/10"
          aria-label={isAr ? "عرض تذكيرات السداد" : "View payment reminders"}
        >
          <span className="flex items-center gap-2 pe-7 text-[11px] font-semibold opacity-90">
            <span className="relative grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/15">
              <AlarmClock className="h-3.5 w-3.5" />
              <span
                className={cn(
                  "absolute -top-0.5 -end-0.5 h-2 w-2 rounded-full ring-2 ring-primary",
                  isToday ? "bg-amber-300" : "bg-rose-400",
                )}
              />
            </span>
            {isAr ? "تذكير سداد" : "Payment reminder"}
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-bold",
                isToday ? "bg-amber-300/20 text-amber-100" : "bg-rose-400/25 text-rose-50",
              )}
            >
              {isToday ? (isAr ? "اليوم" : "Today") : overdueLabel(lead.days, isAr)}
            </span>
          </span>

          <span className="mt-2 block text-[13px] leading-6">
            {isAr ? (
              <>
                {isToday ? "اليوم موعد سداد " : "فات موعد سداد "}
                <b className="whitespace-nowrap font-extrabold">{money(amount)}</b>
                {" مستحقة على العميل "}
                <b className="font-extrabold">{customer}</b>
              </>
            ) : (
              <>
                <b className="font-extrabold">{customer}</b>
                {isToday ? " is due to pay " : " was due to pay "}
                <b className="whitespace-nowrap font-extrabold">{money(amount)}</b>
                {isToday ? " today" : ""}
              </>
            )}
          </span>

          <span className="mt-2 flex items-center justify-between gap-2 border-t border-white/15 pt-2 text-[11px] opacity-85">
            <span className="truncate">
              {invoiceNo ? (isAr ? `فاتورة ${invoiceNo}` : `Invoice ${invoiceNo}`) : null}
              {invoiceNo && others > 0 ? " · " : null}
              {others > 0
                ? isAr
                  ? `و${num(others)} ${others === 1 ? "موعد آخر" : "مواعيد أخرى"} مستحقة`
                  : `+${num(others)} more due`
                : null}
            </span>
            <span className="flex shrink-0 items-center gap-0.5 font-semibold">
              {isAr ? "عرض التفاصيل" : "View details"}
              <Chevron className="h-3.5 w-3.5" />
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={dismiss}
          data-native-title
          aria-label={isAr ? "إخفاء التذكير" : "Dismiss reminder"}
          className="absolute end-2 top-2.5 grid h-6 w-6 place-items-center rounded-full opacity-75 transition hover:bg-white/15 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
