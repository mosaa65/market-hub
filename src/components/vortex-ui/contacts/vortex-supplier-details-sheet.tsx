"use client";

/**
 * نافذة تفاصيل المورد — بطاقة سريعة، لا كشف حساب.
 *
 * توأم نافذة تفاصيل العميل، وكلتاهما تتبعان هوية نافذة تفاصيل الفاتورة حرفياً
 * (نفس الانبعاث من اليسار، نفس الرأس، نفس بطاقات الأرقام وشريط التفصيل
 * والبطاقتين وتذييل الإجراءات) حتى يرى المستخدم شكلاً واحداً لنفس الفكرة.
 *
 * ما تعرضه: هوية المورد، رصيده الآن بلغة واضحة (مستحق له علينا / دفعة مقدمة
 * لدينا)، ثلاثة إجماليات، شريط تفصيل، بيانات التواصل والحساب، والملاحظات.
 * ما لا تعرضه عمداً: قوائم الفواتير والسندات والمرتجعات والتبويبات والبحث —
 * مكانها الملف الكامل للمورد، والزر إليه ظاهر هنا.
 *
 * زر الإغلاق (X) يأتي من SheetContent نفسه؛ لا نضيف زراً ثانياً في الرأس.
 */

import { PhoneText } from "@/components/phone-text";
import * as React from "react";
import { useMemo, useState } from "react";
import {
  UserRound,
  ArrowUpRight,
  Banknote,
  Check,
  Copy,
  FileText,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Receipt,
  ShieldCheck,
  ShoppingCart,
  Truck,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { VortexDateBadge } from "../display/vortex-date-badge";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { openWhatsAppGated } from "@/lib/communication/send-policy";
import { normalizeWhatsAppPhone } from "@/lib/communication/phone";
import { toast } from "@/components/ui/sonner";
import { supplierMessage } from "@/lib/whatsapp-templates";
import type { SupplierMovement } from "@/lib/statements/adapters/supplier-movements";

export interface SupplierDetailItem {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  balance?: number | string | null;
  is_active?: boolean | null;
  is_system?: boolean | null;
  system_key?: string | null;
  created_at?: string | null;
}

export interface SupplierTotalsSummary {
  purchases: number;
  payments: number;
  remaining: number;
  returns: number;
}

export interface VortexSupplierDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supplier: SupplierDetailItem | null;
  balance: number;
  activity?: SupplierMovement[];
  loadingActivity?: boolean;
  totals?: SupplierTotalsSummary;
  onPayment?: () => void;
  onStatement?: () => void;
  onLedger?: () => void;
  onNewPurchase?: () => void;
  onViewProfile?: () => void;
  onEdit?: () => void;
  /** محفوظة للتوافق مع الاستدعاءات القائمة؛ فتح الفواتير صار من الملف الكامل. */
  onOpenInvoice?: (invoiceIdOrNumber: string) => void;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function VortexSupplierDetailsSheet({
  open,
  onOpenChange,
  supplier,
  balance,
  activity = [],
  loadingActivity = false,
  totals,
  onPayment,
  onStatement,
  onLedger,
  onNewPurchase,
  onViewProfile,
  onEdit,
}: VortexSupplierDetailsSheetProps) {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();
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
   * الإجماليات: نعتمد إجماليات محوّل حركات المورد عند توفرها (هي نفسها التي
   * يعرضها كشف الحساب، والمدفوع فيها = سندات الصرف + النقد المدفوع على الفاتورة
   * لحظة الشراء)، ونحسب من الحركات فقط كاحتياط.
   */
  const stats = useMemo(() => {
    const invoices = activity.filter((a) => a.kind === "invoice");
    const payments = activity.filter((a) => a.kind === "payment");
    const returns = activity.filter((a) => a.kind === "return");
    const unpaid = invoices.filter((inv) => (inv.invoice?.remaining ?? 0) > 0.009);

    const lastDate = activity.reduce<string | null>((latest, a) => {
      if (!a.occurredAt) return latest;
      if (!latest) return a.occurredAt;
      return new Date(a.occurredAt).getTime() > new Date(latest).getTime() ? a.occurredAt : latest;
    }, null);

    const sum = (list: SupplierMovement[]) => list.reduce((acc, m) => acc + (m.amount || 0), 0);

    return {
      totalPurchases: round2(totals?.purchases ?? sum(invoices)),
      totalPaid: round2(totals?.payments ?? sum(payments)),
      totalReturns: round2(totals?.returns ?? sum(returns)),
      unpaidTotal: round2(
        totals?.remaining ?? unpaid.reduce((acc, inv) => acc + (inv.invoice?.remaining ?? 0), 0),
      ),
      invoiceCount: invoices.length,
      paymentCount: payments.length,
      returnCount: returns.length,
      unpaidCount: unpaid.length,
      lastDate,
    };
  }, [activity, totals]);

  if (!supplier) return null;

  const isActive = supplier.is_active !== false;
  const phone = supplier.phone?.trim() || null;
  const waPhone = phone ? normalizeWhatsAppPhone(phone) : null;
  const loading = loadingActivity && activity.length === 0;

  const handleCopyPhone = () => {
    if (!phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(phone);
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  };

  const sendWhatsApp = (message: string) => {
    // البوابة الموحدة: احترم قناة واتساب وحدث "إشعار المورد" من إعدادات المراسلات.
    const sent = openWhatsAppGated({ phone: waPhone, message, eventKey: "supplier_notice" });
    if (!sent) {
      toast.warning(
        isAr
          ? "تم إيقاف رسائل الموردين أو قناة واتساب من إعدادات المراسلات."
          : "Supplier messages or WhatsApp channel are disabled in settings.",
      );
      return;
    }
    onOpenChange(false);
  };

  /* الرصيد موجب = مستحق للمورد علينا؛ سالب = دفعة مقدمة لدى المورد لصالحنا */
  const balanceState =
    balance > 0.009
      ? {
          label: isAr ? "مستحق للمورد" : "Owed to supplier",
          hint: isAr ? "مطلوب سداده" : "To pay",
          value: "text-amber-600 dark:text-amber-400",
          dot: "bg-amber-500",
        }
      : balance < -0.009
        ? {
            label: isAr ? "دفعة مقدمة لدى المورد" : "Advance with supplier",
            hint: isAr ? "تُخصم تلقائياً من فواتير الشراء القادمة" : "Applied to next purchases",
            value: "text-emerald-600 dark:text-emerald-400",
            dot: "bg-emerald-500",
          }
        : {
            label: isAr ? "الرصيد الحالي" : "Current balance",
            hint: isAr ? "لا توجد مستحقات" : "Nothing owed",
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

        {/* ─── الرأس: نفس رأس تفاصيل الفاتورة والعميل ─── */}
        <div className="shrink-0 p-5 sm:p-6 border-b border-border/60 bg-muted/20">
          <div className="flex items-center gap-3 min-w-0 pe-10">
            <PartyAvatar name={supplier.name} className="size-12 text-base select-none" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight truncate">
                  {supplier.name}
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
                {supplier.is_system && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-[11px] font-bold text-muted-foreground">
                    <Lock className="size-3" />
                    {isAr ? "مورد النظام" : "System"}
                  </span>
                )}
              </div>
              <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                <span className="font-semibold text-foreground">
                  {supplier.is_system
                    ? isAr
                      ? "مورد نقدي"
                      : "Cash supplier"
                    : isAr
                      ? "مورد"
                      : "Supplier"}
                </span>
                {supplier.created_at && (
                  <>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1">
                      {isAr ? "منذ" : "Since"}
                      <VortexDateBadge date={supplier.created_at} variant="formal" />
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
                {isAr ? "إجمالي المشتريات" : "Total purchases"}
              </span>
              {numberOrSkeleton(
                <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-foreground">
                  {fmt(stats.totalPurchases)}
                </p>,
              )}
              <span className="text-[10px] font-medium text-muted-foreground">
                {toSystemDigits(stats.invoiceCount)} {isAr ? "فاتورة شراء" : "invoices"}
              </span>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground block">
                {isAr ? "إجمالي المدفوع" : "Total paid"}
              </span>
              {numberOrSkeleton(
                <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-emerald-500">
                  {fmt(stats.totalPaid)}
                </p>,
              )}
              <span className="text-[10px] font-medium text-muted-foreground">
                {isAr ? "نقداً وبسندات صرف" : "Cash and payment vouchers"}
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
                {isAr ? "سندات الصرف" : "Payment vouchers"}
              </span>
              <span className="font-mono font-bold text-foreground">
                {toSystemDigits(stats.paymentCount)}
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
                <Truck className="size-4 text-primary" />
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
              {supplier.email && (
                <div className="flex items-center gap-1.5 pt-2 border-t border-border/40 text-xs text-muted-foreground">
                  <Mail className="size-3.5 shrink-0" />
                  <span dir="ltr" className="truncate font-medium text-foreground">
                    {supplier.email}
                  </span>
                </div>
              )}
              {supplier.address && (
                <div className="flex items-center gap-1.5 pt-2 border-t border-border/40 text-xs text-muted-foreground">
                  <MapPin className="size-3.5 shrink-0" />
                  <span className="truncate font-medium text-foreground">{supplier.address}</span>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <ShieldCheck className="size-4 text-primary" />
                {isAr ? "الحساب" : "Account"}
              </span>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{isAr ? "متبقي على الفواتير" : "Due on invoices"}</span>
                {numberOrSkeleton(
                  <span
                    className={cn(
                      "font-mono font-semibold",
                      stats.unpaidTotal > 0
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-foreground",
                    )}
                  >
                    {stats.unpaidTotal > 0 ? fmt(stats.unpaidTotal) : "—"}
                  </span>,
                )}
              </div>
              <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
                <span>{isAr ? "المرتجعات" : "Returns"}</span>
                <span className="font-mono font-semibold text-foreground">
                  {stats.totalReturns > 0
                    ? `${fmt(stats.totalReturns)} · ${toSystemDigits(stats.returnCount)}`
                    : "—"}
                </span>
              </div>
              {onLedger && (
                <button
                  type="button"
                  onClick={closeAfter(onLedger)}
                  className="pt-2 border-t border-border/40 flex w-full items-center justify-between text-xs font-bold text-primary hover:underline"
                >
                  <span className="flex items-center gap-1.5">
                    <Receipt className="size-3.5" />
                    {isAr ? "دفتر المورد" : "Supplier ledger"}
                  </span>
                  <ArrowUpRight className="size-3 rtl:-scale-x-100" />
                </button>
              )}
            </div>
          </div>

          {supplier.notes && (
            <div className="p-3.5 rounded-2xl bg-card border border-border/70 text-xs space-y-1">
              <span className="font-bold text-foreground flex items-center gap-1.5">
                <FileText className="size-3.5 text-primary" />
                {isAr ? "ملاحظات" : "Notes"}
              </span>
              <p className="text-muted-foreground ps-5 whitespace-pre-line leading-relaxed">
                {supplier.notes}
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
                  {isAr ? "الملف الكامل للمورد" : "Full supplier profile"}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {isAr
                    ? "فواتير الشراء والسندات والمرتجعات وكشف الحساب بالتفصيل"
                    : "Purchases, vouchers, returns and statement in detail"}
                </span>
              </span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition group-hover:text-primary rtl:-scale-x-100" />
            </button>
          )}
        </div>

        {/* ─── التذييل: نفس تقسيم تذييل الفاتورة والعميل ─── */}
        <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="grid grid-cols-2 sm:flex items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!waPhone}
                    title={
                      !waPhone
                        ? isAr
                          ? "لا يوجد رقم هاتف مسجل"
                          : "No phone registered"
                        : undefined
                    }
                    className="rounded-xl h-9 gap-1.5 text-xs border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                  >
                    <WhatsAppIcon className="size-3.5 shrink-0" />
                    <span>{isAr ? "واتساب" : "WhatsApp"}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64 p-1.5">
                  <DropdownMenuLabel className="px-2 py-1.5 text-xs font-semibold text-muted-foreground truncate">
                    {supplier.name}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() =>
                      sendWhatsApp(
                        supplierMessage({
                          name: supplier.name,
                          balance: String(Number(balance || 0)),
                          lang: isAr ? "ar" : "en",
                        }),
                      )
                    }
                    className="flex items-start gap-2.5 p-2 rounded-lg cursor-pointer"
                  >
                    <WhatsAppIcon className="size-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span className="space-y-0.5">
                      <span className="block text-xs font-semibold text-foreground">
                        {isAr ? "إشعار بالرصيد" : "Balance notice"}
                      </span>
                      <span className="block text-[10px] text-muted-foreground">
                        {isAr ? "رسالة برصيد الحساب الحالي" : "Current account balance"}
                      </span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      sendWhatsApp(
                        isAr
                          ? "السلام عليكم، نرجو تزويدنا بكشف حساب محدث لمطابقة الفواتير والسندات لدينا. شكراً لكم."
                          : "Hello, please send us an updated statement of account to reconcile our records. Thank you.",
                      )
                    }
                    className="flex items-start gap-2.5 p-2 rounded-lg cursor-pointer"
                  >
                    <FileText className="size-4 text-sky-500 shrink-0 mt-0.5" />
                    <span className="space-y-0.5">
                      <span className="block text-xs font-semibold text-foreground">
                        {isAr ? "طلب كشف للمطابقة" : "Request statement"}
                      </span>
                      <span className="block text-[10px] text-muted-foreground">
                        {isAr ? "نطلب من المورد كشف حسابه" : "Ask for their statement"}
                      </span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => sendWhatsApp(" ")}
                    className="flex items-start gap-2.5 p-2 rounded-lg cursor-pointer"
                  >
                    <MessageSquare className="size-4 text-primary shrink-0 mt-0.5" />
                    <span className="space-y-0.5">
                      <span className="block text-xs font-semibold text-foreground">
                        {isAr ? "محادثة مباشرة" : "Direct chat"}
                      </span>
                      <span className="block text-[10px] text-muted-foreground">
                        {isAr ? "بدون نص جاهز" : "Without a template"}
                      </span>
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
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
              {onNewPurchase && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={closeAfter(onNewPurchase)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold border-primary/30 text-primary hover:bg-primary/10 flex-1 sm:flex-initial"
                >
                  <ShoppingCart className="size-3.5 shrink-0" />
                  <span>{isAr ? "فاتورة شراء" : "New purchase"}</span>
                </Button>
              )}
              {onPayment && (
                <Button
                  type="button"
                  size="sm"
                  onClick={closeAfter(onPayment)}
                  className="rounded-xl h-9 gap-1.5 text-xs font-bold flex-1 sm:flex-initial"
                >
                  <Banknote className="size-3.5 shrink-0" />
                  <span>{isAr ? "سند صرف" : "Pay supplier"}</span>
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
