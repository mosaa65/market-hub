"use client";

import * as React from "react";
import { useState, useMemo } from "react";
import {
  Building2,
  Phone,
  Mail,
  MapPin,
  Calendar,
  Wallet,
  Receipt,
  FileText,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  Clock,
  ExternalLink,
  Eye,
  Copy,
  Check,
  CheckCircle2,
  Banknote,
  RotateCcw,
  ScaleIcon,
  Pencil,
  X,
  MessageSquare,
  Lock,
  Search,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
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
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { openWhatsApp, normalizeWhatsAppPhone } from "@/lib/whatsapp";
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
  onOpenInvoice?: (invoiceIdOrNumber: string) => void;
}

const SUPPLIER_AVATAR_PALETTES = [
  {
    bg: "from-amber-600 via-orange-600 to-rose-700",
    ring: "ring-amber-500/30",
    text: "text-white",
    glow: "rgba(245, 158, 11, 0.25)",
  },
  {
    bg: "from-emerald-600 via-teal-600 to-cyan-700",
    ring: "ring-emerald-500/30",
    text: "text-white",
    glow: "rgba(16, 185, 129, 0.25)",
  },
  {
    bg: "from-blue-600 via-indigo-600 to-violet-700",
    ring: "ring-blue-500/30",
    text: "text-white",
    glow: "rgba(59, 130, 246, 0.25)",
  },
  {
    bg: "from-purple-600 via-fuchsia-600 to-pink-700",
    ring: "ring-purple-500/30",
    text: "text-white",
    glow: "rgba(168, 85, 247, 0.25)",
  },
  {
    bg: "from-teal-600 via-emerald-600 to-green-700",
    ring: "ring-teal-500/30",
    text: "text-white",
    glow: "rgba(20, 184, 166, 0.25)",
  },
  {
    bg: "from-cyan-600 via-sky-600 to-blue-700",
    ring: "ring-cyan-500/30",
    text: "text-white",
    glow: "rgba(6, 182, 212, 0.25)",
  },
  {
    bg: "from-rose-600 via-pink-600 to-red-700",
    ring: "ring-rose-500/30",
    text: "text-white",
    glow: "rgba(244, 63, 94, 0.25)",
  },
  {
    bg: "from-indigo-600 via-violet-600 to-purple-800",
    ring: "ring-indigo-500/30",
    text: "text-white",
    glow: "rgba(99, 102, 241, 0.25)",
  },
];

