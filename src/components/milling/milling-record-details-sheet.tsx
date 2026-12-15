"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Wheat,
  Truck,
  Receipt,
  Printer,
  Copy,
  Check,
  Wallet,
  Building2,
  User,
  Clock,
  Phone,
  FileText,
  AlertCircle,
  CheckCircle2,
  PackageCheck,
  Scale,
  Sparkles,
  Layers,
  Calendar,
  Pencil,
  History,
  Cog,
  Fuel,
  Users,
  RotateCcw,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { VortexDateBadge } from "@/components/vortex-ui";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { formatFormalDateTime, toSystemDigits } from "@/lib/format-preferences";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { PaymentMethodChip } from "@/components/ui/payment-method";
import { supabase } from "@/integrations/supabase/client";
import { fmtNum } from "@/components/milling/milling-ui";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";

export interface MillingRecordDetailLine {
  id: string;
  entry_type: "INTAKE" | "MILLING" | "DELIVERY" | "ADJUSTMENT";
  item_name: string;
  item_sku?: string | null;
  bags_in: number;
  bags_out: number;
  kg_in: number;
  kg_out: number;
  notes?: string | null;
}

export interface UnifiedMillingRecord {
  id: string;
  document_number: string;
  linked_milling_doc_number?: string | null;
  record_type: "INTAKE" | "DELIVERY" | "INTAKE_DELIVERY" | "MILLING";
  status: "RECEIVED" | "PROCESSED" | "DELIVERED" | "REVERSED";
  created_at: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  customer_balance?: number;
  warehouse_id: string | null;
  warehouse_name: string;

  // Aggregate quantities
  total_intake_bags: number;
  total_intake_kg: number;
  total_delivered_bags: number;
  total_delivered_kg: number;
  intake_summary: string;
  delivery_summary: string;

  // Standalone milling operation metadata (for MILLING records)
  operation_id?: string | null;
  operation_status?: "POSTED" | "REVERSED" | null;
  consumables_total_cost?: number;
  direct_costs_total?: number;
  loss_kg?: number;
  reversal_reason?: string | null;

  // Financial details (from linked sales_invoice)
  invoice_id: string | null;
  invoice_number: string | null;
  invoice_status: string | null;
  billing_basis?: string | null;
  fee_per_unit?: number | null;
  fee_quantity?: number | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  remaining: number;
  payment_method: string | null;
  payment_status: string | null;
  note: string | null;

  // Detail item lines
  lines: MillingRecordDetailLine[];

  // Revision & Audit info
  revision_count?: number;
  last_edited_at?: string | null;
  last_edit_reason?: string | null;
  edit_type?: "milling_intake" | "milling_delivery";
  edit_target_id?: string;
  can_edit?: boolean;

  // Raw reference
  raw_service_doc?: any;
}

interface MillingRecordDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: UnifiedMillingRecord | null;
  onPrint?: (record: UnifiedMillingRecord) => void;
  onWhatsApp?: (record: UnifiedMillingRecord) => void;
  onCollect?: (record: UnifiedMillingRecord) => void;
  canEdit?: boolean;
  onEdit?: (record: UnifiedMillingRecord) => void;
  onViewRevisions?: (record: UnifiedMillingRecord) => void;
  canReverse?: boolean;
  onReverse?: (operationId: string, reason: string) => Promise<void>;
  isRtl?: boolean;
}

