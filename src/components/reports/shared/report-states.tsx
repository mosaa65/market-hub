import React from "react";
import { AlertCircle, FileSearch, RotateCcw, InboxIcon, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LATIN_TEXT_RE } from "@/lib/reports/labels-ar";

interface ReportEmptyStateProps {
  title?: string;
  description?: string;
  onResetFilters?: () => void;
  /** أيقونة بديلة لأيقونة الحالة. */
  icon?: React.ReactNode;
  /** نص زر إعادة الضبط. */
  resetLabel?: string;
  context?: {
    hasAnyFilters?: boolean;
    hasRequiredFilter?: boolean;
    requiredFilterLabel?: string;
    isInitialLoad?: boolean;
  };
}

export function ReportEmptyState({
  title,
  description,
  onResetFilters,
  icon,
  resetLabel = "مسح الفلاتر",
  context,
}: ReportEmptyStateProps) {
  let displayTitle = title;
  let displayDescription = description;
  let Icon = FileSearch;

  if (context?.hasRequiredFilter === false && context?.requiredFilterLabel) {
    displayTitle = `يجب تحديد ${context.requiredFilterLabel} أولاً`;
    displayDescription = `هذا التقرير يتطلب اختيار ${context.requiredFilterLabel} لعرض وتتبع البيانات بدقة.`;
    Icon = AlertCircle;
  } else if (context && !context.hasAnyFilters) {
    displayTitle = displayTitle || "لا توجد سجلات مسجلة بعد في هذه الفترة";
    displayDescription =
      displayDescription || "قم بإدخال الفواتير والعمليات لتظهر في تحليلات التقرير تلقائياً.";
    Icon = InboxIcon;
  } else {
    displayTitle = displayTitle || "لا توجد بيانات تطابق الفلاتر المحددة";
    displayDescription =
      displayDescription || "جرّب توسيع النطاق الزمني أو تفريغ الفلاتر للبحث عن سجلات أخرى.";
    Icon = SearchX;
  }

  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/20 p-10 text-center">
      <div className="mb-3 rounded-full border border-primary/20 bg-primary/10 p-3.5 text-primary">
        {icon ?? <Icon className="h-6 w-6" />}
      </div>
      <h3 className="text-sm font-bold text-foreground">{displayTitle}</h3>
      <p className="mt-1.5 text-xs text-muted-foreground max-w-sm">{displayDescription}</p>
      {onResetFilters && (
        <Button
          variant="outline"
          size="sm"
          onClick={onResetFilters}
          className="mt-4 gap-1.5 text-xs"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {resetLabel}
        </Button>
      )}
    </div>
  );
}

interface ReportErrorStateProps {
  error: string;
  onRetry?: () => void;
}

export function ReportErrorState({ error, onRetry }: ReportErrorStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-destructive/20 bg-destructive/5 p-10 text-center">
      <div className="rounded-full bg-destructive/10 p-3.5 text-destructive mb-3">
        <AlertCircle className="h-6 w-6" />
      </div>
      <h3 className="text-sm font-bold text-destructive">تعذر تحميل بيانات التقرير</h3>
      {LATIN_TEXT_RE.test(error) ? (
        <>
          <p className="mt-1 max-w-md text-xs text-muted-foreground">
            حدث خطأ أثناء تجهيز التقرير في الخادم. أعد المحاولة، وإن تكرر فأرسل التفاصيل للدعم.
          </p>
          <details className="mt-2 max-w-md text-[11px] text-muted-foreground">
            <summary className="cursor-pointer">التفاصيل التقنية</summary>
            <p dir="ltr" className="mt-1 break-all font-mono">
              {error}
            </p>
          </details>
        </>
      ) : (
        <p className="mt-1 max-w-md text-xs text-muted-foreground">{error}</p>
      )}
      {onRetry && (
        <Button
          variant="outline"
          size="sm"
          onClick={onRetry}
          className="mt-4 gap-1.5 text-xs border-destructive/40 hover:bg-destructive/10"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          إعادة المحاولة
        </Button>
      )}
    </div>
  );
}
