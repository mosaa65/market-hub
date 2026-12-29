/**
 * منطق تصفية وحساب عدّادات التنبيهات (دوال نقية قابلة للاختبار).
 */
export type AlertKind = "negative" | "out" | "low" | "debt_c" | "debt_s" | "backup_due";
export type AlertSeverity = "danger" | "warn" | "info";
export type AlertLimitFilter = "all" | "credit_over" | "safety" | "out" | "negative";
export type NotificationsTab = "all" | "danger" | "stock" | "finance" | "backup" | "due";

export interface AlertFilterPeriod {
  from: string;
  to: string;
}

export interface FilterableAlert {
  id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  sub: string;
  meta?: string;
  date?: string;
  overLimit?: boolean;
}

export interface AlertCounts {
  total: number;
  danger: number;
  stock: number;
  finance: number;
  backup: number;
}

/**
 * يستخرج يوم YYYY-MM-DD من قيمة تاريخ أو طابع زمني.
 * التاريخ المجرد (YYYY-MM-DD) يُعاد كما هو لتفادي انزياح المنطقة الزمنية.
 */
export function normalizeAlertDay(
  value: string | null | undefined,
  toLocalDay: (date: Date) => string,
): string | undefined {
  if (!value) return undefined;
  const trimmed = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? undefined : toLocalDay(d);
}

/** يتحقق من وقوع التنبيه ضمن الفترة المختارة. عند تفعيل الفترة لا تمر التنبيهات بلا تاريخ بصمت. */
export function matchesAlertPeriod(
  alert: Pick<FilterableAlert, "date">,
  period: AlertFilterPeriod,
): boolean {
  const from = period.from.trim();
  const to = period.to.trim();
  if (!from && !to) return true;
  if (!alert.date) return false;
  if (from && alert.date < from) return false;
  if (to && alert.date > to) return false;
  return true;
}

export function matchesAlertLimit(
  alert: Pick<FilterableAlert, "kind" | "overLimit">,
  limit: AlertLimitFilter,
): boolean {
  switch (limit) {
    case "credit_over":
      return alert.kind === "debt_c" && Boolean(alert.overLimit);
    case "safety":
      return alert.kind === "low";
    case "out":
      return alert.kind === "out";
    case "negative":
      return alert.kind === "negative";
    default:
      return true;
  }
}

export function matchesAlertTab(
  alert: Pick<FilterableAlert, "kind" | "severity">,
  tab: NotificationsTab,
): boolean {
  switch (tab) {
    case "danger":
      return alert.severity === "danger";
    case "stock":
      return alert.kind === "negative" || alert.kind === "out" || alert.kind === "low";
    case "finance":
      return alert.kind === "debt_c" || alert.kind === "debt_s";
    case "backup":
      return alert.kind === "backup_due";
    case "due":
      return false;
    default:
      return true;
  }
}

export function matchesAlertSearch(
  alert: Pick<FilterableAlert, "title" | "sub" | "meta">,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    alert.title.toLowerCase().includes(q) ||
    alert.sub.toLowerCase().includes(q) ||
    Boolean(alert.meta && alert.meta.toLowerCase().includes(q))
  );
}

export function computeAlertCounts(alerts: readonly FilterableAlert[]): AlertCounts {
  return {
    total: alerts.length,
    danger: alerts.filter((a) => a.severity === "danger").length,
    stock: alerts.filter((a) => a.kind === "negative" || a.kind === "out" || a.kind === "low")
      .length,
    finance: alerts.filter((a) => a.kind === "debt_c" || a.kind === "debt_s").length,
    backup: alerts.filter((a) => a.kind === "backup_due").length,
  };
}
