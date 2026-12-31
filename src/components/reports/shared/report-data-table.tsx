import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import type { ReportColumnDefinition, ReportDefinition } from "@/lib/reports/types";
import { useNavigate } from "@tanstack/react-router";
import { useNumberFormatSettings } from "@/hooks/use-number-format";
import { resolveRowLink, type ReportRowLink } from "@/lib/reports/row-link";
import { formatQuantity } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { formatBusinessDateTime } from "@/lib/time/business-date";
import { Ltr } from "@/components/ltr-value";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { formatAmountNumber } from "@/lib/format-preferences";
import {
  REPORT_BADGE_TONES,
  reportValueLabel,
  type ReportBadgeTone,
} from "@/lib/reports/labels-ar";

const BADGE_CLASS: Record<ReportBadgeTone, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  danger: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  info: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
};
import { getCompanyCurrencySymbol } from "@/lib/format";
import { SERVER_TOTAL_KEYS } from "@/lib/reports/export/server-totals";

interface ReportDataTableProps {
  columns: ReportColumnDefinition[];
  rows: Record<string, any>[];
  sortField?: string;
  sortOrder?: "asc" | "desc";
  onSort?: (field: string) => void;
  loading?: boolean;
  currencySymbol?: string;
  /** إجماليات الخادم لكل البيانات المفلترة (لا للصفحة الحالية فقط). */
  totals?: Record<string, number | null>;
  /** عدد كل صفوف التقرير بعد الفلترة، لمعرفة هل الصفحة الحالية هي كل البيانات. */
  totalRowCount?: number;
  /**
   * صفوف ثابتة قبل البيانات وبعدها (رصيد أول المدة وآخرها في كشف الحركة).
   * `label` يُكتب في أول عمود، وبقية القيم تُنسّق كأعمدة الجدول.
   */
  leadingRows?: ReportEdgeRow[];
  trailingRows?: ReportEdgeRow[];
  /** التقرير الذي يحدد وجهة النقر على الصف (فاتورة، كشف حساب، كشف صنف). */
  drillFrom?: Pick<ReportDefinition, "id" | "domain" | "dataSourceName" | "drillDown">;
  /** تنسيق مخصص اختياري لبعض الخلايا (مثل روابط المستندات وتمييز الوارد/الصادر). */
  renderCell?: (
    col: ReportColumnDefinition,
    row: Record<string, any>,
    fallback: ReactNode,
  ) => ReactNode;
  /** فتح تفاصيل الصف عند النقر (في حال عدم وجود drillFrom). */
  onRowClick?: (row: Record<string, any>) => void;
}

export interface ReportEdgeRow {
  key: string;
  label: string;
  values: Record<string, unknown>;
}

