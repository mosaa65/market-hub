"use client";

import { withCurrencySymbol } from "@/lib/format";
import { AutoFitText } from "@/components/ui/auto-fit-text";
import * as React from "react";
import { useMemo, useState, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Factory,
  Boxes,
  Sparkles,
  Wrench,
  Scale,
  FileText,
  Printer,
  Copy,
  Check,
  Warehouse as WarehouseIcon,
  AlertCircle,
  CheckCircle2,
  History,
  Pencil,
  Recycle,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexDateBadge } from "@/components/vortex-ui";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { toSystemDigits, formatSystemNumber, formatFormalDate } from "@/lib/format-preferences";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { UnifiedDocumentData } from "@/lib/templates";
import {
  loadProductionOrderCostDetail,
  type ProductionOrderCostDetail,
  type ProductionOrderSummary,
} from "@/lib/production/production-orders";

export interface ProductionCostDetailDrawerProps {
  order: ProductionOrderSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  warehouseName?: string | null;
  canEdit?: boolean;
  onEdit?: (order: ProductionOrderSummary) => void;
  onViewRevisions?: (order: ProductionOrderSummary) => void;
  /** معلمة زائدة للتوافق — تُهمل: لا يوجد زر عكس في شاشة التفاصيل. */
  canReverse?: boolean;
  onReverse?: (order: ProductionOrderSummary) => void;
}

const pick = (source: any, key: string) => source?.[key];

/**
 * الوقت الحقيقي للتشغيلة يأتي من created_at؛ تاريخ الإنتاج يوم بلا وقت. تمرير
 * التاريخ وحده لشعار التاريخ ينتج «١٢:٠٠ ص» زائفة.
 */
