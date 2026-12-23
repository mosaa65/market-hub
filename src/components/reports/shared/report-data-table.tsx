import { ArrowUpDown, ArrowUp, ArrowDown, Table2, Building2 } from "lucide-react";
import type { ReportColumnDefinition } from "@/lib/reports/types";
import { Ltr } from "@/components/ltr-value";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { formatAmountNumber } from "@/lib/format-preferences";
import { getCompanyCurrencySymbol } from "@/lib/format";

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
}

/** مفتاح إجمالي الخادم لكل عمود قابل للجمع؛ أول مفتاح موجود يُستخدم. */
const SERVER_TOTAL_KEYS: Record<string, string[]> = {
  gross_sales: ["grossSales"],
  discounts: ["itemDiscounts"],
  discount: ["itemDiscounts"],
  net_sales: ["netSales"],
  net_purchases: ["netPurchases"],
  // عمود «الإجمالي» في السجلات التفصيلية يشمل الضريبة؛ يقابله grandTotal لا الصافي.
  total: ["grandTotal", "totalValue"],
  total_with_tax: ["grandTotal"],
  additional_costs: ["additionalCosts"],
  inventory_cost: ["inventoryCost"],
  total_cost: ["totalCost"],
  line_cost: ["totalCost"],
  gross_margin: ["grossMargin"],
  margin_percentage: ["marginPercentage"],
  quantity: ["totalQuantity"],
  tax: ["totalTax"],
  invoice_count: ["invoiceCount"],
  gross_purchases: ["grossPurchases"],
  uncosted_lines: ["uncostedLines"],
  uncosted_net_sales: ["uncostedNetSales"],
};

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
}: ReportDataTableProps) {
  const { companyName } = useReportCompanyInfo();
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
            <span className="font-mono font-medium">{formatAmountNumber(num)}</span>{" "}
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
            <span className="font-mono font-medium">{formatAmountNumber(original)}</span>{" "}
            <span className="text-[10px] text-muted-foreground">{isForeign ? currency : unit}</span>
            {isForeign && (
              <>
                <span className="mx-1 text-[10px] text-muted-foreground">≈</span>
                <span className="font-mono">{formatAmountNumber(baseValue)}</span>{" "}
                <span className="text-[10px] text-muted-foreground">{unit}</span>
              </>
            )}
          </Ltr>
        );
      }
      case "percentage": {
        const num = Number(val);
        if (isNaN(num)) return String(val);
        return <Ltr className="font-mono">{num.toFixed(2)}%</Ltr>;
      }
      case "quantity": {
        const num = Number(val);
        if (isNaN(num)) return String(val);
        return (
          <Ltr>
            <span className="font-mono">{num.toLocaleString("en-US")}</span>{" "}
            {col.unit && <span className="text-[10px] text-muted-foreground">{col.unit}</span>}
          </Ltr>
        );
      }
      case "date": {
        const str = String(val);
        if (str.includes("T")) return str.split("T")[0];
        return str;
      }
      case "code":
        return <span className="font-mono text-xs">{String(val)}</span>;
      default:
        return String(val);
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

  return (
    <div className="w-full overflow-hidden rounded-xl border border-border bg-card shadow-xs">
      {/* ── Table Top Bar بتنسيق ألوان النظام ── */}
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Table2 className="h-4 w-4 text-primary" />
          <span className="text-xs sm:text-sm font-semibold tracking-tight text-foreground font-mono">
            جدول البيانات التفصيلية
          </span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground font-mono">
            {rows.length} سجل
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-primary" />
          {companyName && (
            <span className="text-xs sm:text-sm font-semibold text-foreground">{companyName}</span>
          )}
        </div>
      </div>

      {/* ── Responsive Table ── */}
      <div className="overflow-x-auto [scrollbar-width:thin]">
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="border-b border-border bg-muted/30 font-semibold text-foreground">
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

            {rows.map((row, rIdx) => (
              <tr
                key={row.id || row.invoice_item_id || row.invoice_id || rIdx}
                className="hover:bg-muted/40 transition-colors"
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
                      {formatCellValue(row[col.key], col, row)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>

          {hasAggregates && rows.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-border bg-muted/40 font-bold text-foreground">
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
