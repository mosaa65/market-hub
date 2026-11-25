"use client";

import * as React from "react";
import { useState, useMemo } from "react";
import {
  User,
  Users,
  Phone,
  Mail,
  MapPin,
  Calendar,
  Wallet,
  Receipt,
  CreditCard,
  FileText,
  ShoppingCart,
  MessageSquareText,
  Sparkles,
  TrendingUp,
  TrendingDown,
  Clock,
  ExternalLink,
  Eye,
  Copy,
  Check,
  Wheat,
  ShieldAlert,
  AlertTriangle,
  CircleDollarSign,
  ArrowUpRight,
  ArrowDownLeft,
  ChevronRight,
  ChevronLeft,
  Printer,
  Pencil,
  X,
  BadgePercent,
  Hash,
  Send,
  Building2,
  FileSpreadsheet,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { CustomerCommunicationMenu } from "@/components/communication/customer-communication-menu";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits, formatSystemNumber } from "@/lib/format-preferences";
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
  movementKind?: string;
  debit?: number;
  credit?: number;
  invoiceNumber?: string;
  paid?: number;
  remaining?: number;
  paymentStatus?: "paid" | "partial" | "unpaid" | "zero";
  appliedInvoices?: Array<{
    invoiceNumber: string;
    amount: number;
  }>;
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
  onStatement?: () => void;
  onNewSale?: () => void;
  onViewProfile?: () => void;
  onEdit?: () => void;
  onSendSMS?: () => void;
  onOpenMillingStatement?: () => void;
  onOpenInvoice?: (invoiceNumber: string) => void;
}

const AVATAR_PALETTES = [
  {
    bg: "from-blue-600 via-indigo-600 to-violet-700",
    ring: "ring-blue-500/30",
    text: "text-white",
    glow: "rgba(59, 130, 246, 0.25)",
  },
  {
    bg: "from-emerald-600 via-teal-600 to-cyan-700",
    ring: "ring-emerald-500/30",
    text: "text-white",
    glow: "rgba(16, 185, 129, 0.25)",
  },
  {
    bg: "from-purple-600 via-fuchsia-600 to-pink-700",
    ring: "ring-purple-500/30",
    text: "text-white",
    glow: "rgba(168, 85, 247, 0.25)",
  },
  {
    bg: "from-amber-500 via-orange-600 to-rose-600",
    ring: "ring-amber-500/30",
    text: "text-white",
    glow: "rgba(245, 158, 11, 0.25)",
  },
  {
    bg: "from-rose-600 via-pink-600 to-red-700",
    ring: "ring-rose-500/30",
    text: "text-white",
    glow: "rgba(244, 63, 94, 0.25)",
  },
  {
    bg: "from-cyan-600 via-sky-600 to-blue-700",
    ring: "ring-cyan-500/30",
    text: "text-white",
    glow: "rgba(6, 182, 212, 0.25)",
  },
  {
    bg: "from-teal-600 via-emerald-600 to-green-700",
    ring: "ring-teal-500/30",
    text: "text-white",
    glow: "rgba(20, 184, 166, 0.25)",
  },
  {
    bg: "from-indigo-600 via-violet-600 to-purple-800",
    ring: "ring-indigo-500/30",
    text: "text-white",
    glow: "rgba(99, 102, 241, 0.25)",
  },
];

function getCustomerAvatarStyle(name: string) {
  let hash = 0;
  for (let i = 0; i < (name || "").length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length];
}

