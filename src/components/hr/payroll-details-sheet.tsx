"use client";

import { PhoneText } from "@/components/phone-text";
import { useState } from "react";
import {
  Award,
  Banknote,
  Calendar,
  Check,
  Clock,
  Copy,
  FileText,
  HandCoins,
  MinusCircle,
  Phone,
  Printer,
  Trash2,
  User,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexDateBadge } from "@/components/vortex-ui";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { Ltr } from "@/components/ltr-value";
import { HrMoney } from "@/components/hr/hr-money";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { tafqit } from "@/lib/format/tafqit";
import { cn } from "@/lib/utils";
import {
  PAYROLL_KIND_META,
  payrollStatusLabel,
  type PayrollRecord,
} from "@/components/hr/payroll-records";

export interface VortexPayrollDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: PayrollRecord | null;
  employeePhone?: string | null;
  isRtl?: boolean;
  deletingPending?: boolean;
  onPrint?: (record: PayrollRecord) => void;
  onWhatsApp?: (record: PayrollRecord) => void;
  onViewEmployee?: (employeeId: string) => void;
  onDeletePending?: (record: PayrollRecord) => void | Promise<void>;
}

/**
 * VortexPayrollDetailsSheet — نافذة تفاصيل سند/عملية الراتب الجانبية (من اليسار).
 * مصممة بنفس هوية وهيكل `VortexInvoiceDetailsSheet` لضمان التطابق البصري التام.
 */
