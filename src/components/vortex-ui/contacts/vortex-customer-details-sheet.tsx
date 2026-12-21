"use client";

/**
 * نافذة تفاصيل العميل — بطاقة سريعة، لا كشف حساب.
 *
 * تتبع هوية نافذة تفاصيل فاتورة المبيعات حرفياً (نفس الانبعاث من اليسار، نفس
 * الرأس، نفس بطاقات الأرقام وشريط التفصيل والبطاقتين وتذييل الإجراءات) لكي لا
 * يتعلم المستخدم شكلين لنفس الفكرة.
 *
 * ما تعرضه: هوية العميل، رصيده الآن، ثلاثة إجماليات، بيانات التواصل والحساب،
 * وملخص أمانات المطحنة عند تفعيلها. ما لا تعرضه عمداً: قوائم الفواتير والسندات
 * وكشف الأمانات التفصيلي — مكانها الملف الكامل للعميل، والزر إليه ظاهر هنا.
 *
 * زر الإغلاق (X) يأتي من SheetContent نفسه؛ لا نضيف زراً ثانياً في الرأس.
 */

import { PhoneText } from "@/components/phone-text";
import * as React from "react";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  UserRound,
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  Mail,
  MapPin,
  MessageSquareText,
  Pencil,
  Phone,
  ShieldCheck,
  ShoppingCart,
  User,
  Wallet,
  Wheat,
  HandCoins,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { CustomerCommunicationMenu } from "@/components/communication/customer-communication-menu";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { VortexDateBadge } from "../display/vortex-date-badge";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useI18n } from "@/lib/i18n";
import { useModules } from "@/lib/modules-context";
import { cn } from "@/lib/utils";

export interface CustomerDetailItem {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  balance?: number | string | null;
  credit_limit?: number | string | null;
  is_active?: boolean | null;
  created_at?: string | null;
  opening_balance?: number | string | null;
}

export interface CustomerMovementActivity {
  id: string;
  label: string;
  date: string;
  amount: number;
  kind: "sale" | "payment";
  movementKind?: "invoice" | "receipt" | "refund" | "opening" | "adjustment" | string;
  debit?: number;
  credit?: number;
  invoiceNumber?: string;
  paid?: number;
  remaining?: number;
  paymentStatus?: "paid" | "partial" | "unpaid" | "zero";
  appliedInvoices?: Array<{
    invoiceNumber: string;
    amount: number;
    invoiceId?: string;
  }>;
  tenderBreakdown?: string | null;
  retainedCredit?: number;
  description?: string | null;
}

export interface CustodyBalanceItem {
  item_id: string;
  warehouse_id: string;
  name_ar: string;
  bags_balance: number;
  kg_balance: number;
}

export interface CustodyMoneyItem {
  custody_entry_id: string;
  invoice_number: string;
  status: string;
  total: number | string;
  outstanding: number | string;
}

