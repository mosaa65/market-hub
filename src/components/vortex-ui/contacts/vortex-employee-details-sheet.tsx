"use client";

import { PhoneText } from "@/components/phone-text";
import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Award,
  Banknote,
  BriefcaseBusiness,
  Check,
  Copy,
  Mail,
  MapPin,
  Pencil,
  Phone,
  User,
  UserRound,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { VortexDateBadge } from "../display/vortex-date-badge";
import { HrMoney } from "@/components/hr/hr-money";
import { toSystemDigits } from "@/lib/format-preferences";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { HrEmployee, HrLoan, HrPayrollAdjustment } from "@/lib/hr/types";

export interface VortexEmployeeDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: HrEmployee | null;
  canViewSalary?: boolean;
  loans?: HrLoan[];
  adjustments?: HrPayrollAdjustment[];
  loadingActivity?: boolean;
  onViewProfile?: () => void;
  onEdit?: () => void;
  onPayOrAdvance?: () => void;
  onBonusOrDeduction?: () => void;
  onWhatsApp?: () => void;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * نافذة تفاصيل الموظف الجانبية (من اليسار) — بطاقة سريعة مطابقة تماماً لنافذة
 * تفاصيل العميل والمورد (`VortexCustomerDetailsSheet`).
 *
 * تعرض: الاسم، الحالة، الوظيفة وتاريخ التعيين، 3 بطاقات ملخصة (الراتب الشهري،
 * المسحوب/السلف، صافي المتبقي)، التواصل وبيانات العمل المبسطة، ورابط الملف
 * الشخصي الكامل. خالية تماماً من العقود وبيانات البنك وهيكل الراتب والإجازات والعُهد.
 */