function orderDateTime(productionDate?: string | null, createdAt?: string | null): string {
  const day = String(productionDate ?? "").slice(0, 10);
  if (!createdAt) return productionDate || "";
  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) return createdAt;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${day || createdAt.slice(0, 10)}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:00`;
}

/** الشوالات المستردة تُخزَّن صفوفاً في production_order_outputs بدور RECOVERY. */
const isRecoveryOutput = (o: any) => (o?.output_role ?? o?.outputRole) === "RECOVERY";

export function ProductionCostDetailDrawer({
  order,
  open,
  onOpenChange,
  warehouseName,
  canEdit,
  onEdit,
  onViewRevisions,
}: ProductionCostDetailDrawerProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();

  const [copiedOrderNumber, setCopiedOrderNumber] = useState(false);
  /** سند المعاينة والطباعة — يُبنى عند الطلب فقط. */
  const [previewDoc, setPreviewDoc] = useState<UnifiedDocumentData | null>(null);

  const query = useQuery({
    queryKey: ["production-order-cost-detail", order?.id],
    queryFn: () => loadProductionOrderCostDetail(order!.id),
    enabled: Boolean(open && order?.id),
  });

  const detail: ProductionOrderCostDetail | undefined = query.data;

  const detailView = useMemo(() => {
    if (!detail) return null;
    const header: any = detail.order ?? order;
    return {
      header: {
        order_number:
          pick(header, "order_number") ?? pick(header, "orderNumber") ?? order?.order_number ?? "",
        material_cost:
          pick(header, "material_cost") ?? pick(header, "materialCost") ?? order?.material_cost,
        conversion_cost:
          pick(header, "conversion_cost") ??
          pick(header, "conversionCost") ??
          order?.conversion_cost,
        total_cost: pick(header, "total_cost") ?? pick(header, "totalCost") ?? order?.total_cost,
        output_cost:
          pick(header, "output_cost") ?? pick(header, "outputCost") ?? order?.output_cost,
        abnormal_loss_cost: pick(header, "abnormal_loss_cost") ?? pick(header, "abnormalLossCost"),
        status: pick(header, "status") ?? order?.status ?? "POSTED",
        production_date:
          pick(header, "production_date") ??
          pick(header, "productionDate") ??
          order?.production_date ??
          "",
        created_at:
          pick(header, "created_at") ?? pick(header, "createdAt") ?? order?.created_at ?? null,
        notes: pick(header, "notes") ?? order?.notes ?? null,
        reversal_reason:
          pick(header, "reversal_reason") ??
          pick(header, "reversalReason") ??
          order?.reversal_reason ??
          null,
        revision_count: Number(
          pick(header, "revision_count") ??
            pick(header, "revisionCount") ??
            order?.revision_count ??
            1,
        ),
        last_edit_reason:
          pick(header, "last_edit_reason") ??
          pick(header, "lastEditReason") ??
          order?.last_edit_reason ??
          null,
      },
      // مسار الباك اند الاحتياطي يُرجع snake_case بينما الدالة تُرجع JSON بنفس التسمية؛
      // التسمية camelCase تُغطَّى في القراءة أدناه عند العرض.
      materials: detail.materials ?? [],
      cost_sources: detail.cost_sources ?? [],
      outputs: detail.outputs ?? [],
      losses: detail.losses ?? [],
      journals: detail.journals ?? [],
      summary: detail.summary ?? ({} as ProductionOrderCostDetail["summary"]),
    };
  }, [detail, order]);

  const totals = useMemo(() => {
    const materials = Number(detailView?.header.material_cost ?? order?.material_cost) || 0;
    const conversion = Number(detailView?.header.conversion_cost ?? order?.conversion_cost) || 0;
    const wip = Number(detailView?.header.total_cost ?? order?.total_cost) || 0;
    const outputs = Number(detailView?.header.output_cost ?? order?.output_cost) || 0;
    const abnormal = Number(detailView?.header.abnormal_loss_cost) || 0;

    const materialLines = (detailView?.materials ?? []).reduce(
      (sum, m: any) => sum + Number(m.total_cost ?? m.totalCost ?? 0),
      0,
    );

    const outputLines = (detailView?.outputs ?? []).reduce(
      (sum, o: any) => sum + Number(o.allocated_cost ?? o.allocatedCost ?? 0),
      0,
    );
    // output_cost في الرأس يجمع المنتجات والشوالات المستردة معاً؛ نفصلهما للعرض.
    const recovery = (detailView?.outputs ?? []).reduce(
      (sum, o: any) =>
        isRecoveryOutput(o) ? sum + Number(o.allocated_cost ?? o.allocatedCost ?? 0) : sum,
      0,
    );
    const allOutputs = outputs || outputLines;
    const products = Math.max(0, Math.round((allOutputs - recovery) * 100) / 100);
    const wipTotal = wip || materials + conversion;
    const rounding = Math.round((wipTotal - allOutputs - abnormal) * 100) / 100;

    return {
      materials: materials || materialLines,
      materialLines: materialLines || materials,
      conversion,
      wip: wipTotal,
      outputs: allOutputs,
      outputLines: outputLines || outputs,
      products,
      recovery: Math.round(recovery * 100) / 100,
      rounding,
      abnormal,
    };
  }, [detailView, order]);

  const handleCopyOrderNumber = useCallback(() => {
    const num = detailView?.header.order_number || order?.order_number;
    if (!num) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(num);
      setCopiedOrderNumber(true);
      toast.success(isRtl ? `تم نسخ رقم التشغيلة: ${num}` : `Copied run #: ${num}`);
      setTimeout(() => setCopiedOrderNumber(false), 2000);
    }
  }, [detailView?.header.order_number, order?.order_number, isRtl]);

  if (!order) return null;

  const productOutputs = (detailView?.outputs ?? []).filter((o: any) => !isRecoveryOutput(o));
  const recoveryOutputs = (detailView?.outputs ?? []).filter((o: any) => isRecoveryOutput(o));

  const currentStatus = detailView?.header.status || order.status;
  const currentNotes = detailView?.header.notes || order.notes;
  const currentReversalReason = detailView?.header.reversal_reason || order.reversal_reason;
  const currentOrderNumber = detailView?.header.order_number || order.order_number;
  const currentProductionDate = detailView?.header.production_date || order.production_date;
  const currentCreatedAt = detailView?.header.created_at || order.created_at;
  const currentWarehouse =
    warehouseName ||
    (detail as any)?.order?.warehouse_name ||
    (detail as any)?.order?.warehouse_name_ar ||
    null;

  /**
   * سند تشغيلة الإنتاج للطباعة/المعاينة — يُبنى من بيانات الخادم نفسها التي
   * تعرضها النافذة، فلا تختلف الأرقام بين الشاشة والورق. الطباعة كانت
   * `window.print()` فتُطبع واجهة التطبيق كاملة (القائمة والزرائر)، وهذا
   * هو الخطأ الذي أبلغ عنه المالك.
   */
  const buildProductionDocument = (): UnifiedDocumentData => {
    const materialLines = (detailView?.materials ?? []).map((raw: any) => ({
      product: raw.product_name ?? raw.product_id ?? "—",
      qty: Number(raw.entered_quantity ?? raw.base_quantity ?? 0),
      unit: raw.entered_uom ?? raw.base_uom ?? "",
      price: Number(raw.unit_cost ?? 0),
      total: Number(raw.total_cost ?? 0),
      note: isRtl ? "مادة مصروفة" : "Material issued",
    }));
    const outputLines = (detailView?.outputs ?? []).map((raw: any) => ({
      product: `${raw.product_name ?? raw.product_id ?? "—"}${
        isRecoveryOutput(raw)
          ? isRtl
            ? " (شوالات مستردة)"
            : " (recovered sacks)"
          : (raw.item_class ?? raw.itemClass) === "BY_PRODUCT"
            ? isRtl
              ? " (ناتج جانبي)"
              : " (by-product)"
            : ""
      }`,
      qty: Number(raw.base_quantity ?? raw.entered_quantity ?? 0),
      unit: raw.base_uom ?? raw.entered_uom ?? "",
      price: Number(raw.unit_cost ?? 0),
      total: Number(raw.allocated_cost ?? raw.actual_stock_cost ?? 0),
      note: [
        isRecoveryOutput(raw)
          ? isRtl
            ? `مسترد للمخزون — خُصم من تكلفة ${raw.recovery_source_name ?? "الحبوب"}`
            : `Recovered — credited to ${raw.recovery_source_name ?? "grain"} cost`
          : isRtl
            ? (raw.item_class ?? raw.itemClass) === "BY_PRODUCT"
              ? "ناتج جانبي"
              : "منتج تام"
            : (raw.item_class ?? raw.itemClass) === "BY_PRODUCT"
              ? "By-product"
              : "Finished good",
        raw.batch_number ? `${isRtl ? "دفعة" : "Batch"} ${raw.batch_number}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    }));

    return {
      docType: "production_order",
      title: isRtl ? "سند تشغيلة إنتاج" : "Production Run Voucher",
      number: currentOrderNumber,
      date: orderDateTime(currentProductionDate, currentCreatedAt),
      partyLabel: isRtl ? "المستودع:" : "Warehouse:",
      partyName: currentWarehouse ?? undefined,
      warehouse: currentWarehouse ?? undefined,
      movementType: isRtl ? "تشغيلة إنتاج" : "Production run",
      status:
        currentStatus === "POSTED"
          ? isRtl
            ? "مرحّلة"
            : "Posted"
          : currentStatus === "REVERSED"
            ? isRtl
              ? "معكوسة"
              : "Reversed"
            : isRtl
              ? "مسودة"
              : "Draft",
      lines: [
        ...materialLines,
        ...outputLines,
        /*
         * تكاليف التحويل تُعرض سطرين صريحين بدل استخدام حقل «الضريبة» — قالب
         * الطباعة يوسم حقل tax بـ«الضريبة»، وهي تسمية خاطئة لمستند تشغيلة تولید.
         */
        ...(totals.conversion > 0
          ? [
              {
                product: isRtl ? "تكاليف تحويل محمّلة" : "Allocated conversion costs",
                qty: 1,
                unit: "",
                price: totals.conversion,
                total: totals.conversion,
                note: "",
              },
            ]
          : []),
      ],
      // تكلفة المواد أولاً، ثم سطر التحويل المحمّل، ثم إجمالي تكلفة التشغيلة
      subtotal: totals.materials,
      total: totals.wip,
      notes: currentNotes ?? undefined,
      options: {
        showFinancialDetails: true,
        showMovementInfo: true,
        showSignatures: true,
      },
    };
  };

  const handlePrint = () => setPreviewDoc(buildProductionDocument());

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-r border-border/80 shadow-2xl overflow-hidden"
        dir={isRtl ? "rtl" : "ltr"}
      >
        {/* Glow ambient top background */}
        <div className="absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl pointer-events-none" />

        {/* ─── Header: Exact Luxury Style matching Vortex Invoice Sheet ─── */}
        <div className="shrink-0 p-5 sm:p-6 border-b border-border/60 bg-muted/20">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-primary/30 bg-primary/10 text-primary shadow-xs">
                <Factory className="size-6 stroke-[2.2]" />
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight font-mono">
                    {currentOrderNumber}
                  </SheetTitle>
                  {Number(detailView?.header.revision_count ?? order?.revision_count ?? 1) > 1 && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-black text-amber-600 dark:text-amber-400">
                      v
                      {toSystemDigits(
                        String(detailView?.header.revision_count ?? order?.revision_count ?? 1),
                      )}
                    </span>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleCopyOrderNumber}
                    className="h-7 px-2 gap-1 text-[11px] rounded-lg"
                    title={isRtl ? "نسخ رقم التشغيلة" : "Copy run #"}
                  >
                    {copiedOrderNumber ? (
                      <>
                        <Check className="size-3 text-emerald-500 stroke-[3]" />
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          {isRtl ? "تم النسخ" : "Copied"}
                        </span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3 text-muted-foreground" />
                        <span>{isRtl ? "نسخ" : "Copy"}</span>
                      </>
                    )}
                  </Button>
                </div>

                <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                  <span className="font-semibold text-foreground">
                    {isRtl ? "سند تشغيلة إنتاج" : "Production Run Order"}
                  </span>
                  <span>•</span>
                  <VortexDateBadge
                    date={orderDateTime(currentProductionDate, detailView?.header.created_at)}
                    variant="formal"
                    showTime
                  />
                  {warehouseName && (
                    <>
                      <span>•</span>
                      <span className="flex items-center gap-1 font-medium text-foreground/80">
                        <WarehouseIcon className="size-3 text-muted-foreground" />
                        {warehouseName}
                      </span>
                    </>
                  )}
                </SheetDescription>
              </div>
            </div>
          </div>
        </div>

        {/* ─── Scrollable Body ─── */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
          {/* Status Badge Strip */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <StatusBadge
              tone={
                currentStatus === "POSTED"
                  ? "success"
                  : currentStatus === "REVERSED"
                    ? "danger"
                    : "neutral"
              }
              dot={currentStatus === "POSTED"}
            >
              {currentStatus === "POSTED"
                ? isRtl
                  ? "مرحّلة ومعتمدة"
                  : "Posted & Approved"
                : currentStatus === "REVERSED"
                  ? isRtl
                    ? "معكوسة ومستردة"
                    : "Reversed"
                  : isRtl
                    ? "مسودة"
                    : "Draft"}
            </StatusBadge>

            {currentStatus === "POSTED" && (
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1 bg-emerald-500/10 px-2.5 py-1 rounded-lg">
                <CheckCircle2 className="size-3.5" />
                {isRtl ? "الأثر المالي والمخزني مرحل" : "Ledger & Stock Effect Posted"}
              </span>
            )}
          </div>

          {/* Reversal Notice if order is reversed */}
          {currentStatus === "REVERSED" && currentReversalReason && (
            <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive space-y-1">
              <span className="font-bold flex items-center gap-1.5">
                <AlertCircle className="size-4 shrink-0" />
                {isRtl ? "سبب عكس هذه التشغيلة:" : "Run Reversal Reason:"}
              </span>
              <p className="ps-5 text-[11px] leading-relaxed text-destructive/90">
                {currentReversalReason}
              </p>
            </div>
          )}

          {/* Last Edit Notice if order has been edited */}
          {(detailView?.header.last_edit_reason ?? order?.last_edit_reason) && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-300 space-y-1">
              <span className="font-bold flex items-center gap-1.5">
                <History className="size-4 shrink-0" />
                {isRtl ? "سبب آخر تعديل:" : "Last Edit Reason:"}
              </span>
              <p className="ps-5 text-[11px] leading-relaxed opacity-90">
                {detailView?.header.last_edit_reason ?? order?.last_edit_reason}
              </p>
            </div>
          )}

          {/* 1. Financial Overview Cards — شبكة متجاوبة (٢ على الهاتف، ٤ على الشاشات الكبيرة)
              كما في بطاقات الإجماليات بالمبيعات؛ كانت ٤ أعمدة ثابتة فتتكدس على الهاتف */}
          <div
            className={cn(
              "grid grid-cols-2 gap-2 sm:gap-2.5",
              totals.recovery > 0 ? "sm:grid-cols-3 lg:grid-cols-5" : "lg:grid-cols-4",
            )}
          >
            <div className="rounded-2xl border border-primary/30 bg-primary/5 p-2 sm:p-3 space-y-0.5 min-w-0">
              <span className="text-[11px] font-bold text-primary block truncate">
                {isRtl ? "إجمالي التكلفة (WIP)" : "Total WIP Cost"}
              </span>
              <div className="flex min-w-0 items-baseline gap-1">
                <AutoFitText className="font-mono text-[13px] sm:text-base font-black text-primary tabular-nums">
                  {toSystemDigits(formatSystemNumber(totals.wip))}
                </AutoFitText>
                <span className="shrink-0 text-[10px] sm:text-xs font-normal text-muted-foreground">
                  {currencySymbol}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-2 sm:p-3 space-y-0.5 min-w-0">
              <span className="text-[11px] font-bold text-muted-foreground block truncate">
                {isRtl ? "تكلفة المواد الخام" : "Material Cost"}
              </span>
              <div className="flex min-w-0 items-baseline gap-1">
                <AutoFitText className="font-mono text-[13px] sm:text-base font-black text-foreground tabular-nums">
                  {toSystemDigits(formatSystemNumber(totals.materials))}
                </AutoFitText>
                <span className="shrink-0 text-[10px] sm:text-xs font-normal text-muted-foreground">
                  {currencySymbol}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-2 sm:p-3 space-y-0.5 min-w-0">
              <span className="text-[11px] font-bold text-muted-foreground block truncate">
                {isRtl ? "تكاليف التحويل والتشغيل" : "Conversion Costs"}
              </span>
              <div className="flex min-w-0 items-baseline gap-1">
                <AutoFitText className="font-mono text-[13px] sm:text-base font-black text-foreground tabular-nums">
                  {toSystemDigits(formatSystemNumber(totals.conversion))}
                </AutoFitText>
                <span className="shrink-0 text-[10px] sm:text-xs font-normal text-muted-foreground">
                  {currencySymbol}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-2 sm:p-3 space-y-0.5 min-w-0">
              <span className="text-[11px] font-bold text-muted-foreground block truncate">
                {isRtl ? "قيمة المنتجات التامة" : "Finished Outputs"}
              </span>
              <div className="flex min-w-0 items-baseline gap-1">
                <AutoFitText className="font-mono text-[13px] sm:text-base font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {toSystemDigits(formatSystemNumber(totals.products))}
                </AutoFitText>
                <span className="shrink-0 text-[10px] sm:text-xs font-normal text-muted-foreground">
                  {currencySymbol}
                </span>
              </div>
            </div>

            {totals.recovery > 0 && (
              <div className="col-span-2 sm:col-span-1 rounded-2xl border border-violet-500/30 bg-violet-500/5 p-2 sm:p-3 space-y-0.5 min-w-0">
                <span className="flex items-center gap-1 text-[11px] font-bold text-violet-700 dark:text-violet-300 truncate">
                  <Recycle className="size-3 shrink-0" />
                  {isRtl ? "المسترد من تسوية الشوالات" : "Recovered sacks"}
                </span>
                <div className="flex min-w-0 items-baseline gap-1">
                  <AutoFitText className="font-mono text-[13px] sm:text-base font-black text-violet-700 dark:text-violet-300 tabular-nums">
                    {toSystemDigits(formatSystemNumber(totals.recovery))}
                  </AutoFitText>
                  <span className="shrink-0 text-[10px] sm:text-xs font-normal text-muted-foreground">
                    {currencySymbol}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Notes Card if present */}
          {currentNotes && (
            <div className="p-3.5 rounded-2xl bg-card border border-border/70 text-xs space-y-1">
              <span className="font-bold text-foreground flex items-center gap-1.5">
                <FileText className="size-3.5 text-primary" />
                {isRtl ? "ملاحظات التشغيلة:" : "Run Notes:"}
              </span>
              <p className="text-muted-foreground ps-5 whitespace-pre-line leading-relaxed">
                {currentNotes}
              </p>
            </div>
          )}

          {/* Loading State for detail records */}
          {query.isLoading && (
            <div className="py-12 text-center text-xs text-muted-foreground">
              <div className="mx-auto size-6 rounded-full border-2 border-primary border-t-transparent animate-spin mb-2" />
              <span>
                {isRtl ? "جارٍ جلب تفاصيل التكلفة والمواد والمخرجات..." : "Loading cost details..."}
              </span>
            </div>
          )}

          {/* فشل قراءة التفاصيل: بدونه تظهر البطاقات أصفاراً وكأن التشغيلة بلا مواد ولا نواتج */}
          {!query.isLoading && query.isError && (
            <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-3.5 text-xs text-destructive flex items-start justify-between gap-3">
              <span className="flex items-start gap-1.5 leading-relaxed">
                <AlertCircle className="size-4 shrink-0 mt-0.5" />
                {isRtl
                  ? "تعذر تحميل تفاصيل المواد والمخرجات لهذه التشغيلة. الإجماليات أعلاه من سجل التشغيل، لكن البنود غير متاحة الآن."
                  : "Could not load this run's material/output details. Totals above come from the run record; line items are unavailable."}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void query.refetch()}
                className="h-7 shrink-0 rounded-lg text-[11px] font-bold"
              >
                {isRtl ? "إعادة المحاولة" : "Retry"}
              </Button>
            </div>
          )}

          {/* 2. Materials Consumed Section */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Boxes className="size-4 text-primary" />
                {isRtl ? "المواد والخامات المستهلكة" : "Raw Materials Consumed"}
              </span>
              <span className="text-[11px] font-mono font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-md border border-border/50">
                {toSystemDigits((detailView?.materials ?? []).length)}{" "}
                {isRtl ? "أصناف" : "materials"}
              </span>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 border-b border-border/60 text-muted-foreground">
                    <tr>
                      <th className="px-3.5 py-2.5 text-start font-semibold w-8">م</th>
                      <th className="px-3.5 py-2.5 text-start font-semibold">
                        {isRtl ? "المادة الخام" : "Material"}
                      </th>
                      <th className="px-3.5 py-2.5 text-center font-semibold w-24">
                        {isRtl ? "الكمية" : "Qty"}
                      </th>
                      <th className="px-3.5 py-2.5 text-end font-semibold w-24">
                        {isRtl ? "تكلفة الوحدة" : "Unit Cost"}
                      </th>
                      <th className="px-3.5 py-2.5 text-end font-semibold w-28">
                        {isRtl ? "الإجمالي" : "Total"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {(detailView?.materials ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-muted-foreground text-xs">
                          {query.isLoading
                            ? isRtl
                              ? "جارٍ التحميل…"
                              : "Loading…"
                            : isRtl
                              ? "لا توجد مواد مسجلة"
                              : "No materials recorded"}
                        </td>
                      </tr>
                    ) : (
                      detailView!.materials.map((raw: any, idx: number) => {
                        const enteredQty = raw.entered_quantity ?? raw.enteredQuantity ?? 0;
                        const enteredUom = raw.entered_uom ?? raw.enteredUom ?? "";
                        const unitCost = Number(raw.unit_cost ?? raw.unitCost ?? 0);
                        const lineTotal = Number(raw.total_cost ?? raw.totalCost ?? 0);
                        const prodName =
                          raw.product_name ??
                          raw.productName ??
                          raw.product_id ??
                          raw.productId ??
                          "—";

                        return (
                          <tr key={raw.id || idx} className="hover:bg-muted/20 transition-colors">
                            <td className="px-3.5 py-2.5 font-mono text-muted-foreground">
                              {toSystemDigits(idx + 1)}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <span className="font-bold text-foreground block">{prodName}</span>
                              {(() => {
                                const names: string[] = Array.isArray(raw.allocation_target_names)
                                  ? raw.allocation_target_names.filter(Boolean)
                                  : [];
                                if (names.length > 0) {
                                  return (
                                    <span className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                      <span className="shrink-0">
                                        {isRtl ? "يتحملها:" : "Charged to:"}
                                      </span>
                                      <span className="truncate">
                                        {names.join(isRtl ? "، " : ", ")}
                                      </span>
                                    </span>
                                  );
                                }
                                if (productOutputs.length > 1) {
                                  return (
                                    <span className="mt-0.5 inline-flex rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                      {isRtl ? "مشتركة على كل النواتج بالوزن" : "Shared by weight"}
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                              {raw.inventory_account_code && (
                                <span className="text-[10px] text-muted-foreground font-mono">
                                  {isRtl ? "حساب المخزون: " : "Acc: "}
                                  {raw.inventory_account_code}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-center font-mono font-bold text-foreground">
                              {toSystemDigits(formatSystemNumber(enteredQty))}
                              {enteredUom && (
                                <span className="ms-1 text-[11px] font-normal text-muted-foreground">
                                  {enteredUom}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono text-muted-foreground">
                              {toSystemDigits(formatSystemNumber(unitCost))}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono font-bold text-foreground">
                              {toSystemDigits(formatSystemNumber(lineTotal))}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {(detailView?.materials ?? []).length > 0 && (
                    <tfoot className="border-t border-border/80 bg-muted/30">
                      <tr>
                        <td
                          colSpan={4}
                          className="px-3.5 py-2 text-start font-bold text-xs text-foreground"
                        >
                          {isRtl ? "مجموع تكلفة المواد الخام" : "Total Raw Material Cost"}
                        </td>
                        <td className="px-3.5 py-2 text-end font-mono font-black text-xs text-foreground">
                          {withCurrencySymbol(
                            toSystemDigits(formatSystemNumber(totals.materialLines)),
                            currencySymbol,
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>

          {/* 3. Outputs Produced Section */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Sparkles className="size-4 text-emerald-500" />
                {isRtl ? "المنتجات والمخرجات التامة" : "Finished Outputs & Products"}
              </span>
              <span className="text-[11px] font-mono font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-md border border-border/50">
                {toSystemDigits(productOutputs.length)} {isRtl ? "منتجات" : "outputs"}
              </span>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 border-b border-border/60 text-muted-foreground">
                    <tr>
                      <th className="px-3.5 py-2.5 text-start font-semibold w-8">م</th>
                      <th className="px-3.5 py-2.5 text-start font-semibold">
                        {isRtl ? "المنتج" : "Product"}
                      </th>
                      <th className="px-3.5 py-2.5 text-center font-semibold w-24">
                        {isRtl ? "الكمية المنتجة" : "Produced"}
                      </th>
                      <th className="px-3.5 py-2.5 text-end font-semibold w-24">
                        {isRtl ? "تكلفة الوحدة" : "Unit Cost"}
                      </th>
                      <th className="px-3.5 py-2.5 text-end font-semibold w-28">
                        {isRtl ? "القيمة المحملة" : "Allocated Cost"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {productOutputs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-muted-foreground text-xs">
                          {query.isLoading
                            ? isRtl
                              ? "جارٍ التحميل…"
                              : "Loading…"
                            : isRtl
                              ? "لا توجد مخرجات مسجلة"
                              : "No outputs recorded"}
                        </td>
                      </tr>
                    ) : (
                      productOutputs.map((raw: any, idx: number) => {
                        const baseQty = raw.base_quantity ?? raw.baseQuantity ?? 0;
                        const baseUom = raw.base_uom ?? raw.baseUom ?? "";
                        const unitCost = Number(raw.unit_cost ?? raw.unitCost ?? 0);
                        const allocatedCost = Number(
                          raw.allocated_cost ?? raw.allocatedCost ?? raw.actual_stock_cost ?? 0,
                        );
                        const itemClass = raw.item_class ?? raw.itemClass;
                        const isByProduct = itemClass === "BY_PRODUCT";
                        const prodName =
                          raw.product_name ??
                          raw.productName ??
                          raw.product_id ??
                          raw.productId ??
                          "—";
                        const batchNum = raw.batch_number ?? raw.batchNumber;

                        return (
                          <tr key={raw.id || idx} className="hover:bg-muted/20 transition-colors">
                            <td className="px-3.5 py-2.5 font-mono text-muted-foreground">
                              {toSystemDigits(idx + 1)}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-foreground">{prodName}</span>
                                {isByProduct ? (
                                  <span className="text-[10px] font-bold text-amber-600 bg-amber-500/10 px-1.5 py-0.5 rounded">
                                    {isRtl ? "ناتج جانبي" : "By-product"}
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-bold text-emerald-600 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                    {isRtl ? "منتج تام" : "Finished"}
                                  </span>
                                )}
                              </div>
                              {batchNum && (
                                <span className="text-[10px] text-muted-foreground font-mono block mt-0.5">
                                  {isRtl ? "تشغيلة/دفعة: " : "Batch: "}
                                  {batchNum}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-center font-mono font-bold text-foreground">
                              {toSystemDigits(formatSystemNumber(baseQty))}
                              {baseUom && (
                                <span className="ms-1 text-[11px] font-normal text-muted-foreground">
                                  {baseUom}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono text-muted-foreground">
                              {toSystemDigits(formatSystemNumber(unitCost))}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono font-bold text-emerald-600 dark:text-emerald-400">
                              {toSystemDigits(formatSystemNumber(allocatedCost))}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {productOutputs.length > 0 && (
                    <tfoot className="border-t border-border/80 bg-muted/30">
                      <tr>
                        <td
                          colSpan={4}
                          className="px-3.5 py-2 text-start font-bold text-xs text-foreground"
                        >
                          {isRtl
                            ? "مجموع قيمة المنتجات المضافة للمخزون"
                            : "Total Output Inventory Value"}
                        </td>
                        <td className="px-3.5 py-2 text-end font-mono font-black text-xs text-emerald-600 dark:text-emerald-400">
                          {withCurrencySymbol(
                            toSystemDigits(formatSystemNumber(totals.products)),
                            currencySymbol,
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>

          {/* 3ب. الشوالات المستردة — مقايضة الشوالات كما في المطحنة */}
          {recoveryOutputs.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Recycle className="size-4 text-violet-500" />
                  {isRtl ? "الشوالات المستردة (تسوية الشوالات)" : "Recovered sacks"}
                </span>
                <span className="text-[11px] font-mono font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-md border border-border/50">
                  {toSystemDigits(recoveryOutputs.length)} {isRtl ? "أصناف" : "items"}
                </span>
              </div>

              <div className="rounded-2xl border border-violet-500/25 bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-violet-500/[0.06] border-b border-border/60 text-muted-foreground">
                      <tr>
                        <th className="px-3.5 py-2.5 text-start font-semibold w-8">م</th>
                        <th className="px-3.5 py-2.5 text-start font-semibold">
                          {isRtl ? "الصنف المسترد" : "Item"}
                        </th>
                        <th className="px-3.5 py-2.5 text-center font-semibold w-24">
                          {isRtl ? "الكمية" : "Qty"}
                        </th>
                        <th className="px-3.5 py-2.5 text-end font-semibold w-24">
                          {isRtl ? "قيمة الوحدة" : "Unit value"}
                        </th>
                        <th className="px-3.5 py-2.5 text-end font-semibold w-28">
                          {isRtl ? "المبلغ المسترد" : "Recovered"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {recoveryOutputs.map((raw: any, idx: number) => {
                        const qty = raw.entered_quantity ?? raw.base_quantity ?? 0;
                        const uom = raw.entered_uom ?? raw.base_uom ?? "";
                        const value = Number(raw.allocated_cost ?? raw.actual_stock_cost ?? 0);
                        const unitValue = Number(qty) > 0 ? value / Number(qty) : 0;
                        return (
                          <tr key={raw.id || idx} className="hover:bg-muted/20 transition-colors">
                            <td className="px-3.5 py-2.5 font-mono text-muted-foreground">
                              {toSystemDigits(idx + 1)}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <span className="font-bold text-foreground block">
                                {raw.product_name ?? raw.product_id ?? "—"}
                              </span>
                              <span className="text-[10px] text-muted-foreground">
                                {isRtl
                                  ? `خُصمت من تكلفة: ${raw.recovery_source_name ?? "كل الحبوب المطحونة (بنسبة الوزن)"}`
                                  : `Credited to: ${raw.recovery_source_name ?? "all milled grain (by weight)"}`}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 text-center font-mono font-bold text-foreground">
                              {toSystemDigits(formatSystemNumber(qty))}
                              {uom && (
                                <span className="ms-1 text-[11px] font-normal text-muted-foreground">
                                  {uom}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono text-muted-foreground">
                              {toSystemDigits(
                                formatSystemNumber(Math.round(unitValue * 100) / 100),
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono font-bold text-violet-700 dark:text-violet-300">
                              {toSystemDigits(formatSystemNumber(value))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t border-border/80 bg-muted/30">
                      <tr>
                        <td
                          colSpan={4}
                          className="px-3.5 py-2 text-start font-bold text-xs text-foreground"
                        >
                          {isRtl
                            ? "إجمالي المسترد لمخزون التعبئة"
                            : "Total recovered to packaging stock"}
                        </td>
                        <td className="px-3.5 py-2 text-end font-mono font-black text-xs text-violet-700 dark:text-violet-300">
                          {withCurrencySymbol(
                            toSystemDigits(formatSystemNumber(totals.recovery)),
                            currencySymbol,
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* مطابقة التكلفة: من أين جاء كل ريال في WIP وأين ذهب */}
              <div className="rounded-2xl border border-border/70 bg-muted/20 p-3 text-[11px] leading-relaxed text-muted-foreground space-y-1.5">
                <p>
                  {isRtl
                    ? "دخلت الشوالات مخزون مواد التعبئة بقيمتها، وخُصمت القيمة نفسها من تكلفة الحبوب، فانخفضت تكلفة المنتجات التي تتحمل تلك الحبوب بالمبلغ نفسه. لا تُخصم من صنف ناتج بعينه."
                    : "Recovered sacks enter packaging stock at their value; the same amount is credited to the grain cost, lowering the cost of the outputs that carry that grain."}
                </p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono tabular-nums sm:grid-cols-4">
                  <span>
                    {isRtl ? "تكلفة التشغيلة" : "Run cost"}:{" "}
                    <b className="text-foreground">
                      {toSystemDigits(formatSystemNumber(totals.wip))}
                    </b>
                  </span>
                  <span>
                    {isRtl ? "− المسترد" : "− Recovered"}:{" "}
                    <b className="text-violet-700 dark:text-violet-300">
                      {toSystemDigits(formatSystemNumber(totals.recovery))}
                    </b>
                  </span>
                  {totals.abnormal > 0 && (
                    <span>
                      {isRtl ? "− فاقد غير طبيعي" : "− Abnormal loss"}:{" "}
                      <b className="text-rose-600">
                        {toSystemDigits(formatSystemNumber(totals.abnormal))}
                      </b>
                    </span>
                  )}
                  {Math.abs(totals.rounding) >= 0.01 && (
                    <span>
                      {isRtl ? "− فرق تقريب" : "− Rounding"}:{" "}
                      <b className="text-foreground">
                        {toSystemDigits(formatSystemNumber(totals.rounding))}
                      </b>
                    </span>
                  )}
                  <span>
                    {isRtl ? "= المنتجات" : "= Outputs"}:{" "}
                    <b className="text-emerald-600 dark:text-emerald-400">
                      {toSystemDigits(formatSystemNumber(totals.products))}
                    </b>
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* 4. Conversion & Direct Operating Expenses (Only if present) */}
          {(detailView?.cost_sources ?? []).length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Wrench className="size-4 text-amber-500" />
                  {isRtl ? "تكاليف ومصروفات التحويل المحملة" : "Allocated Conversion Expenses"}
                </span>
                <span className="text-[11px] font-mono font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-md border border-border/50">
                  {toSystemDigits(detailView!.cost_sources.length)} {isRtl ? "مصروفات" : "expenses"}
                </span>
              </div>

              <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/40 border-b border-border/60 text-muted-foreground">
                      <tr>
                        <th className="px-3.5 py-2.5 text-start font-semibold">
                          {isRtl ? "المرجع / التاريخ" : "Reference / Date"}
                        </th>
                        <th className="px-3.5 py-2.5 text-start font-semibold">
                          {isRtl ? "التصنيف" : "Category"}
                        </th>
                        <th className="px-3.5 py-2.5 text-center font-semibold">
                          {isRtl ? "أساس التوزيع" : "Allocation Basis"}
                        </th>
                        <th className="px-3.5 py-2.5 text-end font-semibold">
                          {isRtl ? "المبلغ المحمل" : "Amount"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {detailView!.cost_sources.map((raw: any, idx: number) => {
                        const ref = raw.reference || "—";
                        const expDate = raw.expense_date ?? raw.expenseDate;
                        const category = raw.category || "—";
                        const amount = Number(raw.amount || 0);
                        const basis = raw.allocation_basis ?? raw.allocationBasis ?? "—";

                        return (
                          <tr key={raw.id || idx} className="hover:bg-muted/20 transition-colors">
                            <td className="px-3.5 py-2.5">
                              <span className="font-bold text-foreground block">{ref}</span>
                              {expDate && (
                                <span className="text-[10px] text-muted-foreground">
                                  {formatFormalDate(expDate)}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-muted-foreground">{category}</td>
                            <td className="px-3.5 py-2.5 text-center text-muted-foreground font-mono text-[11px]">
                              {basis}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono font-bold text-foreground">
                              {toSystemDigits(formatSystemNumber(amount))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t border-border/80 bg-muted/30">
                      <tr>
                        <td
                          colSpan={3}
                          className="px-3.5 py-2 text-start font-bold text-xs text-foreground"
                        >
                          {isRtl ? "مجموع تكاليف التحويل" : "Total Conversion Expenses"}
                        </td>
                        <td className="px-3.5 py-2 text-end font-mono font-black text-xs text-foreground">
                          {withCurrencySymbol(
                            toSystemDigits(formatSystemNumber(totals.conversion)),
                            currencySymbol,
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 5. Production Losses (Only if present) */}
          {(detailView?.losses ?? []).length > 0 && (
            <div className="space-y-2.5">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Scale className="size-4 text-destructive" />
                {isRtl ? "الفاقد والعوادم الإنتاجية" : "Production Losses"}
              </span>

              <div className="rounded-2xl border border-destructive/20 bg-destructive/5 p-3.5 space-y-2">
                {detailView!.losses.map((l: any, idx: number) => {
                  const isAbnormal = (l.loss_type ?? l.lossType) === "ABNORMAL";
                  const qty = Number(l.quantity || 0);
                  const cost = Number(l.charged_cost ?? l.chargedCost ?? 0);

                  return (
                    <div
                      key={l.id || idx}
                      className="flex items-center justify-between text-xs pb-2 border-b border-border/40 last:border-0 last:pb-0"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "text-[10px] font-bold px-1.5 py-0.5 rounded",
                              isAbnormal
                                ? "bg-destructive/20 text-destructive"
                                : "bg-muted text-muted-foreground",
                            )}
                          >
                            {isAbnormal
                              ? isRtl
                                ? "فاقد غير طبيعي"
                                : "Abnormal"
                              : isRtl
                                ? "فاقد طبيعي"
                                : "Normal"}
                          </span>
                          <span className="font-semibold text-foreground">{l.reason || "—"}</span>
                        </div>
                        <span className="text-[11px] font-mono text-muted-foreground block">
                          {toSystemDigits(formatSystemNumber(qty))} {l.uom || ""}
                        </span>
                      </div>
                      <div className="text-end font-mono font-bold text-destructive">
                        {withCurrencySymbol(
                          toSystemDigits(formatSystemNumber(cost)),
                          currencySymbol,
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 6. Linked Accounting Journals (Only if present) */}
          {(detailView?.journals ?? []).length > 0 && (
            <div className="space-y-2.5">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <FileText className="size-4 text-primary" />
                {isRtl ? "القيود المحاسبية المرتبطة" : "Linked Journal Entries"}
              </span>

              <div className="rounded-2xl border border-border/70 bg-card p-3 space-y-2">
                {detailView!.journals.map((j: any, idx: number) => {
                  const entryNum = j.entry_number ?? j.entryNumber ?? "—";
                  const entryDate = j.entry_date ?? j.entryDate;
                  const memo = j.memo || "—";

                  return (
                    <div
                      key={j.id || idx}
                      className="flex items-center justify-between gap-3 text-xs p-2 rounded-xl bg-muted/20 border border-border/50"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-foreground">{entryNum}</span>
                          {entryDate && (
                            <span className="text-[10px] text-muted-foreground">
                              {formatFormalDate(entryDate)}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate mt-0.5">{memo}</p>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-primary/10 text-primary shrink-0">
                        {isRtl ? "مرحل" : "Posted"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* ─── Sticky Action Footer ─── */}
        <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {/* زر واحد للمعاينة والطباعة: الزر الثاني كان يفتح نفس نافذة
                المعاينة بالضبط، فظهر زرّان مكرران لا وظيفة ثانية لهما */}
            <Button
              size="sm"
              variant="default"
              onClick={handlePrint}
              disabled={query.isLoading}
              className="rounded-xl h-9 gap-1.5 text-xs font-bold"
            >
              <Printer className="size-3.5 shrink-0" />
              <span>{isRtl ? "معاينة وطباعة السند" : "Preview & Print"}</span>
            </Button>
            {canEdit && currentStatus === "POSTED" && order && onEdit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                  onEdit(order);
                }}
                className="rounded-xl h-9 gap-1.5 text-xs font-bold border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
              >
                <Pencil className="size-3.5 shrink-0" />
                <span>{isRtl ? "تعديل التشغيلة" : "Edit Run"}</span>
              </Button>
            )}
            {order &&
              onViewRevisions &&
              (Number(detailView?.header.revision_count ?? order.revision_count ?? 1) > 1 ||
                canEdit) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onViewRevisions(order)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-semibold"
                >
                  <History className="size-3.5 shrink-0" />
                  <span>{isRtl ? "سجل التعديلات" : "Revisions"}</span>
                </Button>
              )}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="rounded-xl h-9 text-xs"
          >
            {isRtl ? "إغلاق" : "Close"}
          </Button>
        </div>

        {/* سند الطباعة الحقيقي — بدل طباعة واجهة التطبيق كاملة */}
        {previewDoc && (
          <LuxuryPrintPreviewModal
            open={Boolean(previewDoc)}
            onClose={() => setPreviewDoc(null)}
            doc={previewDoc}
            documentType="production_order"
            defaultFormat="a4"
            labels={
              isRtl
                ? { subtotal: "تكلفة المواد الخام", grandTotal: "إجمالي تكلفة التشغيلة" }
                : { subtotal: "Raw material cost", grandTotal: "Run total cost" }
            }
            title={isRtl ? "معاينة وطباعة سند تشغيلة الإنتاج" : "Production run voucher preview"}
            rtl={isRtl}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