export function VortexPayrollDetailsSheet({
  open,
  onOpenChange,
  record,
  employeePhone = null,
  isRtl = true,
  deletingPending = false,
  onPrint,
  onWhatsApp,
  onViewEmployee,
  onDeletePending,
}: VortexPayrollDetailsSheetProps) {
  const [copiedNumber, setCopiedNumber] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);

  if (!record) return null;

  const meta = PAYROLL_KIND_META[record.kind];
  const st = payrollStatusLabel(record.status, isRtl, record.kind);
  const phone = employeePhone?.trim() || null;

  const closeAfter = (fn?: () => void) => () => {
    if (!fn) return;
    fn();
    onOpenChange(false);
  };

  const handleCopyNumber = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(record.number);
    setCopiedNumber(true);
    window.setTimeout(() => setCopiedNumber(false), 1800);
  };

  const handleCopyPhone = () => {
    if (!phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(phone);
    setCopiedPhone(true);
    window.setTimeout(() => setCopiedPhone(false), 1800);
  };

  const HeaderIcon =
    record.kind === "salary"
      ? Banknote
      : record.kind === "advance"
        ? HandCoins
        : record.kind === "bonus"
          ? Award
          : MinusCircle;

  const iconTone =
    record.kind === "salary"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      : record.kind === "advance"
        ? "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400"
        : record.kind === "bonus"
          ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
          : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400";

  const canDeletePending =
    Boolean(onDeletePending) &&
    ((record.source === "adjustment" && record.status === "PENDING" && record.rawAdjustment) ||
      (record.source === "loan" && record.status === "DRAFT" && record.rawLoan));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden"
        dir={isRtl ? "rtl" : "ltr"}
      >
        <div className="absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl pointer-events-none" />

        {/* ─── الرأس: مطابق لتفاصيل الفاتورة ─── */}
        <div className="shrink-0 p-5 sm:p-6 border-b border-border/60 bg-muted/20">
          <div className="flex items-start justify-between gap-3 pe-8">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={cn(
                  "grid size-12 shrink-0 place-items-center rounded-2xl border shadow-xs",
                  iconTone,
                )}
              >
                <HeaderIcon className="size-6 stroke-[2.2]" />
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight font-mono">
                    {record.number}
                  </SheetTitle>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleCopyNumber}
                    className="h-7 px-2 gap-1 text-[11px] rounded-lg"
                    title={isRtl ? "نسخ الرقم" : "Copy number"}
                  >
                    {copiedNumber ? (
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
                    {isRtl ? meta.labelAr : meta.labelEn}
                  </span>
                  <span>•</span>
                  <VortexDateBadge date={record.createdAt} variant="formal" showTime />
                </SheetDescription>
              </div>
            </div>
          </div>
        </div>

        {/* ─── الجسم ─── */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
          {/* شريط الحالة والفترة */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border/70 bg-card/80 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {isRtl ? "نوع السند:" : "Type:"}
                </span>
                <StatusBadge tone={meta.tone}>{isRtl ? meta.labelAr : meta.labelEn}</StatusBadge>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {isRtl ? "الحالة:" : "Status:"}
                </span>
                <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
              </div>
            </div>

            <span className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-muted/40 px-2.5 py-1 font-mono text-xs font-bold text-foreground">
              <Calendar className="size-3.5 text-primary" />
              {record.periodLabel}
            </span>
          </div>

          {/* 3 بطاقات ملخص الأرقام */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {isRtl ? "المبلغ" : "Amount"}
              </span>
              <p
                className={cn(
                  "font-mono text-lg sm:text-xl font-black tabular-nums",
                  meta.amountClass,
                )}
              >
                <HrMoney amount={record.amount} negative={record.kind === "deduction"} />
              </p>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {record.kind === "advance"
                  ? record.remaining > 0 && record.remaining < record.amount
                    ? isRtl
                      ? "المتبقي للخصم"
                      : "Remaining"
                    : isRtl
                      ? "التسوية"
                      : "Settlement"
                  : isRtl
                    ? "حالة الصرف"
                    : "Status"}
              </span>
              {record.kind === "advance" ? (
                record.remaining > 0 && record.remaining < record.amount ? (
                  <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-amber-600 dark:text-amber-400">
                    <HrMoney amount={record.remaining} />
                  </p>
                ) : record.remaining > 0 ? (
                  <p className="text-sm sm:text-base font-bold text-sky-600 dark:text-sky-400">
                    {isRtl
                      ? `يُخصم عند إقفال ${toSystemDigits(record.periodLabel)}`
                      : `Deducted on ${record.periodLabel} close`}
                  </p>
                ) : (
                  <p className="text-sm sm:text-base font-bold text-emerald-600 dark:text-emerald-400">
                    {isRtl ? "تم الخصم بالكامل" : "Fully settled"}
                  </p>
                )
              ) : (
                <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-foreground">
                  {st.label}
                </p>
              )}
            </div>

            <div className="col-span-2 sm:col-span-1 rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {isRtl ? "الشهر / الفترة" : "Month / Period"}
              </span>
              <p className="font-mono text-lg sm:text-xl font-black text-foreground">
                {toSystemDigits(record.periodLabel)}
              </p>
            </div>
          </div>

          {/* بطاقتا الموظف وبيانات العملية */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2.5">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  <User className="size-4 text-primary" />
                  {isRtl ? "الموظف" : "Employee"}
                </span>
                {onViewEmployee && (
                  <button
                    type="button"
                    onClick={closeAfter(() => onViewEmployee(record.employeeId))}
                    className="text-[11px] font-bold text-primary hover:underline"
                  >
                    {isRtl ? "فتح الملف" : "Open Profile"}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <PartyAvatar name={record.employeeName} className="size-9 shrink-0 text-xs" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-foreground truncate">
                    {record.employeeName}
                  </p>
                  {record.employeeCode && (
                    <p className="font-mono text-[11px] text-muted-foreground" dir="ltr">
                      {record.employeeCode}
                    </p>
                  )}
                </div>
              </div>
              {phone ? (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/40 text-xs">
                  <a
                    href={`tel:${phone}`}
                    className="flex items-center gap-1 font-mono text-muted-foreground hover:text-foreground font-medium"
                    dir="ltr"
                  >
                    <Phone className="size-3.5" />
                    <span>
                      <PhoneText phone={phone} />
                    </span>
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyPhone}
                    title={isRtl ? "نسخ الهاتف" : "Copy phone"}
                    className="p-1 rounded text-muted-foreground hover:text-foreground"
                  >
                    {copiedPhone ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                </div>
              ) : null}
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <FileText className="size-4 text-primary" />
                {isRtl ? "تفاصيل السند" : "Voucher Details"}
              </span>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{isRtl ? "التاريخ" : "Date"}</span>
                <span className="font-semibold text-foreground">
                  <Ltr>{formatFormalDate(record.createdAt, { isRtl })}</Ltr>
                </span>
              </div>
              <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                <span>{isRtl ? "المرجع" : "Reference"}</span>
                <span className="font-mono font-semibold text-foreground">{record.number}</span>
              </div>
              {record.notes && record.notes !== record.reason && (
                <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground gap-2">
                  <span>{isRtl ? "ملاحظة" : "Note"}</span>
                  <span className="font-medium text-foreground truncate">{record.notes}</span>
                </div>
              )}
            </div>
          </div>

          {/* التفقيط والبيان */}
          <div className="p-3.5 rounded-2xl bg-card border border-border/70 text-xs space-y-2">
            <div className="flex items-start justify-between gap-3 border-b border-border/40 pb-2">
              <span className="font-bold text-foreground shrink-0">
                {isRtl ? "التفقيط:" : "In words:"}
              </span>
              <span className="font-semibold text-primary text-end">{tafqit(record.amount)}</span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="font-bold text-foreground shrink-0">
                {isRtl ? "البيان:" : "Description:"}
              </span>
              <span className="text-muted-foreground text-end leading-relaxed">
                {record.reason}
              </span>
            </div>
          </div>

          {/* جدول بنود العملية */}
          <div className="space-y-2">
            <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <FileText className="size-4 text-primary" />
              {isRtl ? "تفاصيل البند المالي" : "Financial Line"}
            </span>
            <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 border-b border-border/60 text-muted-foreground">
                  <tr>
                    <th className="px-3.5 py-2.5 text-start font-semibold w-8">م</th>
                    <th className="px-3.5 py-2.5 text-start font-semibold">
                      {isRtl ? "البند / البيان" : "Item / Description"}
                    </th>
                    <th className="px-3.5 py-2.5 text-center font-semibold w-24">
                      {isRtl ? "الشهر" : "Period"}
                    </th>
                    <th className="px-3.5 py-2.5 text-end font-semibold w-32">
                      {isRtl ? "المبلغ" : "Amount"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  <tr>
                    <td className="px-3.5 py-2.5 font-mono text-muted-foreground">
                      {toSystemDigits("1")}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span className="font-bold text-foreground block">{record.reason}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {isRtl ? meta.labelAr : meta.labelEn}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-center font-mono text-muted-foreground">
                      {toSystemDigits(record.periodLabel)}
                    </td>
                    <td
                      className={cn("px-3.5 py-2.5 text-end font-mono font-bold", meta.amountClass)}
                    >
                      <HrMoney amount={record.amount} negative={record.kind === "deduction"} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* ─── التذييل ─── */}
        <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {onWhatsApp && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!phone}
                  onClick={closeAfter(() => onWhatsApp(record))}
                  className="rounded-xl h-9 gap-1.5 text-xs border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                >
                  <WhatsAppIcon className="size-3.5 shrink-0" />
                  <span>{isRtl ? "واتساب" : "WhatsApp"}</span>
                </Button>
              )}
              {onViewEmployee && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={closeAfter(() => onViewEmployee(record.employeeId))}
                  className="rounded-xl h-9 gap-1.5 text-xs"
                >
                  <User className="size-3.5 text-primary shrink-0" />
                  <span>{isRtl ? "ملف الموظف" : "Employee Profile"}</span>
                </Button>
              )}
              {canDeletePending && onDeletePending && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={deletingPending}
                  onClick={() => void onDeletePending(record)}
                  className="rounded-xl h-9 gap-1.5 text-xs text-rose-600 border-rose-500/30 hover:bg-rose-500/10"
                >
                  {record.source === "adjustment" ? (
                    <>
                      <Trash2 className="size-3.5 shrink-0" />
                      <span>{isRtl ? "حذف" : "Delete"}</span>
                    </>
                  ) : (
                    <>
                      <Clock className="size-3.5 shrink-0" />
                      <span>{isRtl ? "إلغاء" : "Cancel"}</span>
                    </>
                  )}
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 justify-end">
              {onPrint && (
                <Button
                  type="button"
                  size="sm"
                  onClick={closeAfter(() => onPrint(record))}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold flex-1 sm:flex-initial"
                >
                  <Printer className="size-3.5 shrink-0" />
                  <span>{isRtl ? "طباعة السند الموحد" : "Print"}</span>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                className="rounded-xl h-9 text-xs"
              >
                {isRtl ? "إغلاق" : "Close"}
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
