import { useReportUrlState } from "./shared/use-report-url-state";
import type { ReportDefinition, ReportViewTemplateType } from "@/lib/reports/types";
import { DetailedTableTemplate } from "./templates/detailed-table-template";
import { GroupedRankingTemplate } from "./templates/grouped-ranking-template";
import { ChartReportTemplate } from "./templates/chart-report-template";
import { MovementStatementTemplate } from "./templates/movement-statement-template";
import { StockReconciliationTemplate } from "./templates/stock-reconciliation-template";
import { SupplierItemMovementTemplate } from "./templates/supplier-item-movement-template";
import { ExceptionsTemplate } from "./templates/exceptions-template";
import { DailySummaryTemplate } from "./templates/daily-summary-template";
import { PeriodComparisonTemplate } from "./templates/period-comparison-template";
import { ReportEmptyState } from "./shared/report-states";
import { isReportAvailable } from "@/lib/reports/availability";

interface ReportTemplateRendererProps {
  definition: ReportDefinition;
  onSelectReport?: (reportId: string) => void;
}

/** هل جدول التقرير تجميعي (حسب بعد ثابت) أم سجل تفصيلي؟ */
function isGroupedReport(definition: ReportDefinition): boolean {
  return (
    definition.viewTemplate === "grouped" ||
    definition.viewTemplate === "grouped_ranking" ||
    Boolean((definition as { isCustomMultiMethod?: boolean }).isCustomMultiMethod) ||
    definition.id.startsWith("custom-")
  );
}

/**
 * نقطة العرض المركزية للتقارير.
 *
 * لكل تقرير جدول واحد من تعريفه (تجميعي بعد ثابت أو سجل تفصيلي)، ويمكن
 * التبديل إلى الرسم البياني. طريقة العرض في الرابط (view=chart) فتبقى بعد
 * التحديث وعند المشاركة. القيمة القديمة view=grouped تُقرأ كجدول.
 */
export function ReportTemplateRenderer({ definition }: ReportTemplateRendererProps) {
  const { state: urlState, update: updateUrlState } = useReportUrlState();
  const showChart =
    urlState.view === "chart" || (!urlState.view && definition.viewTemplate === "chart");
  const grouped = isGroupedReport(definition);

  const handleViewChange = (next: ReportViewTemplateType) => {
    updateUrlState({ view: next === "chart" ? "chart" : null });
  };

  if (!isReportAvailable(definition)) {
    return (
      <ReportEmptyState
        title={`تقرير «${definition.titleAr}» غير متاح`}
        description={
          definition.id === "rep-sales-branch"
            ? "لا توجد فروع معرّفة في النظام بعد، لذلك لا يمكن تجميع المبيعات حسب الفرع."
            : "لا يوجد مصدر بيانات لهذا التقرير بعد."
        }
      />
    );
  }

  // القوالب الخاصة لها عارض واحد بلا رسم بياني.
  if (definition.viewTemplate === "stock_reconciliation") {
    return <StockReconciliationTemplate definition={definition} />;
  }
  if (definition.viewTemplate === "supplier_item_movement") {
    return <SupplierItemMovementTemplate definition={definition} />;
  }
  if (definition.viewTemplate === "movement_statement") {
    return <MovementStatementTemplate definition={definition} />;
  }
  if (definition.viewTemplate === "status_exceptions") {
    return <ExceptionsTemplate definition={definition} />;
  }
  if (definition.viewTemplate === "summary") {
    return <DailySummaryTemplate definition={definition} />;
  }
  if (definition.viewTemplate === "comparison") {
    return <PeriodComparisonTemplate definition={definition} />;
  }

  if (showChart) {
    return (
      <ChartReportTemplate
        definition={definition}
        currentView="chart"
        onViewChange={handleViewChange}
      />
    );
  }

  return grouped ? (
    <GroupedRankingTemplate
      definition={definition}
      currentView="grouped"
      onViewChange={handleViewChange}
    />
  ) : (
    <DetailedTableTemplate
      definition={definition}
      currentView="detailed_table"
      onViewChange={handleViewChange}
    />
  );
}
