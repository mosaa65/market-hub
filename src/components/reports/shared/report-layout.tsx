import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import type { ReportDefinition } from "@/lib/reports/types";
import { ReportPrintDialog } from "./report-print-dialog";
import { ReportHeader } from "./report-header";
import { SavedReportControls } from "./saved-report-controls";
import { ReportToolbar, type ReportToolbarProps } from "./report-toolbar";

export interface ReportLayoutProps {
  definition: ReportDefinition;
  companyName?: string;
  costBasisNotice?: "ACTUAL" | "REFERENCE_ONLY" | "MIXED";
  uncostedLines?: number;
  /** عناصر إضافية في رأس التقرير (زر الحفظ وقائمة التقارير المحفوظة). */
  headerActions?: ReactNode;
  /** صف البطاقات بين العنوان وشريط الأدوات. */
  kpis?: ReactNode;
  toolbar: Omit<ReportToolbarProps, "onPrint">;
  /** بيانات الطباعة الموحّدة؛ بدونها لا يظهر زر الطباعة. */
  exportPayload?: ReportExportPayload;
  /** جلب كامل النتائج المفلترة عند الطباعة. */
  loadFullExportPayload?: () => Promise<ReportExportPayload>;
  children: ReactNode;
  /** الترقيم أسفل الجدول. */
  footer?: ReactNode;
}

/**
 * الغلاف الموحّد لكل قوالب التقارير (القسم 3.1 في الخطة):
 *
 *   العنوان ← البطاقات ← شريط أدوات ثابت ← رأس جدول ثابت ← الجدول ← الترقيم
 *
 * العنوان والبطاقات يتمرران مع الصفحة، والشريط يلتصق بأعلى منطقة المحتوى.
 * ارتفاع الشريط يُقاس ويُمرَّر في `--report-toolbar-h` حتى يحسب الجدول
 * ارتفاعه المتاح فيبقى رأسه ظاهرًا تحت الشريط.
 */
export function ReportLayout({
  definition,
  companyName,
  costBasisNotice,
  uncostedLines,
  headerActions,
  kpis,
  toolbar,
  exportPayload,
  loadFullExportPayload,
  children,
  footer,
}: ReportLayoutProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [printOpen, setPrintOpen] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    const bar = root?.querySelector<HTMLElement>("[data-report-toolbar]");
    if (!root || !bar || typeof ResizeObserver === "undefined") return;
    const apply = () =>
      root.style.setProperty("--report-toolbar-h", `${Math.ceil(bar.offsetHeight)}px`);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={rootRef}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-2 shadow-xs sm:p-3"
    >
      <ReportHeader
        definition={definition}
        companyName={companyName}
        costBasisNotice={costBasisNotice}
        uncostedLines={uncostedLines}
        actions={
          <>
            {headerActions}
            <SavedReportControls definition={definition} />
          </>
        }
      />

      {kpis}

      <ReportToolbar
        {...toolbar}
        onPrint={exportPayload ? () => setPrintOpen(true) : undefined}
      />

      {children}

      {footer}

      {exportPayload ? (
        <ReportPrintDialog
          open={printOpen}
          onOpenChange={setPrintOpen}
          payload={exportPayload}
          loadFullPayload={loadFullExportPayload}
        />
      ) : null}
    </div>
  );
}
