import React from "react";
import { useReportUrlState } from "./shared/use-report-url-state";
import type { ReportDefinition, ReportViewTemplateType } from "@/lib/reports/types";
import { DetailedTableTemplate } from "./templates/detailed-table-template";
import { GroupedRankingTemplate } from "./templates/grouped-ranking-template";
import { ChartReportTemplate } from "./templates/chart-report-template";
import { ReportEmptyState } from "./shared/report-states";
import { isReportAvailable } from "@/lib/reports/availability";

interface ReportTemplateRendererProps {
  definition: ReportDefinition;
  onSelectReport?: (reportId: string) => void;
  activeView?: ReportViewTemplateType;
  onViewChange?: (view: ReportViewTemplateType) => void;
}

/**
 * نقطة العرض المركزية للتقارير:
 * تدعم 3 قوالب عرض رئيسية فقط:
 * 1. قالب الجدول التفصيلي (detailed_table)
 * 2. قالب التجميع (grouped / grouped_ranking)
 * 3. قالب الرسم البياني (chart)
 * مع إمكانية التبديل اللحظي بينها عبر الأيقونات المصغرة،
 * وتمييز القوالب التجميعية المخصصة متعددة الطرق.
 */
export function ReportTemplateRenderer({
  definition,
  onSelectReport,
  activeView: controlledActiveView,
  onViewChange: controlledOnViewChange,
}: ReportTemplateRendererProps) {
  // تحديد القالب المبدئي من تعريف التقرير
  const getInitialView = (def: ReportDefinition): "detailed_table" | "grouped" | "chart" => {
    if (def.viewTemplate === "chart") return "chart";
    if (def.viewTemplate === "grouped" || def.viewTemplate === "grouped_ranking") {
      return "grouped";
    }
    // القوالب المخصصة تعتبر قوالب تجميعية متعددة الطرق
    if ((def as any).isCustomMultiMethod || def.id.startsWith("custom-")) {
      return "grouped";
    }
    return "detailed_table";
  };

  // طريقة العرض في الرابط (view=table|grouped|chart) حتى تبقى بعد التحديث وعند المشاركة.
  const { state: urlState, update: updateUrlState } = useReportUrlState();
  const urlView =
    urlState.view === "table"
      ? "detailed_table"
      : urlState.view === "grouped" || urlState.view === "chart"
        ? urlState.view
        : null;
  const internalView = urlView ?? getInitialView(definition);

  const currentView = controlledActiveView || internalView;
  const handleViewChange = (newView: ReportViewTemplateType) => {
    const normalized: "detailed_table" | "grouped" | "chart" =
      newView === "chart"
        ? "chart"
        : newView === "grouped" || newView === "grouped_ranking"
          ? "grouped"
          : "detailed_table";

    updateUrlState({ view: normalized === "detailed_table" ? "table" : normalized });
    controlledOnViewChange?.(normalized);
  };

  const isCustomMultiMethod = Boolean(
    (definition as any).isCustomMultiMethod ||
    definition.id.startsWith("custom-") ||
    (definition as any).customGroupBy,
  );

  if (!isReportAvailable(definition)) {
    return (
      <ReportEmptyState
        title={`تقرير «${definition.titleAr}» قيد التطوير`}
        description="أوقفنا عرض هذا التقرير مؤقتًا حتى يُبنى على مصدر بياناته الصحيح، بدل عرض بيانات لا تخصه."
      />
    );
  }

  switch (currentView) {
    case "grouped":
    case "grouped_ranking":
      return (
        <GroupedRankingTemplate
          definition={definition}
          onSelectReport={onSelectReport}
          currentView="grouped"
          onViewChange={handleViewChange}
          isCustomMultiMethod={isCustomMultiMethod}
        />
      );

    case "chart":
      return (
        <ChartReportTemplate
          definition={definition}
          onSelectReport={onSelectReport}
          currentView="chart"
          onViewChange={handleViewChange}
          isCustomMultiMethod={isCustomMultiMethod}
        />
      );

    case "detailed_table":
    default:
      return (
        <DetailedTableTemplate
          definition={definition}
          onSelectReport={onSelectReport}
          currentView="detailed_table"
          onViewChange={handleViewChange}
          isCustomMultiMethod={isCustomMultiMethod}
        />
      );
  }
}