function getInitials(name: string) {
  const clean = (name || "").trim();
  if (!clean) return "؟";
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`;
  }
  return clean.slice(0, 2);
}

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
  onStatement,
  onNewSale,
  onViewProfile,
  onEdit,
  onSendSMS,
  onOpenMillingStatement,
  onOpenInvoice,
}: VortexCustomerDetailsSheetProps) {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();
  const { isModuleEnabled } = useModules();

  const [activeTab, setActiveTab] = useState<"all" | "invoices" | "payments" | "profile">("all");
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const avatarStyle = useMemo(() => {
    return getCustomerAvatarStyle(customer?.name || "");
  }, [customer?.name]);

  const initials = useMemo(() => {
    return getInitials(customer?.name || "");
  }, [customer?.name]);

  const invoices = useMemo(() => {
    return activity.filter((a) => a.kind === "sale");
  }, [activity]);

  const payments = useMemo(() => {
    return activity.filter((a) => a.kind === "payment");
  }, [activity]);

  const stats = useMemo(() => {
    const totalPurchases = invoices.reduce((acc, curr) => acc + (curr.amount || 0), 0);
    const totalPayments = payments.reduce((acc, curr) => acc + (curr.amount || 0), 0);
    const totalUnpaid = invoices
      .filter((inv) => (inv.remaining ?? 0) > 0)
      .reduce((acc, curr) => acc + (curr.remaining || 0), 0);

    return {
      totalPurchases,
      totalPayments,
      totalUnpaid,
      invoiceCount: invoices.length,
      paymentCount: payments.length,
    };
  }, [invoices, payments]);

  const creditLimit = Number(customer?.credit_limit) || 0;
  const isOverCredit = creditLimit > 0 && balance > creditLimit;
  const creditUsagePercent =
    creditLimit > 0 ? Math.min(100, Math.round((Math.max(0, balance) / creditLimit) * 100)) : 0;

  const handleCopyPhone = () => {
    if (!customer?.phone) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(customer.phone);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 2000);
    }
  };

  const filteredItems = useMemo(() => {
    let list: CustomerMovementActivity[] = [];
    if (activeTab === "all") list = activity;
    else if (activeTab === "invoices") list = invoices;
    else if (activeTab === "payments") list = payments;
    else list = [];

    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase().trim();
    return list.filter((item) => {
      return (
        item.label.toLowerCase().includes(q) ||
        (item.invoiceNumber && item.invoiceNumber.toLowerCase().includes(q)) ||
        item.date.includes(q)
      );
    });
  }, [activeTab, activity, invoices, payments, searchQuery]);

  if (!customer) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isAr ? "right" : "left"}
        className="w-full p-0 sm:max-w-2xl md:max-w-3xl flex flex-col bg-background/98 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden"
        dir={isAr ? "rtl" : "ltr"}
      >
        {/* Ambient Top Glow */}
        <div
          className="pointer-events-none absolute -top-24 -end-24 size-72 rounded-full blur-3xl opacity-25"
          style={{ backgroundColor: avatarStyle.glow }}
        />

        {/* ─── 1. Executive Top Header (Sticky) ─── */}
        <div className="relative shrink-0 border-b border-border/80 bg-surface/60 px-5 py-4 sm:px-6 backdrop-blur-md z-10">
          <div className="flex items-start justify-between gap-4">
            {/* Customer Avatar & Primary Info */}
            <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
              {/* Dynamic Luxury Avatar */}
              <div className="relative shrink-0">
                <div
                  className={cn(
                    "grid size-14 sm:size-16 place-items-center rounded-2xl bg-gradient-to-br shadow-lg ring-2 select-none",
                    avatarStyle.bg,
                    avatarStyle.ring,
                    avatarStyle.text
                  )}
                  style={{ boxShadow: `0 8px 24px -4px ${avatarStyle.glow}` }}
                >
                  <span className="font-black text-xl sm:text-2xl font-mono tracking-tight drop-shadow-sm">
                    {initials}
                  </span>
                </div>
                {/* Active Indicator Pulse */}
                <span
                  className={cn(
                    "absolute -bottom-1 -end-1 size-4 rounded-full border-2 border-background ring-1 ring-border shadow-xs flex items-center justify-center",
                    customer.is_active !== false
                      ? "bg-emerald-500"
                      : "bg-muted-foreground"
                  )}
                  title={customer.is_active !== false ? (isAr ? "نشط" : "Active") : (isAr ? "غير نشط" : "Inactive")}
                >
                  {customer.is_active !== false && (
                    <span className="size-1.5 rounded-full bg-white animate-ping opacity-75" />
                  )}
                </span>
              </div>

              {/* Name & Quick Badges */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight truncate">
                    {customer.name}
                  </SheetTitle>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
                      customer.is_active !== false
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "border-border bg-muted/60 text-muted-foreground"
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        customer.is_active !== false ? "bg-emerald-500" : "bg-muted-foreground"
                      )}
                    />
                    {customer.is_active !== false ? (isAr ? "نشط" : "Active") : (isAr ? "غير نشط" : "Inactive")}
                  </span>

                  {isOverCredit && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400 animate-pulse">
                      <AlertTriangle className="size-3" />
                      {isAr ? "تجاوز الائتمان" : "Over Credit"}
                    </span>
                  )}
                </div>

                {/* Sub-bar: Phone & Location & ID */}
                <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                  {customer.phone ? (
                    <button
                      type="button"
                      onClick={handleCopyPhone}
                      className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-mono transition hover:bg-surface-2 hover:text-foreground cursor-pointer"
                      title={isAr ? "انقر للنسخ" : "Click to copy"}
                    >
                      <Phone className="size-3.5 text-primary" />
                      <span><Ltr>{customer.phone}</Ltr></span>
                      {copiedPhone ? (
                        <Check className="size-3 text-emerald-500 animate-in zoom-in" />
                      ) : (
                        <Copy className="size-3 text-muted-foreground/60" />
                      )}
                    </button>
                  ) : (
                    <span className="text-[11px] text-muted-foreground/70 italic">
                      {isAr ? "بلا رقم هاتف" : "No phone"}
                    </span>
                  )}

                  {customer.address && (
                    <span className="inline-flex items-center gap-1 text-[11px] truncate max-w-[200px]">
                      <MapPin className="size-3 text-muted-foreground/70" />
                      <span className="truncate">{customer.address}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Close & Action Buttons */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onEdit && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground cursor-pointer"
                  onClick={onEdit}
                  title={isAr ? "تعديل بيانات العميل" : "Edit Customer"}
                >
                  <Pencil className="size-4" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="size-8 rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground cursor-pointer"
                onClick={() => onOpenChange(false)}
                title={isAr ? "إغلاق" : "Close"}
              >
                <X className="size-4" />
              </Button>
            </div>
          </div>
          <SheetDescription className="sr-only">
            {isAr ? `تفاصيل وملف العميل ${customer.name}` : `Details and profile of customer ${customer.name}`}
          </SheetDescription>
        </div>

        {/* ─── 2. Scrollable Body ─── */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-5">
          {/* Financial KPI Cards Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
            {/* 1. Current Balance Card */}
            <div
              className={cn(
                "relative overflow-hidden rounded-2xl border p-3.5 shadow-xs transition-all flex flex-col justify-between",
                balance > 0
                  ? "border-amber-500/30 bg-gradient-to-br from-amber-500/10 via-card to-card"
                  : balance < 0
                  ? "border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-card to-card"
                  : "border-border/80 bg-card/70"
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted-foreground">
                  <span>
                    {balance > 0
                      ? isAr
                        ? "المستحق على العميل"
                        : "Due from Customer"
                      : balance < 0
                      ? isAr
                        ? "رصيد دائن للعميل"
                        : "Customer Credit"
                      : isAr
                      ? "الرصيد الحالي"
                      : "Current Balance"}
                  </span>
                  {balance > 0 ? (
                    <TrendingUp className="size-3.5 text-amber-500" />
                  ) : balance < 0 ? (
                    <Wallet className="size-3.5 text-emerald-500" />
                  ) : (
                    <Check className="size-3.5 text-muted-foreground" />
                  )}
                </div>
                <div
                  className={cn(
                    "mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums tracking-tight",
                    balance > 0
                      ? "text-amber-500 dark:text-amber-400"
                      : balance < 0
                      ? "text-emerald-500 dark:text-emerald-400"
                      : "text-foreground"
                  )}
                >
                  <Ltr>{money(Math.abs(balance))}</Ltr>
                </div>
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground font-medium">
                {balance > 0
                  ? isAr
                    ? "مدين (مطالب بالسداد)"
                    : "Debit (pending)"
                  : balance < 0
                  ? isAr
                    ? "دائن (فائض على الحساب)"
                    : "Credit on account"
                  : isAr
                  ? "خالص (لا مديونية)"
                  : "Settled (Zero balance)"}
              </div>
            </div>

            {/* 2. Credit Limit Card */}
            <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-card/70 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted-foreground">
                  <span>{isAr ? "حد الائتمان" : "Credit Limit"}</span>
                  <ShieldAlert className="size-3.5 text-muted-foreground" />
                </div>
                <div className="mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums text-foreground">
                  <Ltr>{creditLimit > 0 ? money(creditLimit) : "—"}</Ltr>
                </div>
              </div>
              <div className="mt-2">
                {creditLimit > 0 ? (
                  <div className="space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                      <div
                        className={cn(
                          "h-full transition-all duration-300",
                          isOverCredit ? "bg-rose-500" : creditUsagePercent > 80 ? "bg-amber-500" : "bg-primary"
                        )}
                        style={{ width: `${creditUsagePercent}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-muted-foreground font-mono">
                      <span>{toSystemDigits(creditUsagePercent)}%</span>
                      <span>{isOverCredit ? (isAr ? "متجاوز" : "Over") : (isAr ? "مستغل" : "Used")}</span>
                    </div>
                  </div>
                ) : (
                  <span className="text-[10px] text-muted-foreground">
                    {isAr ? "ائتمان مفتوح / غير محدد" : "Open / No limit"}
                  </span>
                )}
              </div>
            </div>

            {/* 3. Total Purchases Card */}
            <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-card/70 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted-foreground">
                  <span>{isAr ? "إجمالي المشتريات" : "Total Purchases"}</span>
                  <Receipt className="size-3.5 text-blue-500" />
                </div>
                <div className="mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums text-foreground">
                  <Ltr>{money(stats.totalPurchases)}</Ltr>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>{isAr ? "عدد الفواتير" : "Invoices"}:</span>
                <span className="font-bold font-mono text-foreground">{toSystemDigits(stats.invoiceCount)}</span>
              </div>
            </div>

            {/* 4. Total Payments Card */}
            <div className="relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-card/70 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted-foreground">
                  <span>{isAr ? "إجمالي المدفوعات" : "Total Payments"}</span>
                  <CreditCard className="size-3.5 text-emerald-500" />
                </div>
                <div className="mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                  <Ltr>{money(stats.totalPayments)}</Ltr>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>{isAr ? "عدد السندات" : "Receipts"}:</span>
                <span className="font-bold font-mono text-foreground">{toSystemDigits(stats.paymentCount)}</span>
              </div>
            </div>
          </div>

          {/* Credit Note Notice (if customer has positive credit balance) */}
          {balance < 0 && (
            <div className="flex items-start gap-3 rounded-2xl border border-sky-500/25 bg-sky-500/5 p-3.5 text-xs text-sky-800 dark:text-sky-200">
              <Wallet className="mt-0.5 size-4 shrink-0 text-sky-500" />
              <div className="leading-relaxed">
                <p className="font-bold text-sky-900 dark:text-sky-100">
                  {isAr ? "تنبيه رصيد دائن مسبق للعميل:" : "Customer credit balance notice:"}
                </p>
                <p className="mt-0.5 text-sky-700 dark:text-sky-300 text-[11px]">
                  {isAr
                    ? "هذا رصيد دائن فائض للعميل، يُستخدم تلقائيًا لتسوية الفواتير المفتوحة عند تسجيل أي تحصيل جديد."
                    : "This is customer credit on account, automatically applied towards open invoices during new collections."}
                </p>
              </div>
            </div>
          )}

          {/* ─── أمانات المطحنة (عند تفعيل الوحدة) ─── */}
          {isModuleEnabled("milling_operations") && (custodyBalances.length > 0 || custodyMoney.length > 0) && (
            <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wheat className="h-4 w-4 text-amber-500" />
                  <p className="text-xs font-bold text-foreground">
                    {isAr ? "أمانات الطحن والحبوب" : "Milling & Grain Custody"}
                  </p>
                </div>
                {onOpenMillingStatement && (
                  <button
                    type="button"
                    onClick={onOpenMillingStatement}
                    className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-bold text-amber-600 hover:bg-amber-500/20 dark:text-amber-300 transition cursor-pointer"
                  >
                    {isAr ? "كشف الأمانات الكامل" : "Full Custody Statement"}
                  </button>
                )}
              </div>

              {custodyBalances.length > 0 && (
                <div className="space-y-1.5">
                  {custodyBalances.map((b) => (
                    <div
                      key={`${b.item_id}-${b.warehouse_id}`}
                      className="flex items-center justify-between rounded-xl border border-border/60 bg-surface/60 px-3 py-2 text-xs"
                    >
                      <span className="font-bold text-foreground">{b.name_ar}</span>
                      <span className="flex items-center gap-2 font-mono text-[11px]">
                        {b.bags_balance > 0 && (
                          <span className="text-foreground font-semibold">
                            {toSystemDigits(formatSystemNumber(b.bags_balance, { decimals: 0 }))}{" "}
                            {isAr ? "كيس" : "bags"}
                          </span>
                        )}
                        {b.kg_balance > 0 && (
                          <span className="text-muted-foreground">
                            {toSystemDigits(formatSystemNumber(b.kg_balance, { decimals: 2 }))}{" "}
                            {isAr ? "كجم" : "kg"}
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {custodyMoney.length > 0 && (
                <div className="mt-2.5 space-y-1.5">
                  <p className="text-[11px] font-semibold text-muted-foreground">
                    {isAr ? "أحدث فواتير أجور الطحن:" : "Latest Milling Service Invoices:"}
                  </p>
                  {custodyMoney.map((m) => (
                    <div
                      key={m.custody_entry_id}
                      className="flex items-center justify-between rounded-xl border border-border/60 bg-surface/60 px-3 py-2 text-xs"
                    >
                      <span className="font-bold text-foreground flex items-center gap-2">
                        <span>#{m.invoice_number}</span>
                        <span className="text-[10px] font-normal text-muted-foreground">{m.status}</span>
                      </span>
                      <span className="font-mono text-[11px] text-foreground">
                        <Ltr>{money(Number(m.total))}</Ltr>
                        {Number(m.outstanding) > 0 && (
                          <span className="ms-2 text-amber-600 dark:text-amber-300 font-bold">
                            ({isAr ? "متبقٍ:" : "Rem:"} <Ltr>{money(Number(m.outstanding))}</Ltr>)
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ─── 3. Activity Navigation Tabs & Search ─── */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              {/* Tab Pills */}
              <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-border/80 bg-surface/50 p-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setActiveTab("all")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    activeTab === "all"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {isAr ? "كل الحركات" : "All Activity"} ({toSystemDigits(activity.length)})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("invoices")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    activeTab === "invoices"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {isAr ? "فواتير المبيعات" : "Sales Invoices"} ({toSystemDigits(stats.invoiceCount)})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("payments")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    activeTab === "payments"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {isAr ? "الدفعات والتحصيل" : "Payments"} ({toSystemDigits(stats.paymentCount)})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("profile")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    activeTab === "profile"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {isAr ? "بيانات العميل" : "Profile Details"}
                </button>
              </div>

              {/* Quick Filter Search (if in activity tabs) */}
              {activeTab !== "profile" && activity.length > 5 && (
                <div className="relative w-full sm:w-48">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isAr ? "بحث في الحركات..." : "Search activity..."}
                    className="h-8 w-full rounded-lg border border-border/80 bg-surface/50 px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute end-2 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* ─── 4. Tab Content ─── */}
            {activeTab === "profile" ? (
              /* Customer Profile Tab */
              <div className="rounded-2xl border border-border/80 bg-card/60 p-4 sm:p-5 space-y-4">
                <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  {isAr ? "المعلومات المسجلة في النظام" : "Registered System Information"}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3">
                    <span className="text-[11px] text-muted-foreground block mb-1">{isAr ? "اسم العميل الكامل" : "Full Customer Name"}</span>
                    <span className="font-bold text-foreground">{customer.name}</span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3">
                    <span className="text-[11px] text-muted-foreground block mb-1">{isAr ? "رقم الهاتف" : "Phone Number"}</span>
                    <span className="font-mono font-bold text-foreground"><Ltr>{customer.phone || "—"}</Ltr></span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3">
                    <span className="text-[11px] text-muted-foreground block mb-1">{isAr ? "البريد الإلكتروني" : "Email Address"}</span>
                    <span className="font-mono font-medium text-foreground">{customer.email || "—"}</span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3">
                    <span className="text-[11px] text-muted-foreground block mb-1">{isAr ? "العنوان والموقع" : "Address & Location"}</span>
                    <span className="font-medium text-foreground">{customer.address || "—"}</span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3">
                    <span className="text-[11px] text-muted-foreground block mb-1">{isAr ? "حد الائتمان المسموح" : "Allowed Credit Limit"}</span>
                    <span className="font-mono font-bold text-foreground"><Ltr>{money(creditLimit)}</Ltr></span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3">
                    <span className="text-[11px] text-muted-foreground block mb-1">{isAr ? "تاريخ الإنشاء" : "Created At"}</span>
                    <span className="font-mono text-foreground">
                      {customer.created_at ? formatFormalDate(customer.created_at, { isRtl: isAr }) : "—"}
                    </span>
                  </div>
                </div>

                {customer.notes && (
                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3 text-xs">
                    <span className="text-[11px] text-muted-foreground block mb-1">{isAr ? "ملاحظات إضافية" : "Additional Notes"}</span>
                    <p className="text-foreground whitespace-pre-wrap leading-relaxed">{customer.notes}</p>
                  </div>
                )}
              </div>
            ) : (
              /* Single-Row Compact Invoices & Movements List */
              <div className="space-y-2">
                {loadingActivity ? (
                  <div className="py-12 text-center">
                    <div className="inline-block size-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                    <p className="mt-2 text-xs text-muted-foreground">
                      {isAr ? "جاري تحميل الحركات المالية..." : "Loading transactions..."}
                    </p>
                  </div>
                ) : filteredItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border/80 bg-surface/30 py-10 text-center">
                    <Receipt className="mx-auto size-8 text-muted-foreground/40 mb-2" />
                    <p className="text-xs font-bold text-muted-foreground">
                      {searchQuery
                        ? isAr
                          ? "لا توجد حركات تطابق البحث"
                          : "No transactions match your search"
                        : isAr
                        ? "لا توجد حركات مسجلة لهذا العميل حتى الآن"
                        : "No recorded transactions for this customer yet"}
                    </p>
                  </div>
                ) : (
                  filteredItems.map((item) => (
                    <CompactMovementRow
                      key={item.id}
                      item={item}
                      isAr={isAr}
                      onOpenInvoice={onOpenInvoice}
                    />
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* ─── 5. Sticky Luxury Footer Action Bar ─── */}
        <div className="shrink-0 border-t border-border/80 bg-surface/90 px-5 py-3.5 sm:px-6 backdrop-blur-md z-20 flex flex-wrap items-center justify-between gap-2.5 shadow-lg">
          {/* Left / Secondary Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Customer Communication / WhatsApp Menu */}
            <CustomerCommunicationMenu
              customer={{
                id: customer.id,
                name: customer.name,
                phone: customer.phone,
                balance: balance,
                hasLedgerActivity: Boolean(balance !== 0 || activity.length > 0),
              }}
              onSelectStatementPdf={onStatement}
              onSelectStatementExcel={onStatement}
              trigger={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 rounded-full border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 text-xs font-bold transition cursor-pointer"
                >
                  <WhatsAppIcon className="size-3.5" />
                  <span>{isAr ? "مراسلة" : "Message"}</span>
                </Button>
              }
            />

            {/* Direct SMS Button */}
            {customer.phone && onSendSMS && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onSendSMS}
                className="h-9 gap-1.5 rounded-full border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 text-xs font-bold transition cursor-pointer"
              >
                <MessageSquareText className="size-3.5" />
                <span>{isAr ? "SMS" : "SMS"}</span>
              </Button>
            )}

            {/* Statement PDF / Print Button */}
            {onStatement && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onStatement}
                className="h-9 gap-1.5 rounded-full text-xs font-bold text-muted-foreground hover:text-foreground transition cursor-pointer"
              >
                <FileText className="size-3.5 text-primary" />
                <span>{isAr ? "كشف الحساب" : "Statement"}</span>
              </Button>
            )}

            {/* Full Profile Link */}
            {onViewProfile && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onViewProfile}
                className="h-9 gap-1.5 rounded-full text-xs font-bold text-muted-foreground hover:text-foreground transition cursor-pointer"
              >
                <ExternalLink className="size-3.5" />
                <span>{isAr ? "الملف الكامل" : "Full Profile"}</span>
              </Button>
            )}
          </div>

          {/* Right / Primary Execution Actions */}
          <div className="flex items-center gap-2">
            {/* New Sale Button */}
            {onNewSale && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onNewSale}
                className="h-9 gap-1.5 rounded-full text-xs font-bold border-primary/30 text-primary hover:bg-primary/10 transition cursor-pointer"
              >
                <ShoppingCart className="size-3.5" />
                <span>{isAr ? "فاتورة جديدة" : "New Sale"}</span>
              </Button>
            )}

            {/* Primary Payment / Collection Button */}
            {onPayment && (
              <Button
                type="button"
                size="sm"
                onClick={onPayment}
                className="h-9 gap-1.5 rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold text-xs shadow-md shadow-emerald-500/20 hover:from-emerald-500 hover:to-teal-500 active:scale-95 transition cursor-pointer"
              >
                <Wallet className="size-3.5" />
                <span>{isAr ? "تحصيل دفعة" : "Record Payment"}</span>
              </Button>
            )}

            {/* Close Button */}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="h-9 rounded-full text-xs font-semibold text-muted-foreground hover:text-foreground transition cursor-pointer"
            >
              {isAr ? "إغلاق" : "Close"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Compact Single-Row Movement / Invoice Component
 * ───────────────────────────────────────────────────────────── */
interface CompactMovementRowProps {
  item: CustomerMovementActivity;
  isAr: boolean;
  onOpenInvoice?: (invoiceNumber: string) => void;
}

function CompactMovementRow({ item, isAr, onOpenInvoice }: CompactMovementRowProps) {
  const isSale = item.kind === "sale";
  const isOpeningCredit = item.movementKind === "opening" && (item.credit || 0) > (item.debit || 0);
  const isOpeningDebit = item.movementKind === "opening" && (item.debit || 0) > (item.credit || 0);
  const isRefund = item.movementKind === "refund";

  // Status text and tone
  const getStatusBadge = () => {
    if (!isSale) {
      if (isOpeningCredit) {
        return (
          <span className="inline-flex items-center rounded-full bg-rose-500/10 px-2 py-0.5 text-[9px] font-bold text-rose-600 dark:text-rose-400 border border-rose-500/20">
            {isAr ? "رصيد دائن" : "Opening Credit"}
          </span>
        );
      }
      if (isOpeningDebit) {
        return (
          <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-600 dark:text-amber-400 border border-amber-500/20">
            {isAr ? "رصيد مدين" : "Opening Debit"}
          </span>
        );
      }
      if (isRefund) {
        return (
          <span className="inline-flex items-center rounded-full bg-rose-500/10 px-2 py-0.5 text-[9px] font-bold text-rose-600 dark:text-rose-400 border border-rose-500/20">
            {isAr ? "مردودات" : "Refund"}
          </span>
        );
      }
      return (
        <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          {isAr ? "سند قبض" : "Receipt"}
        </span>
      );
    }

    if (item.paymentStatus === "paid") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
          <span className="size-1 rounded-full bg-emerald-500" />
          {isAr ? "مسددة" : "Paid"}
        </span>
      );
    }
    if (item.paymentStatus === "partial") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-600 dark:text-amber-400 border border-amber-500/25">
          <span className="size-1 rounded-full bg-amber-500" />
          {isAr ? "جزئي" : "Partial"}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[9px] font-bold text-rose-600 dark:text-rose-400 border border-rose-500/25">
        <span className="size-1 rounded-full bg-rose-500" />
        {isAr ? "غير مسددة" : "Unpaid"}
      </span>
    );
  };

  return (
    <div className="group relative flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-card/60 px-3.5 py-2.5 transition-all hover:border-primary/40 hover:bg-card/90 hover:shadow-xs">
      {/* Right / Identity Block */}
      <div className="flex min-w-0 items-center gap-3">
        <div
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-lg border text-xs shadow-2xs",
            isSale
              ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20"
              : isOpeningCredit || isRefund
              ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20"
              : isOpeningDebit
              ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20"
              : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
          )}
        >
          {isSale ? (
            <Receipt className="size-4" />
          ) : isOpeningCredit || isOpeningDebit ? (
            <Hash className="size-4" />
          ) : (
            <CreditCard className="size-4" />
          )}
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-foreground truncate">
              {item.invoiceNumber ? `#${item.invoiceNumber}` : item.label}
            </span>
            {getStatusBadge()}
          </div>
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground font-mono mt-0.5">
            <span>{formatFormalDate(item.date, { isRtl: isAr })}</span>
            {item.invoiceNumber && item.label && item.label !== item.invoiceNumber && (
              <>
                <span className="text-border">•</span>
                <span className="truncate max-w-[130px]">{item.label}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Left / Figures & Action Block (Single Row Layout) */}
      <div className="flex shrink-0 items-center gap-3 sm:gap-4">
        {isSale ? (
          <div className="flex items-center gap-2.5 sm:gap-3.5 text-xs font-mono">
            {/* Total */}
            <div className="text-end">
              <span className="text-[9px] text-muted-foreground block">{isAr ? "الإجمالي" : "Total"}</span>
              <span className="font-bold text-foreground tabular-nums"><Ltr>{money(item.amount)}</Ltr></span>
            </div>

            {/* Paid */}
            <div className="text-end hidden sm:block">
              <span className="text-[9px] text-emerald-600 dark:text-emerald-400 block">{isAr ? "مسدد" : "Paid"}</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                <Ltr>{money(item.paid ?? 0)}</Ltr>
              </span>
            </div>

            {/* Remaining */}
            <div className="text-end">
              <span className="text-[9px] text-amber-600 dark:text-amber-400 block">{isAr ? "متبقي" : "Remaining"}</span>
              <span
                className={cn(
                  "font-bold tabular-nums",
                  (item.remaining ?? 0) > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"
                )}
              >
                <Ltr>{money(item.remaining ?? 0)}</Ltr>
              </span>
            </div>
          </div>
        ) : (
          /* Payment Single Row */
          <div className="flex items-center gap-3 text-xs font-mono">
            <div className="text-end">
              <span className="text-[9px] text-emerald-600 dark:text-emerald-400 block">
                {isOpeningCredit
                  ? isAr ? "رصيد دائن" : "Credit"
                  : isOpeningDebit
                  ? isAr ? "رصيد مدين" : "Debit"
                  : isAr ? "المبلغ المحصل" : "Amount Paid"}
              </span>
              <span
                className={cn(
                  "font-bold tabular-nums text-xs sm:text-sm",
                  isOpeningCredit || isRefund
                    ? "text-rose-600 dark:text-rose-400"
                    : isOpeningDebit
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400"
                )}
              >
                <Ltr>{`${isOpeningCredit || isRefund ? "−" : isOpeningDebit ? "+" : "+"}${money(item.amount)}`}</Ltr>
              </span>
            </div>

            {item.appliedInvoices && item.appliedInvoices.length > 0 && (
              <span className="hidden md:inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                {isAr ? `تسديد ${item.appliedInvoices.length} فواتير` : `${item.appliedInvoices.length} inv settled`}
              </span>
            )}
          </div>
        )}

        {/* Action Button: View / Open invoice */}
        {item.invoiceNumber && onOpenInvoice && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 rounded-lg text-muted-foreground opacity-80 group-hover:opacity-100 hover:bg-primary/10 hover:text-primary transition cursor-pointer"
            onClick={() => onOpenInvoice(item.invoiceNumber!)}
            title={isAr ? "عرض الفاتورة" : "View Invoice"}
          >
            <Eye className="size-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}
