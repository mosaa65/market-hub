/**
 * Vortex ERP — حوار الطباعة الموحّد للتقارير
 * يبقي خيارات الطباعة الرسمية فقط بقالب الطباعة الموحّد (A4 وإيصال حراري عند الدعم)،
 * بعد إزالة مكون التصدير (Excel / CSV) من شاشات التقارير.
 */
import { useState } from "react";
import { Printer, Receipt } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import { printReportDocument, printThermalSlipDocument } from "@/lib/reports/export";
import { useToastSetter } from "@/hooks/use-toast-message";

interface ReportPrintDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payload: ReportExportPayload;
  /** دالة اختيارية لجلب كامل النتائج المفلترة من الخادم قبل الطباعة. */
  loadFullPayload?: () => Promise<ReportExportPayload>;
}

export function ReportPrintDialog({
  open,
  onOpenChange,
  payload,
  loadFullPayload,
}: ReportPrintDialogProps) {
  const [loadingFull, setLoadingFull] = useState(false);
  const setPrintError = useToastSetter("error");

  const { definition } = payload;
  const caps = definition.exportCapabilities;

  const resolvePayload = async (): Promise<ReportExportPayload> => {
    if (!loadFullPayload) return payload;
    setLoadingFull(true);
    try {
      return await loadFullPayload();
    } finally {
      setLoadingFull(false);
    }
  };

  const handlePrintA4 = async () => {
    setPrintError(null);
    try {
      const target = await resolvePayload();
      printReportDocument(target, caps.pdfTemplate);
      onOpenChange(false);
    } catch (error) {
      setPrintError(error instanceof Error ? error.message : "تعذر تجهيز بيانات الطباعة");
    }
  };

  const handlePrintSlip = async () => {
    setPrintError(null);
    try {
      const target = await resolvePayload();
      printThermalSlipDocument(target);
      onOpenChange(false);
    } catch (error) {
      setPrintError(error instanceof Error ? error.message : "تعذر تجهيز بيانات الإيصال");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-foreground">
            خيارات الطباعة الرسمية
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            اختر قالب الطباعة الموحّد لتقرير &quot;{definition.titleAr}&quot;.
          </DialogDescription>
        </DialogHeader>

        <div
          className={
            caps.directPrintSlip
              ? "grid grid-cols-1 gap-2.5 py-3 sm:grid-cols-2"
              : "grid grid-cols-1 gap-2.5 py-3"
          }
        >
          <Button
            variant="outline"
            disabled={loadingFull}
            onClick={() => void handlePrintA4()}
            className="flex h-auto flex-col items-start gap-1 p-3 text-right hover:border-primary/50 hover:bg-primary/5"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <Printer className="h-4 w-4 text-primary" />
              <span>طباعة ورقية رسمية (A4)</span>
            </div>
            <span className="text-[10px] text-muted-foreground">
              قالب الكشف الموحّد مع ترويسة المنشأة ومساحات التوقيع
            </span>
          </Button>

          {caps.directPrintSlip && (
            <Button
              variant="outline"
              disabled={loadingFull}
              onClick={() => void handlePrintSlip()}
              className="flex h-auto flex-col items-start gap-1 p-3 text-right hover:border-primary/50 hover:bg-primary/5"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <Receipt className="h-4 w-4 text-emerald-600" />
                <span>إيصال حراري (٨٠ مم)</span>
              </div>
              <span className="text-[10px] text-muted-foreground">
                ملخص سريع لطابعات الفواتير ونقاط البيع
              </span>
            </Button>
          )}
        </div>

        {loadingFull && (
          <div className="border-t border-border pt-3 text-center text-xs text-muted-foreground">
            جارٍ جلب جميع السجلات المطابقة للفلاتر...
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
