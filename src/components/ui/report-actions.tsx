import { FileSpreadsheet, Printer, RefreshCw } from "lucide-react";

import { cn } from "@/lib/utils";
import { ActionButton } from "@/components/ui/action-button";

/**
 * ReportActions — the unified refresh / export / print trio for report and
 * register screens.
 *
 * Same order, same geometry and same states on every screen:
 *   - refresh spins while a refetch is in flight and cannot be double-fired;
 *   - export and print are disabled when there is nothing to output, instead of
 *     producing an empty file;
 *   - labels collapse to icons on phones but keep their accessible names.
 */
export interface ReportActionsProps {
  isRtl?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  onExport?: () => void;
  onPrint?: () => void;
  /** Disables export/print (e.g. no rows match). */
  empty?: boolean;
  exportLabel?: string;
  printLabel?: string;
  className?: string;
}

export function ReportActions({
  isRtl = true,
  onRefresh,
  refreshing = false,
  onExport,
  onPrint,
  empty = false,
  exportLabel,
  printLabel,
  className,
}: ReportActionsProps) {
  const refreshText = isRtl ? "تحديث" : "Refresh";
  const exportText = exportLabel ?? (isRtl ? "تصدير Excel" : "Export Excel");
  const printText = printLabel ?? (isRtl ? "طباعة" : "Print");
  const emptyHint = isRtl ? "لا توجد سجلات للإخراج" : "Nothing to output";

  return (
    <div
      className={cn("flex items-center gap-1.5", className)}
      role="group"
      aria-label={isRtl ? "إجراءات التقرير" : "Report actions"}
    >
      {onRefresh ? (
        <ActionButton
          tone="outline"
          size="sm"
          iconOnly
          onClick={onRefresh}
          disabled={refreshing}
          aria-label={refreshText}
          title={refreshText}
          icon={<RefreshCw className={cn(refreshing && "animate-spin")} />}
        >
          {refreshText}
        </ActionButton>
      ) : null}
      {onExport ? (
        <ActionButton
          tone="outline"
          size="sm"
          onClick={onExport}
          disabled={empty}
          aria-label={exportText}
          title={empty ? emptyHint : exportText}
          icon={<FileSpreadsheet />}
          className="max-sm:size-9 max-sm:gap-0 max-sm:p-0 max-sm:justify-center"
        >
          <span className="hidden sm:inline">{exportText}</span>
        </ActionButton>
      ) : null}
      {onPrint ? (
        <ActionButton
          tone="primary"
          size="sm"
          onClick={onPrint}
          disabled={empty}
          aria-label={printText}
          title={empty ? emptyHint : printText}
          icon={<Printer />}
          className="max-sm:size-9 max-sm:gap-0 max-sm:p-0 max-sm:justify-center"
        >
          <span className="hidden sm:inline">{printText}</span>
        </ActionButton>
      ) : null}
    </div>
  );
}
