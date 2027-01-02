"use client";

import { withCurrencySymbol } from "@/lib/format";
import * as React from "react";
import { useEffect, useState } from "react";
import {
  History,
  UserCheck,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  FileSpreadsheet,
  Copy,
  Check,
  AlertCircle,
  Package,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { VortexDateBadge } from "@/components/vortex-ui/display/vortex-date-badge";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { getSaleRevisions, type InvoiceRevisionRecord } from "@/lib/api/sales-bridge";
import { getPurchaseRevisions } from "@/lib/api/purchasing-bridge";
import {
  getMillingDeliveryRevisions,
  getMillingIntakeRevisions,
  getMillingOperationRevisions,
} from "@/lib/milling/custody";
import { getProductionOrderRevisions } from "@/lib/production/production-orders";
import { cn } from "@/lib/utils";

export interface InvoiceRevisionsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  type:
    | "sale"
    | "purchase"
    | "milling_intake"
    | "milling_delivery"
    | "milling_operation"
    | "production_order";
  invoiceId: string | null;
  invoiceNumber?: string | null;
  initialRevisions?: InvoiceRevisionRecord[];
}

export function InvoiceRevisionsDrawer({
  open,
  onOpenChange,
  type,
  invoiceId,
  invoiceNumber,
  initialRevisions,
}: InvoiceRevisionsDrawerProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();

  const [revisions, setRevisions] = useState<InvoiceRevisionRecord[]>(initialRevisions ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !invoiceId) return;
    if (initialRevisions && initialRevisions.length > 0) {
      setRevisions(initialRevisions);
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const fetcher =
      type === "sale"
        ? getSaleRevisions(invoiceId)
        : type === "purchase"
          ? getPurchaseRevisions(invoiceId)
          : type === "milling_intake"
            ? getMillingIntakeRevisions(invoiceId)
            : type === "production_order"
              ? getProductionOrderRevisions(invoiceId)
              : type === "milling_operation"
                ? getMillingOperationRevisions(invoiceId)
                : getMillingDeliveryRevisions(invoiceId);

    fetcher
      .then((rows) => {
        if (!cancelled) setRevisions(rows);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(
            err?.message ||
              (isRtl ? "تعذر تحميل سجل التعديلات" : "Failed to load revision history"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, invoiceId, type, initialRevisions, isRtl]);

  const copyId = (id: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isRtl ? "left" : "right"}
        className="w-full sm:max-w-xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden"
        dir={isRtl ? "rtl" : "ltr"}
      >
        <SheetHeader className="shrink-0 p-5 border-b border-border/60 bg-muted/20 text-start">
          <div className="flex items-center gap-3">
            <div className="grid size-11 shrink-0 place-items-center rounded-2xl border border-primary/30 bg-primary/10 text-primary">
              <History className="size-5" />
            </div>
            <div className="min-w-0">
              <SheetTitle className="text-base sm:text-lg font-black text-foreground flex items-center gap-2 flex-wrap">
                <span>
                  {type === "production_order"
                    ? isRtl
                      ? "سجل تعديلات تشغيلة الإنتاج"
                      : "Production Run Revision History"
                    : type === "milling_intake"
                      ? isRtl
                        ? "سجل تعديلات سند الاستلام"
                        : "Intake Revision History"
                      : type === "milling_delivery"
                        ? isRtl
                          ? "سجل تعديلات سند التسليم"
                          : "Delivery Revision History"
                        : type === "milling_operation"
                          ? isRtl
                            ? "سجل تعديلات سند الطحن"
                            : "Milling Run Revision History"
                          : isRtl
                            ? "سجل تعديلات الفاتورة"
                            : "Invoice Revision History"}
                </span>
                {invoiceNumber && (
                  <span className="font-mono text-sm font-bold text-primary bg-primary/10 border border-primary/25 px-2 py-0.5 rounded-lg">
                    {invoiceNumber}
                  </span>
                )}
              </SheetTitle>
              <SheetDescription className="text-xs text-muted-foreground mt-0.5">
                {type === "production_order"
                  ? isRtl
                    ? "توثيق كامل لكل تعديل على تشغيلة الإنتاج مع القيود العكسية والجديدة ولقطة التكاليف والمواد والنواتج قبل وبعد"
                    : "Complete audit timeline showing reversed/reposted journals and before/after production cost, material, and output snapshots"
                  : type === "milling_operation"
                    ? isRtl
                      ? "توثيق كامل لكل تعديل على عملية الطحن: الحبوب والنواتج والوقود والعمالة قبل وبعد"
                      : "Complete audit timeline of grains, outputs, fuel and labor before/after each edit"
                    : type === "milling_delivery"
                      ? isRtl
                        ? "توثيق كامل لكل تعديل على سند التسليم ولقطة الأرصدة والكميات قبل وبعد"
                        : "Complete audit timeline showing before/after snapshots for custody delivery"
                      : isRtl
                        ? "توثيق كامل لكل نسخة تعديل مع القيد المحاسبي العكسي والجديد ولقطة قبل وبعد"
                        : "Complete audit timeline showing reversals, reposted entries, and before/after snapshots"}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar">
          {loading ? (
            <div className="py-12 text-center text-muted-foreground space-y-2">
              <RefreshCw className="mx-auto size-5 animate-spin text-primary" />
              <p className="text-xs">
                {isRtl ? "جاري تحميل سجل التعديلات..." : "Loading revision history..."}
              </p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-500 flex items-center gap-2">
              <AlertCircle className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : revisions.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground space-y-2 rounded-2xl border border-dashed border-border/70 p-6">
              <History className="mx-auto size-8 opacity-40" />
              <p className="text-sm font-semibold text-foreground">
                {isRtl ? "لا توجد تعديلات مسجلة" : "No edits recorded"}
              </p>
              <p className="text-xs">
                {type === "production_order"
                  ? isRtl
                    ? "هذه التشغيلة لا تزال في نسختها الأصلية (v1)."
                    : "This production run is still on its original version (v1)."
                  : isRtl
                    ? "هذه الفاتورة لا تزال في نسختها الأصلية (v1)."
                    : "This invoice is still on its original version (v1)."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {revisions.map((rev) => {
                const beforeInv = rev.before_snapshot?.invoice ?? {};
                const afterInv = rev.after_snapshot?.invoice ?? {};
                const beforeSum = rev.before_snapshot?.summary ?? {};
                const afterSum = rev.after_snapshot?.summary ?? {};
                const beforeOrder = rev.before_snapshot?.order ?? {};
                const afterOrder = rev.after_snapshot?.order ?? {};
                const beforeMats = Array.isArray(rev.before_snapshot?.materials)
                  ? rev.before_snapshot.materials
                  : [];
                const afterMats = Array.isArray(rev.after_snapshot?.materials)
                  ? rev.after_snapshot.materials
                  : [];
                const beforeOuts = Array.isArray(rev.before_snapshot?.outputs)
                  ? rev.before_snapshot.outputs
                  : [];
                const afterOuts = Array.isArray(rev.after_snapshot?.outputs)
                  ? rev.after_snapshot.outputs
                  : [];
                const beforeItems = Array.isArray(rev.before_snapshot?.items)
                  ? rev.before_snapshot.items
                  : [];
                const afterItems = Array.isArray(rev.after_snapshot?.items)
                  ? rev.after_snapshot.items
                  : [];

                const prevTotal = Number(
                  beforeOrder.total_cost ?? beforeInv.total ?? beforeSum.total ?? 0,
                );
                const nextTotal = Number(
                  afterOrder.total_cost ?? afterInv.total ?? afterSum.total ?? 0,
                );
                const prevMatCost = Number(beforeOrder.material_cost ?? 0);
                const nextMatCost = Number(afterOrder.material_cost ?? 0);
                const prevConvCost = Number(beforeOrder.conversion_cost ?? 0);
                const nextConvCost = Number(afterOrder.conversion_cost ?? 0);
                const prevPaid = Number(beforeInv.paid ?? beforeSum.paid ?? 0);
                const nextPaid = Number(afterInv.paid ?? afterSum.paid ?? 0);
                const prevDiscount = Number(beforeInv.discount ?? beforeSum.discount ?? 0);
                const nextDiscount = Number(afterInv.discount ?? afterSum.discount ?? 0);
                const prevBags = Number(beforeSum.bags ?? 0);
                const nextBags = Number(afterSum.bags ?? 0);
                const prevKg = Number(beforeSum.kg ?? 0);
                const nextKg = Number(afterSum.kg ?? 0);
                const totalDelta = nextTotal - prevTotal;

                return (
                  <div
                    key={rev.id}
                    className="rounded-2xl border border-border/80 bg-card p-4 space-y-3 shadow-xs"
                  >
                    {/* Header: Version Badge + Editor + Time */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-xs font-black text-primary">
                          v{toSystemDigits(rev.revision_number - 1)}
                          <ArrowIcon className="size-3" />v{toSystemDigits(rev.revision_number)}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
                          <UserCheck className="size-3.5 text-muted-foreground" />
                          {rev.edited_by_name || (isRtl ? "مستخدم النظام" : "System user")}
                        </span>
                      </div>
                      <VortexDateBadge date={rev.edited_at} variant="formal" size="sm" showTime />
                    </div>

                    {/* Mandatory Edit Reason */}
                    <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs">
                      <span className="font-bold text-amber-600 dark:text-amber-400">
                        {isRtl ? "سبب التعديل: " : "Reason: "}
                      </span>
                      <span className="text-foreground">{rev.edit_reason}</span>
                    </div>

                    {/* Summary Diff Grid */}
                    {type === "production_order" ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "إجمالي التكلفة" : "Total Cost"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                            <span className="text-muted-foreground line-through">
                              {toSystemDigits(money(prevTotal))}
                            </span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-foreground">
                              {withCurrencySymbol(toSystemDigits(money(nextTotal)), currencySymbol)}
                            </span>
                          </div>
                          {Math.abs(totalDelta) > 0.005 && (
                            <span
                              className={cn(
                                "font-mono text-[10px] font-semibold",
                                totalDelta > 0 ? "text-amber-500" : "text-emerald-500",
                              )}
                            >
                              {totalDelta > 0 ? "+" : ""}
                              {toSystemDigits(money(totalDelta))}
                            </span>
                          )}
                        </div>

                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "تكلفة المواد" : "Material Cost"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                            <span className="text-muted-foreground">
                              {toSystemDigits(money(prevMatCost))}
                            </span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-foreground">
                              {toSystemDigits(money(nextMatCost))}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "تكاليف التحويل" : "Conversion"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                            <span className="text-muted-foreground">
                              {toSystemDigits(money(prevConvCost))}
                            </span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-emerald-500">
                              {toSystemDigits(money(nextConvCost))}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "المواد / النواتج" : "Mats / Outputs"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                            <Package className="size-3 text-muted-foreground shrink-0" />
                            <span>
                              {toSystemDigits(beforeMats.length)}/
                              {toSystemDigits(beforeOuts.length)}
                            </span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-foreground">
                              {toSystemDigits(afterMats.length)}/{toSystemDigits(afterOuts.length)}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : type === "milling_operation" ? (
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        {[
                          {
                            label: isRtl ? "الحبوب (كجم)" : "Grains (kg)",
                            prev: Number(rev.before_snapshot?.totalGrainKg ?? 0),
                            next: Number(rev.after_snapshot?.totalGrainKg ?? 0),
                            tone: "text-amber-500",
                            isMoney: false,
                          },
                          {
                            label: isRtl ? "النواتج (كجم)" : "Outputs (kg)",
                            prev: Number(rev.before_snapshot?.totalOutputKg ?? 0),
                            next: Number(rev.after_snapshot?.totalOutputKg ?? 0),
                            tone: "text-emerald-500",
                            isMoney: false,
                          },
                          {
                            label: isRtl ? "تكلفة التشغيل" : "Run cost",
                            prev: Number(rev.before_snapshot?.total ?? 0),
                            next: Number(rev.after_snapshot?.total ?? 0),
                            tone: "text-foreground",
                            isMoney: true,
                          },
                        ].map((m) => (
                          <div
                            key={m.label}
                            className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5"
                          >
                            <span className="text-[10px] text-muted-foreground block">
                              {m.label}
                            </span>
                            <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                              <span className="text-muted-foreground line-through">
                                {toSystemDigits(m.isMoney ? money(m.prev) : m.prev)}
                              </span>
                              <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                              <span className={cn("font-bold", m.tone)}>
                                {toSystemDigits(m.isMoney ? money(m.next) : m.next)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : type === "milling_delivery" ? (
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "العدد (أكياس)" : "Bags"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                            <span className="text-muted-foreground line-through">
                              {toSystemDigits(prevBags)}
                            </span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-foreground">
                              {toSystemDigits(nextBags)}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "الوزن (كجم)" : "Weight (kg)"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                            <span className="text-muted-foreground line-through">
                              {toSystemDigits(prevKg)}
                            </span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-emerald-500">
                              {toSystemDigits(nextKg)} {isRtl ? "كجم" : "kg"}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "عدد الأصناف" : "Lines"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px]">
                            <Package className="size-3 text-muted-foreground" />
                            <span>{toSystemDigits(beforeItems.length)}</span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-foreground">
                              {toSystemDigits(afterItems.length)}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "الإجمالي" : "Total"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                            <span className="text-muted-foreground line-through">
                              {toSystemDigits(money(prevTotal))}
                            </span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-foreground">
                              {withCurrencySymbol(toSystemDigits(money(nextTotal)), currencySymbol)}
                            </span>
                          </div>
                          {Math.abs(totalDelta) > 0.005 && (
                            <span
                              className={cn(
                                "font-mono text-[10px] font-semibold",
                                totalDelta > 0 ? "text-emerald-500" : "text-rose-500",
                              )}
                            >
                              {totalDelta > 0 ? "+" : ""}
                              {toSystemDigits(money(totalDelta))}
                            </span>
                          )}
                        </div>

                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "المدفوع" : "Paid"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                            <span className="text-muted-foreground">
                              {toSystemDigits(money(prevPaid))}
                            </span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-emerald-500">
                              {toSystemDigits(money(nextPaid))}
                            </span>
                          </div>
                        </div>

                        {type === "milling_intake" ? (
                          <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                            <span className="text-[10px] text-muted-foreground block">
                              {isRtl ? "الأكياس / الوزن" : "Bags / Weight"}
                            </span>
                            <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                              <span className="text-muted-foreground">
                                {toSystemDigits(prevBags)} ({toSystemDigits(prevKg)})
                              </span>
                              <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                              <span className="font-bold text-foreground">
                                {toSystemDigits(nextBags)} ({toSystemDigits(nextKg)} كجم)
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                            <span className="text-[10px] text-muted-foreground block">
                              {isRtl ? "الخصم" : "Discount"}
                            </span>
                            <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] flex-wrap">
                              <span className="text-muted-foreground">
                                {toSystemDigits(money(prevDiscount))}
                              </span>
                              <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                              <span className="font-bold text-foreground">
                                {toSystemDigits(money(nextDiscount))}
                              </span>
                            </div>
                          </div>
                        )}

                        <div className="rounded-xl border border-border/60 bg-surface-2/40 p-2.5">
                          <span className="text-[10px] text-muted-foreground block">
                            {isRtl ? "عدد البنود" : "Lines"}
                          </span>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px]">
                            <Package className="size-3 text-muted-foreground" />
                            <span>{toSystemDigits(beforeItems.length)}</span>
                            <ArrowIcon className="size-3 text-muted-foreground shrink-0" />
                            <span className="font-bold text-foreground">
                              {toSystemDigits(afterItems.length)}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Journal Entry Trail */}
                    {(rev.reversed_journal_entry_id || rev.new_journal_entry_id) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                        <FileSpreadsheet className="size-3.5 text-muted-foreground shrink-0" />
                        {rev.reversed_journal_entry_id && (
                          <button
                            type="button"
                            onClick={() => copyId(rev.reversed_journal_entry_id!)}
                            className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-surface-2/60 px-2 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground transition"
                            title={isRtl ? "نسخ معرف القيد العكسي" : "Copy reversal entry ID"}
                          >
                            <span>{isRtl ? "قيد عكسي:" : "Reversal:"}</span>
                            <span>{rev.reversed_journal_entry_id.slice(0, 8)}</span>
                            {copiedId === rev.reversed_journal_entry_id ? (
                              <Check className="size-3 text-emerald-500" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                          </button>
                        )}
                        {rev.new_journal_entry_id && (
                          <button
                            type="button"
                            onClick={() => copyId(rev.new_journal_entry_id!)}
                            className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/5 px-2 py-0.5 font-mono text-[10px] text-primary hover:bg-primary/10 transition"
                            title={isRtl ? "نسخ معرف القيد الجديد" : "Copy new entry ID"}
                          >
                            <span>{isRtl ? "القيد الجديد:" : "New JE:"}</span>
                            <span>{rev.new_journal_entry_id.slice(0, 8)}</span>
                            {copiedId === rev.new_journal_entry_id ? (
                              <Check className="size-3 text-emerald-500" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20 flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="rounded-xl h-9 text-xs"
          >
            {isRtl ? "إغلاق" : "Close"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