function getSupplierAvatarStyle(name: string) {
  let hash = 0;
  for (let i = 0; i < (name || "").length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return SUPPLIER_AVATAR_PALETTES[Math.abs(hash) % SUPPLIER_AVATAR_PALETTES.length];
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
  onOpenInvoice,
}: VortexSupplierDetailsSheetProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();

  const [activeTab, setActiveTab] = useState<"all" | "invoices" | "payments" | "returns" | "profile">("all");
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const avatarStyle = useMemo(() => {
    return getSupplierAvatarStyle(supplier?.name || "");
  }, [supplier?.name]);

  const initials = useMemo(() => {
    return getInitials(supplier?.name || "");
  }, [supplier?.name]);

  const invoices = useMemo(() => {
    return activity.filter((a) => a.kind === "invoice");
  }, [activity]);

  const payments = useMemo(() => {
    return activity.filter((a) => a.kind === "payment");
  }, [activity]);

  const returns = useMemo(() => {
    return activity.filter((a) => a.kind === "return");
  }, [activity]);

  const computedStats = useMemo(() => {
    if (totals) {
      return {
        totalPurchases: totals.purchases,
        totalPaid: totals.payments,
        totalRemaining: totals.remaining,
        totalReturns: totals.returns,
        invoiceCount: invoices.length,
        paymentCount: payments.length,
      };
    }

    const totalPurchases = invoices.reduce((acc, curr) => acc + (curr.amount || 0), 0);
    const totalPaid = payments.reduce((acc, curr) => acc + (curr.amount || 0), 0);
    const totalRemaining = invoices.reduce(
      (acc, curr) => acc + (curr.invoice?.remaining ?? 0),
      0,
    );
    const totalReturns = returns.reduce((acc, curr) => acc + (curr.amount || 0), 0);

    return {
      totalPurchases,
      totalPaid,
      totalRemaining,
      totalReturns,
      invoiceCount: invoices.length,
      paymentCount: payments.length,
    };
  }, [totals, invoices, payments, returns]);

  const handleCopyPhone = () => {
    if (!supplier?.phone) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(supplier.phone);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 2000);
    }
  };

  const handleSendWhatsApp = (customMessage?: string) => {
    if (!supplier?.phone) return;
    const msg =
      customMessage ||
      supplierMessage({
        name: supplier.name,
        balance: money(Math.abs(balance)),
        lang,
      });
    openWhatsApp(supplier.phone, msg);
  };

  const filteredItems = useMemo(() => {
    let list: SupplierMovement[] = [];
    if (activeTab === "all") list = activity;
    else if (activeTab === "invoices") list = invoices;
    else if (activeTab === "payments") list = payments;
    else if (activeTab === "returns") list = returns;
    else list = [];

    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase().trim();
    return list.filter((item) => {
      const ref = item.reference?.toLowerCase() || "";
      const num = item.invoice?.number?.toLowerCase() || "";
      const vNum = item.payment?.voucherNumber?.toLowerCase() || "";
      const desc = item.description?.toLowerCase() || "";
      const method = item.paymentMethod?.toLowerCase() || "";
      return (
        ref.includes(q) ||
        num.includes(q) ||
        vNum.includes(q) ||
        desc.includes(q) ||
        method.includes(q) ||
        item.occurredAt.includes(q)
      );
    });
  }, [activeTab, activity, invoices, payments, returns, searchQuery]);

  if (!supplier) return null;

  const hasPhone = Boolean(supplier.phone && supplier.phone.trim().length > 0);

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
            {/* Supplier Avatar & Primary Info */}
            <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
              {/* Dynamic Luxury Avatar */}
              <div className="relative shrink-0">
                <div
                  className={cn(
                    "grid size-14 sm:size-16 place-items-center rounded-2xl bg-gradient-to-br shadow-lg ring-2 select-none",
                    avatarStyle.bg,
                    avatarStyle.ring,
                    avatarStyle.text,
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
                    supplier.is_active !== false
                      ? "bg-emerald-500"
                      : "bg-muted-foreground",
                  )}
                  title={
                    supplier.is_active !== false
                      ? isAr
                        ? "نشط"
                        : "Active"
                      : isAr
                        ? "غير نشط"
                        : "Inactive"
                  }
                >
                  {supplier.is_active !== false && (
                    <span className="size-1.5 rounded-full bg-white animate-ping opacity-75" />
                  )}
                </span>
              </div>

              {/* Name & Quick Badges */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight truncate">
                    {supplier.name}
                  </SheetTitle>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
                      supplier.is_active !== false
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "border-border bg-muted/60 text-muted-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        supplier.is_active !== false ? "bg-emerald-500" : "bg-muted-foreground",
                      )}
                    />
                    {supplier.is_active !== false ? (isAr ? "نشط" : "Active") : (isAr ? "غير نشط" : "Inactive")}
                  </span>

                  {supplier.is_system && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                      <Lock className="size-3" />
                      {isAr ? "مورد نظامي رسمي" : "System Supplier"}
                    </span>
                  )}

                  {/* Balance Tone Pill */}
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
                      balance > 0
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        : balance < 0
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                          : "border-border bg-muted/60 text-muted-foreground",
                    )}
                  >
                    {balance > 0
                      ? isAr
                        ? "مستحق له (علينا)"
                        : "Payable"
                      : balance < 0
                        ? isAr
                          ? "دفعة مقدمة (لصالحنا)"
                          : "Advance"
                        : isAr
                          ? "متزن"
                          : "Settled"}
                  </span>
                </div>

                {/* Sub-bar: Phone & Location */}
                <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                  {supplier.phone ? (
                    <button
                      type="button"
                      onClick={handleCopyPhone}
                      className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-mono transition hover:bg-surface-2 hover:text-foreground cursor-pointer"
                      title={isAr ? "انقر للنسخ" : "Click to copy"}
                    >
                      <Phone className="size-3.5 text-primary" />
                      <span>
                        <Ltr>{supplier.phone}</Ltr>
                      </span>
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

                  {supplier.address && (
                    <span className="inline-flex items-center gap-1 text-[11px] truncate max-w-[200px]">
                      <MapPin className="size-3 text-muted-foreground/70" />
                      <span className="truncate">{supplier.address}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Action & Close Buttons */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onViewProfile && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground cursor-pointer"
                  onClick={onViewProfile}
                  title={isAr ? "عرض الملف الكامل للمورد" : "View Full Profile"}
                >
                  <ExternalLink className="size-4" />
                </Button>
              )}
              {onEdit && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground cursor-pointer"
                  onClick={onEdit}
                  title={isAr ? "تعديل بيانات المورد" : "Edit Supplier"}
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
            {isAr
              ? `تفاصيل وملف المورد ${supplier.name}`
              : `Details and profile of supplier ${supplier.name}`}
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
                    : "border-border/80 bg-card/70",
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted-foreground">
                  <span>
                    {balance > 0
                      ? isAr
                        ? "المستحق للمورد (علينا)"
                        : "Due to Supplier"
                      : balance < 0
                        ? isAr
                          ? "دفعة مقدمة (فائض لصالحنا)"
                          : "Advance to Supplier"
                        : isAr
                          ? "الرصيد الحالي"
                          : "Current Balance"}
                  </span>
                  {balance > 0 ? (
                    <TrendingUp className="size-3.5 text-amber-500" />
                  ) : balance < 0 ? (
                    <Wallet className="size-3.5 text-emerald-500" />
                  ) : (
                    <CheckCircle2 className="size-3.5 text-muted-foreground" />
                  )}
                </div>
                <div
                  className={cn(
                    "mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums tracking-tight",
                    balance > 0
                      ? "text-amber-500 dark:text-amber-400"
                      : balance < 0
                        ? "text-emerald-500 dark:text-emerald-400"
                        : "text-foreground",
                  )}
                >
                  <Ltr>{money(Math.abs(balance))}</Ltr>
                </div>
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground font-medium">
                {balance > 0
                  ? isAr
                    ? "مطلوب سداده للمورد"
                    : "Payable dues"
                  : balance < 0
                    ? isAr
                      ? "رصيد دائن لصالحنا"
                      : "Credit on account"
                    : isAr
                      ? "خالص (الحساب متزن)"
                      : "Settled (Zero balance)"}
              </div>
            </div>

            {/* 2. Total Purchases Card */}
            <div className="relative overflow-hidden rounded-2xl border border-primary/20 bg-primary/5 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted-foreground">
                  <span>{isAr ? "إجمالي التوريدات" : "Total Purchases"}</span>
                  <ShoppingCart className="size-3.5 text-primary" />
                </div>
                <div className="mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums tracking-tight text-primary">
                  <Ltr>{money(computedStats.totalPurchases)}</Ltr>
                </div>
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground font-medium flex items-center justify-between">
                <span>
                  {toSystemDigits(computedStats.invoiceCount.toString())}{" "}
                  {isAr ? "فاتورة شراء" : "invoices"}
                </span>
                <span className="font-mono text-[9px] text-primary/80">
                  {computedStats.totalPurchases > 0 ? (isAr ? "مسجل" : "recorded") : "—"}
                </span>
              </div>
            </div>

            {/* 3. Total Paid Card */}
            <div className="relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted-foreground">
                  <span>{isAr ? "المسدد للمورد" : "Total Paid"}</span>
                  <Banknote className="size-3.5 text-emerald-500" />
                </div>
                <div className="mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums tracking-tight text-emerald-600 dark:text-emerald-400">
                  <Ltr>{money(computedStats.totalPaid)}</Ltr>
                </div>
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground font-medium">
                {isAr ? "سندات صرف ودفعات مسددة" : "Vouchers & payments"}
              </div>
            </div>

            {/* 4. Remaining Dues Card */}
            <div className="relative overflow-hidden rounded-2xl border border-amber-500/20 bg-amber-500/5 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-muted-foreground">
                  <span>{isAr ? "المتبقي المطلوب سداده" : "Remaining Dues"}</span>
                  <Clock className="size-3.5 text-amber-500" />
                </div>
                <div className="mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums tracking-tight text-amber-600 dark:text-amber-400">
                  <Ltr>{money(computedStats.totalRemaining)}</Ltr>
                </div>
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground font-medium">
                {isAr ? "فواتير بانتظار السداد" : "Open invoice balances"}
              </div>
            </div>
          </div>

          {/* ─── Special Notice: Advance Credit Alert ─── */}
          {balance < 0 && (
            <div className="flex items-start gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs text-sky-800 dark:text-sky-200">
              <Sparkles className="mt-0.5 size-4 shrink-0 text-sky-500 animate-pulse" />
              <div className="min-w-0">
                <p className="font-bold text-foreground">
                  {isAr ? "رصيد دائن / دفعة مقدمة مسجلة للمورد" : "Advance Credit Available"}
                </p>
                <p className="mt-0.5 leading-relaxed text-muted-foreground">
                  {isAr
                    ? `المورد لديه فائض رصيد لصالحنا بقيمة ${money(Math.abs(balance))}. أي فواتير شراء آجلة جديدة ستُخصم من هذه الدفعة تلقائياً دون الحاجة لسداد فوري.`
                    : `Supplier has an advance credit of ${money(Math.abs(balance))}. Any new credit purchases will be settled against this balance automatically.`}
                </p>
              </div>
            </div>
          )}

          {/* ─── 3. Navigation Tabs & Search ─── */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              {/* Filter Tabs */}
              <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/80 bg-surface/80 p-1">
                {[
                  { key: "all" as const, label: isAr ? "الكل" : "All", count: activity.length },
                  { key: "invoices" as const, label: isAr ? "فواتير الشراء" : "Purchases", count: invoices.length },
                  { key: "payments" as const, label: isAr ? "سندات الصرف" : "Payments", count: payments.length },
                  ...(returns.length > 0
                    ? [{ key: "returns" as const, label: isAr ? "المرتجعات" : "Returns", count: returns.length }]
                    : []),
                  { key: "profile" as const, label: isAr ? "بيانات الاتصال" : "Profile & Info" },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer",
                      activeTab === tab.key
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined && (
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.2 text-[10px] font-mono tabular-nums",
                          activeTab === tab.key
                            ? "bg-primary-foreground/20 text-primary-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {toSystemDigits(tab.count.toString())}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Quick Search */}
              {activeTab !== "profile" && (
                <div className="relative min-w-[180px] sm:w-56">
                  <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isAr ? "بحث في الحركات..." : "Search entries..."}
                    className="h-8 w-full rounded-lg border border-border/80 bg-surface/80 ps-8 pe-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-hidden"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* ─── 4. Tab Content: Profile or Movement List ─── */}
            {activeTab === "profile" ? (
              <div className="space-y-3">
                <div className="rounded-2xl border border-border/80 bg-card p-4 space-y-3.5">
                  <h4 className="text-xs font-bold text-foreground flex items-center gap-2">
                    <Building2 className="size-4 text-primary" />
                    <span>{isAr ? "بيانات المورد والمراسلة" : "Supplier & Contact Information"}</span>
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {/* Phone */}
                    <div className="flex items-center justify-between rounded-xl border border-border/60 bg-surface/50 p-3">
                      <div className="flex items-center gap-2.5">
                        <Phone className="size-4 text-primary" />
                        <div>
                          <p className="text-[10px] text-muted-foreground">{isAr ? "رقم الهاتف" : "Phone"}</p>
                          <p className="font-mono font-bold text-foreground">
                            {supplier.phone ? <Ltr>{supplier.phone}</Ltr> : "—"}
                          </p>
                        </div>
                      </div>
                      {supplier.phone && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={handleCopyPhone}
                            className="grid size-7 place-items-center rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                            title={isAr ? "نسخ الرقم" : "Copy"}
                          >
                            {copiedPhone ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                          </button>
                          <a
                            href={`tel:${supplier.phone}`}
                            className="grid size-7 place-items-center rounded-lg border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer"
                            title={isAr ? "اتصال" : "Call"}
                          >
                            <Phone className="size-3.5" />
                          </a>
                        </div>
                      )}
                    </div>

                    {/* Email */}
                    <div className="flex items-center justify-between rounded-xl border border-border/60 bg-surface/50 p-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Mail className="size-4 text-primary shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[10px] text-muted-foreground">{isAr ? "البريد الإلكتروني" : "Email"}</p>
                          <p className="font-mono font-bold text-foreground truncate">
                            {supplier.email || "—"}
                          </p>
                        </div>
                      </div>
                      {supplier.email && (
                        <a
                          href={`mailto:${supplier.email}`}
                          className="grid size-7 shrink-0 place-items-center rounded-lg border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer"
                          title={isAr ? "إرسال بريد" : "Send email"}
                        >
                          <Mail className="size-3.5" />
                        </a>
                      )}
                    </div>

                    {/* Address */}
                    <div className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-surface/50 p-3 sm:col-span-2">
                      <MapPin className="size-4 text-primary shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] text-muted-foreground">{isAr ? "العنوان والمقر" : "Address"}</p>
                        <p className="font-bold text-foreground">
                          {supplier.address || (isAr ? "غير محدد" : "Not specified")}
                        </p>
                      </div>
                    </div>

                    {/* Registration Date */}
                    {supplier.created_at && (
                      <div className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-surface/50 p-3">
                        <Calendar className="size-4 text-primary shrink-0" />
                        <div>
                          <p className="text-[10px] text-muted-foreground">{isAr ? "تاريخ التسجيل" : "Registered Date"}</p>
                          <p className="font-mono font-bold text-foreground">
                            {formatFormalDate(supplier.created_at, { isRtl: isAr })}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Status Note */}
                    <div className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-surface/50 p-3">
                      <Sparkles className="size-4 text-primary shrink-0" />
                      <div>
                        <p className="text-[10px] text-muted-foreground">{isAr ? "نوع الكيان" : "Entity Type"}</p>
                        <p className="font-bold text-foreground">
                          {supplier.is_system
                            ? isAr
                              ? "مورد نظامي رسمي (نقدي)"
                              : "Official System Supplier"
                            : isAr
                              ? "مورد تجاري عام"
                              : "Commercial Supplier"}
                        </p>
                      </div>
                    </div>
                  </div>

                  {supplier.notes && (
                    <div className="rounded-xl border border-border/60 bg-surface/30 p-3 text-xs">
                      <p className="text-[10px] font-semibold text-muted-foreground">{isAr ? "ملاحظات إضافية" : "Notes"}</p>
                      <p className="mt-1 text-foreground whitespace-pre-wrap">{supplier.notes}</p>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Movement Ledger List */
              <div className="space-y-2">
                {loadingActivity ? (
                  <div className="flex items-center justify-center gap-2 rounded-2xl border border-border/70 p-10 text-xs text-muted-foreground">
                    <Clock className="size-4 animate-spin text-primary" />
                    <span>{isAr ? "جارٍ تحميل حركات المورد..." : "Loading movements..."}</span>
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
                          ? "لا توجد حركات مسجلة لهذا المورد حتى الآن"
                          : "No recorded transactions for this supplier yet"}
                    </p>
                  </div>
                ) : (
                  filteredItems.map((item) => (
                    <CompactSupplierMovementRow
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
            {/* WhatsApp Communication Button / Menu */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!hasPhone}
                  className={cn(
                    "h-9 gap-1.5 rounded-full border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 text-xs font-bold transition cursor-pointer",
                    !hasPhone && "opacity-50 cursor-not-allowed",
                  )}
                  title={
                    !hasPhone
                      ? isAr
                        ? "لا يوجد رقم هاتف مسجل للمورد"
                        : "No phone registered"
                      : isAr
                        ? "خيارات المراسلة عبر واتساب"
                        : "WhatsApp options"
                  }
                >
                  <WhatsAppIcon className="size-3.5" />
                  <span>{isAr ? "مراسلة" : "Message"}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64 p-1.5 space-y-1">
                <DropdownMenuLabel className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">
                  <div className="flex items-center justify-between">
                    <span>{supplier.name}</span>
                    {balance > 0 && (
                      <span className="font-mono text-[11px] font-bold text-amber-500">
                        {money(balance)}
                      </span>
                    )}
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />

                {/* Option 1: Statement / Balance Reminder */}
                <DropdownMenuItem
                  onClick={() => handleSendWhatsApp()}
                  className="flex items-start gap-2.5 p-2 rounded-lg cursor-pointer hover:bg-muted/70 transition"
                >
                  <WhatsAppIcon className="size-4 text-emerald-500 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">
                      {isAr ? "إشعار برصيد الحساب" : "Balance Notice"}
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      {isAr
                        ? "إرسال رسالة برصيد الحساب والمستحقات المسجلة"
                        : "Send statement balance summary"}
                    </p>
                  </div>
                </DropdownMenuItem>

                {/* Option 2: Statement Request */}
                <DropdownMenuItem
                  onClick={() =>
                    handleSendWhatsApp(
                      isAr
                        ? `السلام عليكم، نحتاج منكم كشف حساب تفصيلي لمطابقة الفواتير والسندات الخاصة بكم لدينا. شكراً لكم.`
                        : `Hello, please provide an updated statement of account to reconcile our records. Thank you.`,
                    )
                  }
                  className="flex items-start gap-2.5 p-2 rounded-lg cursor-pointer hover:bg-muted/70 transition"
                >
                  <FileText className="size-4 text-sky-500 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">
                      {isAr ? "طلب مطابقة كشف حساب" : "Request Statement"}
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      {isAr ? "طلب كشف تفصيلي لمطابقة الحساب" : "Request vendor account statement"}
                    </p>
                  </div>
                </DropdownMenuItem>

                {/* Option 3: Direct Chat */}
                <DropdownMenuItem
                  onClick={() => handleSendWhatsApp(" ")}
                  className="flex items-start gap-2.5 p-2 rounded-lg cursor-pointer hover:bg-muted/70 transition"
                >
                  <MessageSquare className="size-4 text-primary shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">
                      {isAr ? "محادثة مباشرة" : "Direct Chat"}
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      {isAr ? "فتح محادثة واتساب بدون نص مسبق" : "Open WhatsApp chat without text"}
                    </p>
                  </div>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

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

            {/* Supplier Ledger Button */}
            {onLedger && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onLedger}
                className="h-9 gap-1.5 rounded-full text-xs font-bold text-muted-foreground hover:text-foreground transition cursor-pointer"
              >
                <Receipt className="size-3.5" />
                <span>{isAr ? "دفتر المورد" : "Ledger"}</span>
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
            {/* New Purchase Invoice Button */}
            {onNewPurchase && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onNewPurchase}
                className="h-9 gap-1.5 rounded-full text-xs font-bold border-primary/30 text-primary hover:bg-primary/10 transition cursor-pointer"
              >
                <ShoppingCart className="size-3.5" />
                <span>{isAr ? "فاتورة شراء" : "New Purchase"}</span>
              </Button>
            )}

            {/* Primary Payment Voucher / Disbursement Button */}
            {onPayment && (
              <Button
                type="button"
                size="sm"
                onClick={onPayment}
                className="h-9 gap-1.5 rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold text-xs shadow-md shadow-emerald-500/20 hover:from-emerald-500 hover:to-teal-500 active:scale-95 transition cursor-pointer"
              >
                <Banknote className="size-3.5" />
                <span>{isAr ? "سند صرف دفعة" : "Disburse Payment"}</span>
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
 * Compact Single-Row Supplier Movement Component
 * ───────────────────────────────────────────────────────────── */
interface CompactSupplierMovementRowProps {
  item: SupplierMovement;
  isAr: boolean;
  onOpenInvoice?: (invoiceIdOrNumber: string) => void;
}

function CompactSupplierMovementRow({
  item,
  isAr,
  onOpenInvoice,
}: CompactSupplierMovementRowProps) {
  const isInvoice = item.kind === "invoice";
  const isPayment = item.kind === "payment";
  const isReturn = item.kind === "return";

  const getStatusBadge = () => {
    if (isInvoice) {
      if (item.paymentStatus === "paid") {
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
            <span className="size-1 rounded-full bg-emerald-500" />
            {isAr ? "مسددة بالكامل" : "Paid"}
          </span>
        );
      }
      if (item.paymentStatus === "partial") {
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-600 dark:text-amber-400 border border-amber-500/25">
            <span className="size-1 rounded-full bg-amber-500" />
            {isAr ? "مسددة جزئياً" : "Partial"}
          </span>
        );
      }
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[9px] font-bold text-rose-600 dark:text-rose-400 border border-rose-500/25">
          <span className="size-1 rounded-full bg-rose-500" />
          {isAr ? "غير مسددة" : "Unpaid"}
        </span>
      );
    }

    if (isPayment) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          <Banknote className="size-3" />
          {isAr ? "سند صرف" : "Payment Voucher"}
        </span>
      );
    }

    if (isReturn) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[9px] font-bold text-sky-600 dark:text-sky-400 border border-sky-500/20">
          <RotateCcw className="size-3" />
          {isAr ? "مرتجع مشتريات" : "Return"}
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/10 px-2 py-0.5 text-[9px] font-bold text-purple-600 dark:text-purple-400 border border-purple-500/20">
        <ScaleIcon className="size-3" />
        {isAr ? "تسوية / افتتاحي" : "Adjustment"}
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
            isInvoice
              ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20"
              : isPayment
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                : isReturn
                  ? "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20"
                  : "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20",
          )}
        >
          {isInvoice ? (
            <Receipt className="size-4" />
          ) : isPayment ? (
            <Banknote className="size-4" />
          ) : isReturn ? (
            <RotateCcw className="size-4" />
          ) : (
            <ScaleIcon className="size-4" />
          )}
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-foreground truncate">
              {item.reference ? `#${item.reference}` : isInvoice ? (isAr ? "فاتورة شراء" : "Purchase") : item.id}
            </span>
            {getStatusBadge()}
          </div>
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground font-mono mt-0.5">
            <span>{formatFormalDate(item.occurredAt, { isRtl: isAr })}</span>
            {item.paymentMethod && (
              <>
                <span className="text-border">•</span>
                <span className="truncate max-w-[120px] font-sans">{item.paymentMethod}</span>
              </>
            )}
            {item.description && (
              <>
                <span className="text-border">•</span>
                <span className="truncate max-w-[140px] italic font-sans">{item.description}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Left / Figures & Action Block (Single Row Layout) */}
      <div className="flex shrink-0 items-center gap-3 sm:gap-4">
        {isInvoice ? (
          <div className="flex items-center gap-2.5 sm:gap-3.5 text-xs font-mono">
            {/* Total */}
            <div className="text-end">
              <span className="text-[9px] text-muted-foreground block">{isAr ? "الإجمالي" : "Total"}</span>
              <span className="font-bold text-foreground tabular-nums">
                <Ltr>{money(item.amount)}</Ltr>
              </span>
            </div>

            {/* Paid */}
            <div className="text-end hidden sm:block">
              <span className="text-[9px] text-emerald-600 dark:text-emerald-400 block">
                {isAr ? "المسدد" : "Paid"}
              </span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                <Ltr>{money(item.invoice?.paid ?? 0)}</Ltr>
              </span>
            </div>

            {/* Remaining */}
            <div className="text-end">
              <span className="text-[9px] text-amber-600 dark:text-amber-400 block">
                {isAr ? "متبقي" : "Remaining"}
              </span>
              <span
                className={cn(
                  "font-bold tabular-nums",
                  (item.invoice?.remaining ?? 0) > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground",
                )}
              >
                <Ltr>{money(item.invoice?.remaining ?? 0)}</Ltr>
              </span>
            </div>
          </div>
        ) : (
          /* Payment / Return Single Row */
          <div className="flex items-center gap-3 text-xs font-mono">
            <div className="text-end">
              <span className="text-[9px] text-emerald-600 dark:text-emerald-400 block">
                {isPayment
                  ? isAr
                    ? "المبلغ المنصرف"
                    : "Disbursed"
                  : isReturn
                    ? isAr
                      ? "قيمة المرتجع"
                      : "Return Value"
                    : isAr
                      ? "تسوية"
                      : "Adjustment"}
              </span>
              <span
                className={cn(
                  "font-bold tabular-nums text-xs sm:text-sm",
                  isPayment
                    ? "text-emerald-600 dark:text-emerald-400"
                    : isReturn
                      ? "text-sky-600 dark:text-sky-400"
                      : "text-purple-600 dark:text-purple-400",
                )}
              >
                <Ltr>{`−${money(item.amount)}`}</Ltr>
              </span>
            </div>
          </div>
        )}

        {/* Action Button: View invoice if reference or invoice is present */}
        {isInvoice && item.reference && onOpenInvoice && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 rounded-lg text-muted-foreground opacity-80 group-hover:opacity-100 hover:bg-primary/10 hover:text-primary transition cursor-pointer"
            onClick={() => onOpenInvoice(item.invoice?.number || item.reference!)}
            title={isAr ? "عرض الفاتورة" : "View Invoice"}
          >
            <Eye className="size-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}
