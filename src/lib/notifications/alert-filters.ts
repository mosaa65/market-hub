/**
 * منطق تصفية وحساب عدّادات التنبيهات (دوال نقية قابلة للاختبار).
 */

export type AlertKind =
  | "negative"
  | "out"
  | "low"
  | "expiry"
  | "stagnant"
  | "debt_c"
  | "debt_s"
  | "cash_variance"
  | "cash_low"
  | "invoice_audit"
  | "backup_due";

export type AlertSeverity = "danger" | "warn" | "info";

export type AlertLimitFilter =
  | "all"
  | "credit_over"
  | "safety"
  | "out"
  | "negative"
  | "expiring"
  | "stagnant"
  | "cash_alert"
  | "invoice_audit";

export type NotificationsTab =
  | "all"
  | "danger"
  | "stock"
  | "finance"
  | "audit"
  | "backup"
  | "due";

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
  audit: number;
  backup: number;
}

export function isStockAlertKind(kind: AlertKind): boolean {
  return (
    kind === "negative" ||
    kind === "out" ||
    kind === "low" ||
    kind === "expiry" ||
    kind === "stagnant"
  );
}

export function isFinanceAlertKind(kind: AlertKind): boolean {
  return (
    kind === "debt_c" ||
    kind === "debt_s" ||
    kind === "cash_variance" ||
    kind === "cash_low"
  );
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
    case "expiring":
      return alert.kind === "expiry";
    case "stagnant":
      return alert.kind === "stagnant";
    case "cash_alert":
      return alert.kind === "cash_variance" || alert.kind === "cash_low";
    case "invoice_audit":
      return alert.kind === "invoice_audit";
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
      return isStockAlertKind(alert.kind);
    case "finance":
      return isFinanceAlertKind(alert.kind);
    case "audit":
      return alert.kind === "invoice_audit";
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
    stock: alerts.filter((a) => isStockAlertKind(a.kind)).length,
    finance: alerts.filter((a) => isFinanceAlertKind(a.kind)).length,
    audit: alerts.filter((a) => a.kind === "invoice_audit").length,
    backup: alerts.filter((a) => a.kind === "backup_due").length,
  };
}
