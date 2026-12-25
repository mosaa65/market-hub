import { Printer, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  ReportColumnDefinition,
  ReportDefinition,
  ReportViewTemplateType,
} from "@/lib/reports/types";
import { ReportColumnVisibilityButton } from "./report-column-visibility-button";
import { TemplateTypeIndicator } from "./template-type-indicator";

interface ReportFiltersBarProps {
  onPrint?: () => void;
  onExport?: () => void;
  onOpenColumnPicker?: () => void;
  loading?: boolean;
  definition?: ReportDefinition;
  columns?: ReportColumnDefinition[];
  columnVisibility?: Record<string, boolean>;
  onChangeVisibility?: (visibility: Record<string, boolean>) => void;
  onResetVisibility?: () => void;
  visibleColumnsCount?: number;
  totalColumnsCount?: number;
  currentView?: ReportViewTemplateType;
  onViewChange?: (view: ReportViewTemplateType) => void;
}

/**
 * صف أدوات التقرير: الأعمدة، وطريقة العرض (جدول أو رسم)، والطباعة والتصدير.
 *
 * حُذف منه اختيار «نوع القالب» و«قالب جديد»: التنقل بين تقارير المجال من
 * القائمة الجانبية، وحفظ الإعدادات من «حفظ التقرير».
 */
export function ReportFiltersBar({
  onPrint,
  onExport,
  onOpenColumnPicker,
  loading,
  definition,
  columns,
  columnVisibility,
  onChangeVisibility,
  onResetVisibility,
  visibleColumnsCount,
  totalColumnsCount,
  currentView,
  onViewChange,
}: ReportFiltersBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-2 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <ReportColumnVisibilityButton
          columns={columns || definition?.columns}
          columnVisibility={columnVisibility}
          onChangeVisibility={onChangeVisibility}
          onResetVisibility={onResetVisibility}
          onClick={onOpenColumnPicker}
          visibleCount={visibleColumnsCount}
          totalCount={totalColumnsCount || definition?.columns.length}
        />
        <TemplateTypeIndicator currentView={currentView} onViewChange={onViewChange} />
      </div>
      <div className="flex items-center gap-1.5">
        {onPrint && (
          <Button
            size="sm"
            variant="outline"
            onClick={onPrint}
            disabled={loading}
            className="h-8 gap-1.5 px-2.5 text-xs"
            title="طباعة التقرير"
          >
            <Printer className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">طباعة</span>
          </Button>
        )}
        {onExport && (
          <Button
            size="sm"
            variant="outline"
            onClick={onExport}
            disabled={loading}
            className="h-8 gap-1.5 px-2.5 text-xs"
            title="تصدير التقرير"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">تصدير</span>
          </Button>
        )}
      </div>
    </div>
  );
}
