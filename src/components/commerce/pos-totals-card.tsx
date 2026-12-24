import type { ReactNode } from "react";

export interface PosTotalsRow {
  label: string;
  value: ReactNode;
  className?: string;
}

interface PosTotalsCardProps {
  /** سطر عدد البنود — اختياري (شاشة الطحن تخفيه لتصغير البطاقة). */
  countLabel?: string;
  count?: number;
  rows: PosTotalsRow[];
  totalLabel: string;
  total: ReactNode;
  showTotal?: boolean;
  /** صفوف فوق الإجمالي مباشرة (مثلاً المتبقي/المدفوع قبل الصافي) */
  highlightRows?: PosTotalsRow[];
}

export function PosTotalsCard({
  countLabel,
  count,
  rows,
  totalLabel,
  total,
  showTotal = true,
  highlightRows,
}: PosTotalsCardProps) {
  return (
    <section className="rounded-2xl border border-primary/20 bg-primary/[0.055] px-3 py-2 text-card-foreground shadow-sm dark:border-primary/30 dark:bg-primary/[0.12] sm:px-4 sm:py-3">
      {countLabel ? (
        <div className="flex items-center justify-between border-b border-primary/15 py-1.5 text-xs dark:border-primary/25">
          <span className="text-muted-foreground">{countLabel}</span>
          <span className="font-mono font-semibold [unicode-bidi:isolate]">{count}</span>
        </div>
      ) : null}
      {rows.map((row, index) => (
        <div
          key={`${row.label}-${index}`}
          className={`flex items-center justify-between gap-3 border-b border-primary/15 py-1.5 text-xs last:border-0 dark:border-primary/25 ${row.className ?? ""}`}
        >
          <span className="min-w-0 text-muted-foreground">{row.label}</span>
          <span className="shrink-0 font-mono font-medium [unicode-bidi:isolate]">{row.value}</span>
        </div>
      ))}
      {highlightRows?.map((row, index) => (
        <div
          key={`highlight-${row.label}-${index}`}
          className={`flex items-center justify-between gap-3 border-b border-primary/15 py-1.5 text-xs font-semibold dark:border-primary/25 ${row.className ?? ""}`}
        >
          <span className="min-w-0 text-muted-foreground">{row.label}</span>
          <span className="shrink-0 font-mono font-semibold [unicode-bidi:isolate]">
            {row.value}
          </span>
        </div>
      ))}
      {showTotal && (
        <div
          className={`flex items-center justify-between gap-3 text-base font-bold ${
            countLabel || rows.length > 0 || (highlightRows?.length ?? 0) > 0 ? "pt-2" : "py-0.5"
          }`}
        >
          <span>{totalLabel}</span>
          <span className="shrink-0 font-mono text-primary [unicode-bidi:isolate]">{total}</span>
        </div>
      )}
    </section>
  );
}
