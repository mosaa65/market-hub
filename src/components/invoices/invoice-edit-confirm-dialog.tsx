"use client";

import { withCurrencySymbol } from "@/lib/format";
import * as React from "react";
import { ShieldAlert, ArrowRight, ArrowLeft, Loader2, CheckCircle2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { cn } from "@/lib/utils";

export interface EditSnapshotSummary {
  partyName: string;
  date: string;
  paymentLabel: string;
  lineCount: number;
  bags?: number;
  kg?: number;
  materialCost?: number;
  conversionCost?: number;
  outputCount?: number;
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  remaining: number;
}

export interface InvoiceEditConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoiceNumber: string;
  currentRevision: number;
  type: "sale" | "purchase" | "milling_intake" | "milling_delivery" | "production_order";
  before: EditSnapshotSummary;
  after: EditSnapshotSummary;
  editReason: string;
  onEditReasonChange: (value: string) => void;
  submitting: boolean;
  onConfirm: () => void;
}

export function InvoiceEditConfirmDialog({
  open,
  onOpenChange,
  invoiceNumber,
  currentRevision,
  type,
  before,
  after,
  editReason,
  onEditReasonChange,
  submitting,
  onConfirm,
}: InvoiceEditConfirmDialogProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();
  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight;

  const trimmedReason = editReason.trim();
  const isReasonValid = trimmedReason.length >= 3;
  const totalDiff = after.total - before.total;
  const isMilling = type === "milling_intake" || type === "milling_delivery";
  const isDeliveryOnly = type === "milling_delivery";
  const isProduction = type === "production_order";

  const partyLabel =
    type === "production_order"
      ? isRtl
        ? "المستودع"
        : "Warehouse"
      : type === "purchase"
        ? isRtl
          ? "المورد"
          : "Supplier"
        : isRtl
          ? "العميل"
          : "Customer";

  const rows: Array<{
    label: string;
    beforeVal: string;
    afterVal: string;
    changed: boolean;
    highlightClass?: string;
  }> = [
    {
      label: partyLabel,
      beforeVal: before.partyName,
      afterVal: after.partyName,
      changed: before.partyName !== after.partyName,
    },
    {
      label: isRtl ? "التاريخ" : "Date",
      beforeVal: toSystemDigits(before.date),
      afterVal: toSystemDigits(after.date),
      changed: before.date !== after.date,
    },
    ...(!isDeliveryOnly && !isProduction
      ? [
          {
            label: isRtl ? "طريقة الدفع" : "Payment Method",
            beforeVal: before.paymentLabel,
            afterVal: after.paymentLabel,
            changed: before.paymentLabel !== after.paymentLabel,
          },
        ]
      : []),
    {
      label: isProduction
        ? isRtl
          ? "عدد المواد الخام"
          : "Materials Count"
        : isMilling
          ? isRtl
            ? "عدد الأصناف"
            : "Items"
          : isRtl
            ? "عدد البنود"
            : "Line Count",
      beforeVal: toSystemDigits(before.lineCount),
      afterVal: toSystemDigits(after.lineCount),
      changed: before.lineCount !== after.lineCount,
    },
    ...(isProduction && (before.outputCount != null || after.outputCount != null)
      ? [
          {
            label: isRtl ? "عدد النواتج" : "Outputs Count",
            beforeVal: toSystemDigits(Number(before.outputCount ?? 0)),
            afterVal: toSystemDigits(Number(after.outputCount ?? 0)),
            changed: Number(before.outputCount ?? 0) !== Number(after.outputCount ?? 0),
          },
        ]
      : []),
    ...(before.bags != null || after.bags != null
      ? [
          {
            label: isRtl ? "العدد (أكياس)" : "Bags Count",
            beforeVal: toSystemDigits(Number(before.bags ?? 0)),
            afterVal: toSystemDigits(Number(after.bags ?? 0)),
            changed: Math.abs(Number(before.bags ?? 0) - Number(after.bags ?? 0)) > 0.005,
          },
        ]
      : []),
    ...(before.kg != null || after.kg != null
      ? [
          {
            label: isRtl ? "الوزن (كجم)" : "Weight (kg)",
            beforeVal: `${toSystemDigits(Number(before.kg ?? 0))} ${isRtl ? "كجم" : "kg"}`,
            afterVal: `${toSystemDigits(Number(after.kg ?? 0))} ${isRtl ? "كجم" : "kg"}`,
            changed: Math.abs(Number(before.kg ?? 0) - Number(after.kg ?? 0)) > 0.005,
          },
        ]
      : []),
    ...(isProduction
      ? [
          {
            label: isRtl ? "تكلفة المواد الخام" : "Material Cost",
            beforeVal: `${withCurrencySymbol(toSystemDigits(money(Number(before.materialCost ?? before.subtotal))), currencySymbol)}`,
            afterVal: `${withCurrencySymbol(toSystemDigits(money(Number(after.materialCost ?? after.subtotal))), currencySymbol)}`,
            changed:
              Math.abs(
                Number(before.materialCost ?? before.subtotal) -
                  Number(after.materialCost ?? after.subtotal),
              ) > 0.005,
          },
          {
            label: isRtl ? "تكاليف التحويل" : "Conversion Cost",
            beforeVal: `${withCurrencySymbol(toSystemDigits(money(Number(before.conversionCost ?? 0))), currencySymbol)}`,
            afterVal: `${withCurrencySymbol(toSystemDigits(money(Number(after.conversionCost ?? 0))), currencySymbol)}`,
            changed:
              Math.abs(Number(before.conversionCost ?? 0) - Number(after.conversionCost ?? 0)) >
              0.005,
          },
          {
            label: isRtl ? "إجمالي تكلفة التشغيلة" : "Total Run Cost",
            beforeVal: `${withCurrencySymbol(toSystemDigits(money(before.total)), currencySymbol)}`,
            afterVal: `${withCurrencySymbol(toSystemDigits(money(after.total)), currencySymbol)}`,
            changed: Math.abs(totalDiff) > 0.005,
            highlightClass: "font-black text-foreground",
          },
        ]
      : !isDeliveryOnly
        ? [
            {
              label: isRtl ? "الخصم" : "Discount",
              beforeVal: `${withCurrencySymbol(toSystemDigits(money(before.discount)), currencySymbol)}`,
              afterVal: `${withCurrencySymbol(toSystemDigits(money(after.discount)), currencySymbol)}`,
              changed: Math.abs(before.discount - after.discount) > 0.005,
            },
            {
              label: isRtl ? "صافي الإجمالي" : "Net Total",
              beforeVal: `${withCurrencySymbol(toSystemDigits(money(before.total)), currencySymbol)}`,
              afterVal: `${withCurrencySymbol(toSystemDigits(money(after.total)), currencySymbol)}`,
              changed: Math.abs(totalDiff) > 0.005,
              highlightClass: "font-black text-foreground",
            },
            {
              label: isRtl ? "المدفوع" : "Paid",
              beforeVal: `${withCurrencySymbol(toSystemDigits(money(before.paid)), currencySymbol)}`,
              afterVal: `${withCurrencySymbol(toSystemDigits(money(after.paid)), currencySymbol)}`,
              changed: Math.abs(before.paid - after.paid) > 0.005,
              highlightClass: "font-bold text-emerald-600 dark:text-emerald-400",
            },
            {
              label: isRtl ? "المتبقي الآجل" : "Remaining Due",
              beforeVal: `${withCurrencySymbol(toSystemDigits(money(before.remaining)), currencySymbol)}`,
              afterVal: `${withCurrencySymbol(toSystemDigits(money(after.remaining)), currencySymbol)}`,
              changed: Math.abs(before.remaining - after.remaining) > 0.005,
              highlightClass:
                after.remaining > 0 ? "font-bold text-rose-500" : "font-bold text-muted-foreground",
            },
          ]
        : []),
  ];

  const dialogTitle =
    type === "production_order"
      ? isRtl
        ? "تأكيد تعديل تشغيلة الإنتاج المعتمدة"
        : "Confirm Production Run Edit"
      : type === "milling_intake"
        ? isRtl
          ? "تأكيد تعديل سند الاستلام والأجور"
          : "Confirm Milling Intake Edit"
        : type === "milling_delivery"
          ? isRtl
            ? "تأكيد تعديل سند التسليم"
            : "Confirm Milling Delivery Edit"
          : isRtl
            ? "تأكيد تعديل الفاتورة المعتمدة"
            : "Confirm Invoice Edit";

  const dialogDescription =
    type === "production_order"
      ? isRtl
        ? "سيتم تنفيذ التعديل ذرياً داخل معاملة واحدة: عكس القيود المحاسبية وحركات المخزون والدفعات وتكاليف التحويل السابقة، ثم إعادة الترحيل بالقيم الجديدة مع حفظ نسخة تدقيق كاملة."
        : "This edit runs in a single atomic transaction: reversing the active production journal entries, stock movements, batch allocations, and conversion costs, then reposting with full audit history."
      : type === "milling_delivery"
        ? isRtl
          ? "سيتم تعديل سند التسليم ذرياً داخل معاملة واحدة مع التحقق من أرصدة الحبوب والنواتج وحفظ نسخة تدقيق قبل وبعد."
          : "This edit runs atomically in a single transaction, validating grain and output balances and recording full audit snapshots."
        : type === "milling_intake"
          ? isRtl
            ? "سيتم عكس القيد المحاسبي ودفتر العميل وأسطر الاستلام السابقة ثم إعادة الترحيل بالقيم الجديدة مع حفظ نسخة تدقيق كاملة."
            : "This edit reverses the previous journal entry, customer ledger, and custody intake lines, then reposts atomically with full audit history."
          : isRtl
            ? "سيتم تنفيذ التعديل ذرياً داخل معاملة مالية واحدة: عكس القيد المحاسبي وحركة المخزون ودفتر الحسابات السابقين، ثم إعادة الترحيل بالقيم الجديدة مع حفظ نسخة تدقيق كاملة."
            : "This edit runs in a single atomic transaction: reversing the active journal entry, inventory movements, and partner ledger, then reposting with full audit history.";

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent
        className="max-w-xl rounded-2xl border-border/80 bg-background/95 backdrop-blur-xl p-5 sm:p-6"
        dir={isRtl ? "rtl" : "ltr"}
      >
        <DialogHeader className="text-start space-y-1.5">
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-black text-foreground flex-wrap">
            <ShieldAlert className="size-5 text-amber-500 shrink-0" />
            <span>{dialogTitle}</span>
            <span className="font-mono text-xs font-bold bg-primary/10 text-primary border border-primary/25 px-2 py-0.5 rounded-lg">
              {invoiceNumber} • v{toSystemDigits(currentRevision)} → v
              {toSystemDigits(currentRevision + 1)}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground leading-relaxed">
            {dialogDescription}
          </DialogDescription>
        </DialogHeader>

        {/* Before / After Summary Table */}
        <div className="rounded-xl border border-border/70 bg-card overflow-hidden">
          <div className="grid grid-cols-12 bg-muted/40 border-b border-border/60 px-3 py-2 text-[11px] font-bold text-muted-foreground">
            <div className="col-span-4">{isRtl ? "البيان" : "Field"}</div>
            <div className="col-span-4">{isRtl ? "قبل التعديل" : "Before"}</div>
            <div className="col-span-4">{isRtl ? "بعد التعديل" : "After"}</div>
          </div>
          <div className="divide-y divide-border/40">
            {rows.map((row) => (
              <div
                key={row.label}
                className={cn(
                  "grid grid-cols-12 items-center px-3 py-2 text-xs gap-2",
                  row.changed && "bg-amber-500/5",
                )}
              >
                <div className="col-span-4 font-semibold text-muted-foreground">{row.label}</div>
                <div
                  className={cn(
                    "col-span-4 truncate font-mono text-[11px]",
                    row.changed ? "text-muted-foreground line-through" : "text-foreground/80",
                  )}
                  title={row.beforeVal}
                >
                  {row.beforeVal}
                </div>
                <div
                  className={cn(
                    "col-span-4 flex items-center gap-1 truncate font-mono text-[11px]",
                    row.changed
                      ? row.highlightClass || "font-bold text-amber-600 dark:text-amber-400"
                      : "text-foreground/80",
                  )}
                  title={row.afterVal}
                >
                  {row.changed && <ArrowIcon className="size-3 shrink-0 text-amber-500" />}
                  <span className="truncate">{row.afterVal}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Mandatory Edit Reason */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-foreground flex items-center justify-between">
            <span>
              {isRtl ? "سبب التعديل (إلزامي للتدقيق)" : "Edit Reason (Required for Audit)"}
              <span className="text-rose-500 ms-1">*</span>
            </span>
            <span
              className={cn(
                "text-[10px] font-mono",
                isReasonValid ? "text-emerald-500" : "text-muted-foreground",
              )}
            >
              {toSystemDigits(trimmedReason.length)} / 3+
            </span>
          </label>
          <textarea
            value={editReason}
            onChange={(e) => onEditReasonChange(e.target.value)}
            rows={2}
            disabled={submitting}
            placeholder={
              isProduction
                ? isRtl
                  ? "مثال: تصحيح كمية الخامات المصروفة أو تعديل النواتج أو التكاليف المباشرة..."
                  : "Example: Corrected raw material quantity, outputs, or direct conversion costs..."
                : isRtl
                  ? "مثال: تصحيح كمية الصنف أو تحديث سعر الوحدة وفق الاتفاق..."
                  : "Example: Corrected line item quantity or updated agreed unit price..."
            }
            className="w-full rounded-xl border border-input bg-surface px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 resize-none"
          />
          {!isReasonValid && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              {isRtl
                ? "يجب كتابة سبب واضح لا يقل عن 3 أحرف قبل الاعتماد."
                : "Please enter at least 3 characters explaining the edit."}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            className="rounded-xl h-9 text-xs"
          >
            {isRtl ? "رجوع للمراجعة" : "Back to Review"}
          </Button>
          <Button
            type="button"
            disabled={submitting || !isReasonValid}
            onClick={onConfirm}
            className="rounded-xl h-9 text-xs font-bold gap-1.5"
          >
            {submitting ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                <span>
                  {isRtl ? "جاري عكس القيود وإعادة الترحيل..." : "Reversing & Reposting..."}
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="size-3.5" />
                <span>{isRtl ? "تأكيد وحفظ التعديل" : "Confirm & Save Edit"}</span>
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
