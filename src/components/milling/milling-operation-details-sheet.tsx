"use client";

/**
 * لوحة تفاصيل سند الطحن (عملية تشغيل) بنفس أسلوب تفاصيل سندات الاستلام والتسليم:
 * رأس ثابت برقم السند الملوّن + النسخة + النسخ + التاريخ والوقت، شريط إجراءات،
 * ثم بطاقات الحبوب المصروفة والنواتج المستخرجة والاستخلاص والفاقد والتكاليف.
 */
import {
  Cog,
  Wheat,
  PackageCheck,
  Printer,
  Pencil,
  History,
  Undo2,
  Building2,
  Scale,
  Fuel,
  HandCoins,
  Percent,
  AlertTriangle,
  FileText,
  Phone,
  StickyNote,
  Package,
  Repeat2,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { VortexDateBadge } from "@/components/vortex-ui";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { CopyNumberButton, VoucherRevisionBadge } from "@/components/vouchers/voucher-display";
import { toSystemDigits, formatFormalDateTime } from "@/lib/format-preferences";
import { money, signedMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  fetchMillingOperationPackaging,
  type MillingOperationLine,
  type MillingOperationPackagingLine,
  type MillingOperationRecord,
} from "@/lib/milling/custody";

export function fmtQty(n: number): string {
  const v = Math.round((Number(n) || 0) * 1000) / 1000;
  return toSystemDigits(v.toLocaleString("en-US", { maximumFractionDigits: 3 }));
}

export function millingOperationStatus(r: MillingOperationRecord) {
  if (r.reversed_at) {
    return {
      key: "reversed" as const,
      label: "معكوسة",
      tone: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
      strip: "bg-rose-500",
      icon: Undo2,
    };
  }
  if (r.revision_count > 1) {
    return {
      key: "edited" as const,
      label: "معدّلة",
      tone: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
      strip: "bg-amber-500",
      icon: Pencil,
    };
  }
  return {
    key: "posted" as const,
    label: "معتمدة ومرحّلة",
    tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    strip: "bg-emerald-500",
    icon: PackageCheck,
  };
}

export function yieldTone(pct: number | null) {
  if (pct == null) return "text-muted-foreground";
  if (pct >= 95) return "text-emerald-600 dark:text-emerald-400";
  if (pct >= 85) return "text-amber-600 dark:text-amber-400";
  return "text-rose-600 dark:text-rose-400";
}

function LinesTable({
  title,
  icon,
  tone,
  lines,
  totalBags,
  totalKg,
}: {
  title: string;
  icon: React.ReactNode;
  tone: "amber" | "emerald";
  lines: MillingOperationLine[];
  totalBags: number;
  totalKg: number;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border/80 bg-surface/40">
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-b border-border/60 px-4 py-2.5",
          tone === "amber" ? "bg-amber-500/[0.06]" : "bg-emerald-500/[0.06]",
        )}
      >
        <div className="flex items-center gap-2 text-sm font-bold text-foreground">
          {icon}
          {title}
        </div>
        <span className="text-[11px] text-muted-foreground">
          {toSystemDigits(lines.length)} صنف
        </span>
      </div>
      {lines.length === 0 ? (
        <p className="p-4 text-center text-xs text-muted-foreground">لا توجد سطور</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="bg-muted/30 text-[11px] text-muted-foreground">
            <tr>
              <th className="px-4 py-2 text-start font-semibold">الصنف</th>
              <th className="px-3 py-2 text-start font-semibold">العدد</th>
              <th className="px-4 py-2 text-start font-semibold">الوزن (كجم)</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-t border-border/50">
                <td className="px-4 py-2">
                  <div className="font-bold text-foreground">{l.item_name}</div>
                  {l.item_sku && (
                    <div className="font-mono text-[10px] text-muted-foreground">{l.item_sku}</div>
                  )}
                </td>
                <td className="px-3 py-2 font-mono tabular-nums">{fmtQty(l.bags)}</td>
                <td
                  className={cn(
                    "px-4 py-2 font-mono font-bold tabular-nums",
                    tone === "amber"
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {fmtQty(l.kg)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-border bg-muted/20 font-bold">
            <tr>
              <td className="px-4 py-2">الإجمالي</td>
              <td className="px-3 py-2 font-mono tabular-nums">{fmtQty(totalBags)}</td>
              <td className="px-4 py-2 font-mono tabular-nums">{fmtQty(totalKg)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </div>
  );
}

export interface MillingOperationDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: MillingOperationRecord | null;
  canEdit?: boolean;
  onEdit?: (r: MillingOperationRecord) => void;
  onReverse?: (r: MillingOperationRecord) => void;
  onPrint?: (r: MillingOperationRecord) => void;
  onViewRevisions?: (r: MillingOperationRecord) => void;
  onOpenServiceDocument?: (r: MillingOperationRecord) => void;
}

function PackagingDetails({ record }: { record: MillingOperationRecord }) {
  const { data: lines = [] } = useQuery({
    queryKey: ["milling-operation-packaging", record.operation_number, !!record.reversed_at],
    queryFn: () => fetchMillingOperationPackaging(record.operation_number, !!record.reversed_at),
  });
  if (lines.length === 0) return null;
  const issued = lines.filter((l) => l.direction === "ISSUED");
  const received = lines.filter((l) => l.direction === "RECEIVED");
  const billedTotal = issued.reduce((s, l) => s + l.line_total, 0);
  const exchangeTotal = received.reduce((s, l) => s + l.line_total, 0);
  const costTotal = issued.reduce((s, l) => s + l.total_cost, 0);
  const row = (l: MillingOperationPackagingLine) => {
    const badge =
      l.billing === "BILLED"
        ? { t: "مفوترة", c: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400" }
        : l.billing === "INCLUDED"
          ? {
              t: "ضمن الخدمة",
              c: "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-400",
            }
          : {
              t: "من العميل",
              c: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
            };
    const value = l.billing === "INCLUDED" ? l.total_cost : l.line_total;
    return (
      <div key={l.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold text-foreground">{l.product_name}</span>
            <span
              className={cn("rounded-full border px-1.5 py-0.5 text-[10px] font-bold", badge.c)}
            >
              {badge.t}
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
            {fmtQty(l.quantity)} ×{" "}
            {toSystemDigits(money(l.billing === "INCLUDED" ? l.unit_cost : l.unit_price))}
          </div>
        </div>
        <span
          className={cn(
            "font-mono font-bold tabular-nums",
            l.direction === "RECEIVED" && "text-emerald-600 dark:text-emerald-400",
          )}
        >
          {l.direction === "RECEIVED" ? "−" : ""}
          {toSystemDigits(money(value))}
        </span>
      </div>
    );
  };
  return (
    <div className="overflow-hidden rounded-2xl border border-border/80 bg-surface/40">
      <div className="flex items-center gap-2 border-b border-border/60 bg-muted/20 px-4 py-2.5 text-sm font-bold text-foreground">
        <Package className="size-4 text-sky-500" />
        مواد التعبئة
      </div>
      <div className="divide-y divide-border/50 text-xs">
        {issued.map(row)}
        {received.length > 0 && (
          <div className="flex items-center gap-2 bg-emerald-500/[0.04] px-4 py-2 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
            <Repeat2 className="size-3.5" />
            أكياس مستلمة من العميل (تُخصم من الفاتورة وتدخل المخزون)
          </div>
        )}
        {received.map(row)}
        {billedTotal > 0 && (
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-muted-foreground">إجمالي التعبئة المفوترة</span>
            <span className="font-mono font-bold tabular-nums">
              {toSystemDigits(money(billedTotal))}
            </span>
          </div>
        )}
        {exchangeTotal > 0 && (
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-muted-foreground">قيمة أكياس العميل المخصومة</span>
            <span className="font-mono font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
              {signedMoney(exchangeTotal, undefined, "−")}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between px-4 py-2 text-[11px] text-muted-foreground">
          <span>تكلفة المواد المصروفة من المخزون</span>
          <span className="font-mono tabular-nums">{toSystemDigits(money(costTotal))}</span>
        </div>
      </div>
    </div>
  );
}

export function MillingOperationDetailsSheet({
  open,
  onOpenChange,
  record,
  canEdit,
  onEdit,
  onReverse,
  onPrint,
  onViewRevisions,
  onOpenServiceDocument,
}: MillingOperationDetailsSheetProps) {
  if (!record) return null;
  const status = millingOperationStatus(record);
  const StatusIcon = status.icon;
  const isReversed = Boolean(record.reversed_at);
  const linkedToService = Boolean(record.milling_document_id);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        dir="rtl"
        className="w-full max-w-full overflow-y-auto border-border bg-card p-0 sm:max-w-2xl sm:rounded-s-3xl"
      >
        <div className="flex h-full flex-col">
          <div className="sticky top-0 z-20 border-b border-border bg-card/95 p-6 backdrop-blur-md">
            <SheetHeader className="space-y-4 text-start">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-primary/30 bg-primary/10 text-primary shadow-sm">
                    <Cog className="size-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SheetTitle className="font-mono text-xl font-black text-primary">
                        {record.operation_number}
                      </SheetTitle>
                      <VoucherRevisionBadge
                        revision={record.revision_count}
                        size="md"
                        onClick={onViewRevisions ? () => onViewRevisions(record) : undefined}
                      />
                      <CopyNumberButton value={record.operation_number} size="md" />
                    </div>
                    <SheetDescription className="mt-0.5 text-xs font-medium text-muted-foreground">
                      سند طحن وتشغيل — صرف حبوب من أمانة العميل وإضافة النواتج المستخرجة
                    </SheetDescription>
                    {record.milling_document_number && (
                      <button
                        type="button"
                        onClick={() => onOpenServiceDocument?.(record)}
                        className="mt-1 inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-700 transition hover:bg-sky-500/20 dark:text-sky-300"
                      >
                        <FileText className="size-3" />
                        مرتبط بمستند الخدمة {record.milling_document_number}
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold",
                      status.tone,
                    )}
                  >
                    <StatusIcon className="size-3.5" />
                    {status.label}
                  </span>
                  <VortexDateBadge date={record.created_at} variant="subtle" size="sm" />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {onPrint && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onPrint(record)}
                    className="gap-2 rounded-xl border-border font-bold shadow-xs hover:border-primary"
                  >
                    <Printer className="size-4" />
                    <span>طباعة السند</span>
                  </Button>
                )}
                {canEdit && onEdit && !isReversed && !linkedToService && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onEdit(record)}
                    className="gap-2 rounded-xl border-amber-500/30 bg-amber-500/10 font-bold text-amber-700 shadow-xs hover:bg-amber-500/20 dark:text-amber-300"
                  >
                    <Pencil className="size-3.5" />
                    <span>تعديل في شاشة الطحن</span>
                  </Button>
                )}
                {onViewRevisions && record.revision_count > 1 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onViewRevisions(record)}
                    className="gap-2 rounded-xl border-border font-bold shadow-xs hover:border-amber-500/50"
                  >
                    <History className="size-3.5 text-amber-500" />
                    <span>سجل التعديلات</span>
                  </Button>
                )}
                {canEdit && onReverse && !isReversed && !linkedToService && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onReverse(record)}
                    className="ms-auto gap-2 rounded-xl border-rose-500/30 bg-rose-500/10 font-bold text-rose-600 shadow-xs hover:bg-rose-500/20 dark:text-rose-400"
                  >
                    <Undo2 className="size-3.5" />
                    <span>عكس الطحنة</span>
                  </Button>
                )}
              </div>
            </SheetHeader>
          </div>

          <div className="flex-1 space-y-5 p-6">
            {isReversed && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs">
                <Undo2 className="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-rose-400" />
                <div>
                  <div className="font-bold text-rose-700 dark:text-rose-300">
                    عُكست هذه الطحنة في {formatFormalDateTime(record.reversed_at!).full}
                  </div>
                  {record.reversal_reason && (
                    <div className="mt-0.5 text-muted-foreground">
                      السبب: {record.reversal_reason}
                    </div>
                  )}
                  <div className="mt-0.5 text-muted-foreground">
                    أُعيدت الحبوب لأمانة العميل وسُحبت النواتج وأُعيد الوقود وعُكست القيود.
                  </div>
                </div>
              </div>
            )}

            {linkedToService && !isReversed && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-800 dark:text-sky-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>
                  هذه الطحنة جزء من مستند خدمة طحن؛ يتم تعديلها أو عكسها من سند الاستلام المرتبط.
                </span>
              </div>
            )}

            {(record.revision_count > 1 || record.last_edit_reason) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs">
                <div className="flex items-start gap-2.5">
                  <History className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <div className="font-bold text-amber-800 dark:text-amber-300">
                      سند معدّل — النسخة v{toSystemDigits(record.revision_count)}
                    </div>
                    {record.last_edit_reason && (
                      <div className="mt-0.5 text-muted-foreground">
                        آخر سبب تعديل: {record.last_edit_reason}
                      </div>
                    )}
                  </div>
                </div>
                {record.last_edited_at && (
                  <VortexDateBadge date={record.last_edited_at} variant="subtle" size="sm" />
                )}
              </div>
            )}

            {/* العميل والمستودع */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-surface/50 p-4">
                <PartyAvatar name={record.customer_name} className="size-10 text-sm" />
                <div className="min-w-0">
                  <div className="text-[11px] text-muted-foreground">العميل</div>
                  <div className="truncate text-sm font-bold text-foreground">
                    {record.customer_name}
                  </div>
                  {record.customer_phone && (
                    <div
                      className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground"
                      dir="ltr"
                    >
                      <Phone className="size-3" />
                      {toSystemDigits(record.customer_phone)}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-surface/50 p-4">
                <div className="grid size-10 shrink-0 place-items-center rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <Building2 className="size-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-muted-foreground">المستودع</div>
                  <div className="truncate text-sm font-bold text-foreground">
                    {record.warehouse_name}
                  </div>
                </div>
              </div>
            </div>

            {/* مؤشرات الموازنة */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                {
                  label: "حبوب مصروفة",
                  value: `${fmtQty(record.grain_kg)} كجم`,
                  icon: <Wheat className="size-4 text-amber-500" />,
                  tone: "text-amber-600 dark:text-amber-400",
                },
                {
                  label: "نواتج مستخرجة",
                  value: `${fmtQty(record.output_kg)} كجم`,
                  icon: <PackageCheck className="size-4 text-emerald-500" />,
                  tone: "text-emerald-600 dark:text-emerald-400",
                },
                {
                  label: "نسبة الاستخلاص",
                  value:
                    record.yield_pct == null
                      ? "—"
                      : `${toSystemDigits(record.yield_pct.toFixed(1))}%`,
                  icon: <Percent className="size-4 text-primary" />,
                  tone: yieldTone(record.yield_pct),
                },
                {
                  label: "الفاقد التشغيلي",
                  value: `${fmtQty(record.loss_kg)} كجم`,
                  icon: <Scale className="size-4 text-rose-500" />,
                  tone: record.loss_kg > 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground",
                },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded-2xl border border-border/80 bg-surface/50 p-3"
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    {m.icon}
                    {m.label}
                  </div>
                  <div className={cn("mt-1 font-mono text-sm font-black tabular-nums", m.tone)}>
                    {m.value}
                  </div>
                </div>
              ))}
            </div>

            <LinesTable
              title="الحبوب المصروفة من أمانة العميل"
              icon={<Wheat className="size-4 text-amber-500" />}
              tone="amber"
              lines={record.grains}
              totalBags={record.grain_bags}
              totalKg={record.grain_kg}
            />
            <LinesTable
              title="النواتج المستخرجة والمضافة للأمانة"
              icon={<PackageCheck className="size-4 text-emerald-500" />}
              tone="emerald"
              lines={record.outputs}
              totalBags={record.output_bags}
              totalKg={record.output_kg}
            />

            <PackagingDetails record={record} />

            {/* التكاليف */}
            <div className="overflow-hidden rounded-2xl border border-border/80 bg-surface/40">
              <div className="border-b border-border/60 bg-muted/20 px-4 py-2.5 text-sm font-bold text-foreground">
                تكاليف التشغيل
              </div>
              <div className="divide-y divide-border/50 text-xs">
                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Fuel className="size-3.5 text-orange-500" />
                    الوقود {record.diesel_product_name
                      ? `(${record.diesel_product_name})`
                      : ""} — {fmtQty(record.diesel_quantity)}
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {toSystemDigits(money(record.diesel_total_cost))}
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <HandCoins className="size-3.5 text-sky-500" />
                    العمالة المباشرة
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {toSystemDigits(money(record.direct_labor_cost))}
                  </span>
                </div>
                <div className="flex items-center justify-between bg-primary/[0.05] px-4 py-3">
                  <span className="font-bold text-foreground">إجمالي تكلفة الطحنة</span>
                  <span className="font-mono text-sm font-black text-primary tabular-nums">
                    {toSystemDigits(money(record.total_cost))}
                  </span>
                </div>
                {record.grain_kg > 0 && record.total_cost > 0 && (
                  <div className="flex items-center justify-between px-4 py-2 text-[11px] text-muted-foreground">
                    <span>تكلفة الكيلو المطحون</span>
                    <span className="font-mono tabular-nums">
                      {toSystemDigits(money(record.total_cost / record.grain_kg))}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {record.notes && (
              <div className="flex items-start gap-2 rounded-2xl border border-border/80 bg-surface/50 p-4 text-xs">
                <StickyNote className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="text-foreground">{record.notes}</span>
              </div>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
