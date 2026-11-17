import { useState } from "react";
import {
  X,
  Phone,
  Mail,
  MapPin,
  Calendar,
  Wallet,
  Receipt,
  CreditCard,
  FileText,
  ShoppingCart,
  Users,
  MessageSquareText,
  UserCheck,
  UserX,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  ArrowUpRight,
  ArrowDownLeft,
  Wheat,
  Clock,
  ExternalLink,
  Eye,
} from "lucide-react";
import { money } from "@/lib/format";
import { formatFormalDate } from "@/lib/format-preferences";
import { Ltr } from "@/components/ltr-value";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { CustomerCommunicationMenu } from "@/components/communication/customer-communication-menu";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { useModules } from "@/lib/modules-context";

export interface CustomerDetailRecord {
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
}

export interface CustomerActivityRecord {
  id: string;
  label: string;
  date: string;
  amount: number;
  kind: "sale" | "payment";
  invoiceNumber?: string;
  paid?: number;
  remaining?: number;
  paymentStatus?: "paid" | "partial" | "unpaid" | "zero";
  appliedInvoices?: Array<{
    invoiceNumber: string;
    amount: number;
  }>;
}

interface CustomerDetailSheetProps {
  customer: CustomerDetailRecord;
  balance: number;
  activity: CustomerActivityRecord[];
  lang: "ar" | "en";
  onClose: () => void;
  onPayment: () => void;
  onStatement: () => void;
  onNewSale: () => void;
  onSendSMS?: () => void;
  custodyBalances?: Array<{
    item_id: string;
    warehouse_id: string;
    name_ar: string;
    bags_balance: number;
    kg_balance: number;
  }>;
  onOpenMillingStatement?: () => void;
}