export function ReportDataTable({
  columns,
  rows,
  sortField,
  sortOrder,
  onSort,
  loading,
  currencySymbol = getCompanyCurrencySymbol(),
  totals,
  totalRowCount,
  leadingRows = [],
  trailingRows = [],
  drillFrom,
  renderCell,
  onRowClick,
}: ReportDataTableProps) {
  const navigate = useNavigate();
  // يعاد رسم الأرقام فور تغيير دقة العرض أو نمط الأرقام في الإعدادات.
  useNumberFormatSettings();
  const openRow = (link: ReportRowLink) =>
    void navigate({
      to: link.to as never,
      params: link.params as never,
      search: link.search as never,
    });
  // العملة الأساسية تُقرأ من إعدادات المنشأة؛ مبدّل عرض تقارير الأموال يعتمدها
  // للتحقق من كون عملة المستند أجنبية (لعرض «أصلي ≈ أساسي»).
  const { currencyCode: baseCurrencyCode } = useCompanyCurrency();
  const visibleColumns = columns;
  const hasAggregates = visibleColumns.some((col) => col.aggregate);

  function formatCellValue(val: any, col: ReportColumnDefinition, row?: Record<string, any>) {
    if (val === undefined || val === null || val === "") {
      return <span className="text-muted-foreground/50">—</span>;
    }

    const unit = col.unit || currencySymbol;

    switch (col.dataType) {
      case "money": {
        const num = Number(val);
        if (isNaN(num)) return String(val);
        return (
          <Ltr>
            <span className="font-mono font-medium">{toSystemDigits(formatAmountNumber(num))}</span>{" "}
            <span className="text-[10px] text-muted-foreground">{unit}</span>
          </Ltr>
        );
      }
      case "money_pair": {
        // بند 14.6 — عرض «أصلي ≈ أساسي»: القيمة الأصلية بعملة المستند، ويُشتق
        // الأساسي منها (أصلي × سعر الصرف) ويُعرض بجانبها عند اختلاف العملة.
        const original = Number(val);
        if (isNaN(original)) return String(val);
        const currency = String((col.currencyKey ? row?.[col.currencyKey] : null) ?? "")
          .trim()
          .toUpperCase();
        const rate = Number(col.rateKey ? row?.[col.rateKey] : 1) || 1;
        const isForeign = Boolean(currency) && currency !== baseCurrencyCode;
        const baseValue = Math.round(original * rate * 100) / 100;
        return (
          <Ltr>
            <span className="font-mono font-medium">
              {toSystemDigits(formatAmountNumber(original))}
            </span>{" "}
            <span className="text-[10px] text-muted-foreground">{isForeign ? currency : unit}</span>
            {isForeign && (
              <>
                <span className="mx-1 text-[10px] text-muted-foreground">≈</span>
                <span className="font-mono">
                  {toSystemDigits(formatAmountNumber(baseValue))}
                </span>{" "}
                <span className="text-[10px] text-muted-foreground">{unit}</span>
              </>
            )}
          </Ltr>
        );
      }
      case "percentage": {
        const num = Number(val);
        if (isNaN(num)) return String(val);
        return (
          <Ltr className="font-mono">
            {toSystemDigits(formatAmountNumber(num, { maxDecimals: 2 }))}%
          </Ltr>
        );
      }
      case "quantity": {
        const num = Number(val);
        if (isNaN(num)) return String(val);
        return (
          <Ltr>
            <span className="font-mono">{formatQuantity(num)}</span>{" "}
            {col.unit && <span className="text-[10px] text-muted-foreground">{col.unit}</span>}
          </Ltr>
        );
      }
      case "date": {
        const str = String(val);
        if (str.includes("T")) return formatBusinessDateTime(str, { includeSeconds: false }).date;
        return formatBusinessDateTime(str, { includeSeconds: false }).date;
      }
      case "datetime": {
        const formatted = formatBusinessDateTime(String(val), {
          includeSeconds: true,
          isRtl: true,
        });
        return <Ltr className="font-mono text-[11px]">{toSystemDigits(formatted.full)}</Ltr>;
      }
      case "status_badge": {
        const tone = REPORT_BADGE_TONES[String(val)] ?? "neutral";
        return (
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${BADGE_CLASS[tone]}`}
          >
            {reportValueLabel(col.key, val, col.valueMap)}
          </span>
        );
      }
      case "code":
        return <span className="font-mono text-xs">{String(val)}</span>;
      default:
        return reportValueLabel(col.key, val, col.valueMap);
    }
  }

  // الصفحة الحالية تمثل كل البيانات فقط إذا لم يوجد غيرها؛ وإلا فجمعها محليًا يعطي
  // إجمالي الصفحة باسم «الإجمالي» وهو رقم مضلل.
  const pageIsAllRows = totalRowCount == null || rows.length >= totalRowCount;

  function serverTotal(key: string): number | undefined {
    for (const metricKey of SERVER_TOTAL_KEYS[key] ?? []) {
      const value = totals?.[metricKey];
      if (typeof value === "number" && Number.isFinite(value)) return value;
    }
    return undefined;
  }

  function calculateAggregate(col: ReportColumnDefinition) {
    if (!col.aggregate || col.aggregate === "none") return "";

    if (col.aggregate === "sum") {
      const fromServer = serverTotal(col.key);
      if (fromServer !== undefined) return formatCellValue(fromServer, col);
      if (!pageIsAllRows || col.key === "invoice_count") {
        return <span className="text-muted-foreground/50">—</span>;
      }
      const sum = rows.reduce((total, row) => total + (Number(row[col.key]) || 0), 0);
      return formatCellValue(Math.round(sum * 1000) / 1000, col);
    }
    if (col.aggregate === "avg") {
      if (!pageIsAllRows) return <span className="text-muted-foreground/50">—</span>;
      const nums = rows.map((row) => Number(row[col.key]) || 0);
      const avg = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
      return formatCellValue(avg, col);
    }
    if (col.aggregate === "count") {
      return (
        <Ltr className="font-mono">
          {totalRowCount ?? rows.length}{" "}
          <span className="text-[10px] text-muted-foreground">سجل</span>
        </Ltr>
      );
    }

    return "";
  }

  function renderEdgeRow(edge: ReportEdgeRow) {
    return (
      <tr key={edge.key} className="bg-primary/5 font-semibold text-foreground">
        {visibleColumns.map((col, idx) => (
          <td
            key={col.key}
            className={`py-2.5 px-3 whitespace-nowrap tabular-nums ${
              col.align === "left"
                ? "text-left"
                : col.align === "center"
                  ? "text-center"
                  : "text-right"
            }`}
          >
            {idx === 0
              ? edge.label
              : edge.values[col.key] === undefined
                ? null
                : formatCellValue(edge.values[col.key], col)}
          </td>
        ))}
      </tr>
    );
  }

  return (
    <div className="w-full rounded-xl border border-border bg-card shadow-xs">
      {/* ── Responsive Table ── */}
      {/* التمرير داخل الجدول بارتفاع ما تبقى تحت شريط الأدوات، فيبقى رأسه ظاهرًا
          (التمرير الأفقي يمنع التصاق الرأس بمنطقة الصفحة نفسها). */}
      <div className="max-h-[calc(100dvh-4rem-var(--report-toolbar-h,3.5rem)-2rem)] overflow-auto rounded-xl [scrollbar-width:thin]">
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="sticky top-0 z-10 border-b border-border bg-muted font-semibold text-foreground shadow-[0_1px_0_var(--border)]">
              {visibleColumns.map((col) => {
                const isSorted = sortField === col.key;
                const alignClass =
                  col.align === "left"
                    ? "text-left"
                    : col.align === "center"
                      ? "text-center"
                      : "text-right";

                return (
                  <th
                    key={col.key}
                    onClick={() => onSort?.(col.key)}
                    aria-sort={
                      isSorted ? (sortOrder === "asc" ? "ascending" : "descending") : "none"
                    }
                    className={`py-2.5 px-3 whitespace-nowrap select-none ${alignClass} ${
                      onSort ? "cursor-pointer hover:text-foreground transition-colors" : ""
                    }`}
                  >
                    <div
                      className={`inline-flex items-center gap-1.5 ${
                        col.align === "left" ? "flex-row-reverse" : ""
                      }`}
                    >
                      <span>{col.labelAr}</span>
                      {onSort && (
                        <span className="text-muted-foreground">
                          {isSorted ? (
                            sortOrder === "asc" ? (
                              <ArrowUp className="h-3 w-3 text-primary" />
                            ) : (
                              <ArrowDown className="h-3 w-3 text-primary" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 opacity-40" />
                          )}
                        </span>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-border">
            {loading &&
              rows.length === 0 &&
              Array.from({ length: 6 }).map((_, rowIndex) => (
                <tr key={`skeleton-${rowIndex}`} className="animate-pulse">
                  {visibleColumns.map((column) => (
                    <td key={column.key} className="p-3">
                      <div className="h-4 min-w-20 rounded bg-muted" />
                    </td>
                  ))}
                </tr>
              ))}

            {rows.length > 0 && leadingRows.map(renderEdgeRow)}

            {rows.map((row, rIdx) => {
              const link = drillFrom ? resolveRowLink(drillFrom, row) : null;
              const interactive = Boolean(link || onRowClick);
              return (
                <tr
                  key={row.id || row.invoice_item_id || row.invoice_id || rIdx}
                  className={`transition-colors hover:bg-muted/40 ${interactive ? "cursor-pointer focus-visible:bg-muted/60 focus-visible:outline-none" : ""}${row.is_cancelled_excluded ? " opacity-60 line-through" : ""}`}
                  {...(interactive
                    ? {
                        tabIndex: 0,
                        role: link ? "link" : "button",
                        title: link ? link.label : "عرض تفاصيل الحركة",
                        "aria-label": link ? link.label : "عرض تفاصيل الحركة",
                        onClick: (event: MouseEvent<HTMLTableRowElement>) => {
                          // تحديد نص الخلية للنسخ لا يفتح المستند.
                          if (window.getSelection()?.toString()) return;
                          if (event.defaultPrevented) return;
                          if (link) openRow(link);
                          else onRowClick?.(row);
                        },
                        onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
                          if (event.key === "Enter") {
                            if (link) openRow(link);
                            else onRowClick?.(row);
                          }
                        },
                      }
                    : {})}
                >
                  {visibleColumns.map((col) => {
                    const alignClass =
                      col.align === "left"
                        ? "text-left font-mono"
                        : col.align === "center"
                          ? "text-center"
                          : "text-right";

                    return (
                      <td
                        key={col.key}
                        className={`py-2.5 px-3 whitespace-nowrap tabular-nums ${alignClass}`}
                      >
                        {renderCell
                          ? renderCell(col, row, formatCellValue(row[col.key], col, row))
                          : formatCellValue(row[col.key], col, row)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}

            {rows.length > 0 && trailingRows.map(renderEdgeRow)}
          </tbody>

          {hasAggregates && rows.length > 0 && (
            <tfoot>
              <tr className="sticky bottom-0 border-t-2 border-border bg-muted font-bold text-foreground">
                {visibleColumns.map((col, idx) => {
                  const alignClass =
                    col.align === "left"
                      ? "text-left font-mono"
                      : col.align === "center"
                        ? "text-center"
                        : "text-right";

                  return (
                    <td key={col.key} className={`py-2.5 px-3 whitespace-nowrap ${alignClass}`}>
                      {idx === 0 && !col.aggregate ? "الإجمالي" : calculateAggregate(col)}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
