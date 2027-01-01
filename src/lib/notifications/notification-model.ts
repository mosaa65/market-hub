/**
 * نموذج مركز الإشعارات: نوع التنبيه الموحّد، القنوات، والعدّادات المحسوبة
 * في مرور واحد على القائمة (دوال نقية قابلة للاختبار).
 */

import type { AlertKind, AlertSeverity, NotificationsTab } from "./alert-filters";

export interface AlertItem {
  id: string;
  kind: AlertKind;
  title: string;
  sub: string;
  meta?: string;
  severity: AlertSeverity;
  actionUrl: string;
  /** معاملات الرابط، مثل الصنف المطلوب شراؤه في فاتورة المشتريات. */
  actionSearch?: Record<string, string>;
  actionLabel: string;
  isBackupReminder?: boolean;
  /** يوم آخر حركة أو تحديث مرتبط بالتنبيه (YYYY-MM-DD). */
  date?: string;
  /** العميل تجاوز حده الائتماني. */
  overLimit?: boolean;
  /** معرّف الصنف لتحديد عدة نواقص وإنشاء مسودة فاتورة شراء مجمّعة. */
  productId?: string;
  /** رمز الصنف إن وجد. */
  sku?: string | null;
  /** بيانات العميل لإرسال تذكير واتساب مباشر. */
  customerPhone?: string | null;
  balanceAmount?: number;
  creditLimitAmount?: number;
  /** الكمية الحالية وحد الأمان لرسم مقياس المخزون. */
  quantity?: number;
  minStock?: number;
  /** أيام الركود أو الأيام المتبقية على انتهاء الصلاحية. */
  days?: number;
  /** قيمة رقمية للفرز حسب القيمة. */
  numericValue?: number;
}

/**
 * قنوات مركز الإشعارات. القنوات القديمة (finance) تبقى صالحة في الروابط.
 */
export type NotificationChannel =
  | "all"
  | "danger"
  | "due"
  | "stock"
  | "expiry"
  | "stagnant"
  | "receivables"
  | "payables"
  | "cash"
  | "finance"
  | "audit"
  | "backup";

export const NOTIFICATION_CHANNELS: readonly NotificationChannel[] = [
  "all",
  "danger",
  "due",
  "stock",
  "expiry",
  "stagnant",
  "receivables",
  "payables",
  "cash",
  "finance",
  "audit",
  "backup",
];

export function isNotificationChannel(value: unknown): value is NotificationChannel {
  return typeof value === "string" && (NOTIFICATION_CHANNELS as readonly string[]).includes(value);
}

/** تحويل تبويبات الصفحة القديمة إلى القنوات الجديدة (توافق الروابط). */
export function channelFromTab(tab: NotificationsTab | NotificationChannel): NotificationChannel {
  return tab;
}

export function matchesChannel(
  alert: Pick<AlertItem, "kind" | "severity">,
  channel: NotificationChannel,
): boolean {
  switch (channel) {
    case "all":
      return true;
    case "danger":
      return alert.severity === "danger";
    case "due":
      return false;
    case "stock":
      return alert.kind === "negative" || alert.kind === "out" || alert.kind === "low";
    case "expiry":
      return alert.kind === "expiry";
    case "stagnant":
      return alert.kind === "stagnant";
    case "receivables":
      return alert.kind === "debt_c";
    case "payables":
      return alert.kind === "debt_s";
    case "cash":
      return alert.kind === "cash_variance" || alert.kind === "cash_low";
    case "finance":
      return (
        alert.kind === "debt_c" ||
        alert.kind === "debt_s" ||
        alert.kind === "cash_variance" ||
        alert.kind === "cash_low"
      );
    case "audit":
      return alert.kind === "invoice_audit";
    case "backup":
      return alert.kind === "backup_due";
  }
}

export interface ChannelCount {
  total: number;
  danger: number;
  warn: number;
  unread: number;
}

export type ChannelCounts = Record<NotificationChannel, ChannelCount>;

function emptyCount(): ChannelCount {
  return { total: 0, danger: 0, warn: 0, unread: 0 };
}

/** عدّادات كل القنوات في مرور واحد على القائمة بدل فلترة متكررة لكل قناة. */
export function computeChannelCounts(
  alerts: readonly Pick<AlertItem, "id" | "kind" | "severity">[],
  isRead: (id: string) => boolean = () => false,
): ChannelCounts {
  const counts = Object.fromEntries(
    NOTIFICATION_CHANNELS.map((c) => [c, emptyCount()]),
  ) as ChannelCounts;
  for (const alert of alerts) {
    const unread = !isRead(alert.id);
    for (const channel of NOTIFICATION_CHANNELS) {
      if (channel === "due" || !matchesChannel(alert, channel)) continue;
      const c = counts[channel];
      c.total += 1;
      if (alert.severity === "danger") c.danger += 1;
      else if (alert.severity === "warn") c.warn += 1;
      if (unread) c.unread += 1;
    }
  }
  return counts;
}

export interface HealthInput {
  danger: number;
  warn: number;
  info: number;
  /** مواعيد سداد مستحقة اليوم أو متأخرة. */
  dueUrgent?: number;
}

/**
 * مؤشر صحة تشغيلية من 0 إلى 100: كل تنبيه حرج يخصم أكثر من التحذير،
 * والخصم متناقص (لوغاريتمي) حتى لا ينهار المؤشر مع مئات الأصناف الناقصة.
 */
export function computeHealthScore(input: HealthInput): number {
  const weight = (n: number, per: number, cap: number) =>
    Math.min(cap, n <= 0 ? 0 : per * Math.log2(1 + n));
  const penalty =
    weight(input.danger, 9, 55) +
    weight(input.warn, 4, 25) +
    weight(input.info, 1.2, 8) +
    weight(input.dueUrgent ?? 0, 5, 20);
  return Math.max(0, Math.min(100, Math.round(100 - penalty)));
}

export type HealthLevel = "excellent" | "good" | "attention" | "critical";

export function healthLevel(score: number): HealthLevel {
  if (score >= 90) return "excellent";
  if (score >= 70) return "good";
  if (score >= 45) return "attention";
  return "critical";
}

/** تجميع التنبيهات في أقسام زمنية لعرض السجل كخط زمني. */
export type TimelineBucket = "today" | "yesterday" | "week" | "month" | "older" | "undated";

export function timelineBucket(date: string | undefined, today: string): TimelineBucket {
  if (!date) return "undated";
  const a = Date.parse(`${date}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return "undated";
  const diff = Math.round((b - a) / 86_400_000);
  if (diff <= 0) return "today";
  if (diff === 1) return "yesterday";
  if (diff <= 7) return "week";
  if (diff <= 30) return "month";
  return "older";
}
