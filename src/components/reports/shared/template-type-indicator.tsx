import React from "react";
import { Table2, BarChart3 } from "lucide-react";
import type { ReportViewTemplateType } from "@/lib/reports/types";

export interface TemplateTypeIndicatorProps {
  currentView?: ReportViewTemplateType;
  onViewChange?: (view: ReportViewTemplateType) => void;
  className?: string;
}

/**
 * مبدّل طريقة العرض: جدول التقرير أو الرسم البياني.
 *
 * التجميع ثابت من تعريف التقرير، فلا يوجد خيار «عرض تفصيلي» داخل تقرير تجميعي:
 * من يريد البنود يفتح تقرير السجل من القائمة الجانبية.
 */
export function TemplateTypeIndicator({
  currentView = "detailed_table",
  onViewChange,
  className,
}: TemplateTypeIndicatorProps) {
  const normalizedCurrent = currentView === "chart" ? "chart" : "table";

  const items: {
    id: "table" | "chart";
    view: ReportViewTemplateType;
    icon: React.ComponentType<{ className?: string }>;
    label: string;
  }[] = [
    { id: "table", view: "detailed_table", icon: Table2, label: "عرض الجدول" },
    { id: "chart", view: "chart", icon: BarChart3, label: "عرض الرسم البياني" },
  ];

  return (
    <div
      className={`inline-flex items-center gap-1 rounded-lg border border-border bg-card p-0.5 shadow-2xs ${className || ""}`}
      role="group"
      aria-label="طريقة عرض التقرير"
    >
      {items.map((item) => {
        const isActive = normalizedCurrent === item.id;
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onViewChange?.(item.view)}
            title={item.label}
            aria-label={item.label}
            aria-pressed={isActive}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-all duration-150 ${
              isActive
                ? "bg-primary text-primary-foreground font-bold shadow-xs"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        );
      })}
    </div>
  );
}
