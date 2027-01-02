/**
 * دوال مساعدة نقية لفرز وتصدير قائمة التنبيهات وعرض وقت آخر فحص.
 */

import type { ExportColumn } from "@/lib/excel-export";
import type { AlertKind, AlertSeverity } from "./alert-filters";

export const ALERT_SORT_KEYS = [
  "severity_desc",
  "date_desc",
  "date_asc",
  "amount_desc",
  "title_asc",
] as const;

export type AlertSortKey = (typeof ALERT_SORT_KEYS)[number];

export interface SortableAlert {
  id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  sub: string;
  meta?: string;
  date?: string;
  balanceAmount?: number;
  numericValue?: number;
}

export function severityRank(severity: AlertSeverity): number {
  switch (severity) {
    case "danger":
      return 3;
    case "warn":
      return 2;
    default:
      return 1;
  }
}

export function extractAlertNumericValue(
  alert: Pick<SortableAlert, "numericValue" | "balanceAmount" | "meta">,
): number {
  if (typeof alert.numericValue === "number" && Number.isFinite(alert.numericValue)) {
    return Math.abs(alert.numericValue);
  }
  if (typeof alert.balanceAmount === "number" && Number.isFinite(alert.balanceAmount)) {
    return Math.abs(alert.balanceAmount);
  }
  if (!alert.meta) return 0;
  const normalized = alert.meta
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/,/g, "");
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!match) return 0;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? Math.abs(parsed) : 0;
}

function compareDateAsc(a?: string, b?: string): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.localeCompare(b);
}

function compareDateDesc(a?: string, b?: string): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return b.localeCompare(a);
}

export function sortAlerts<T extends SortableAlert>(
  alerts: readonly T[],
  sortKey: AlertSortKey,
): T[] {
  const list = [...alerts];
  list.sort((a, b) => {
    switch (sortKey) {
      case "severity_desc": {
        const diff = severityRank(b.severity) - severityRank(a.severity);
        if (diff !== 0) return diff;
        const dateDiff = compareDateDesc(a.date, b.date);
        if (dateDiff !== 0) return dateDiff;
        return extractAlertNumericValue(b) - extractAlertNumericValue(a);
      }
      case "date_desc": {
        const diff = compareDateDesc(a.date, b.date);
        if (diff !== 0) return diff;
        return severityRank(b.severity) - severityRank(a.severity);
      }
      case "date_asc": {
        const diff = compareDateAsc(a.date, b.date);
        if (diff !== 0) return diff;
        return severityRank(b.severity) - severityRank(a.severity);
      }
      case "amount_desc": {
        const diff = extractAlertNumericValue(b) - extractAlertNumericValue(a);
        if (diff !== 0) return diff;
        return severityRank(b.severity) - severityRank(a.severity);
      }
      case "title_asc":
        return a.title.localeCompare(b.title, "ar");
    }
  });
  return list;
}

export function buildAlertExportPayload<T extends SortableAlert>(
  alerts: readonly T[],
  options: {
    isAr: boolean;
    getKindLabel: (kind: AlertKind) => string;
    getSeverityLabel: (severity: AlertSeverity) => string;
    getStatusLabel: (alertId: string) => string;
  },
): {
  columns: ExportColumn[];
  rows: Record<string, string | number | null | undefined>[];
} {
  const { isAr, getKindLabel, getSeverityLabel, getStatusLabel } = options;
  const columns: ExportColumn[] = [
    { key: "title", header: isAr ? "التنبيه" : "Alert", format: "text" },
    { key: "kind", header: isAr ? "النوع" : "Type", format: "text" },
    { key: "severity", header: isAr ? "الخطورة" : "Severity", format: "text" },
    { key: "details", header: isAr ? "التفاصيل" : "Details", format: "text" },
    { key: "value", header: isAr ? "القيمة / المؤشر" : "Value / Indicator", format: "text" },
    { key: "date", header: isAr ? "آخر حركة" : "Last activity", format: "text" },
    { key: "status", header: isAr ? "الحالة" : "Status", format: "text" },
  ];

  const rows = alerts.map((a) => ({
    title: a.title,
    kind: getKindLabel(a.kind),
    severity: getSeverityLabel(a.severity),
    details: a.sub,
    value: a.meta ?? "",
    date: a.date ?? "",
    status: getStatusLabel(a.id),
  }));

  return { columns, rows };
}

export function formatLastCheckedLabel(timestampMs: number | null | undefined, isAr: boolean): string {
  if (!timestampMs || timestampMs <= 0) return "";
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return isAr ? `آخر فحص: ${hh}:${mm}` : `Last check: ${hh}:${mm}`;
}
