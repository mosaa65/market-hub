/**
 * تذكيرات الاستحقاق — منطق نقي بلا شبكة ولا React (قابل للاختبار).
 *
 * المفهوم: العميل وعد بسداد مبلغ (كامل المتبقي أو جزء منه) في تاريخ محدد.
 * التقدم لا يُخزن؛ يُشتق من مدفوع الفاتورة الحالي مقارنة بمدفوعها لحظة الوعد:
 *   collectedSince = max(0, paidNow − baselinePaid)
 *   outstanding    = min(amount − collectedSince, invoiceRemainingNow)
 * فإذا سجّل المستخدم سند قبض مرتبطاً بالفاتورة، يعرف السجل وحده أن الوعد تحقق.
 */

import { toDateKey, todayKey } from "@/lib/time/business-date";

export type ReminderAmountMode = "full" | "partial";
export type ReminderSourceKind = "sales_invoice" | "pos" | "milling";
export type ReminderStatus = "pending" | "completed" | "cancelled";

/** ما يحمله النموذج قبل حفظ المستند — لا يُرسل للخادم إلا بعد نجاح الفاتورة. */
export interface DueReminderDraft {
  dueDate: string; // YYYY-MM-DD
  mode: ReminderAmountMode;
  /** للمبلغ المحدد فقط؛ «كامل المتبقي» يُثبَّت من الخادم. */
  amount: number | null;
  note: string;
}

export type DueBucket = "overdue" | "today" | "soon" | "upcoming" | "settled" | "closed";

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** يضيف أياماً لتاريخ مجرد بالتوقيت المحلي (بلا انزياح UTC). */
export function addDaysKey(baseKey: string, days: number): string {
  const [y, m, d] = baseKey.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

/** عدد الأيام من «اليوم» حتى تاريخ الاستحقاق: سالب = متأخر. */
export function daysUntil(dueKey: string, today: string = todayKey()): number {
  const parse = (key: string) => {
    const [y, m, d] = key.split("-").map(Number);
    return Date.UTC(y, (m || 1) - 1, d || 1);
  };
  return Math.round((parse(dueKey) - parse(today)) / 86_400_000);
}

export interface ReminderProgressInput {
  amount: number;
  baselinePaid: number;
  invoiceTotal: number;
  invoicePaidNow: number;
  status: ReminderStatus;
}

export interface ReminderProgress {
  collectedSince: number;
  outstanding: number;
  invoiceRemaining: number;
  /** 0..1 نسبة ما تحقق من الوعد. */
  ratio: number;
  /** تحقق الوعد من سندات القبض دون إغلاقه يدوياً. */
  fulfilled: boolean;
}

export function computeReminderProgress(input: ReminderProgressInput): ReminderProgress {
  const amount = Math.max(0, round2(input.amount));
  const invoiceRemaining = Math.max(0, round2(input.invoiceTotal - input.invoicePaidNow));
  const collectedSince = Math.max(0, round2(input.invoicePaidNow - input.baselinePaid));
  const outstanding = Math.max(0, Math.min(round2(amount - collectedSince), invoiceRemaining));
  const ratio = amount > 0 ? Math.min(1, Math.max(0, (amount - outstanding) / amount)) : 1;
  return {
    collectedSince,
    outstanding,
    invoiceRemaining,
    ratio,
    fulfilled: outstanding <= 0.004,
  };
}

export function resolveDueBucket(
  status: ReminderStatus,
  dueKey: string,
  fulfilled: boolean,
  today: string = todayKey(),
): DueBucket {
  if (status !== "pending") return "closed";
  if (fulfilled) return "settled";
  const days = daysUntil(dueKey, today);
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  if (days <= 3) return "soon";
  return "upcoming";
}

/** وصف نسبي قصير: «اليوم» / «غداً» / «بعد ٥ أيام» / «متأخر ٣ أيام». */
export function describeDueDistance(days: number, isAr: boolean): string {
  if (isAr) {
    if (days === 0) return "يستحق اليوم";
    if (days === 1) return "غداً";
    if (days === -1) return "متأخر يوماً";
    if (days === 2) return "بعد يومين";
    if (days === -2) return "متأخر يومين";
    const n = Math.abs(days);
    const unit = n >= 3 && n <= 10 ? "أيام" : "يوماً";
    return days > 0 ? `بعد ${n} ${unit}` : `متأخر ${n} ${unit}`;
  }
  if (days === 0) return "Due today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "1 day overdue";
  return days > 0 ? `In ${days} days` : `${Math.abs(days)} days overdue`;
}

export interface DraftValidation {
  ok: boolean;
  message?: string;
}

export function validateDueReminderDraft(
  draft: DueReminderDraft,
  remaining: number,
  isAr: boolean,
  today: string = todayKey(),
): DraftValidation {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.dueDate)) {
    return { ok: false, message: isAr ? "اختر تاريخ الاستحقاق" : "Pick a due date" };
  }
  if (draft.dueDate < today) {
    return {
      ok: false,
      message: isAr ? "تاريخ الاستحقاق لا يكون قبل اليوم" : "The due date cannot be in the past",
    };
  }
  if (remaining <= 0) {
    return {
      ok: false,
      message: isAr ? "لا يوجد مبلغ متبقٍ للتذكير به" : "Nothing remains to remind about",
    };
  }
  if (draft.mode === "partial") {
    const amount = round2(Number(draft.amount ?? 0));
    if (!(amount > 0)) {
      return { ok: false, message: isAr ? "أدخل المبلغ المراد التذكير به" : "Enter the amount" };
    }
    if (amount > round2(remaining) + 0.004) {
      return {
        ok: false,
        message: isAr
          ? "المبلغ أكبر من المتبقي على الفاتورة"
          : "Amount exceeds the remaining balance",
      };
    }
  }
  return { ok: true };
}

/** المبلغ الذي سيُذكَّر به العميل فعلاً (يُعرض في الشريحة قبل الحفظ). */
export function draftReminderAmount(draft: DueReminderDraft, remaining: number): number {
  const rem = Math.max(0, round2(remaining));
  if (draft.mode === "full") return rem;
  return Math.min(rem, Math.max(0, round2(Number(draft.amount ?? 0))));
}

/** خيارات المدة السريعة بالأيام — الأكثر شيوعاً في الوعود بالسداد. */
export const QUICK_DUE_DAYS = [3, 7, 10, 15, 20, 30] as const;
