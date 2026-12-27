import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import type { ReportDefinition } from "@/lib/reports/types";
import { ReportExportDialog } from "./report-export-dialog";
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
  toolbar: Omit<ReportToolbarProps, "onPrint" | "onExport">;
  /** بيانات الطباعة والتصدير؛ بدونها لا يظهر الزران. */
  exportPayload?: ReportExportPayload;
  /** جلب كامل النتائج المفلترة عند التصدير أو الطباعة. */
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
  const [exportOpen, setExportOpen] = useState(false);
  const [exportMode, setExportMode] = useState<"print" | "export">("print");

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

  const openDialog = (mode: "print" | "export") => {
    setExportMode(mode);
    setExportOpen(true);
  };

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
        onPrint={exportPayload ? () => openDialog("print") : undefined}
        onExport={exportPayload ? () => openDialog("export") : undefined}
      />

      {children}

      {footer}

      {exportPayload ? (
        <ReportExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          payload={exportPayload}
          loadFullPayload={loadFullExportPayload}
          defaultMode={exportMode}
        />
      ) : null}
    </div>
  );
}
