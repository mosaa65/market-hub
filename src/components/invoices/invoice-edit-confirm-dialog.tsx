"use client";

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
  type: "sale" | "purchase";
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

  const rows: Array<{
    label: string;
    beforeVal: string;
    afterVal: string;
    changed: boolean;
    highlightClass?: string;
  }> = [
    {
      label: type === "sale" ? (isRtl ? "العميل" : "Customer") : isRtl ? "المورد" : "Supplier",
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
    {
      label: isRtl ? "طريقة الدفع" : "Payment Method",
      beforeVal: before.paymentLabel,
      afterVal: after.paymentLabel,
      changed: before.paymentLabel !== after.paymentLabel,
    },
    {
      label: isRtl ? "عدد البنود" : "Line Count",
      beforeVal: toSystemDigits(before.lineCount),
      afterVal: toSystemDigits(after.lineCount),
      changed: before.lineCount !== after.lineCount,
    },
    {
      label: isRtl ? "الخصم" : "Discount",
      beforeVal: `${toSystemDigits(money(before.discount))} ${currencySymbol}`,
      afterVal: `${toSystemDigits(money(after.discount))} ${currencySymbol}`,
      changed: Math.abs(before.discount - after.discount) > 0.005,
    },
    {
      label: isRtl ? "صافي الإجمالي" : "Net Total",
      beforeVal: `${toSystemDigits(money(before.total))} ${currencySymbol}`,
      afterVal: `${toSystemDigits(money(after.total))} ${currencySymbol}`,
      changed: Math.abs(totalDiff) > 0.005,
      highlightClass: "font-black text-foreground",
    },
    {
      label: isRtl ? "المدفوع" : "Paid",
      beforeVal: `${toSystemDigits(money(before.paid))} ${currencySymbol}`,
      afterVal: `${toSystemDigits(money(after.paid))} ${currencySymbol}`,
      changed: Math.abs(before.paid - after.paid) > 0.005,
      highlightClass: "font-bold text-emerald-600 dark:text-emerald-400",
    },
    {
      label: isRtl ? "المتبقي الآجل" : "Remaining Due",
      beforeVal: `${toSystemDigits(money(before.remaining))} ${currencySymbol}`,
      afterVal: `${toSystemDigits(money(after.remaining))} ${currencySymbol}`,
      changed: Math.abs(before.remaining - after.remaining) > 0.005,
      highlightClass:
        after.remaining > 0 ? "font-bold text-rose-500" : "font-bold text-muted-foreground",
    },
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent
        className="max-w-xl rounded-2xl border-border/80 bg-background/95 backdrop-blur-xl p-5 sm:p-6"
        dir={isRtl ? "rtl" : "ltr"}
      >
        <DialogHeader className="text-start space-y-1.5">
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-black text-foreground flex-wrap">
            <ShieldAlert className="size-5 text-amber-500 shrink-0" />
            <span>{isRtl ? "تأكيد تعديل الفاتورة المعتمدة" : "Confirm Invoice Edit"}</span>
            <span className="font-mono text-xs font-bold bg-primary/10 text-primary border border-primary/25 px-2 py-0.5 rounded-lg">
              {invoiceNumber} • v{toSystemDigits(currentRevision)} → v
              {toSystemDigits(currentRevision + 1)}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground leading-relaxed">
            {isRtl
              ? "سيتم تنفيذ التعديل ذرياً داخل معاملة مالية واحدة: عكس القيد المحاسبي وحركة المخزون ودفتر الحسابات السابقين، ثم إعادة الترحيل بالقيم الجديدة مع حفظ نسخة تدقيق كاملة."
              : "This edit runs in a single atomic transaction: reversing the active journal entry, inventory movements, and partner ledger, then reposting with full audit history."}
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
              isRtl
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
