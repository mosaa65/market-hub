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
  ArrowUpRight,
  ArrowDownLeft,
  ArrowUpDown,
  Printer,
  Pencil,
  X,
  Hash,
  Building2,
  Banknote,
  Search,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  CornerDownLeft,
  Scale,
  RotateCcw,
} from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { CustomerCommunicationMenu } from "@/components/communication/customer-communication-menu";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import {
  formatFormalDate,
  formatFormalDateTime,
  toSystemDigits,
  formatSystemNumber,
} from "@/lib/format-preferences";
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

/** تصنيف التاريخ لتجميع الحركات زمنياً بدقة وتسلسل مريح */
function getDateGroupKey(dateStr: string): string {
  if (!dateStr) return "other";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "other";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getDateGroupLabel(groupKey: string, isAr: boolean): string {
  if (groupKey === "other") return isAr ? "حركات أخرى" : "Other Activity";
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;

  if (groupKey === todayKey) {
    return isAr ? "اليوم" : "Today";
  }
  if (groupKey === yesterdayKey) {
    return isAr ? "أمس" : "Yesterday";
  }

  // صيغة التاريخ المنسق
  return formatFormalDate(groupKey, { isRtl: isAr });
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

  const [activeTab, setActiveTab] = useState<
    "all" | "invoices" | "payments" | "custody" | "profile"
  >("all");
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc"); // الأحدث أولاً افتراضياً

  const avatarStyle = useMemo(() => {
    return getCustomerAvatarStyle(customer?.name || "");
  }, [customer?.name]);

  const initials = useMemo(() => {
    return getInitials(customer?.name || "");
  }, [customer?.name]);

  const invoices = useMemo(() => {
    return activity.filter((a) => a.kind === "sale" || a.movementKind === "invoice");
  }, [activity]);

  const payments = useMemo(() => {
    return activity.filter(
      (a) => a.kind === "payment" || a.movementKind === "receipt" || a.movementKind === "refund",
    );
  }, [activity]);

  const stats = useMemo(() => {
    const totalPurchases = invoices.reduce((acc, curr) => acc + (curr.amount || 0), 0);

    // تتبع المبالغ المسددة عن طريق سندات القبض المستقلة لتفادي الازدواجية
    const allocatedFromReceipts = new Map<string, number>();
    for (const p of payments) {
      if (p.movementKind === "refund" || p.movementKind === "opening") continue;
      if (p.appliedInvoices && p.appliedInvoices.length > 0) {
        for (const app of p.appliedInvoices) {
          allocatedFromReceipts.set(
            app.invoiceNumber,
            (allocatedFromReceipts.get(app.invoiceNumber) ?? 0) + app.amount,
          );
        }
      } else if (p.invoiceNumber) {
        allocatedFromReceipts.set(
          p.invoiceNumber,
          (allocatedFromReceipts.get(p.invoiceNumber) ?? 0) + p.amount,
        );
      }
    }

    let immediateCashInvoicesCount = 0;
    const totalImmediateCash = invoices.reduce((acc, inv) => {
      const paidOnInv = inv.paid ?? (inv.paymentStatus === "paid" ? inv.amount : (inv.credit ?? 0));
      const fromReceipts = inv.invoiceNumber
        ? (allocatedFromReceipts.get(inv.invoiceNumber) ?? 0)
        : 0;
      const immediate = Math.max(0, Math.round((paidOnInv - fromReceipts) * 100) / 100);
      if (immediate > 0.009) immediateCashInvoicesCount += 1;
      return acc + immediate;
    }, 0);

    const totalReceipts = payments
      .filter((p) => p.movementKind !== "refund" && p.movementKind !== "opening")
      .reduce((acc, curr) => acc + (curr.amount || 0), 0);

    const totalPayments = Math.round((totalReceipts + totalImmediateCash) * 100) / 100;
    const totalUnpaid = invoices
      .filter((inv) => (inv.remaining ?? 0) > 0)
      .reduce((acc, curr) => acc + (curr.remaining || 0), 0);

    return {
      totalPurchases,
      totalPayments,
      totalUnpaid,
      invoiceCount: invoices.length,
      paymentCount: payments.length + immediateCashInvoicesCount,
      receiptCount: payments.filter(
        (p) => p.movementKind !== "refund" && p.movementKind !== "opening",
      ).length,
      immediateCashInvoicesCount,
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

  // فلترة الحركات مع البحث
  const filteredItems = useMemo(() => {
    let list: CustomerMovementActivity[] = [];
    if (activeTab === "all") list = activity;
    else if (activeTab === "invoices") list = invoices;
    else if (activeTab === "payments") list = payments;
    else list = [];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((item) => {
        return (
          item.label.toLowerCase().includes(q) ||
          (item.invoiceNumber && item.invoiceNumber.toLowerCase().includes(q)) ||
          (item.description && item.description.toLowerCase().includes(q)) ||
          (item.tenderBreakdown && item.tenderBreakdown.toLowerCase().includes(q)) ||
          item.date.includes(q)
        );
      });
    }

    // ترتيب زمني محكم: الأحدث أولاً أو الأقدم أولاً
    return [...list].sort((a, b) => {
      const dateA = new Date(a.date).getTime() || 0;
      const dateB = new Date(b.date).getTime() || 0;
      if (dateA !== dateB) {
        return sortOrder === "desc" ? dateB - dateA : dateA - dateB;
      }
      return sortOrder === "desc" ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id);
    });
  }, [activeTab, activity, invoices, payments, searchQuery, sortOrder]);

  // تجميع الحركات في مجموعات زمنية متسلسلة وأنيقة
  const timelineGroups = useMemo(() => {
    const map = new Map<string, CustomerMovementActivity[]>();
    for (const item of filteredItems) {
      const groupKey = getDateGroupKey(item.date);
      if (!map.has(groupKey)) {
        map.set(groupKey, []);
      }
      map.get(groupKey)!.push(item);
    }

    return Array.from(map.entries()).map(([groupKey, items]) => ({
      groupKey,
      label: getDateGroupLabel(groupKey, isAr),
      items,
      count: items.length,
      totalAmount: items.reduce((sum, item) => sum + (item.amount || 0), 0),
    }));
  }, [filteredItems, isAr]);

  const hasCustodyData =
    isModuleEnabled("milling_operations") &&
    (custodyBalances.length > 0 || custodyMoney.length > 0);

  if (!customer) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="w-full sm:max-w-2xl md:max-w-3xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-2xl border-e border-border/80 shadow-2xl overflow-hidden"
        dir={isAr ? "rtl" : "ltr"}
      >
        {/* Ambient Top Glow — متناسق مع لون الأفاتار وهوية فورتيكس الفاخرة */}
        <div
          className="pointer-events-none absolute -top-16 -end-16 size-64 rounded-full blur-3xl opacity-20 transition-all duration-700"
          style={{ backgroundColor: avatarStyle.glow }}
        />
        <div className="pointer-events-none absolute top-32 start-0 size-48 rounded-full bg-primary/10 blur-3xl opacity-30" />

        {/* ─── 1. الرأس التنفيذي الفاخر (Executive Sticky Header) ─── */}
        <div className="relative shrink-0 border-b border-border/70 bg-muted/20 px-5 py-4 sm:px-6 backdrop-blur-md z-10">
          <div className="flex items-start justify-between gap-4">
            {/* الأفاتار واسم العميل والبيانات السريعة */}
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
                    customer.is_active !== false ? "bg-emerald-500" : "bg-muted-foreground",
                  )}
                  title={
                    customer.is_active !== false
                      ? isAr
                        ? "نشط"
                        : "Active"
                      : isAr
                        ? "غير نشط"
                        : "Inactive"
                  }
                >
                  {customer.is_active !== false && (
                    <span className="size-1.5 rounded-full bg-white animate-ping opacity-75" />
                  )}
                </span>
              </div>

              {/* الاسم والشارات */}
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
                        : "border-border bg-muted/60 text-muted-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        customer.is_active !== false ? "bg-emerald-500" : "bg-muted-foreground",
                      )}
                    />
                    {customer.is_active !== false
                      ? isAr
                        ? "نشط"
                        : "Active"
                      : isAr
                        ? "غير نشط"
                        : "Inactive"}
                  </span>

                  {isOverCredit && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400 animate-pulse">
                      <AlertTriangle className="size-3" />
                      {isAr ? "تجاوز الائتمان" : "Over Credit"}
                    </span>
                  )}
                </div>

                {/* شريط فرعي: الهاتف والموقع والنسخ السريع */}
                <div className="mt-1.5 flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                  {customer.phone ? (
                    <button
                      type="button"
                      onClick={handleCopyPhone}
                      className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-mono transition bg-surface/80 hover:bg-surface-2 hover:text-foreground border border-border/50 cursor-pointer"
                      title={isAr ? "انقر لنسخ رقم الهاتف" : "Click to copy phone"}
                    >
                      <Phone className="size-3 text-primary" />
                      <span>
                        <Ltr>{customer.phone}</Ltr>
                      </span>
                      {copiedPhone ? (
                        <Check className="size-3 text-emerald-500 animate-in zoom-in" />
                      ) : (
                        <Copy className="size-3 text-muted-foreground/60" />
                      )}
                    </button>
                  ) : (
                    <span className="text-[11px] text-muted-foreground/70 italic">
                      {isAr ? "بلا رقم هاتف مسجل" : "No phone recorded"}
                    </span>
                  )}

                  {customer.address && (
                    <span className="inline-flex items-center gap-1 text-[11px] truncate max-w-[220px]">
                      <MapPin className="size-3 text-muted-foreground/70 shrink-0" />
                      <span className="truncate">{customer.address}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* أزرار الإجراءات السريعة والإغلاق */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onEdit && (
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8 rounded-xl border-border/80 text-muted-foreground hover:bg-surface-2 hover:text-foreground cursor-pointer shadow-xs"
                  onClick={onEdit}
                  title={isAr ? "تعديل بيانات العميل" : "Edit Customer"}
                >
                  <Pencil className="size-3.5" />
                </Button>
              )}
              <Button
                variant="outline"
                size="icon"
                className="size-8 rounded-xl border-border/80 text-muted-foreground hover:bg-surface-2 hover:text-foreground cursor-pointer shadow-xs"
                onClick={() => onOpenChange(false)}
                title={isAr ? "إغلاق" : "Close"}
              >
                <X className="size-4" />
              </Button>
            </div>
          </div>
          <SheetDescription className="sr-only">
            {isAr
              ? `بطاقة وتفاصيل وسجل حركات العميل ${customer.name}`
              : `Details and statement of customer ${customer.name}`}
          </SheetDescription>
        </div>

        {/* ─── 2. الجسم الرئيسي القابل للتمرير (Scrollable Body) ─── */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-5 custom-scrollbar">
          {/* ─── بطاقات المؤشرات المالية الفاخرة (4 KPI Cards Grid) ─── */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
            {/* 1. الرصيد المالي الحالي */}
            <div
              className={cn(
                "relative overflow-hidden rounded-2xl border p-3.5 shadow-xs transition-all flex flex-col justify-between",
                balance > 0
                  ? "border-amber-500/35 bg-gradient-to-br from-amber-500/10 via-card to-card"
                  : balance < 0
                    ? "border-emerald-500/35 bg-gradient-to-br from-emerald-500/10 via-card to-card"
                    : "border-border/80 bg-card/70",
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-muted-foreground">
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
                          ? "الرصيد المالي الحالي"
                          : "Current Balance"}
                  </span>
                  {balance > 0 ? (
                    <TrendingUp className="size-3.5 text-amber-500" />
                  ) : balance < 0 ? (
                    <Wallet className="size-3.5 text-emerald-500" />
                  ) : (
                    <CheckCircle2 className="size-3.5 text-emerald-500" />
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
              <div className="mt-2 text-[10px] text-muted-foreground font-semibold flex items-center gap-1">
                <span
                  className={cn(
                    "size-1.5 rounded-full shrink-0",
                    balance > 0
                      ? "bg-amber-500"
                      : balance < 0
                        ? "bg-emerald-500"
                        : "bg-muted-foreground",
                  )}
                />
                <span className="truncate">
                  {balance > 0
                    ? isAr
                      ? "مدين (مطالب بالسداد)"
                      : "Debit (Pending collection)"
                    : balance < 0
                      ? isAr
                        ? "دائن (فائض على الحساب)"
                        : "Credit on account"
                      : isAr
                        ? "خالص ومتزن (لا مديونية)"
                        : "Settled (Zero balance)"}
                </span>
              </div>
            </div>

            {/* 2. حد الائتمان وسقفه */}
            <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-card/70 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-muted-foreground">
                  <span>{isAr ? "حد الائتمان" : "Credit Limit"}</span>
                  <ShieldAlert className="size-3.5 text-muted-foreground/70" />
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
                          isOverCredit
                            ? "bg-rose-500"
                            : creditUsagePercent > 80
                              ? "bg-amber-500"
                              : "bg-primary",
                        )}
                        style={{ width: `${creditUsagePercent}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-muted-foreground font-mono font-semibold">
                      <span>{toSystemDigits(creditUsagePercent)}%</span>
                      <span>
                        {isOverCredit ? (isAr ? "متجاوز!" : "Over") : isAr ? "مستغل" : "Used"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <span className="text-[10px] text-muted-foreground font-medium">
                    {isAr ? "ائتمان مفتوح / غير محدد" : "Open / No limit"}
                  </span>
                )}
              </div>
            </div>

            {/* 3. إجمالي المشتريات */}
            <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-card/70 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-muted-foreground">
                  <span>{isAr ? "إجمالي المشتريات" : "Total Purchases"}</span>
                  <Receipt className="size-3.5 text-blue-500" />
                </div>
                <div className="mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums text-foreground">
                  <Ltr>{money(stats.totalPurchases)}</Ltr>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>{isAr ? "عدد الفواتير" : "Invoices"}:</span>
                <span className="font-bold font-mono text-foreground px-1.5 py-0.2 rounded-md bg-muted/60">
                  {toSystemDigits(stats.invoiceCount)}
                </span>
              </div>
            </div>

            {/* 4. إجمالي المدفوعات والتحصيل */}
            <div className="relative overflow-hidden rounded-2xl border border-emerald-500/25 bg-card/70 p-3.5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-muted-foreground">
                  <span>{isAr ? "إجمالي المدفوعات" : "Total Payments"}</span>
                  <CreditCard className="size-3.5 text-emerald-500" />
                </div>
                <div className="mt-1.5 font-mono text-base sm:text-lg font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                  <Ltr>{money(stats.totalPayments)}</Ltr>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>
                  {isAr
                    ? stats.immediateCashInvoicesCount > 0 && stats.receiptCount > 0
                      ? "سندات ونقدية:"
                      : stats.immediateCashInvoicesCount > 0
                        ? "دفعات نقدية:"
                        : "عدد السندات:"
                    : "Payments:"}
                </span>
                <span className="font-bold font-mono text-foreground px-1.5 py-0.2 rounded-md bg-muted/60">
                  {toSystemDigits(stats.paymentCount)}
                </span>
              </div>
            </div>
          </div>

          {/* تنبيه الرصيد الدائن المسبق */}
          {balance < 0 && (
            <div className="flex items-start gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
              <Wallet className="mt-0.5 size-4 shrink-0 text-emerald-500" />
              <div className="leading-relaxed">
                <p className="font-bold text-emerald-900 dark:text-emerald-100 flex items-center gap-1.5">
                  <span>
                    {isAr ? "رصيد دائن فائض للعميل:" : "Customer credit balance on file:"}
                  </span>
                  <span className="font-mono underline underline-offset-2">
                    <Ltr>{money(Math.abs(balance))}</Ltr>
                  </span>
                </p>
                <p className="mt-0.5 text-emerald-700 dark:text-emerald-300 text-[11px]">
                  {isAr
                    ? "يُخصم هذا الرصيد تلقائياً لصالح العميل عند تسجيل أو تسوية أي فواتير بيع جديدة."
                    : "This credit balance will be automatically settled against upcoming sales invoices."}
                </p>
              </div>
            </div>
          )}

          {/* تنبيه تجاوز حد الائتمان */}
          {isOverCredit && (
            <div className="flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-200 animate-pulse">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-500" />
              <div className="leading-relaxed">
                <p className="font-bold text-rose-900 dark:text-rose-100">
                  {isAr ? "تحذير: تجاوز حد الائتمان المسموح!" : "Warning: Credit limit exceeded!"}
                </p>
                <p className="mt-0.5 text-rose-700 dark:text-rose-300 text-[11px]">
                  {isAr
                    ? `تجاوز رصيد العميل حد الائتمان (${money(creditLimit)}) بمقدار ${money(balance - creditLimit)}. يُوصى بتحصيل دفعة سداد قبل إصدار فواتير جديدة.`
                    : `Customer balance exceeded limit (${money(creditLimit)}) by ${money(balance - creditLimit)}.`}
                </p>
              </div>
            </div>
          )}

          {/* ─── أمانات المطحنة (عند تفعيل الوحدة) ─── */}
          {hasCustodyData && (
            <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wheat className="h-4 w-4 text-amber-500" />
                  <p className="text-xs font-bold text-foreground">
                    {isAr ? "أمانات الحبوب وأجور الطحن" : "Grain Custody & Milling Fees"}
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
                        <span className="font-mono">#{m.invoice_number}</span>
                        <span className="text-[10px] font-normal text-muted-foreground">
                          {m.status}
                        </span>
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

          {/* ─── 3. شريط التنقل والبحث والترتيب الزمني (Tabs, Search & Sort) ─── */}
          <div className="space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              {/* Tab Pills */}
              <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-border/70 bg-surface/60 p-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setActiveTab("all")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    activeTab === "all"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {isAr ? "كل الحركات" : "All Activity"}
                  <span className="ms-1.5 text-[10px] opacity-80 font-mono">
                    ({toSystemDigits(activity.length)})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("invoices")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    activeTab === "invoices"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {isAr ? "فواتير المبيعات" : "Sales Invoices"}
                  <span className="ms-1.5 text-[10px] opacity-80 font-mono">
                    ({toSystemDigits(stats.invoiceCount)})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("payments")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    activeTab === "payments"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {isAr ? "سندات القبض" : "Receipts & Payments"}
                  <span className="ms-1.5 text-[10px] opacity-80 font-mono">
                    ({toSystemDigits(stats.paymentCount)})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("profile")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    activeTab === "profile"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {isAr ? "بيانات العميل" : "Profile Details"}
                </button>
              </div>

              {/* أدوات البحث والترتيب الزمني */}
              {activeTab !== "profile" && (
                <div className="flex items-center gap-2">
                  {/* زر الترتيب الزمني المحكم (الأحدث ⇄ الأقدم) */}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSortOrder(sortOrder === "desc" ? "asc" : "desc")}
                    className="h-8 gap-1.5 px-2.5 rounded-lg border-border/80 text-xs font-bold cursor-pointer"
                    title={
                      sortOrder === "desc"
                        ? isAr
                          ? "الترتيب الحالي: الأحدث أولاً (انقر للتبديل للأقدم)"
                          : "Newest first"
                        : isAr
                          ? "الترتيب الحالي: الأقدم أولاً (انقر للتبديل للأحدث)"
                          : "Oldest first"
                    }
                  >
                    <ArrowUpDown className="size-3 text-primary" />
                    <span>
                      {sortOrder === "desc"
                        ? isAr
                          ? "الأحدث"
                          : "Newest"
                        : isAr
                          ? "الأقدم"
                          : "Oldest"}
                    </span>
                  </Button>

                  {/* حقل البحث السريع */}
                  <div className="relative w-full sm:w-44">
                    <Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={isAr ? "بحث بالرقم أو التاريخ..." : "Search..."}
                      className="h-8 w-full rounded-lg border border-border/80 bg-surface/50 ps-8 pe-7 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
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
                </div>
              )}
            </div>

            {/* ─── 4. محتوى التبويبات مع التسلسل الزمني والبطاقات الفاخرة ─── */}
            {activeTab === "profile" ? (
              /* تبويب ملف العميل الموسع */
              <div className="rounded-2xl border border-border/80 bg-card/60 p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-border/60 pb-3">
                  <h4 className="text-xs font-bold text-foreground flex items-center gap-2">
                    <User className="size-4 text-primary" />
                    <span>
                      {isAr ? "المعلومات المسجلة لملف العميل" : "Registered Customer Profile"}
                    </span>
                  </h4>
                  {onEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={onEdit}
                      className="h-7 text-xs gap-1 text-primary cursor-pointer hover:bg-primary/10"
                    >
                      <Pencil className="size-3" />
                      <span>{isAr ? "تعديل البيانات" : "Edit Details"}</span>
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3 space-y-1">
                    <span className="text-[11px] text-muted-foreground font-semibold block">
                      {isAr ? "الاسم الكامل" : "Full Name"}
                    </span>
                    <span className="font-bold text-foreground text-sm">{customer.name}</span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3 space-y-1">
                    <span className="text-[11px] text-muted-foreground font-semibold block">
                      {isAr ? "رقم الهاتف" : "Phone Number"}
                    </span>
                    <span className="font-mono font-bold text-foreground text-sm">
                      <Ltr>{customer.phone || "—"}</Ltr>
                    </span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3 space-y-1">
                    <span className="text-[11px] text-muted-foreground font-semibold block">
                      {isAr ? "البريد الإلكتروني" : "Email Address"}
                    </span>
                    <span className="font-mono font-medium text-foreground">
                      {customer.email || "—"}
                    </span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3 space-y-1">
                    <span className="text-[11px] text-muted-foreground font-semibold block">
                      {isAr ? "العنوان والموقع" : "Address & Location"}
                    </span>
                    <span className="font-medium text-foreground">{customer.address || "—"}</span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3 space-y-1">
                    <span className="text-[11px] text-muted-foreground font-semibold block">
                      {isAr ? "سقف الائتمان" : "Credit Limit"}
                    </span>
                    <span className="font-mono font-bold text-foreground">
                      <Ltr>{creditLimit > 0 ? money(creditLimit) : isAr ? "غير محدد" : "None"}</Ltr>
                    </span>
                  </div>

                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3 space-y-1">
                    <span className="text-[11px] text-muted-foreground font-semibold block">
                      {isAr ? "تاريخ فتح الحساب" : "Created At"}
                    </span>
                    <span className="font-mono text-foreground">
                      {customer.created_at
                        ? formatFormalDate(customer.created_at, { isRtl: isAr })
                        : "—"}
                    </span>
                  </div>
                </div>

                {customer.notes && (
                  <div className="rounded-xl border border-border/60 bg-surface/40 p-3 text-xs space-y-1">
                    <span className="text-[11px] text-muted-foreground font-semibold block">
                      {isAr ? "ملاحظات إضافية" : "Notes"}
                    </span>
                    <p className="text-foreground whitespace-pre-wrap leading-relaxed">
                      {customer.notes}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              /* قائمة الحركات بالتسلسل الزمني والخط الرابط (Timeline Presentation) */
              <div className="space-y-4">
                {loadingActivity ? (
                  <div className="py-12 text-center space-y-2">
                    <div className="inline-block size-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                    <p className="text-xs font-semibold text-muted-foreground">
                      {isAr ? "جاري جلب وترتيب الحركات المالية..." : "Loading timeline..."}
                    </p>
                  </div>
                ) : filteredItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border/80 bg-surface/30 py-12 text-center space-y-2">
                    <Receipt className="mx-auto size-9 text-muted-foreground/40" />
                    <p className="text-xs font-bold text-foreground">
                      {searchQuery
                        ? isAr
                          ? "لا توجد نتائج تطابق معايير البحث"
                          : "No transactions match your search"
                        : isAr
                          ? "لا توجد حركات مسجلة لهذا العميل حتى الآن"
                          : "No recorded transactions for this customer"}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {isAr
                        ? "تظهر هنا فواتير المبيعات وسندات القبض والدفعات المعتمدة."
                        : "Sales invoices and receipts will appear here."}
                    </p>
                  </div>
                ) : (
                  timelineGroups.map((group) => (
                    <div key={group.groupKey} className="space-y-2.5">
                      {/* رأس المجموعة الزمنية (Date Milestone Header) */}
                      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 py-1 px-1 bg-background/95 backdrop-blur-md">
                        <div className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-surface/90 px-2.5 py-0.5 text-[11px] font-bold text-foreground shadow-2xs">
                          <Calendar className="size-3 text-primary" />
                          <span>{group.label}</span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            ({toSystemDigits(group.count)} {isAr ? "حركة" : "items"})
                          </span>
                        </div>
                        <div className="h-px flex-1 bg-border/50" />
                      </div>

                      {/* بطاقات الحركات ضمن هذا التاريخ */}
                      <div className="space-y-2 ps-2 sm:ps-3 border-s-2 border-primary/20 ms-3 sm:ms-4">
                        {group.items.map((item) => (
                          <TimelineMovementCard
                            key={item.id}
                            item={item}
                            isAr={isAr}
                            onOpenInvoice={onOpenInvoice}
                          />
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* ─── 5. شريط الإجراءات الثابت في الأسفل (Sticky Executive Footer) ─── */}
        <div className="shrink-0 border-t border-border/70 bg-surface/90 px-5 py-3.5 sm:px-6 backdrop-blur-md z-20 flex flex-wrap items-center justify-between gap-2.5 shadow-lg">
          {/* الإجراءات الثانوية والتواصل */}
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
                  <span>{isAr ? "مراسلة" : "WhatsApp"}</span>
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
                className="h-9 gap-1.5 rounded-full border-border/80 text-xs font-bold text-foreground hover:bg-surface-2 transition cursor-pointer"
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
                className="h-9 gap-1.5 rounded-full border-border/80 text-xs font-bold text-muted-foreground hover:text-foreground transition cursor-pointer"
              >
                <ExternalLink className="size-3.5" />
                <span>{isAr ? "الملف الكامل" : "Profile"}</span>
              </Button>
            )}
          </div>

          {/* الإجراءات التنفيذية الأساسية (التحصيل والفاتورة) */}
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

            {/* زر الإغلاق */}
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
 * بطاقة الحركة الفاخرة ضمن الخط الزمني (Timeline Movement Card)
 * تم تدقيق التسميات وعدم تكرار اسم ورقم الفاتورة نهائياً
 * ───────────────────────────────────────────────────────────── */
interface TimelineMovementCardProps {
  item: CustomerMovementActivity;
  isAr: boolean;
  onOpenInvoice?: (invoiceNumber: string) => void;
}

function TimelineMovementCard({ item, isAr, onOpenInvoice }: TimelineMovementCardProps) {
  const [copied, setCopied] = useState(false);

  const isSale = item.kind === "sale" || item.movementKind === "invoice";
  const isReceipt = item.kind === "payment" || item.movementKind === "receipt";
  const isOpeningCredit = item.movementKind === "opening" && (item.credit || 0) > (item.debit || 0);
  const isOpeningDebit = item.movementKind === "opening" && (item.debit || 0) > (item.credit || 0);
  const isOpening = item.movementKind === "opening";
  const isRefund = item.movementKind === "refund";

  // التاريخ والوقت
  const dt = formatFormalDateTime(item.date, { isRtl: isAr });

  // نسبة السداد للفاتورة
  const invoiceTotal = item.amount || (item.paid ?? 0) + (item.remaining ?? 0);
  const invoicePaid = item.paid ?? (item.paymentStatus === "paid" ? invoiceTotal : 0);
  const invoiceRemaining = item.remaining ?? Math.max(0, invoiceTotal - invoicePaid);
  const paidPercent =
    invoiceTotal > 0 ? Math.min(100, Math.round((invoicePaid / invoiceTotal) * 100)) : 0;

  const handleCopyReference = (ref: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(ref);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  // شارة الحالة للفاتورة
  const renderInvoiceStatusBadge = () => {
    if (item.paymentStatus === "paid" || invoiceRemaining <= 0) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
          <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span>{isAr ? "مدفوعة بالكامل" : "Paid"}</span>
        </span>
      );
    }
    if (item.paymentStatus === "partial" || (invoicePaid > 0 && invoiceRemaining > 0)) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400 border border-amber-500/25">
          <span className="size-1.5 rounded-full bg-amber-500" />
          <span>{isAr ? "مسددة جزئياً" : "Partially Paid"}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400 border border-rose-500/25">
        <span className="size-1.5 rounded-full bg-rose-500" />
        <span>{isAr ? "غير مسددة (آجلة)" : "Unpaid"}</span>
      </span>
    );
  };

  return (
    <div
      className={cn(
        "group relative rounded-2xl border transition-all duration-200 p-3.5 sm:p-4 shadow-2xs hover:shadow-sm",
        isSale
          ? "border-border/80 bg-card/70 hover:border-primary/40 hover:bg-card"
          : isReceipt
            ? "border-emerald-500/25 bg-emerald-500/[0.03] hover:border-emerald-500/40 hover:bg-emerald-500/[0.06]"
            : isRefund
              ? "border-rose-500/25 bg-rose-500/[0.03] hover:border-rose-500/40"
              : "border-sky-500/25 bg-sky-500/[0.03] hover:border-sky-500/40",
      )}
    >
      {/* ─── 1. رأس البطاقة: النوع ورقم المستند وشارة الحالة والوقت ─── */}
      <div className="flex items-start justify-between gap-3">
        {/* الأيقونة ونوع المستند والرمز المرجعي دون أي تكرار نصوص */}
        <div className="flex items-center gap-2.5 min-w-0">
          {/* أيقونة المستند الملونة */}
          <div
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-xl border shadow-2xs",
              isSale
                ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/25"
                : isReceipt
                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                  : isRefund
                    ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25"
                    : "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/25",
            )}
          >
            {isSale ? (
              <Receipt className="size-4.5 stroke-[2.2]" />
            ) : isReceipt ? (
              <Banknote className="size-4.5 stroke-[2.2]" />
            ) : isRefund ? (
              <RotateCcw className="size-4.5 stroke-[2.2]" />
            ) : (
              <Scale className="size-4.5 stroke-[2.2]" />
            )}
          </div>

          <div className="min-w-0">
            {/* التسمية الرسمية الواضحة دون أي تكرار */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-xs sm:text-sm text-foreground">
                {isSale
                  ? isAr
                    ? "فاتورة مبيعات"
                    : "Sales Invoice"
                  : isReceipt
                    ? isAr
                      ? "سند قبض مالي"
                      : "Payment Receipt"
                    : isOpeningCredit
                      ? isAr
                        ? "رصيد افتتاحي (دائن)"
                        : "Opening Balance (Credit)"
                      : isOpeningDebit
                        ? isAr
                          ? "رصيد افتتاحي (مدين)"
                          : "Opening Balance (Debit)"
                        : isOpening
                          ? isAr
                            ? "رصيد افتتاحي"
                            : "Opening Balance"
                          : isRefund
                            ? isAr
                              ? "سند استرداد نقدي"
                              : "Cash Refund"
                            : isAr
                              ? "قيد تسوية"
                              : "Adjustment"}
              </span>

              {/* رقم المستند المرجعي مع زر النسخ السريع */}
              {item.invoiceNumber && (
                <button
                  type="button"
                  onClick={() => handleCopyReference(item.invoiceNumber!)}
                  className="inline-flex items-center gap-1 rounded-md bg-muted/60 hover:bg-muted px-1.5 py-0.5 font-mono text-xs font-bold text-foreground border border-border/60 transition cursor-pointer"
                  title={isAr ? "انقر لنسخ رقم المستند" : "Click to copy"}
                >
                  <span>#{item.invoiceNumber}</span>
                  {copied ? (
                    <Check className="size-3 text-emerald-500" />
                  ) : (
                    <Copy className="size-3 text-muted-foreground/60 opacity-0 group-hover:opacity-100 transition" />
                  )}
                </button>
              )}
            </div>

            {/* الوقت والتاريخ الدقيق */}
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground font-mono mt-0.5">
              <span>{dt.date}</span>
              {dt.time && (
                <>
                  <span className="text-border">•</span>
                  <span>{dt.time}</span>
                </>
              )}
              {item.tenderBreakdown && (
                <>
                  <span className="text-border">•</span>
                  <span className="truncate max-w-[140px] text-muted-foreground">
                    {item.tenderBreakdown}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* شارة الحالة في الجانب الأيسر */}
        <div className="shrink-0 flex items-center gap-2">
          {isSale ? (
            renderInvoiceStatusBadge()
          ) : isReceipt ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
              <CheckCircle2 className="size-3 text-emerald-500" />
              <span>{isAr ? "تم التحصيل" : "Collected"}</span>
            </span>
          ) : isRefund ? (
            <span className="inline-flex items-center rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400 border border-rose-500/25">
              {isAr ? "استرداد" : "Refund"}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-600 dark:text-sky-400 border border-sky-500/25">
              {isAr ? "رصيد تأسيسي" : "Opening"}
            </span>
          )}
        </div>
      </div>

      {/* ─── 2. تفاصيل المبالغ والأرقام المالية ─── */}
      <div className="mt-3 pt-2.5 border-t border-border/50">
        {isSale ? (
          /* تفصيل مبالغ الفاتورة: الإجمالي، المسدد، المتبقي */
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2 text-xs font-mono">
              {/* الإجمالي */}
              <div className="rounded-xl bg-surface/50 border border-border/40 p-2 text-start">
                <span className="text-[10px] font-bold text-muted-foreground block mb-0.5">
                  {isAr ? "إجمالي الفاتورة" : "Total Amount"}
                </span>
                <span className="font-black text-foreground text-xs sm:text-sm tabular-nums">
                  <Ltr>{money(invoiceTotal)}</Ltr>
                </span>
              </div>

              {/* المسدد */}
              <div className="rounded-xl bg-emerald-500/[0.04] border border-emerald-500/20 p-2 text-start">
                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 block mb-0.5">
                  {isAr ? "المسدد" : "Paid"}
                </span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400 text-xs sm:text-sm tabular-nums">
                  <Ltr>{money(invoicePaid)}</Ltr>
                </span>
              </div>

              {/* المتبقي */}
              <div className="rounded-xl bg-amber-500/[0.04] border border-amber-500/20 p-2 text-start">
                <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 block mb-0.5">
                  {isAr ? "المتبقي المستحق" : "Remaining"}
                </span>
                <span
                  className={cn(
                    "font-bold text-xs sm:text-sm tabular-nums",
                    invoiceRemaining > 0
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-muted-foreground",
                  )}
                >
                  <Ltr>{money(invoiceRemaining)}</Ltr>
                </span>
              </div>
            </div>

            {/* شريط نسبة السداد البصري */}
            {invoiceTotal > 0 && (
              <div className="space-y-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                  <div
                    className={cn(
                      "h-full transition-all duration-300",
                      paidPercent === 100
                        ? "bg-emerald-500"
                        : paidPercent > 0
                          ? "bg-gradient-to-r from-emerald-500 to-amber-500"
                          : "bg-muted",
                    )}
                    style={{ width: `${paidPercent}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono">
                  <span>
                    {isAr
                      ? `تم سداد ${toSystemDigits(paidPercent)}% من الفاتورة`
                      : `${paidPercent}% paid`}
                  </span>
                  {onOpenInvoice && item.invoiceNumber && (
                    <button
                      type="button"
                      onClick={() => onOpenInvoice(item.invoiceNumber!)}
                      className="inline-flex items-center gap-1 text-primary hover:underline font-bold font-sans cursor-pointer"
                    >
                      <Eye className="size-3" />
                      <span>{isAr ? "معاينة الفاتورة كاملة" : "View Invoice"}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* تفصيل سند القبض أو حركة السداد */
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-muted-foreground">
                  {isOpeningCredit
                    ? isAr
                      ? "المبلغ الدائن:"
                      : "Credit Amount:"
                    : isOpeningDebit
                      ? isAr
                        ? "المبلغ المدين:"
                        : "Debit Amount:"
                      : isRefund
                        ? isAr
                          ? "المبلغ المسترد:"
                          : "Refund Amount:"
                        : isAr
                          ? "المبلغ المحصل نقداً / تحويل:"
                          : "Collected Amount:"}
                </span>
                <span
                  className={cn(
                    "font-mono font-black text-sm sm:text-base tabular-nums",
                    isRefund
                      ? "text-rose-600 dark:text-rose-400"
                      : isOpeningCredit
                        ? "text-rose-600 dark:text-rose-400"
                        : isOpeningDebit
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  <Ltr>{`${isRefund ? "−" : isOpeningCredit ? "−" : "+"}${money(item.amount)}`}</Ltr>
                </span>
              </div>

              {/* أثر السند على حساب العميل */}
              <span className="text-[10px] text-muted-foreground font-medium">
                {isReceipt && (isAr ? "يقلل من مديونية العميل" : "Reduces customer balance")}
              </span>
            </div>

            {/* الفواتير التي سُددت بهذا السند (Applied Invoices) */}
            {item.appliedInvoices && item.appliedInvoices.length > 0 && (
              <div className="rounded-xl border border-emerald-500/20 bg-surface/50 p-2.5 text-xs space-y-1.5">
                <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                  <CornerDownLeft className="size-3" />
                  <span>
                    {isAr ? "الفواتير التي سددها هذا السند:" : "Invoices settled by this receipt:"}
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.appliedInvoices.map((inv) => (
                    <button
                      key={inv.invoiceNumber}
                      type="button"
                      onClick={() => onOpenInvoice && onOpenInvoice(inv.invoiceNumber)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold transition",
                        onOpenInvoice
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                          : "border-border bg-card text-foreground",
                      )}
                      title={
                        onOpenInvoice
                          ? isAr
                            ? "انقر لمعاينة هذه الفاتورة"
                            : "Click to view invoice"
                          : undefined
                      }
                    >
                      <span>#{inv.invoiceNumber}</span>
                      <span className="text-muted-foreground font-normal">
                        (<Ltr>{money(inv.amount)}</Ltr>)
                      </span>
                      {onOpenInvoice && <Eye className="size-2.5 opacity-70" />}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* فائض رصيد دائن إن وجد */}
            {(item.retainedCredit ?? 0) > 0 && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-sky-500/25 bg-sky-500/10 px-2.5 py-1 text-[11px] font-bold text-sky-700 dark:text-sky-300">
                <Wallet className="size-3" />
                <span>{isAr ? "فائض رصيد دائن على الحساب:" : "Retained credit on account:"}</span>
                <span className="font-mono">
                  <Ltr>{money(item.retainedCredit!)}</Ltr>
                </span>
              </div>
            )}
          </div>
        )}

        {/* الملاحظات الإضافية على الحركة إن وجدت */}
        {item.description &&
          !item.description.startsWith("فاتورة") &&
          !item.description.startsWith("سند") && (
            <div className="mt-2 text-[11px] text-muted-foreground flex items-center gap-1 italic">
              <span>{item.description}</span>
            </div>
          )}
      </div>
    </div>
  );
}