export function MillingRecordDetailsSheet({
  open,
  onOpenChange,
  record,
  onPrint,
  onWhatsApp,
  onCollect,
  canEdit = false,
  onEdit,
  onViewRevisions,
  canReverse = false,
  onReverse,
  isRtl = true,
}: MillingRecordDetailsSheetProps) {
  const [copied, setCopied] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState("");
  const [reversing, setReversing] = useState(false);
  const currencySymbol = getCompanyCurrencySymbol();

  const opsCostsQuery = useQuery({
    queryKey: ["milling", "operation-costs", record?.operation_id ?? null],
    enabled: Boolean(open && record?.operation_id),
    queryFn: async () => {
      const [{ data: cons, error: cErr }, { data: dcs, error: dErr }] = await Promise.all([
        (supabase as any)
          .from("milling_operation_consumables")
          .select(
            "id, entered_quantity, base_quantity, unit_cost, total_cost, expense_account_code, status, note, products(name, name_ar, sku), units(name, name_ar, short_name), warehouses(name, name_ar)",
          )
          .eq("operation_id", record?.operation_id)
          .order("created_at", { ascending: true }),
        (supabase as any)
          .from("milling_operation_direct_costs")
          .select(
            "id, account_code, description, amount, payment_method, status, note, expense_categories(name, name_ar)",
          )
          .eq("operation_id", record?.operation_id)
          .order("created_at", { ascending: true }),
      ]);
      if (cErr) throw cErr;
      if (dErr) throw dErr;
      return {
        consumables: (cons ?? []) as any[],
        directCosts: (dcs ?? []) as any[],
      };
    },
    staleTime: 15_000,
  });

  if (!record) return null;

  const isMillingOp = record.record_type === "MILLING";
  const isIntake = record.record_type === "INTAKE" || record.record_type === "INTAKE_DELIVERY";

  const editButtonLabel =
    record.edit_type === "milling_delivery"
      ? isRtl
        ? "تعديل سند التسليم"
        : "Edit Delivery"
      : record.status !== "RECEIVED"
        ? isRtl
          ? "تعديل فاتورة الأجور فقط"
          : "Edit Fee Invoice Only"
        : isRtl
          ? "تعديل السند والأجور"
          : "Edit Intake & Fee";

  const intakeLines = record.lines.filter((l) => l.entry_type === "INTAKE");
  const deliveryLines = record.lines.filter((l) => l.entry_type === "DELIVERY");
  const millingInputLines = record.lines.filter(
    (l) => l.entry_type === "MILLING" && (l.bags_out > 0 || l.kg_out > 0),
  );
  const millingOutputLines = record.lines.filter(
    (l) => l.entry_type === "MILLING" && (l.bags_in > 0 || l.kg_in > 0),
  );

  const copyDocNumber = () => {
    navigator.clipboard.writeText(record.document_number);
    setCopied(true);
    toast.success(
      isRtl
        ? `تم نسخ رقم المستند: ${record.document_number}`
        : `Copied document number: ${record.document_number}`,
    );
    setTimeout(() => setCopied(false), 2000);
  };

  const statusMeta = () => {
    if (record.status === "REVERSED" || record.operation_status === "REVERSED") {
      return {
        label: isRtl ? "معكوسة / ملغاة" : "Reversed",
        tone: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
        icon: RotateCcw,
      };
    }
    if (record.record_type === "MILLING") {
      return {
        label: isRtl ? "عملية طحن معتمدة" : "Milled Operation",
        tone: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
        icon: Cog,
      };
    }
    if (record.record_type === "DELIVERY" || record.status === "DELIVERED") {
      return {
        label: isRtl ? "مُسلَّم بالكامل" : "Delivered",
        tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
        icon: PackageCheck,
      };
    }
    if (record.status === "PROCESSED") {
      return {
        label: isRtl ? "مطحون — بانتظار التسليم" : "Processed / Ready",
        tone: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
        icon: Clock,
      };
    }
    return {
      label: isRtl ? "مستلم في المستودع" : "Received in Mill",
      tone: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
      icon: CheckCircle2,
    };
  };

  const status = statusMeta();
  const StatusIcon = status.icon;

  const hasInvoice = Boolean(record.invoice_id || record.total > 0);
  const hasRemaining = record.remaining > 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isRtl ? "left" : "right"}
        className="w-full max-w-full overflow-y-auto border-border bg-card p-0 sm:max-w-2xl sm:rounded-s-3xl"
      >
        <div className="flex h-full flex-col">
          {/* Header */}
          <div className="sticky top-0 z-20 border-b border-border bg-card/95 p-6 backdrop-blur-md">
            <SheetHeader className="space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div
                    className={cn(
                      "grid size-12 shrink-0 place-items-center rounded-2xl border shadow-sm",
                      isMillingOp
                        ? "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400"
                        : isIntake
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                    )}
                  >
                    {isMillingOp ? (
                      <Cog className="size-6" />
                    ) : isIntake ? (
                      <Wheat className="size-6" />
                    ) : (
                      <Truck className="size-6" />
                    )}
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <SheetTitle className="text-xl font-black text-foreground">
                        {record.document_number}
                      </SheetTitle>
                      {(record.revision_count ?? 1) > 1 && (
                        <button
                          type="button"
                          onClick={() => onViewRevisions?.(record)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-bold text-amber-600 transition hover:bg-amber-500/20 dark:text-amber-400"
                          title={isRtl ? "عرض سجل التعديلات" : "View revision history"}
                        >
                          <History className="size-3" />
                          <span>v{toSystemDigits(String(record.revision_count ?? 1))}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={copyDocNumber}
                        className="rounded-lg p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
                        title={isRtl ? "نسخ رقم السند" : "Copy number"}
                      >
                        {copied ? (
                          <Check className="size-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                      </button>
                    </div>
                    <SheetDescription className="mt-0.5 text-xs font-medium text-muted-foreground">
                      {record.record_type === "MILLING"
                        ? isRtl
                          ? "سند تشغيل وطحن حبوب وتكاليف داخلية"
                          : "Milling Processing & Internal Costs"
                        : record.record_type === "INTAKE"
                          ? isRtl
                            ? "سند استلام حبوب وفاتورة أجور"
                            : "Grain Intake & Fee Document"
                          : record.record_type === "DELIVERY"
                            ? isRtl
                              ? "سند صرف وتسليم حبوب ونواتج"
                              : "Grains & Outputs Delivery Voucher"
                            : isRtl
                              ? "سند استلام وتسليم موحد"
                              : "Intake & Delivery Document"}
                    </SheetDescription>
                    {record.linked_milling_doc_number && (
                      <div className="mt-1 inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-700 dark:text-sky-300">
                        <span>
                          {isRtl
                            ? `مرتبط بمستند الطحن #${record.linked_milling_doc_number}`
                            : `Linked to #${record.linked_milling_doc_number}`}
                        </span>
                      </div>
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

              {/* Action buttons strip */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {onPrint && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onPrint(record)}
                    className="gap-2 rounded-xl border-border font-bold shadow-xs hover:border-primary"
                  >
                    <Printer className="size-4" />
                    <span>{isRtl ? "طباعة السند" : "Print Voucher"}</span>
                  </Button>
                )}

                {onWhatsApp && record.customer_phone && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onWhatsApp(record)}
                    className="gap-2 rounded-xl border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 font-bold shadow-xs"
                  >
                    <WhatsAppIcon className="size-4" />
                    <span>{isRtl ? "إرسال واتساب" : "WhatsApp"}</span>
                  </Button>
                )}

                {canEdit && onEdit && record.can_edit !== false && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onEdit(record)}
                    className="gap-2 rounded-xl border-amber-500/30 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300 font-bold shadow-xs"
                  >
                    <Pencil className="size-3.5" />
                    <span>{editButtonLabel}</span>
                  </Button>
                )}

                {onViewRevisions && (record.revision_count ?? 1) > 1 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onViewRevisions(record)}
                    className="gap-2 rounded-xl border-border font-bold shadow-xs hover:border-amber-500/50"
                  >
                    <History className="size-3.5 text-amber-500" />
                    <span>{isRtl ? "سجل التعديلات" : "Revisions"}</span>
                  </Button>
                )}

                {canReverse &&
                  isMillingOp &&
                  record.operation_id &&
                  record.operation_status === "POSTED" &&
                  onReverse && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setReverseOpen((v) => !v)}
                      className="gap-2 rounded-xl border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300 font-bold shadow-xs"
                    >
                      <RotateCcw className="size-3.5" />
                      <span>{isRtl ? "عكس عملية الطحن" : "Reverse Operation"}</span>
                    </Button>
                  )}

                {hasRemaining && onCollect && (
                  <Button
                    size="sm"
                    onClick={() => onCollect(record)}
                    className="gap-2 rounded-xl bg-amber-500 font-bold text-white shadow-xs hover:bg-amber-600 ms-auto"
                  >
                    <Wallet className="size-4" />
                    <span>{isRtl ? "تحصيل المبلغ المتبقي" : "Collect Balance"}</span>
                  </Button>
                )}
              </div>

              {reverseOpen && isMillingOp && record.operation_id && onReverse && (
                <div className="mt-2 rounded-xl border border-rose-500/30 bg-rose-500/[0.06] p-3 space-y-2 text-xs">
                  <div className="font-bold text-rose-700 dark:text-rose-300">
                    {isRtl
                      ? "تأكيد عكس عملية الطحن (إرجاع أرصدة الحبوب والمواد التشغيلية والقيود)"
                      : "Confirm Milling Operation Reversal"}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={reverseReason}
                      onChange={(e) => setReverseReason(e.target.value)}
                      placeholder={
                        isRtl ? "سبب العكس (3 أحرف على الأقل)…" : "Reversal reason (min 3 chars)…"
                      }
                      className="h-8 flex-1 rounded-lg border border-border bg-background px-2.5 text-xs outline-none focus:border-rose-500"
                    />
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        disabled={reversing || reverseReason.trim().length < 3}
                        onClick={async () => {
                          if (!record.operation_id) return;
                          setReversing(true);
                          try {
                            await onReverse(record.operation_id, reverseReason.trim());
                            setReverseOpen(false);
                            setReverseReason("");
                          } finally {
                            setReversing(false);
                          }
                        }}
                        className="h-8 rounded-lg bg-rose-600 text-white hover:bg-rose-700 font-bold"
                      >
                        {reversing
                          ? isRtl
                            ? "جارٍ العكس…"
                            : "Reversing…"
                          : isRtl
                            ? "تأكيد العكس"
                            : "Confirm Reversal"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setReverseOpen(false)}
                        className="h-8 rounded-lg"
                      >
                        {isRtl ? "إلغاء" : "Cancel"}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </SheetHeader>
          </div>

          {/* Body Content */}
          <div className="flex-1 space-y-6 p-6">
            {/* Revision Audit Banner */}
            {((record.revision_count ?? 1) > 1 || record.last_edit_reason) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs">
                <div className="flex items-start gap-2.5">
                  <History className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <div className="font-bold text-amber-800 dark:text-amber-300">
                      {isRtl
                        ? `تم تعديل هذا السند (الإصدار v${toSystemDigits(String(record.revision_count ?? 1))})`
                        : `Edited (Revision v${record.revision_count ?? 1})`}
                    </div>
                    {record.last_edit_reason && (
                      <div className="mt-0.5 text-foreground/90">
                        {isRtl ? "سبب التعديل: " : "Reason: "}
                        {record.last_edit_reason}
                      </div>
                    )}
                    {record.last_edited_at && (
                      <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {formatFormalDateTime(record.last_edited_at, { isRtl }).full}
                      </div>
                    )}
                  </div>
                </div>
                {onViewRevisions && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onViewRevisions(record)}
                    className="h-8 rounded-lg border-amber-500/40 bg-background/70 text-xs font-bold"
                  >
                    {isRtl ? "عرض الفروقات" : "View Diff"}
                  </Button>
                )}
              </div>
            )}
            {/* Customer & Warehouse Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Customer Box */}
              <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-surface-1 p-4 shadow-2xs">
                <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground mb-2">
                  <User className="size-3.5 text-primary" />
                  <span>{isRtl ? "بيانات العميل" : "Customer / Account"}</span>
                </div>
                <div className="font-black text-base text-foreground truncate">
                  {record.customer_name}
                </div>
                {record.customer_phone && (
                  <div
                    className="mt-1 flex items-center gap-1.5 text-xs font-mono text-muted-foreground"
                    dir="ltr"
                  >
                    <Phone className="size-3 text-muted-foreground/70" />
                    <span>{toSystemDigits(record.customer_phone)}</span>
                  </div>
                )}
                {record.customer_balance != null && (
                  <div className="mt-2 pt-2 border-t border-border/50 flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">
                      {isRtl ? "رصيد الحساب المالي:" : "Financial Balance:"}
                    </span>
                    <span
                      className={cn(
                        "font-mono font-bold",
                        record.customer_balance > 0 ? "text-rose-500" : "text-emerald-500",
                      )}
                    >
                      {toSystemDigits(money(record.customer_balance))}
                    </span>
                  </div>
                )}
              </div>

              {/* Warehouse Box */}
              <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-surface-1 p-4 shadow-2xs">
                <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground mb-2">
                  <Building2 className="size-3.5 text-primary" />
                  <span>{isRtl ? "المستودع وموقع الخدمة" : "Warehouse & Location"}</span>
                </div>
                <div className="font-black text-base text-foreground truncate">
                  {record.warehouse_name || (isRtl ? "المستودع الرئيسي" : "Main Warehouse")}
                </div>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                  <Calendar className="size-3 text-muted-foreground/70" />
                  <span>{formatFormalDateTime(record.created_at, { isRtl }).full}</span>
                </div>
                <div className="mt-2 pt-2 border-t border-border/50 flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    {isRtl ? "نوع السند:" : "Voucher Type:"}
                  </span>
                  <span className="font-bold text-primary">
                    {record.record_type === "MILLING"
                      ? isRtl
                        ? "عملية طحن ومعالجة"
                        : "Milling Operation"
                      : record.record_type === "INTAKE"
                        ? isRtl
                          ? "استلام حبوب"
                          : "Grain Intake"
                        : record.record_type === "DELIVERY"
                          ? isRtl
                            ? "تسليم نواتج"
                            : "Delivery"
                          : isRtl
                            ? "استلام وتسليم"
                            : "Intake & Delivery"}
                  </span>
                </div>
              </div>
            </div>

            {/* Custody Items / Grain Breakdown */}
            {intakeLines.length > 0 && (
              <div className="overflow-hidden rounded-2xl border border-amber-500/30 bg-surface-1">
                <div className="flex items-center justify-between bg-amber-500/10 px-4 py-3 border-b border-amber-500/20">
                  <div className="flex items-center gap-2">
                    <Wheat className="size-4 text-amber-600 dark:text-amber-400" />
                    <h3 className="font-black text-sm text-foreground">
                      {isRtl ? "الحبوب المستلمة" : "Received Grains"}
                    </h3>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-bold text-amber-700 dark:text-amber-300">
                    <span>{record.total_intake_bags}</span>
                    <span>·</span>
                    <span>
                      {record.total_intake_kg.toLocaleString()} {isRtl ? "كجم" : "kg"}
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-border/60 overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="bg-muted/40 text-muted-foreground">
                        <th className="px-4 py-2.5 text-start font-bold">
                          {isRtl ? "نوع الحبوب" : "Grain Item"}
                        </th>
                        <th className="px-4 py-2.5 text-center font-bold">
                          {isRtl ? "العدد" : "Count"}
                        </th>
                        <th className="px-4 py-2.5 text-end font-bold">
                          {isRtl ? "الوزن الإجمالي" : "Weight (kg)"}
                        </th>
                        <th className="px-4 py-2.5 text-start font-bold">
                          {isRtl ? "ملاحظات" : "Notes"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {intakeLines.map((line, idx) => (
                        <tr key={line.id || idx} className="hover:bg-muted/20">
                          <td className="px-4 py-3 font-bold text-foreground">{line.item_name}</td>
                          <td className="px-4 py-3 text-center font-mono font-bold text-amber-600 dark:text-amber-400">
                            {line.bags_in}
                          </td>
                          <td className="px-4 py-3 text-end font-mono font-bold text-foreground">
                            {line.kg_in
                              ? `${line.kg_in.toLocaleString()} ${isRtl ? "كجم" : "kg"}`
                              : "—"}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground text-[11px]">
                            {line.notes || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Delivery Items Breakdown */}
            {deliveryLines.length > 0 && (
              <div className="overflow-hidden rounded-2xl border border-emerald-500/30 bg-surface-1">
                <div className="flex items-center justify-between bg-emerald-500/10 px-4 py-3 border-b border-emerald-500/20">
                  <div className="flex items-center gap-2">
                    <Truck className="size-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="font-black text-sm text-foreground">
                      {isRtl ? "النواتج المسلمة للعميل" : "Delivered Outputs"}
                    </h3>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    <span>{record.total_delivered_bags}</span>
                    <span>·</span>
                    <span>
                      {record.total_delivered_kg.toLocaleString()} {isRtl ? "كجم" : "kg"}
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-border/60 overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="bg-muted/40 text-muted-foreground">
                        <th className="px-4 py-2.5 text-start font-bold">
                          {isRtl ? "صنف الناتج" : "Product"}
                        </th>
                        <th className="px-4 py-2.5 text-center font-bold">
                          {isRtl ? "العدد المسلّم" : "Delivered count"}
                        </th>
                        <th className="px-4 py-2.5 text-end font-bold">
                          {isRtl ? "الوزن المسلم" : "Delivered Weight"}
                        </th>
                        <th className="px-4 py-2.5 text-start font-bold">
                          {isRtl ? "ملاحظات" : "Notes"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {deliveryLines.map((line, idx) => (
                        <tr key={line.id || idx} className="hover:bg-muted/20">
                          <td className="px-4 py-3 font-bold text-foreground">{line.item_name}</td>
                          <td className="px-4 py-3 text-center font-mono font-bold text-emerald-600 dark:text-emerald-400">
                            {line.bags_out}
                          </td>
                          <td className="px-4 py-3 text-end font-mono font-bold text-foreground">
                            {line.kg_out
                              ? `${line.kg_out.toLocaleString()} ${isRtl ? "كجم" : "kg"}`
                              : "—"}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground text-[11px]">
                            {line.notes || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Milling Inputs & Outputs (for standalone MILLING records) */}
            {isMillingOp && millingInputLines.length > 0 && (
              <div className="overflow-hidden rounded-2xl border border-amber-500/30 bg-surface-1">
                <div className="flex items-center justify-between bg-amber-500/10 px-4 py-3 border-b border-amber-500/20">
                  <div className="flex items-center gap-2">
                    <Wheat className="size-4 text-amber-600 dark:text-amber-400" />
                    <h3 className="font-black text-sm text-foreground">
                      {isRtl ? "الحبوب المطحونة (المدخلات)" : "Milled Grains (Inputs)"}
                    </h3>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-bold text-amber-700 dark:text-amber-300">
                    <span>{record.total_intake_bags}</span>
                    <span>·</span>
                    <span>
                      {record.total_intake_kg.toLocaleString()} {isRtl ? "كجم" : "kg"}
                    </span>
                  </div>
                </div>
                <div className="divide-y divide-border/60 overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="bg-muted/40 text-muted-foreground">
                        <th className="px-4 py-2.5 text-start font-bold">
                          {isRtl ? "الصنف" : "Grain"}
                        </th>
                        <th className="px-4 py-2.5 text-center font-bold">
                          {isRtl ? "العدد" : "Bags"}
                        </th>
                        <th className="px-4 py-2.5 text-end font-bold">
                          {isRtl ? "الوزن (كجم)" : "Weight"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {millingInputLines.map((line, idx) => (
                        <tr key={line.id || idx} className="hover:bg-muted/20">
                          <td className="px-4 py-3 font-bold text-foreground">{line.item_name}</td>
                          <td className="px-4 py-3 text-center font-mono font-bold text-amber-600 dark:text-amber-400">
                            {line.bags_out}
                          </td>
                          <td className="px-4 py-3 text-end font-mono font-bold text-foreground">
                            {line.kg_out.toLocaleString()} {isRtl ? "كجم" : "kg"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {isMillingOp && millingOutputLines.length > 0 && (
              <div className="overflow-hidden rounded-2xl border border-emerald-500/30 bg-surface-1">
                <div className="flex items-center justify-between bg-emerald-500/10 px-4 py-3 border-b border-emerald-500/20">
                  <div className="flex items-center gap-2">
                    <Layers className="size-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="font-black text-sm text-foreground">
                      {isRtl ? "النواتج المستخرجة" : "Extracted Outputs"}
                    </h3>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    <span>{record.total_delivered_bags}</span>
                    <span>·</span>
                    <span>
                      {record.total_delivered_kg.toLocaleString()} {isRtl ? "كجم" : "kg"}
                    </span>
                    {(record.loss_kg ?? 0) > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-amber-600 dark:text-amber-400">
                          {isRtl ? `فاقد ${record.loss_kg} كجم` : `Loss ${record.loss_kg} kg`}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="divide-y divide-border/60 overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="bg-muted/40 text-muted-foreground">
                        <th className="px-4 py-2.5 text-start font-bold">
                          {isRtl ? "صنف الناتج" : "Output"}
                        </th>
                        <th className="px-4 py-2.5 text-center font-bold">
                          {isRtl ? "العدد" : "Bags"}
                        </th>
                        <th className="px-4 py-2.5 text-end font-bold">
                          {isRtl ? "الوزن (كجم)" : "Weight"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {millingOutputLines.map((line, idx) => (
                        <tr key={line.id || idx} className="hover:bg-muted/20">
                          <td className="px-4 py-3 font-bold text-foreground">{line.item_name}</td>
                          <td className="px-4 py-3 text-center font-mono font-bold text-emerald-600 dark:text-emerald-400">
                            {line.bags_in}
                          </td>
                          <td className="px-4 py-3 text-end font-mono font-bold text-foreground">
                            {line.kg_in.toLocaleString()} {isRtl ? "كجم" : "kg"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Internal Operational Materials & Direct Labor Costs (NEVER printed on customer voucher) */}
            {Boolean(
              record.operation_id &&
              ((opsCostsQuery.data?.consumables.length ?? 0) > 0 ||
                (opsCostsQuery.data?.directCosts.length ?? 0) > 0),
            ) && (
              <div className="overflow-hidden rounded-2xl border border-sky-500/30 bg-sky-500/[0.03] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-500/20 pb-2.5">
                  <div className="flex items-center gap-2">
                    <Fuel className="size-4 text-sky-600 dark:text-sky-400" />
                    <div>
                      <h3 className="font-black text-xs text-foreground">
                        {isRtl
                          ? "التكاليف التشغيلية الداخلية للعملية (ديزل وعمالة — لا تظهر في فاتورة العميل)"
                          : "Internal Operational Costs (Not billed to customer)"}
                      </h3>
                      <p className="text-[10px] text-muted-foreground">
                        {isRtl
                          ? "مسجلة من مخزون المنشأة والصندوق وتنعكس في تقرير أداء قسم الطحن فقط"
                          : "Deducted from company stock/treasury and reflected in Milling Performance"}
                      </p>
                    </div>
                  </div>
                  {record.operation_status === "REVERSED" && (
                    <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                      {isRtl ? "تم العكس" : "Reversed"}
                    </span>
                  )}
                </div>

                {(opsCostsQuery.data?.consumables.length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                      <Fuel className="size-3.5" />
                      <span>
                        {isRtl ? "المواد التشغيلية المصروفة من المخزون" : "Operational Materials"}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {opsCostsQuery.data?.consumables.map((c: any) => {
                        const prodName = isRtl
                          ? c.products?.name_ar || c.products?.name
                          : c.products?.name || c.products?.name_ar;
                        const whName = isRtl
                          ? c.warehouses?.name_ar || c.warehouses?.name
                          : c.warehouses?.name || c.warehouses?.name_ar;
                        const unitLabel = isRtl
                          ? c.units?.name_ar || c.units?.name || c.units?.short_name || ""
                          : c.units?.name || c.units?.short_name || "";
                        return (
                          <div
                            key={c.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-card px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-foreground">{prodName || "—"}</div>
                              <div className="text-[10px] text-muted-foreground">
                                {fmtNum(Number(c.entered_quantity ?? 0))} {unitLabel}
                                {whName ? ` · ${whName}` : ""} ·{" "}
                                {isRtl
                                  ? `حساب ${c.expense_account_code}`
                                  : `Acct ${c.expense_account_code}`}
                              </div>
                            </div>
                            <div className="text-end font-mono">
                              <div className="font-bold text-sky-700 dark:text-sky-300">
                                {fmtNum(Number(c.total_cost ?? 0))} {currencySymbol}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                {fmtNum(Number(c.unit_cost ?? 0))} /{" "}
                                {isRtl ? "وحدة أساسية" : "base"}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {(opsCostsQuery.data?.directCosts.length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-violet-700 dark:text-violet-300 flex items-center gap-1.5">
                      <Users className="size-3.5" />
                      <span>
                        {isRtl ? "العمالة والتكاليف المباشرة الفورية" : "Direct Labor & Costs"}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {opsCostsQuery.data?.directCosts.map((d: any) => {
                        const catName = isRtl
                          ? d.expense_categories?.name_ar || d.expense_categories?.name
                          : d.expense_categories?.name || d.expense_categories?.name_ar;
                        return (
                          <div
                            key={d.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-card px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-foreground">
                                {catName || d.description}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                {paymentMethodLabel(d.payment_method || "cash")} ·{" "}
                                {isRtl ? `حساب ${d.account_code}` : `Acct ${d.account_code}`}
                                {d.note ? ` · ${d.note}` : ""}
                              </div>
                            </div>
                            <div className="font-mono font-bold text-violet-700 dark:text-violet-300">
                              {fmtNum(Number(d.amount ?? 0))} {currencySymbol}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Official Linked Invoice Section */}
            {hasInvoice && (
              <div className="overflow-hidden rounded-2xl border border-border/80 bg-surface-1 p-5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3 mb-4">
                  <div className="flex items-center gap-2">
                    <Receipt className="size-4 text-primary" />
                    <h3 className="font-black text-sm text-foreground">
                      {isRtl ? "فاتورة أجور الطحن المرتبطة" : "Associated Fee Invoice"}
                    </h3>
                  </div>
                  {record.invoice_number && (
                    <span className="font-mono text-xs font-bold text-primary">
                      {record.invoice_number}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 mb-4">
                  <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                    <div className="text-[11px] text-muted-foreground">
                      {isRtl ? "أساس الاحتساب" : "Billing Basis"}
                    </div>
                    <div className="mt-1 font-bold text-xs text-foreground">
                      {record.billing_basis === "PER_BAG"
                        ? isRtl
                          ? "لكيس مُطحَن"
                          : "Per Bag"
                        : isRtl
                          ? "لكيلو مُطحَن"
                          : "Per Kg"}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                    <div className="text-[11px] text-muted-foreground">
                      {isRtl ? "طريقة السداد" : "Payment Method"}
                    </div>
                    <div className="mt-1">
                      <PaymentMethodChip
                        value={record.payment_method || "cash"}
                        lang={isRtl ? "ar" : "en"}
                        className="text-[11px]"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                    <div className="text-[11px] text-muted-foreground">
                      {isRtl ? "إجمالي الأجور" : "Total Fee"}
                    </div>
                    <div className="mt-1 font-mono font-bold text-sm text-foreground">
                      {toSystemDigits(money(record.total))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                    <div className="text-[11px] text-muted-foreground">
                      {isRtl ? "المدفوع نقداً" : "Paid"}
                    </div>
                    <div className="mt-1 font-mono font-bold text-sm text-emerald-500">
                      {toSystemDigits(money(record.paid))}
                    </div>
                  </div>
                </div>

                {/* Balance Due Notice */}
                {hasRemaining ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="size-4 text-rose-500" />
                      <span className="font-bold text-rose-700 dark:text-rose-300">
                        {isRtl ? "المبلغ المتبقي بذمة العميل (آجل):" : "Balance Due:"}{" "}
                        <span className="font-mono text-sm">
                          {toSystemDigits(money(record.remaining))}
                        </span>
                      </span>
                    </div>
                    {onCollect && (
                      <Button
                        size="sm"
                        onClick={() => onCollect(record)}
                        className="h-8 gap-1.5 rounded-lg bg-rose-600 font-bold text-white hover:bg-rose-700 shadow-xs"
                      >
                        <Wallet className="size-3.5" />
                        <span>{isRtl ? "تحصيل الآن" : "Collect Now"}</span>
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-4 text-emerald-500" />
                    <span>
                      {isRtl
                        ? "تم سداد قيمة الفاتورة بالكامل — لا توجد مستحقات معلقة."
                        : "Invoice fully paid."}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* General Notes if any */}
            {record.note && (
              <div className="rounded-2xl border border-border/70 bg-surface-1 p-4 text-xs">
                <div className="font-bold text-muted-foreground mb-1">
                  {isRtl ? "ملاحظات السند:" : "Voucher Notes:"}
                </div>
                <div className="text-foreground">{record.note}</div>
              </div>
            )}
          </div>

          {/* Footer Bar */}
          <div className="sticky bottom-0 z-20 border-t border-border bg-card/95 p-4 backdrop-blur-md flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="rounded-xl border-border"
            >
              {isRtl ? "إغلاق" : "Close"}
            </Button>

            <div className="flex items-center gap-2">
              {onWhatsApp && record.customer_phone && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onWhatsApp(record)}
                  className="gap-2 rounded-xl border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                >
                  <WhatsAppIcon className="size-4" />
                  <span>{isRtl ? "واتساب" : "WhatsApp"}</span>
                </Button>
              )}

              {onPrint && (
                <Button
                  size="sm"
                  onClick={() => onPrint(record)}
                  className="gap-2 rounded-xl bg-primary text-primary-foreground font-bold shadow-xs hover:bg-primary/90"
                >
                  <Printer className="size-4" />
                  <span>{isRtl ? "إعادة الطباعة" : "Reprint"}</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