export function VortexEmployeeDetailsSheet({
  open,
  onOpenChange,
  employee,
  canViewSalary = false,
  loans = [],
  adjustments = [],
  loadingActivity = false,
  onViewProfile,
  onEdit,
  onPayOrAdvance,
  onBonusOrDeduction,
  onWhatsApp,
}: VortexEmployeeDetailsSheetProps) {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const [copiedPhone, setCopiedPhone] = useState(false);

  const stats = useMemo(() => {
    const monthlySalary = round2(Number(employee?.basic_salary ?? 0));
    const empLoans = employee ? loans.filter((l) => l.employee_id === employee.id) : [];
    const empAdjs = employee ? adjustments.filter((a) => a.employee_id === employee.id) : [];

    const activeLoans = empLoans.filter((l) => l.status === "ACTIVE");
    const withdrawnAdvances = round2(
      activeLoans.reduce((sum, l) => sum + (Number(l.outstanding) || 0), 0),
    );
    const bonuses = round2(
      empAdjs
        .filter((a) => a.status !== "CANCELLED" && a.component_type !== "DEDUCTION")
        .reduce((sum, a) => sum + Math.abs(Number(a.amount) || 0), 0),
    );
    const deductions = round2(
      empAdjs
        .filter((a) => a.status !== "CANCELLED" && a.component_type === "DEDUCTION")
        .reduce((sum, a) => sum + Math.abs(Number(a.amount) || 0), 0),
    );
    const netAdjustments = round2(bonuses - deductions);
    const remainingMonth = Math.max(0, round2(monthlySalary + netAdjustments - withdrawnAdvances));

    const lastDate = [...empLoans, ...empAdjs].reduce<string | null>((latest, item) => {
      const dateStr =
        "disbursed_at" in item && item.disbursed_at ? item.disbursed_at : item.created_at;
      if (!dateStr) return latest;
      if (!latest) return dateStr;
      return new Date(dateStr).getTime() > new Date(latest).getTime() ? dateStr : latest;
    }, null);

    return {
      monthlySalary,
      withdrawnAdvances,
      bonuses,
      deductions,
      netAdjustments,
      remainingMonth,
      vouchersCount: empLoans.filter((l) => l.status !== "CANCELLED").length,
      adjustmentsCount: empAdjs.filter((a) => a.status !== "CANCELLED").length,
      lastDate,
    };
  }, [employee, loans, adjustments]);

  if (!employee) return null;

  const isActive = employee.status === "ACTIVE";
  const phone = employee.phone?.trim() || null;

  const closeAfter = (fn?: () => void) =>
    fn
      ? () => {
          fn();
          onOpenChange(false);
        }
      : undefined;

  const handleCopyPhone = () => {
    if (!phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(phone);
    setCopiedPhone(true);
    window.setTimeout(() => setCopiedPhone(false), 1800);
  };

  const numberOrSkeleton = (content: React.ReactNode) =>
    loadingActivity && loans.length === 0 ? (
      <span className="mt-1 block h-6 w-24 animate-pulse rounded-md bg-muted" />
    ) : (
      content
    );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden"
        dir={isAr ? "rtl" : "ltr"}
      >
        <div className="absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl pointer-events-none" />

        {/* ─── الرأس: مطابق لتفاصيل العميل والمورد ─── */}
        <div className="shrink-0 p-5 sm:p-6 border-b border-border/60 bg-muted/20">
          <div className="flex items-center gap-3 min-w-0 pe-10">
            <PartyAvatar name={employee.full_name_ar} className="size-12 text-base select-none" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight truncate">
                  {employee.full_name_ar}
                </SheetTitle>
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold",
                    isActive
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-border bg-muted/60 text-muted-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      isActive ? "bg-emerald-500" : "bg-muted-foreground",
                    )}
                  />
                  {t(`hr.employees.status_${employee.status.toLowerCase()}`)}
                </span>
              </div>
              <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                <span className="font-semibold text-foreground">
                  {employee.position_name || (isAr ? "موظف" : "Employee")}
                </span>
                {employee.hire_date && (
                  <>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1">
                      {isAr ? "تعيين" : "Hired"}
                      <VortexDateBadge date={employee.hire_date} variant="formal" />
                    </span>
                  </>
                )}
              </SheetDescription>
            </div>

            {onViewProfile && (
              <button
                type="button"
                onClick={closeAfter(onViewProfile)}
                title={isAr ? "فتح الملف الشخصي" : "Open profile"}
                className="ms-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 text-[11px] font-bold text-primary transition hover:bg-primary/15 active:scale-95"
              >
                <UserRound className="size-3.5" />
                <span className="hidden sm:inline">{isAr ? "الملف الشخصي" : "Profile"}</span>
              </button>
            )}
          </div>
        </div>

        {/* ─── الجسم ─── */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
          {/* 1. بطاقات الأرقام الثلاث */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="col-span-2 sm:col-span-1 rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {isAr ? "الراتب الشهري" : "Monthly salary"}
              </span>
              <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                {canViewSalary ? <HrMoney amount={stats.monthlySalary} /> : "•••"}
              </p>
              <span className="text-[10px] font-medium text-muted-foreground">
                {isAr ? "الراتب المعتمد شهرياً" : "Base monthly pay"}
              </span>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {isAr ? "المسحوب / السلف" : "Advances"}
              </span>
              {numberOrSkeleton(
                <p
                  className={cn(
                    "font-mono text-lg sm:text-xl font-black tabular-nums",
                    stats.withdrawnAdvances > 0
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-foreground",
                  )}
                >
                  <HrMoney amount={stats.withdrawnAdvances} />
                </p>,
              )}
              <span className="text-[10px] font-medium text-muted-foreground">
                {toSystemDigits(stats.vouchersCount)} {isAr ? "سند صرف" : "vouchers"}
              </span>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {isAr ? "المتبقي المتوقع" : "Est. remaining"}
              </span>
              {numberOrSkeleton(
                <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-primary">
                  {canViewSalary ? <HrMoney amount={stats.remainingMonth} /> : "•••"}
                </p>,
              )}
              <span className="text-[10px] font-medium text-muted-foreground">
                {isAr ? "بعد السلف والمكافآت" : "After advances & bonuses"}
              </span>
            </div>
          </div>

          {/* شريط التفصيل */}
          <div className="grid grid-cols-3 gap-2 p-3 rounded-2xl bg-muted/30 border border-border/60 text-xs text-center">
            <div>
              <span className="text-[10px] text-muted-foreground block font-medium">
                {isAr ? "مكافآت" : "Bonuses"}
              </span>
              <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                <HrMoney amount={stats.bonuses} />
              </span>
            </div>
            <div>
              <span className="text-[10px] text-muted-foreground block font-medium">
                {isAr ? "خصومات" : "Deductions"}
              </span>
              <span
                className={cn(
                  "font-mono font-bold",
                  stats.deductions > 0
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-muted-foreground",
                )}
              >
                <HrMoney amount={stats.deductions} />
              </span>
            </div>
            <div>
              <span className="text-[10px] text-muted-foreground block font-medium">
                {isAr ? "آخر حركة" : "Last activity"}
              </span>
              {stats.lastDate ? (
                <VortexDateBadge
                  date={stats.lastDate}
                  variant="subtle"
                  size="sm"
                  className="justify-center"
                />
              ) : (
                <span className="font-bold text-muted-foreground">—</span>
              )}
            </div>
          </div>

          {/* 2. بطاقتا التواصل وبيانات العمل المبسطة */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <User className="size-4 text-primary" />
                {isAr ? "التواصل" : "Contact"}
              </span>
              {phone ? (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <a
                    href={`tel:${phone}`}
                    dir="ltr"
                    className="flex items-center gap-1.5 font-mono font-medium text-foreground hover:text-primary"
                  >
                    <Phone className="size-3.5 text-muted-foreground" />
                    <span>
                      <PhoneText phone={phone} />
                    </span>
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyPhone}
                    title={isAr ? "نسخ الرقم" : "Copy number"}
                    aria-label={isAr ? "نسخ الرقم" : "Copy number"}
                    className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {copiedPhone ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground/70">
                  {isAr ? "لا يوجد رقم هاتف مسجل" : "No phone registered"}
                </p>
              )}
              {employee.email && (
                <div className="flex items-center gap-1.5 pt-2 border-t border-border/40 text-xs text-muted-foreground">
                  <Mail className="size-3.5 shrink-0" />
                  <span dir="ltr" className="truncate font-medium text-foreground">
                    {employee.email}
                  </span>
                </div>
              )}
              {employee.address && (
                <div className="flex items-center gap-1.5 pt-2 border-t border-border/40 text-xs text-muted-foreground">
                  <MapPin className="size-3.5 shrink-0" />
                  <span className="truncate font-medium text-foreground">{employee.address}</span>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <BriefcaseBusiness className="size-4 text-primary" />
                {isAr ? "بيانات العمل" : "Job Details"}
              </span>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{isAr ? "المسمى الوظيفي" : "Position"}</span>
                <span className="font-semibold text-foreground">
                  {employee.position_name || (isAr ? "بدون تحديد" : "Unspecified")}
                </span>
              </div>
              <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                <span>{isAr ? "تاريخ التعيين" : "Hire date"}</span>
                <VortexDateBadge date={employee.hire_date} variant="formal" size="sm" />
              </div>
              {employee.employee_code && (
                <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{isAr ? "الرمز الوظيفي" : "Code"}</span>
                  <span className="font-mono font-semibold text-foreground" dir="ltr">
                    {employee.employee_code}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* الطريق إلى الملف الكامل للموظف */}
          {onViewProfile && (
            <button
              type="button"
              onClick={closeAfter(onViewProfile)}
              className="group flex w-full items-center justify-between gap-3 rounded-2xl border border-dashed border-border/80 px-4 py-3 text-start transition hover:border-primary/40 hover:bg-primary/5"
            >
              <span className="min-w-0">
                <span className="block text-xs font-bold text-foreground">
                  {isAr ? "الملف الكامل للموظف" : "Full employee profile"}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {isAr
                    ? "سجل الرواتب والسلف والمكافآت والخصومات بالتفصيل"
                    : "Salary payments, advances, bonuses, and deductions ledger"}
                </span>
              </span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition group-hover:text-primary rtl:-scale-x-100" />
            </button>
          )}
        </div>

        {/* ─── التذييل ─── */}
        <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              {onWhatsApp && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!phone}
                  onClick={closeAfter(onWhatsApp)}
                  className="rounded-xl h-9 gap-1.5 text-xs border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                >
                  <WhatsAppIcon className="size-3.5 shrink-0" />
                  <span>{isAr ? "واتساب" : "WhatsApp"}</span>
                </Button>
              )}
              {onBonusOrDeduction && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={closeAfter(onBonusOrDeduction)}
                  className="rounded-xl h-9 gap-1.5 text-xs border-amber-500/35 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
                >
                  <Award className="size-3.5 shrink-0" />
                  <span>{isAr ? "مكافأة / خصم" : "Bonus / Ded."}</span>
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 justify-end">
              {onEdit && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={closeAfter(onEdit)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold border-amber-500/35 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                >
                  <Pencil className="size-3.5 shrink-0" />
                  <span>{isAr ? "تعديل" : "Edit"}</span>
                </Button>
              )}
              {onPayOrAdvance && (
                <Button
                  type="button"
                  size="sm"
                  onClick={closeAfter(onPayOrAdvance)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold flex-1 sm:flex-initial"
                >
                  <Banknote className="size-3.5 shrink-0" />
                  <span>{isAr ? "صرف / سحب راتب" : "Pay / Advance"}</span>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                className="rounded-xl h-9 text-xs"
              >
                {isAr ? "إغلاق" : "Close"}
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
