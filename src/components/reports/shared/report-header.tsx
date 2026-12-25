import React from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ReportDefinition } from "@/lib/reports/types";

interface ReportHeaderProps {
  definition: ReportDefinition;
  companyName?: string;
  costBasisNotice?: "ACTUAL" | "REFERENCE_ONLY" | "MIXED";
  /** عدد البنود التي لم تُحسب تكلفتها (تُستبعد من الربح بدل اعتبارها صفرًا). */
  uncostedLines?: number;
  /** عناصر في طرف الرأس (حفظ التقرير، التقارير المحفوظة). */
  actions?: React.ReactNode;
}

export function ReportHeader({
  definition,
  companyName,
  costBasisNotice,
  uncostedLines,
  actions,
}: ReportHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-border px-1 pb-2.5 sm:px-2">
      <div className="flex items-center gap-2.5 flex-wrap">
        <h1 className="text-sm sm:text-base font-bold tracking-tight text-foreground">
          {definition.titleAr}
        </h1>
        <span className="text-[11px] text-muted-foreground font-mono">({definition.titleEn})</span>

        {costBasisNotice === "ACTUAL" && (
          <Badge
            variant="outline"
            className="gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] py-0"
          >
            <ShieldCheck className="h-3 w-3" />
            تكلفة محققة (Actual)
          </Badge>
        )}
        {costBasisNotice === "MIXED" && (
          <Badge
            variant="outline"
            className="gap-1 border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[10px] py-0"
            title="بنود بلا تكلفة محسوبة: استُبعدت من الربح والهامش ولم تُحسب تكلفتها صفرًا"
          >
            <ShieldAlert className="h-3 w-3" />
            {uncostedLines
              ? `${uncostedLines} بند بلا تكلفة محسوبة`
              : "بعض البنود بلا تكلفة محسوبة"}
          </Badge>
        )}
        {costBasisNotice === "REFERENCE_ONLY" && (
          <Badge
            variant="outline"
            className="gap-1 border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[10px] py-0"
          >
            <ShieldAlert className="h-3 w-3" />
            التكلفة غير محسوبة
          </Badge>
        )}
      </div>

      <div className="flex items-center gap-2">
        {companyName && (
          <span className="hidden text-xs font-semibold text-muted-foreground sm:inline">
            {companyName}
          </span>
        )}
        {actions}
      </div>
    </div>
  );
}