export function CustomerDetailSheet({
  customer,
  balance,
  activity,
  lang,
  onClose,
  onPayment,
  onStatement,
  onNewSale,
  onSendSMS,
  custodyBalances = [],
  onOpenMillingStatement,
}: CustomerDetailSheetProps) {
  const isAr = lang === "ar";
  const { isModuleEnabled } = useModules();
  const [tab, setTab] = useState<"all" | "invoices" | "payments">("all");

  const invoices = activity.filter((a) => a.kind === "sale");
  const payments = activity.filter((a) => a.kind === "payment");
  const totalInvoiced = invoices.reduce((sum, item) => sum + item.amount, 0);
  const totalPaid = payments.reduce((sum, item) => sum + item.amount, 0);

  const displayedItems = tab === "invoices" ? invoices : tab === "payments" ? payments : activity;

  const creditLimit = Number(customer.credit_limit) || 0;
  const isOverCredit = creditLimit > 0 && balance > creditLimit;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative h-full w-full max-w-2xl border-s border-border/80 bg-background/95 backdrop-blur-xl shadow-2xl overflow-y-auto animate-in slide-in-from-right duration-250 flex flex-col"
        onClick={(e) => e.stopPropagation()}
        dir={isAr ? "rtl" : "ltr"}
      >
        {/* Glow Effects */}
        <div className="absolute top-0 right-1/4 -z-10 size-72 rounded-full bg-primary/15 blur-3xl pointer-events-none" />
        <div className="absolute top-40 left-0 -z-10 size-60 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />

        {/* ─── Top Bar with Close ─── */}
        <div className="sticky top-0 z-20 flex items-center justify-between border-b border-border/60 bg-background/80 backdrop-blur-md px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex size-2 rounded-full bg-primary animate-pulse" />
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              {isAr ? "ملف العميل المالي والتشغيلي" : "Customer Profile"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid size-8.5 place-items-center rounded-full border border-border/70 bg-surface-2/80 text-muted-foreground transition hover:border-primary/40 hover:bg-primary/10 hover:text-foreground active:scale-95 cursor-pointer"
            aria-label={isAr ? "إغلاق" : "Close"}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 flex-1">
          {/* ─── Hero Section with Large Avatar & Name ─── */}
          <div className="relative overflow-hidden rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card/90 to-surface-2/50 p-5 sm:p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 sm:gap-5 text-center sm:text-start">
              {/* Circular Avatar matching POS PartyPicker */}
              <div className="relative shrink-0">
                <PartyAvatar
                  name={customer.name}
                  className="size-20 sm:size-24 text-3xl sm:text-4xl shadow-lg ring-4 ring-background"
                />
                <span
                  className={`absolute -bottom-1 -end-1 grid size-6 place-items-center rounded-full border-2 border-background text-white shadow-sm ${
                    customer.is_active ? "bg-emerald-500" : "bg-muted-foreground"
                  }`}
                  title={
                    customer.is_active ? (isAr ? "نشط" : "Active") : isAr ? "غير نشط" : "Inactive"
                  }
                >
                  {customer.is_active ? (
                    <UserCheck className="size-3.5" />
                  ) : (
                    <UserX className="size-3.5" />
                  )}
                </span>
              </div>

              {/* Customer Info */}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                  <h2 className="text-xl sm:text-2xl font-black text-foreground truncate">
                    {customer.name}
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                      customer.is_active
                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                        : "border-border bg-muted text-muted-foreground"
                    }`}
                  >
                    {customer.is_active
                      ? isAr
                        ? "عميل نشط"
                        : "Active"
                      : isAr
                        ? "غير نشط"
                        : "Inactive"}
                  </span>
                  {isOverCredit && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-300">
                      <ShieldAlert className="size-3" />
                      {isAr ? "تجاوز حد الائتمان" : "Over limit"}
                    </span>
                  )}
                </div>

                {/* Contact Badges */}
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-muted-foreground">
                  {customer.phone && (
                    <a
                      href={`tel:${customer.phone}`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-2.5 py-1 font-mono transition hover:border-primary/40 hover:text-primary"
                    >
                      <Phone className="size-3 text-primary" />
                      <Ltr>{customer.phone}</Ltr>
                    </a>
                  )}
                  {customer.email && (
                    <a
                      href={`mailto:${customer.email}`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-2.5 py-1 transition hover:border-primary/40 hover:text-primary"
                    >
                      <Mail className="size-3 text-primary" />
                      <span className="max-w-[180px] truncate">{customer.email}</span>
                    </a>
                  )}
                  {customer.address && (
                    <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-2.5 py-1">
                      <MapPin className="size-3 text-primary" />
                      <span className="max-w-[200px] truncate">{customer.address}</span>
                    </span>
                  )}
                  {customer.created_at && (
                    <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-2.5 py-1 text-[11px]">
                      <Calendar className="size-3 text-muted-foreground" />
                      <span>
                        {isAr ? "منذ" : "Since"}{" "}
                        <Ltr>{formatFormalDate(customer.created_at, { isRtl: isAr })}</Ltr>
                      </span>
                    </span>
                  )}
                </div>

                {customer.notes && (
                  <p className="text-xs text-muted-foreground/90 italic bg-muted/20 rounded-xl p-2 border border-border/40">
                    "{customer.notes}"
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* ─── Financial Status KPI Cards ─── */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {/* Balance Card */}
            <div
              className={`rounded-2xl border p-3.5 space-y-1 transition ${
                balance > 0
                  ? "border-amber-500/30 bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent text-amber-700 dark:text-amber-300"
                  : balance < 0
                    ? "border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-transparent text-emerald-700 dark:text-emerald-300"
                    : "border-border/70 bg-card text-foreground"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {balance > 0
                    ? isAr
                      ? "المستحق على العميل"
                      : "Due from Customer"
                    : balance < 0
                      ? isAr
                        ? "رصيد دائن للعميل"
                        : "Customer Credit"
                      : isAr
                        ? "الحساب خالص"
                        : "Balanced"}
                </span>
                <Wallet className="size-3.5 opacity-70" />
              </div>
              <p className="font-mono text-lg sm:text-xl font-black tabular-nums">
                <Ltr>{money(Math.abs(balance))}</Ltr>
              </p>
              <p className="text-[10px] text-muted-foreground">
                {balance > 0
                  ? isAr
                    ? "مطلوب سدادها"
                    : "Outstanding"
                  : balance < 0
                    ? isAr
                      ? "دفعة فائضة مقدمة"
                      : "Prepaid advance"
                    : isAr
                      ? "الرصيد صفر"
                      : "Zero balance"}
              </p>
            </div>

            {/* Credit Limit Card */}
            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {isAr ? "سقف الائتمان" : "Credit Limit"}
                </span>
                <ShieldAlert className="size-3.5 text-muted-foreground" />
              </div>
              <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-foreground">
                <Ltr>{money(creditLimit)}</Ltr>
              </p>
              <p className="text-[10px] text-muted-foreground">
                {creditLimit > 0
                  ? isAr
                    ? isOverCredit
                      ? "تم التجاوز!"
                      : "سقف محدد"
                    : "Enforced"
                  : isAr
                    ? "غير محدد"
                    : "Unlimited"}
              </p>
            </div>

            {/* Total Invoiced Card */}
            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {isAr ? "إجمالي الفواتير" : "Invoiced Total"}
                </span>
                <ArrowUpRight className="size-3.5 text-primary" />
              </div>
              <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-primary">
                <Ltr>{money(totalInvoiced)}</Ltr>
              </p>
              <p className="text-[10px] text-muted-foreground">
                {invoices.length} {isAr ? "فاتورة مسجلة" : "invoices"}
              </p>
            </div>

            {/* Total Receipts Card */}
            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {isAr ? "إجمالي التحصيلات" : "Collected Total"}
                </span>
                <ArrowDownLeft className="size-3.5 text-emerald-500" />
              </div>
              <p className="font-mono text-lg sm:text-xl font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                <Ltr>{money(totalPaid)}</Ltr>
              </p>
              <p className="text-[10px] text-muted-foreground">
                {payments.length} {isAr ? "سند قبض" : "receipts"}
              </p>
            </div>
          </div>

          {/* Advance Credit Notice */}
          {balance < 0 && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-sky-500/25 bg-sky-500/10 p-3 text-xs text-sky-800 dark:text-sky-200">
              <Sparkles className="size-4 shrink-0 text-sky-500 mt-0.5" />
              <p className="leading-relaxed">
                {isAr
                  ? "العميل يملك رصيداً دائناً بقيمة تفوق فواتيره السابقة. أي مبيعات آجلة جديدة ستخصم من هذا الرصيد تلقائياً."
                  : "Customer has prepayment credit exceeding past debt. Future credit sales will draw against this balance."}
              </p>
            </div>
          )}

          {/* ─── Quick Actions Bar ─── */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/70 bg-card/60 p-2.5">
            <CustomerCommunicationMenu
              customer={{
                id: customer.id,
                name: customer.name,
                phone: customer.phone,
                balance,
                hasLedgerActivity: activity.length > 0 || balance !== 0,
              }}
              onSelectStatementPdf={onStatement}
              onSelectStatementExcel={onStatement}
              trigger={
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-3 py-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/25 transition active:scale-95 cursor-pointer"
                >
                  <WhatsAppIcon className="size-3.5" />
                  <span>{isAr ? "واتساب" : "WhatsApp"}</span>
                </button>
              }
            />

            {customer.phone && onSendSMS && (
              <button
                type="button"
                onClick={onSendSMS}
                className="flex items-center gap-1.5 rounded-xl bg-sky-500/15 border border-sky-500/30 px-3 py-1.5 text-xs font-bold text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 transition active:scale-95 cursor-pointer"
              >
                <MessageSquareText className="size-3.5" />
                <span>{isAr ? "رسالة SMS" : "SMS"}</span>
              </button>
            )}

            {isModuleEnabled("payments") && (
              <button
                type="button"
                onClick={onPayment}
                className="flex items-center gap-1.5 rounded-xl bg-primary/10 border border-primary/25 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/20 transition active:scale-95 cursor-pointer"
              >
                <Wallet className="size-3.5" />
                <span>{isAr ? "سند قبض جديد" : "New Receipt"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onStatement}
              className="flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/40 hover:bg-surface-2 transition active:scale-95 cursor-pointer"
            >
              <FileText className="size-3.5" />
              <span>{isAr ? "كشف حساب كامل" : "Full Statement"}</span>
            </button>

            <button
              type="button"
              onClick={onNewSale}
              className="flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/40 hover:bg-surface-2 transition active:scale-95 cursor-pointer ms-auto"
            >
              <ShoppingCart className="size-3.5" />
              <span>{isAr ? "فاتورة مبيعات (POS)" : "POS Sale"}</span>
            </button>
          </div>

          {/* ─── Milling Custody (if enabled) ─── */}
          {isModuleEnabled("milling_operations") && custodyBalances.length > 0 && (
            <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Wheat className="size-4 text-amber-500" />
                  <span className="text-xs font-bold text-foreground">
                    {isAr ? "أمانات الطحن العينية" : "Milling Custody"}
                  </span>
                </div>
                {onOpenMillingStatement && (
                  <button
                    type="button"
                    onClick={onOpenMillingStatement}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-600 dark:text-amber-300 hover:underline cursor-pointer"
                  >
                    <span>{isAr ? "كشف الأمانات" : "View Statement"}</span>
                    <ExternalLink className="size-3" />
                  </button>
                )}
              </div>
              <div className="space-y-1">
                {custodyBalances.map((b) => (
                  <div
                    key={`${b.item_id}-${b.warehouse_id}`}
                    className="flex items-center justify-between rounded-xl border border-border/60 bg-background/80 px-3 py-1.5 text-xs"
                  >
                    <span className="font-semibold text-foreground">{b.name_ar}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {b.bags_balance > 0 && `${b.bags_balance} ${isAr ? "شوال" : "bags"}`}
                      {b.bags_balance > 0 && b.kg_balance > 0 && " — "}
                      {b.kg_balance > 0 && `${b.kg_balance} ${isAr ? "كجم" : "kg"}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ─── Activity Section with Filter Tabs ─── */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
              <div className="flex items-center gap-2">
                <Clock className="size-4 text-primary" />
                <h3 className="text-sm font-bold text-foreground">
                  {isAr ? "سجل الفواتير وسندات السداد" : "Invoices & Receipts Activity"}
                </h3>
              </div>
              <div className="flex items-center gap-1 rounded-xl border border-border/70 bg-card p-0.5">
                {(
                  [
                    { key: "all", ar: "الكل", en: "All", count: activity.length },
                    { key: "invoices", ar: "فواتير", en: "Invoices", count: invoices.length },
                    { key: "payments", ar: "سندات", en: "Receipts", count: payments.length },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                      tab === t.key
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {isAr ? t.ar : t.en} ({t.count})
                  </button>
                ))}
              </div>
            </div>

            {/* List */}
            {displayedItems.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground rounded-2xl border border-dashed border-border/80">
                {isAr
                  ? "لا توجد حركات مسجلة لهذا العميل حتى الآن"
                  : "No records for this customer yet"}
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[460px] overflow-y-auto pe-1">
                {displayedItems.map((item) => {
                  const isSale = item.kind === "sale";
                  const statusTone =
                    item.paymentStatus === "paid"
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                      : item.paymentStatus === "partial"
                        ? "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                        : item.paymentStatus === "zero"
                          ? "border-border bg-muted text-muted-foreground"
                          : "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300";
                  const statusText =
                    item.paymentStatus === "paid"
                      ? isAr
                        ? "مسددة بالكامل"
                        : "Paid"
                      : item.paymentStatus === "partial"
                        ? isAr
                          ? "مسدد جزئياً"
                          : "Partially paid"
                        : item.paymentStatus === "zero"
                          ? isAr
                            ? "صفرية"
                            : "Zero"
                          : isAr
                            ? "غير مسددة"
                            : "Unpaid";

                  return (
                    <article
                      key={item.id}
                      className={`overflow-hidden rounded-2xl border bg-card transition hover:border-primary/40 ${
                        isSale ? "border-border/80" : "border-emerald-500/25 bg-emerald-500/[0.02]"
                      }`}
                    >
                      {/* Item Header */}
                      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div
                            className={`grid size-8 shrink-0 place-items-center rounded-xl ${
                              isSale
                                ? "bg-primary/10 text-primary border border-primary/20"
                                : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border border-emerald-500/20"
                            }`}
                          >
                            {isSale ? (
                              <Receipt className="size-4" />
                            ) : (
                              <CreditCard className="size-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-foreground">
                              {item.label}
                            </p>
                            <p className="font-mono text-[10px] text-muted-foreground">
                              <Ltr>{formatFormalDate(item.date, { isRtl: isAr })}</Ltr>
                            </p>
                          </div>
                        </div>

                        {isSale ? (
                          <span
                            className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusTone}`}
                          >
                            {statusText}
                          </span>
                        ) : (
                          <span className="font-mono text-xs font-black tabular-nums text-emerald-600 dark:text-emerald-300">
                            +<Ltr>{money(item.amount)}</Ltr>
                          </span>
                        )}
                      </div>

                      {/* Item Details */}
                      <div className="border-t border-border/50 bg-muted/10 px-3.5 py-2 text-xs">
                        {isSale ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-muted-foreground">
                                {isAr ? "إجمالي الفاتورة:" : "Total:"}
                              </span>
                              <span className="font-mono font-bold text-foreground">
                                <Ltr>{money(item.amount)}</Ltr>
                              </span>
                            </div>
                            <div className="flex items-center gap-2.5 font-mono text-[11px]">
                              <span className="text-emerald-600 dark:text-emerald-300">
                                {isAr ? "مسدد:" : "Paid:"}{" "}
                                <b>
                                  <Ltr>{money(item.paid ?? 0)}</Ltr>
                                </b>
                              </span>
                              <span className="text-muted-foreground/40">•</span>
                              <span className="text-amber-600 dark:text-amber-300">
                                {isAr ? "متبقي:" : "Due:"}{" "}
                                <b>
                                  <Ltr>{money(item.remaining ?? 0)}</Ltr>
                                </b>
                              </span>
                            </div>
                          </div>
                        ) : item.appliedInvoices && item.appliedInvoices.length > 0 ? (
                          /* الحاوية المجمعة للفواتير المسددة بهذا السند */
                          <div className="space-y-1.5">
                            <p className="text-[10px] font-bold text-muted-foreground">
                              {isAr
                                ? "الفواتير التي تم سدادها بواسطة هذا السند:"
                                : "Invoices settled by this receipt:"}
                            </p>
                            <div className="space-y-1 rounded-xl border border-border/60 bg-background/80 p-2">
                              {item.appliedInvoices.map((inv, idx) => (
                                <div
                                  key={idx}
                                  className="flex items-center justify-between text-[11px]"
                                >
                                  <span className="font-mono font-bold text-foreground flex items-center gap-1">
                                    <Receipt className="size-3 text-primary" />
                                    <span>
                                      {isAr ? "فاتورة" : "Invoice"} {inv.invoiceNumber}
                                    </span>
                                  </span>
                                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-300">
                                    <Ltr>{money(inv.amount)}</Ltr>
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-muted-foreground text-[10px]">
                              {item.invoiceNumber
                                ? isAr
                                  ? `سداد مخصص للفاتورة ${item.invoiceNumber}`
                                  : `Settlement for invoice ${item.invoiceNumber}`
                                : isAr
                                  ? "تحصيل نقدي بالخزينة"
                                  : "Cash treasury receipt"}
                            </span>
                            <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-300">
                              <Ltr>{money(item.amount)}</Ltr>
                            </span>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface CustomerQuickViewSheetProps {
  customer: CustomerDetailRecord;
  balance: number;
  lang: "ar" | "en";
  onClose: () => void;
  onOpenProfile: () => void;
}

export function CustomerQuickViewSheet({
  customer,
  balance,
  lang,
  onClose,
  onOpenProfile,
}: CustomerQuickViewSheetProps) {
  const isAr = lang === "ar";
  const creditLimit = Number(customer.credit_limit) || 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={isAr ? `ملخص العميل ${customer.name}` : `${customer.name} summary`}
        className="flex h-full w-full max-w-md flex-col border-s border-border/70 bg-background shadow-2xl animate-in slide-in-from-right duration-200"
        dir={isAr ? "rtl" : "ltr"}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-border/70 px-5 py-4">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-bold text-foreground">
              {isAr ? "ملخص العميل" : "Customer summary"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid size-9 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            aria-label={isAr ? "إغلاق" : "Close"}
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <section className="flex items-center gap-3">
            <PartyAvatar name={customer.name} className="size-14 shrink-0 text-lg" />
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-lg font-bold text-foreground">{customer.name}</h3>
              <span
                className={`mt-1 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                  customer.is_active
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "border-border bg-muted text-muted-foreground"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${customer.is_active ? "bg-emerald-500" : "bg-muted-foreground"}`}
                />
                {customer.is_active ? (isAr ? "نشط" : "Active") : isAr ? "غير نشط" : "Inactive"}
              </span>
            </div>
          </section>

          <section
            className={`rounded-xl border p-4 ${
              balance > 0
                ? "border-amber-500/25 bg-amber-500/5"
                : balance < 0
                  ? "border-emerald-500/25 bg-emerald-500/5"
                  : "border-border/70 bg-card"
            }`}
          >
            <p className="text-xs font-medium text-muted-foreground">
              {balance > 0
                ? isAr
                  ? "المستحق على العميل"
                  : "Amount due"
                : balance < 0
                  ? isAr
                    ? "رصيد دائن للعميل"
                    : "Customer credit"
                  : isAr
                    ? "الرصيد الحالي"
                    : "Current balance"}
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-foreground">
              <Ltr>{money(Math.abs(balance))}</Ltr>
            </p>
          </section>

          <section className="divide-y divide-border/60 rounded-xl border border-border/70 bg-card px-4">
            {customer.phone && (
              <div className="flex items-center gap-3 py-3 text-sm">
                <Phone className="size-4 shrink-0 text-primary" />
                <Ltr>{customer.phone}</Ltr>
              </div>
            )}
            {customer.email && (
              <div className="flex min-w-0 items-center gap-3 py-3 text-sm">
                <Mail className="size-4 shrink-0 text-primary" />
                <span className="truncate">{customer.email}</span>
              </div>
            )}
            {customer.address && (
              <div className="flex min-w-0 items-center gap-3 py-3 text-sm">
                <MapPin className="size-4 shrink-0 text-primary" />
                <span className="truncate">{customer.address}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 py-3 text-sm">
              <span className="text-muted-foreground">{isAr ? "حد الائتمان" : "Credit limit"}</span>
              <span className="font-mono font-semibold text-foreground">
                <Ltr>{money(creditLimit)}</Ltr>
              </span>
            </div>
          </section>

          {customer.notes && (
            <p className="rounded-xl border border-border/70 bg-muted/30 p-3 text-sm leading-relaxed text-muted-foreground">
              {customer.notes}
            </p>
          )}
        </div>

        <footer className="border-t border-border/70 p-4">
          <button
            type="button"
            onClick={onOpenProfile}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2"
          >
            <Eye className="size-4" />
            {isAr ? "عرض الملف الشخصي الكامل" : "View full profile"}
          </button>
        </footer>
      </aside>
    </div>
  );
}