export interface VortexCustomerDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customer: CustomerDetailItem | null;
  balance: number;
  activity: CustomerMovementActivity[];
  loadingActivity?: boolean;
  custodyBalances?: CustodyBalanceItem[];
  custodyMoney?: CustodyMoneyItem[];
  onPayment?: () => void;
  /** سند صرف عميل — يظهر فقط عندما يكون للعميل رصيد دائن. */
  onPayout?: () => void;
  onStatement?: () => void;
  onNewSale?: () => void;
  onViewProfile?: () => void;
  onEdit?: () => void;
  onSendSMS?: () => void;
  onOpenMillingStatement?: () => void;
  onOpenInvoice?: (invoiceNumber: string) => void;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function VortexCustomerDetailsSheet({
  open,
  onOpenChange,
  customer,
  balance,
  activity = [],
  loadingActivity = false,
  custodyBalances = [],
  custodyMoney = [],
  onPayment,
  onPayout,
  onStatement,
  onNewSale,
  onViewProfile,
  onEdit,
  onSendSMS,
  onOpenMillingStatement,
}: VortexCustomerDetailsSheetProps) {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();
  const { isModuleEnabled } = useModules();
  const [copiedPhone, setCopiedPhone] = useState(false);
  /**
   * كل زر إجراء ينفذ عمله ثم يغلق النافذة — الإجراء يفتح شاشته أو نافذته
   * الخاصة، فلا معنى لبقاء البطاقة معلقة خلفه. النسخ وحده لا يغلق.
   */
  const closeAfter = (fn?: () => void) =>
    fn
      ? () => {
          fn();
          onOpenChange(false);
        }
      : undefined;

  const fmt = (n: number) => `${toSystemDigits(formatSystemNumber(n))} ${currencySymbol}`;

  /**
   * الإجماليات من نفس الحركات التي يعرضها كشف الحساب.
   * المدفوع = سندات القبض + النقد المقبوض على الفاتورة لحظة البيع، مع طرح ما
   * سُجّل على الفاتورة من سندات لاحقة حتى لا يُحسب المبلغ نفسه مرتين.
   */
  const stats = useMemo(() => {
    const invoices = activity.filter((a) => a.kind === "sale" || a.movementKind === "invoice");
    const receipts = activity.filter(
      (a) =>
        (a.kind === "payment" || a.movementKind === "receipt") &&
        a.movementKind !== "refund" &&
        a.movementKind !== "opening",
    );

    const fromReceipts = new Map<string, number>();
    for (const r of receipts) {
      if (r.appliedInvoices?.length) {
        for (const app of r.appliedInvoices) {
          fromReceipts.set(
            app.invoiceNumber,
            (fromReceipts.get(app.invoiceNumber) ?? 0) + app.amount,
          );
        }
      } else if (r.invoiceNumber) {
        fromReceipts.set(r.invoiceNumber, (fromReceipts.get(r.invoiceNumber) ?? 0) + r.amount);
      }
    }

    const totalSales = invoices.reduce((acc, inv) => acc + (inv.amount || 0), 0);
    const immediateCash = invoices.reduce((acc, inv) => {
      const paidOnInv = inv.paid ?? (inv.paymentStatus === "paid" ? inv.amount : (inv.credit ?? 0));
      const later = inv.invoiceNumber ? (fromReceipts.get(inv.invoiceNumber) ?? 0) : 0;
      return acc + Math.max(0, round2(paidOnInv - later));
    }, 0);
    const receiptsTotal = receipts.reduce((acc, r) => acc + (r.amount || 0), 0);

    const unpaid = invoices.filter((inv) => (inv.remaining ?? 0) > 0.009);
    const lastDate = activity.reduce<string | null>((latest, a) => {
      if (!a.date) return latest;
      if (!latest) return a.date;
      return new Date(a.date).getTime() > new Date(latest).getTime() ? a.date : latest;
    }, null);

    return {
      totalSales: round2(totalSales),
      totalCollected: round2(receiptsTotal + immediateCash),
      invoiceCount: invoices.length,
      receiptCount: receipts.length,
      unpaidCount: unpaid.length,
      unpaidTotal: round2(unpaid.reduce((acc, inv) => acc + (inv.remaining || 0), 0)),
      lastDate,
    };
  }, [activity]);

  const custody = useMemo(() => {
    const kg = custodyBalances.reduce((acc, b) => acc + (Number(b.kg_balance) || 0), 0);
    const items = new Set(custodyBalances.map((b) => b.item_id)).size;
    const feesDue = custodyMoney.reduce((acc, m) => acc + (Number(m.outstanding) || 0), 0);
    return { kg, items, feesDue: round2(feesDue) };
  }, [custodyBalances, custodyMoney]);

  if (!customer) return null;

  const isActive = customer.is_active !== false;
  const phone = customer.phone?.trim() || null;
  const creditLimit = Number(customer.credit_limit) || 0;
  const openingBalance = Number(customer.opening_balance) || 0;
  const isOverCredit = creditLimit > 0 && balance > creditLimit;
  const creditUsage =
    creditLimit > 0 ? Math.min(100, Math.round((Math.max(0, balance) / creditLimit) * 100)) : 0;
  const showCustody =
    isModuleEnabled("milling_operations") &&
    (custodyBalances.length > 0 || custodyMoney.length > 0);
  const loading = loadingActivity && activity.length === 0;

  const handleCopyPhone = () => {
    if (!phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(phone);
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  };

  /* حالة الرصيد بكلمات يفهمها المحاسب وصاحب المحل معاً */
  const balanceState =
    balance > 0.009
      ? {
          label: isAr ? "مستحق على العميل" : "Owed by customer",
          hint: isAr ? "مطلوب تحصيله" : "To collect",
          value: "text-amber-600 dark:text-amber-400",
          dot: "bg-amber-500",
        }
      : balance < -0.009
        ? {
            label: isAr ? "رصيد دائن للعميل" : "Customer credit",
            hint: isAr ? "يُخصم تلقائياً من فواتيره القادمة" : "Applied to next invoices",
            value: "text-emerald-600 dark:text-emerald-400",
            dot: "bg-emerald-500",
          }
        : {
            label: isAr ? "الرصيد الحالي" : "Current balance",
            hint: isAr ? "لا توجد مديونية" : "Nothing owed",
            value: "text-foreground",
            dot: "bg-muted-foreground",
          };

  const numberOrSkeleton = (content: React.ReactNode) =>
    loading ? <span className="mt-1 block h-6 w-24 animate-pulse rounded-md bg-muted" /> : content;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden"
        dir={isAr ? "rtl" : "ltr"}
      >
        <div className="absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl pointer-events-none" />

        {/* ─── الرأس: نفس رأس تفاصيل الفاتورة ─── */}
        <div className="shrink-0 p-5 sm:p-6 border-b border-border/60 bg-muted/20">
          <div className="flex items-center gap-3 min-w-0 pe-10">
            <PartyAvatar name={customer.name} className="size-12 text-base select-none" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight truncate">
                  {customer.name}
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
                  {isActive ? (isAr ? "نشط" : "Active") : isAr ? "موقوف" : "Inactive"}
                </span>
              </div>
              <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                <span className="font-semibold text-foreground">{isAr ? "عميل" : "Customer"}</span>
                {customer.created_at && (
                  <>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1">
                      {isAr ? "منذ" : "Since"}
                      <VortexDateBadge date={customer.created_at} variant="formal" />
                    </span>
                  </>
                )}
              </SheetDescription>
            </div>
            {/* اختصار سريع للملف الشخصي الكامل — بجانب الهوية مباشرة */}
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
          {isOverCredit && (
            <div className="flex items-center gap-2.5 rounded-xl border border-rose-500/25 bg-rose-500/5 px-3.5 py-2.5 text-xs">
              <AlertTriangle className="size-4 shrink-0 text-rose-500" />
              <p className="text-foreground/90">
                <span className="font-bold text-rose-600 dark:text-rose-400">
                  {isAr ? "تجاوز حد الائتمان" : "Over credit limit"}
                </span>{" "}
                {isAr ? "بمبلغ" : "by"}{" "}
                <span className="font-mono font-bold">{fmt(round2(balance - creditLimit))}</span>
              </p>
            </div>
          )}

          {/* 1. بطاقات الأرقام */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="col-span-2 sm:col-span-1 rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {balanceState.label}
              </span>
              <p
                className={cn(
                  "font-mono text-lg sm:text-xl font-black tabular-nums",
                  balanceState.value,
                )}
              >
                {fmt(Math.abs(balance))}
              </p>
              <span className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
                <span className={cn("size-1.5 rounded-full", balanceState.dot)} />
                {balanceState.hint}
              </span>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {isAr ? "إجمالي المبيعات" : "Total sales"}
              </span>
              {numberOrSkeleton(
                <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-foreground">
                  {fmt(stats.totalSales)}
                </p>,
              )}
              <span className="text-[10px] font-medium text-muted-foreground">
                {toSystemDigits(stats.invoiceCount)} {isAr ? "فاتورة" : "invoices"}
              </span>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {isAr ? "إجمالي المحصّل" : "Total collected"}
              </span>
              {numberOrSkeleton(
                <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-emerald-500">
                  {fmt(stats.totalCollected)}
                </p>,
              )}
              <span className="text-[10px] font-medium text-muted-foreground">
                {isAr ? "نقداً وبسندات قبض" : "Cash and receipts"}
              </span>
            </div>
          </div>

          {/* شريط التفصيل — نفس شريط المجموع/الخصم/الضريبة في الفاتورة */}
          <div className="grid grid-cols-3 gap-2 p-3 rounded-2xl bg-muted/30 border border-border/60 text-xs text-center">
            <div>
              <span className="text-[10px] text-muted-foreground block font-medium">
                {isAr ? "فواتير غير مسددة" : "Unpaid invoices"}
              </span>
              <span
                className={cn(
                  "font-mono font-bold",
                  stats.unpaidCount > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground",
                )}
              >
                {toSystemDigits(stats.unpaidCount)}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-muted-foreground block font-medium">
                {isAr ? "سندات القبض" : "Receipts"}
              </span>
              <span className="font-mono font-bold text-foreground">
                {toSystemDigits(stats.receiptCount)}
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

          {/* 2. التواصل والحساب */}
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
              {customer.email && (
                <div className="flex items-center gap-1.5 pt-2 border-t border-border/40 text-xs text-muted-foreground">
                  <Mail className="size-3.5 shrink-0" />
                  <span dir="ltr" className="truncate font-medium text-foreground">
                    {customer.email}
                  </span>
                </div>
              )}
              {customer.address && (
                <div className="flex items-center gap-1.5 pt-2 border-t border-border/40 text-xs text-muted-foreground">
                  <MapPin className="size-3.5 shrink-0" />
                  <span className="truncate font-medium text-foreground">{customer.address}</span>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <ShieldCheck className="size-4 text-primary" />
                {isAr ? "الحساب والائتمان" : "Account & credit"}
              </span>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{isAr ? "حد الائتمان" : "Credit limit"}</span>
                <span className="font-mono font-semibold text-foreground">
                  {creditLimit > 0 ? fmt(creditLimit) : isAr ? "مفتوح" : "Open"}
                </span>
              </div>
              {creditLimit > 0 && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        isOverCredit
                          ? "bg-rose-500"
                          : creditUsage > 80
                            ? "bg-amber-500"
                            : "bg-primary",
                      )}
                      style={{ width: `${creditUsage}%` }}
                    />
                  </div>
                  <span className="block text-[10px] text-muted-foreground">
                    {isAr ? "مستخدم" : "Used"} {toSystemDigits(creditUsage)}%
                  </span>
                </div>
              )}
              <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                <span>{isAr ? "الرصيد الافتتاحي" : "Opening balance"}</span>
                <span className="font-mono font-semibold text-foreground">
                  {openingBalance !== 0 ? fmt(Math.abs(openingBalance)) : "—"}
                </span>
              </div>
              {stats.unpaidTotal > 0 && (
                <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{isAr ? "متبقي على الفواتير" : "Due on invoices"}</span>
                  <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                    {fmt(stats.unpaidTotal)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* أرصدة المطحنة — ملخص فقط؛ التفاصيل في كشف الأرصدة */}
          {showCustody && (
            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  <Wheat className="size-4 text-amber-500" />
                  {isAr ? "رصيد الحبوب والمطحنة" : "Milling grain balances"}
                </span>
                {onOpenMillingStatement && (
                  <button
                    type="button"
                    onClick={closeAfter(onOpenMillingStatement)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline"
                  >
                    {isAr ? "كشف الأرصدة" : "Balance statement"}
                    <ArrowUpRight className="size-3 rtl:-scale-x-100" />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl bg-muted/30 border border-border/50 p-2">
                  <span className="block text-[10px] font-medium text-muted-foreground">
                    {isAr ? "أصناف" : "Items"}
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    {toSystemDigits(custody.items)}
                  </span>
                </div>
                <div className="rounded-xl bg-muted/30 border border-border/50 p-2">
                  <span className="block text-[10px] font-medium text-muted-foreground">
                    {isAr ? "الكمية (كجم)" : "Quantity (kg)"}
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    {toSystemDigits(formatSystemNumber(custody.kg, { decimals: 2 }))}
                  </span>
                </div>
                <div className="rounded-xl bg-muted/30 border border-border/50 p-2">
                  <span className="block text-[10px] font-medium text-muted-foreground">
                    {isAr ? "أجور مستحقة" : "Fees due"}
                  </span>
                  <span
                    className={cn(
                      "font-mono font-bold",
                      custody.feesDue > 0
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-muted-foreground",
                    )}
                  >
                    {toSystemDigits(formatSystemNumber(custody.feesDue))}
                  </span>
                </div>
              </div>
            </div>
          )}

          {customer.notes && (
            <div className="p-3.5 rounded-2xl bg-card border border-border/70 text-xs space-y-1">
              <span className="font-bold text-foreground flex items-center gap-1.5">
                <FileText className="size-3.5 text-primary" />
                {isAr ? "ملاحظات" : "Notes"}
              </span>
              <p className="text-muted-foreground ps-5 whitespace-pre-line leading-relaxed">
                {customer.notes}
              </p>
            </div>
          )}

          {/* الطريق إلى التفاصيل الكاملة */}
          {onViewProfile && (
            <button
              type="button"
              onClick={closeAfter(onViewProfile)}
              className="group flex w-full items-center justify-between gap-3 rounded-2xl border border-dashed border-border/80 px-4 py-3 text-start transition hover:border-primary/40 hover:bg-primary/5"
            >
              <span className="min-w-0">
                <span className="block text-xs font-bold text-foreground">
                  {isAr ? "الملف الكامل للعميل" : "Full customer profile"}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {isAr
                    ? "الفواتير والسندات وكشف الحساب وأرصدة الحبوب بالتفصيل"
                    : "Invoices, receipts, statement and grain balances in detail"}
                </span>
              </span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition group-hover:text-primary rtl:-scale-x-100" />
            </button>
          )}
        </div>

        {/* ─── التذييل: نفس تقسيم تذييل الفاتورة ─── */}
        <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="grid grid-cols-3 sm:flex items-center gap-2">
              <CustomerCommunicationMenu
                customer={{
                  id: customer.id,
                  name: customer.name,
                  phone: customer.phone,
                  balance,
                  hasLedgerActivity: Boolean(balance !== 0 || activity.length > 0),
                }}
                onSelectStatementPdf={closeAfter(onStatement)}
                onSelectStatementExcel={closeAfter(onStatement)}
                trigger={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!phone}
                    className="rounded-xl h-9 gap-1.5 text-xs border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                  >
                    <WhatsAppIcon className="size-3.5 shrink-0" />
                    <span>{isAr ? "واتساب" : "WhatsApp"}</span>
                  </Button>
                }
              />
              {onSendSMS && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!phone}
                  onClick={closeAfter(onSendSMS)}
                  className="rounded-xl h-9 gap-1.5 text-xs border-blue-500/30 text-blue-600 hover:bg-blue-500/10"
                >
                  <MessageSquareText className="size-3.5 shrink-0" />
                  <span>{isAr ? "رسالة" : "SMS"}</span>
                </Button>
              )}
              {onStatement && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={closeAfter(onStatement)}
                  className="rounded-xl h-9 gap-1.5 text-xs"
                >
                  <FileText className="size-3.5 text-primary shrink-0" />
                  <span>{isAr ? "كشف حساب" : "Statement"}</span>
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
              {onNewSale && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={closeAfter(onNewSale)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold border-primary/30 text-primary hover:bg-primary/10 flex-1 sm:flex-initial"
                >
                  <ShoppingCart className="size-3.5 shrink-0" />
                  <span>{isAr ? "فاتورة بيع" : "New sale"}</span>
                </Button>
              )}
              {onPayment && (
                <Button
                  type="button"
                  size="sm"
                  onClick={closeAfter(onPayment)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold flex-1 sm:flex-initial"
                >
                  <Wallet className="size-3.5 shrink-0" />
                  <span>{isAr ? "سند قبض" : "Receive payment"}</span>
                </Button>
              )}
              {onPayout && balance < 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={closeAfter(onPayout)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold flex-1 sm:flex-initial border-rose-500/30 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
                >
                  <HandCoins className="size-3.5 shrink-0" />
                  <span>{isAr ? "سند صرف" : "Pay out"}</span>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                className="rounded-xl h-9 text-xs"
              >
                {t("common.close") || (isAr ? "إغلاق" : "Close")}
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
