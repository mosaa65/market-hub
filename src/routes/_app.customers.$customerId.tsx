import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Wallet,
  Receipt,
  CreditCard,
  FileText,
  ShoppingCart,
  Pencil,
  Phone,
  Mail,
  MapPin,
  Calendar,
  UserCheck,
  UserX,
  ShieldAlert,
  Clock,
  Star,
  Package,
  Sparkles,
  TrendingUp,
  TrendingDown,
  Wheat,
  ExternalLink,
  Loader2,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits, formatSystemNumber } from "@/lib/format-preferences";
import { useDebtIndex } from "@/hooks/use-debts-overview";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { Ltr } from "@/components/ltr-value";
import { CustomerCommunicationMenu } from "@/components/communication/customer-communication-menu";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { useModules } from "@/lib/modules";
import { Button } from "@/components/ui/button";
import {
  fetchCustodyBalances,
  fetchCustodyServiceMoney,
  type CustodyBalance,
  type CustodyMoneyRow,
} from "@/lib/milling";

export const Route = createFileRoute("/_app/customers/$customerId")({
  head: () => ({ meta: [{ title: "ملف العميل — فورتيكس ERP" }] }),
  component: CustomerProfilePage,
});

interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes?: string | null;
  credit_limit: number;
  balance: number;
  loyalty_points: number;
  is_active: boolean;
  created_at: string;
}

interface ActivityItem {
  id: string;
  label: string;
  date: string;
  amount: number;
  kind: "sale" | "payment";
  invoiceNumber?: string;
  paid?: number;
  remaining?: number;
  paymentStatus?: "paid" | "partial" | "unpaid" | "zero";
  appliedInvoices?: Array<{ invoiceNumber: string; amount: number }>;
}

function CustomerProfilePage() {
  const { customerId } = Route.useParams();
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const { isModuleEnabled } = useModules();
  const { index: ledgerIndex } = useDebtIndex("customer");
  const [tab, setTab] = useState<"all" | "invoices" | "payments">("all");
  const queryClient = useQueryClient();

  // ─── بيانات العميل ───
  const { data: customer, isLoading: loadingCustomer } = useQuery({
    queryKey: ["customer", customerId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("*")
        .eq("id", customerId)
        .single();
      if (error) throw error;
      return data as Customer;
    },
    staleTime: 0,
  });

  // ─── الفواتير وسندات القبض ───
  const { data: activity = [], isLoading: loadingActivity } = useQuery({
    queryKey: ["customer-activity", customerId],
    queryFn: async (): Promise<ActivityItem[]> => {
      const [sales, payments] = await Promise.all([
        supabase
          .from("sales_invoices")
          .select("id,invoice_number,created_at,total,paid,payment_status,status")
          .eq("customer_id", customerId)
          .order("created_at", { ascending: false }),
        supabase
          .from("customer_payments")
          .select("id,payment_date,amount,invoice_id,note")
          .eq("customer_id", customerId)
          .order("payment_date", { ascending: false }),
      ]);
      if (sales.error) throw sales.error;
      if (payments.error) throw payments.error;

      type SalesRow = {
        id: string;
        invoice_number: string | null;
        created_at: string;
        total: number;
        paid: number;
        status: string;
      };
      type PaymentRow = {
        id: string;
        payment_date: string;
        amount: number;
        invoice_id: string | null;
        note: string | null;
      };
      const salesRows = (sales.data ?? []) as unknown as SalesRow[];
      const paymentRows = (payments.data ?? []) as unknown as PaymentRow[];

      const invoiceById = new Map(salesRows.map((inv) => [inv.id, inv]));

      // توزيع الدفعات على الفواتير FIFO (نفس منطق قائمة العملاء)
      const sortedSalesAsc = [...salesRows]
        .filter((s) => s.status !== "cancelled" && s.status !== "returned")
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
        .map((s) => ({
          id: s.id,
          invoiceNumber: s.invoice_number || "—",
          remaining: Math.max(0, Number(s.total) || 0),
        }));

      const sortedPaymentsAsc = [...paymentRows].sort(
        (a, b) => new Date(a.payment_date).getTime() - new Date(b.payment_date).getTime(),
      );

      const appliedMap = new Map<string, Array<{ invoiceNumber: string; amount: number }>>();
      for (const p of sortedPaymentsAsc) {
        let rem = Number(p.amount) || 0;
        const applied: Array<{ invoiceNumber: string; amount: number }> = [];
        if (p.invoice_id) {
          const target = sortedSalesAsc.find((s) => s.id === p.invoice_id);
          if (target) {
            const take = Math.min(rem, target.remaining);
            if (take > 0.005) {
              target.remaining = Math.round((target.remaining - take) * 100) / 100;
              rem = Math.round((rem - take) * 100) / 100;
              applied.push({ invoiceNumber: target.invoiceNumber, amount: take });
            }
          }
        }
        for (const inv of sortedSalesAsc) {
          if (rem <= 0.005) break;
          if (inv.remaining <= 0.005) continue;
          const take = Math.min(rem, inv.remaining);
          if (take <= 0.005) continue;
          inv.remaining = Math.round((inv.remaining - take) * 100) / 100;
          rem = Math.round((rem - take) * 100) / 100;
          applied.push({ invoiceNumber: inv.invoiceNumber, amount: take });
        }
        appliedMap.set(p.id, applied);
      }

      return [
        ...salesRows.map((s) => ({
          id: `invoice:${s.id}`,
          label: `${isAr ? "فاتورة" : "Invoice"} ${s.invoice_number || "—"}`,
          date: s.created_at,
          amount: Number(s.total),
          kind: "sale" as const,
          invoiceNumber: s.invoice_number || undefined,
          paid: Math.max(0, Number(s.paid) || 0),
          remaining: Math.max(0, (Number(s.total) || 0) - (Number(s.paid) || 0)),
          paymentStatus:
            (Number(s.total) || 0) <= 0
              ? ("zero" as const)
              : (Number(s.total) || 0) <= (Number(s.paid) || 0)
                ? ("paid" as const)
                : (Number(s.paid) || 0) > 0
                  ? ("partial" as const)
                  : ("unpaid" as const),
        })),
        ...paymentRows.map((p) => {
          const invoice = p.invoice_id ? invoiceById.get(p.invoice_id) : undefined;
          const applied = appliedMap.get(p.id) ?? [];
          return {
            id: `payment:${p.id}`,
            label: invoice
              ? `${isAr ? "سداد فاتورة" : "Payment for invoice"} ${invoice.invoice_number || "—"}`
              : isAr
                ? p.note?.includes("مقدمة")
                  ? "دفعة مقدمة للعميل"
                  : applied.length > 0
                    ? `سداد مجمع (${applied.length} فواتير)`
                    : "تحصيل نقدي عام"
                : p.note?.toLowerCase().includes("advance")
                  ? "Customer advance"
                  : applied.length > 0
                    ? `Batch payment (${applied.length} invoices)`
                    : "General receipt",
            date: p.payment_date,
            amount: Number(p.amount),
            kind: "payment" as const,
            invoiceNumber: invoice?.invoice_number || undefined,
            appliedInvoices: applied.length > 0 ? applied : undefined,
          };
        }),
      ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    },
    staleTime: 0,
  });

  useRealtimeTable<{ id: string }>(
    {
      table: "customers",
      filter: `id=eq.${customerId}`,
      queryKey: ["customer", customerId],
      mode: "invalidate",
    },
    queryClient,
  );
  useRealtimeTable<{ id: string }>(
    {
      table: "sales_invoices",
      filter: `customer_id=eq.${customerId}`,
      queryKey: ["customer-activity", customerId],
      mode: "invalidate",
      debounceMs: 100,
    },
    queryClient,
  );
  useRealtimeTable<{ id: string }>(
    {
      table: "customer_payments",
      filter: `customer_id=eq.${customerId}`,
      queryKey: ["customer-activity", customerId],
      mode: "invalidate",
      debounceMs: 100,
    },
    queryClient,
  );

  // ─── أمانات المطحنة ───
  const custodyEnabled = isModuleEnabled("milling_operations");
  const { data: custody = [] } = useQuery({
    queryKey: ["customer-custody", customerId],
    enabled: custodyEnabled && !!customer,
    queryFn: async (): Promise<CustodyBalance[]> => {
      const bal = await fetchCustodyBalances(customerId);
      return bal.filter((b) => b.bags_balance > 0 || b.kg_balance > 0);
    },
    staleTime: 30_000,
  });
  const { data: custodyMoney = [] } = useQuery({
    queryKey: ["customer-custody-money", customerId],
    enabled: custodyEnabled && !!customer,
    queryFn: async (): Promise<CustodyMoneyRow[]> =>
      (await fetchCustodyServiceMoney(customerId)).slice(0, 5),
    staleTime: 30_000,
  });

  // ─── إحصائيات ───
  const stats = useMemo(() => {
    const invoices = activity.filter((a) => a.kind === "sale");
    const payments = activity.filter((a) => a.kind === "payment");
    const totalInvoiced = invoices.reduce((s, a) => s + a.amount, 0);
    const totalPaid = payments.reduce((s, a) => s + a.amount, 0);
    const totalRemaining = invoices.reduce((s, a) => s + (a.remaining ?? 0), 0);
    const lastActivity = activity.length > 0 ? activity[0].date : null;
    const avgInvoice = invoices.length > 0 ? totalInvoiced / invoices.length : 0;
    const ledgerRow = ledgerIndex.get(customerId);
    const balance = ledgerRow ? ledgerRow.ledgerBalance : Number(customer?.balance ?? 0);
    return {
      invoices,
      payments,
      totalInvoiced,
      totalPaid,
      totalRemaining,
      lastActivity,
      avgInvoice,
      balance,
    };
  }, [activity, ledgerIndex, customerId, customer]);

  const creditLimit = Number(customer?.credit_limit) || 0;
  const balance = stats.balance;
  const isOverCredit = creditLimit > 0 && balance > creditLimit;
  const creditUsage =
    creditLimit > 0 ? Math.min(100, Math.max(0, (balance / creditLimit) * 100)) : 0;

  const invoicesShown =
    tab === "invoices" ? stats.invoices : tab === "payments" ? stats.payments : activity;

  if (loadingCustomer) {
    return (
      <div className="grid min-h-[60vh] place-items-center">
        <Loader2 className="size-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!customer) {
    return (
      <div className="grid min-h-[60vh] place-items-center space-y-3 text-center">
        <p className="text-sm text-muted-foreground">
          {isAr ? "لم يتم العثور على هذا العميل" : "Customer not found"}
        </p>
        <Button
          variant="outline"
          icon={<ArrowRight className="size-4" />}
          onClick={() => navigate({ to: "/customers" })}
        >
          {isAr ? "عودة لقائمة العملاء" : "Back to customers"}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-8" dir={isAr ? "rtl" : "ltr"}>
      {/* ═══ HERO: Banner + الصورة الدائرية الكبيرة (نفس أيقونة نقطة البيع) ═══ */}
      <div className="relative overflow-hidden rounded-3xl border border-border/70 shadow-xl">
        {/* الغلاف المتدرج */}
        <div className="relative h-36 sm:h-44 bg-gradient-to-l from-primary/40 via-primary/15 to-emerald-500/15">
          <div className="absolute inset-0 opacity-40 [background-image:radial-gradient(circle_at_20%_30%,rgba(255,255,255,0.25),transparent_45%),radial-gradient(circle_at_80%_70%,rgba(255,255,255,0.15),transparent_40%)]" />
          {/* blur زخرفي */}
          <div className="absolute -bottom-16 start-1/3 size-64 rounded-full bg-primary/20 blur-3xl pointer-events-none" />
          <button
            type="button"
            onClick={() => navigate({ to: "/customers" })}
            className="absolute top-4 start-4 z-10 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/20 px-3 py-1.5 text-xs font-bold text-white backdrop-blur transition hover:bg-black/35 active:scale-95"
          >
            <ArrowRight className="size-3.5" />
            {isAr ? "كل العملاء" : "All customers"}
          </button>
        </div>

        {/* الصورة الدائرية الكبيرة + الاسم */}
        <div className="relative -mt-16 sm:-mt-20 flex flex-col items-center px-4 pb-5 text-center">
          <div className="relative">
            <div
              className="absolute -inset-2 rounded-full bg-gradient-to-tr from-primary/40 to-emerald-500/40 blur-md opacity-70"
              aria-hidden
            />
            <PartyAvatar
              name={customer.name}
              className="relative size-32 sm:size-40 text-5xl sm:text-6xl ring-4 ring-background shadow-2xl"
            />
            <span
              className={`absolute bottom-1 end-1 grid size-9 place-items-center rounded-full border-4 border-background text-white shadow-lg ${
                customer.is_active ? "bg-emerald-500" : "bg-muted-foreground"
              }`}
              title={customer.is_active ? (isAr ? "نشط" : "Active") : isAr ? "غير نشط" : "Inactive"}
            >
              {customer.is_active ? <UserCheck className="size-4" /> : <UserX className="size-4" />}
            </span>
          </div>

          <h1 className="mt-4 text-2xl sm:text-3xl font-black text-foreground">{customer.name}</h1>

          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-bold ${
                customer.is_active
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                  : "border-border bg-muted text-muted-foreground"
              }`}
            >
              <Sparkles className="size-3" />
              {customer.is_active
                ? isAr
                  ? "عميل نشط"
                  : "Active customer"
                : isAr
                  ? "غير نشط"
                  : "Inactive"}
            </span>
            {isOverCredit && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/25 bg-rose-500/10 px-3 py-1 text-[11px] font-bold text-rose-600 dark:text-rose-300">
                <ShieldAlert className="size-3" />
                {isAr ? "تجاوز حد الائتمان" : "Over credit limit"}
              </span>
            )}
            {Number(customer.loyalty_points) > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-3 py-1 text-[11px] font-bold text-amber-600 dark:text-amber-300">
                <Star className="size-3" />
                {toSystemDigits(String(customer.loyalty_points))}{" "}
                {isAr ? "نقطة ولاء" : "loyalty pts"}
              </span>
            )}
          </div>

          {/* شرائح بيانات التواصل */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs">
            {customer.phone && (
              <a
                href={`tel:${customer.phone}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-3 py-1.5 font-mono transition hover:border-primary/40 hover:text-primary"
              >
                <Phone className="size-3.5 text-primary" />
                <Ltr>{customer.phone}</Ltr>
              </a>
            )}
            {customer.email && (
              <a
                href={`mailto:${customer.email}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-3 py-1.5 transition hover:border-primary/40 hover:text-primary"
              >
                <Mail className="size-3.5 text-primary" />
                <span className="max-w-[220px] truncate">{customer.email}</span>
              </a>
            )}
            {customer.address && (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-3 py-1.5">
                <MapPin className="size-3.5 text-primary" />
                <span className="max-w-[240px] truncate">{customer.address}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-3 py-1.5 text-[11px]">
              <Calendar className="size-3.5 text-muted-foreground" />
              <span>
                {isAr ? "عميل منذ" : "Customer since"}{" "}
                <Ltr>{formatFormalDate(customer.created_at, { isRtl: isAr })}</Ltr>
              </span>
            </span>
          </div>

          {customer.notes && (
            <p className="mt-3 max-w-lg rounded-2xl border border-border/40 bg-muted/20 p-3 text-xs italic text-muted-foreground">
              "{customer.notes}"
            </p>
          )}

          {/* أزرار الإجراءات السريعة */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <CustomerCommunicationMenu
              customer={{
                id: customer.id,
                name: customer.name,
                phone: customer.phone,
                balance,
                hasLedgerActivity: Boolean(
                  ledgerIndex.get(customer.id)?.lastMovementAt ||
                  balance !== 0 ||
                  activity.length > 0,
                ),
              }}
              onSelectStatementPdf={() =>
                navigate({
                  to: "/statements/$entityType",
                  params: { entityType: "customer" },
                  search: { customerId: customer.id } as never,
                })
              }
              onSelectStatementExcel={() =>
                navigate({
                  to: "/statements/$entityType",
                  params: { entityType: "customer" },
                  search: { customerId: customer.id } as never,
                })
              }
              trigger={
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2 text-xs font-bold text-emerald-600 transition hover:bg-emerald-500/25 active:scale-95 dark:text-emerald-300"
                >
                  <WhatsAppIcon className="size-4" />
                  {isAr ? "واتساب" : "WhatsApp"}
                </button>
              }
            />
            <button
              type="button"
              onClick={() =>
                navigate({
                  to: "/statements/$entityType",
                  params: { entityType: "customer" },
                  search: { customerId: customer.id } as never,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-4 py-2 text-xs font-bold text-foreground transition hover:border-primary/40 hover:bg-surface-2 active:scale-95"
            >
              <FileText className="size-4 text-primary" />
              {isAr ? "كشف الحساب" : "Statement"}
            </button>
            {isModuleEnabled("payments") && (
              <button
                type="button"
                onClick={() =>
                  navigate({
                    to: "/debts",
                    search: { customerId: customer.id } as never,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-primary/25 bg-primary/10 px-4 py-2 text-xs font-bold text-primary transition hover:bg-primary/20 active:scale-95"
              >
                <Wallet className="size-4" />
                {isAr ? "سند قبض / تحصيل" : "New receipt"}
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate({ to: "/pos", search: { customerId: customer.id } as never })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-4 py-2 text-xs font-bold text-foreground transition hover:border-primary/40 hover:bg-surface-2 active:scale-95"
            >
              <ShoppingCart className="size-4 text-primary" />
              {isAr ? "بيع جديد (نقطة البيع)" : "New POS sale"}
            </button>
            <button
              type="button"
              onClick={() => navigate({ to: "/customers", search: { edit: customer.id } as never })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-4 py-2 text-xs font-bold text-muted-foreground transition hover:border-primary/40 hover:text-foreground active:scale-95"
            >
              <Pencil className="size-4" />
              {isAr ? "تعديل البيانات" : "Edit"}
            </button>
          </div>
        </div>
      </div>

      {/* ═══ بطاقات المؤشرات المالية ═══ */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-6">
        {/* الرصيد */}
        <div
          className={`col-span-2 rounded-2xl border p-4 shadow-sm transition sm:col-span-2 ${
            balance > 0
              ? "border-amber-500/30 bg-gradient-to-br from-amber-500/15 via-amber-500/5 to-transparent"
              : balance < 0
                ? "border-emerald-500/30 bg-gradient-to-br from-emerald-500/15 via-emerald-500/5 to-transparent"
                : "border-border/70 bg-card"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              {balance > 0
                ? isAr
                  ? "المستحق على العميل"
                  : "Due from customer"
                : balance < 0
                  ? isAr
                    ? "رصيد دائن للعميل"
                    : "Customer credit"
                  : isAr
                    ? "الحساب خالص"
                    : "Settled"}
            </span>
            {balance >= 0 ? (
              <TrendingUp
                className={`size-4 ${balance > 0 ? "text-amber-500" : "text-muted-foreground"}`}
              />
            ) : (
              <TrendingDown className="size-4 text-emerald-500" />
            )}
          </div>
          <p
            className={`mt-1 font-mono text-2xl font-black tabular-nums ${
              balance > 0
                ? "text-amber-600 dark:text-amber-300"
                : balance < 0
                  ? "text-emerald-600 dark:text-emerald-300"
                  : "text-foreground"
            }`}
          >
            <Ltr>{money(Math.abs(balance))}</Ltr>
          </p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            {balance > 0
              ? isAr
                ? "مطلوب سداده"
                : "Outstanding"
              : balance < 0
                ? isAr
                  ? "دفعة فائضة مقدمة"
                  : "Prepaid advance"
                : isAr
                  ? "لا توجد مستحقات"
                  : "No dues"}
          </p>

          {/* شريط استخدام الائتمان */}
          {creditLimit > 0 && (
            <div className="mt-3 space-y-1">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>{isAr ? "حد الائتمان" : "Credit limit"}:</span>
                <span className="font-mono">
                  <Ltr>{money(creditLimit)}</Ltr>
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full rounded-full transition-all ${
                    isOverCredit
                      ? "bg-rose-500"
                      : creditUsage > 70
                        ? "bg-amber-500"
                        : "bg-emerald-500"
                  }`}
                  style={{ width: `${creditUsage}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <StatCard
          icon={<Receipt className="size-4 text-primary" />}
          label={isAr ? "إجمالي الفواتير" : "Invoiced"}
          value={toSystemDigits(money(stats.totalInvoiced))}
          hint={`${stats.invoices.length} ${isAr ? "فاتورة" : "invoices"}`}
        />
        <StatCard
          icon={<CreditCard className="size-4 text-emerald-500" />}
          label={isAr ? "إجمالي التحصيلات" : "Collected"}
          value={toSystemDigits(money(stats.totalPaid))}
          hint={`${stats.payments.length} ${isAr ? "سند قبض" : "receipts"}`}
          tone="emerald"
        />
        <StatCard
          icon={<Wallet className="size-4 text-amber-500" />}
          label={isAr ? "المتبقي على الفواتير" : "Open dues"}
          value={toSystemDigits(money(stats.totalRemaining))}
          hint={isAr ? "مجموع أرصدة الفواتير" : "Sum of invoice remainders"}
          tone="amber"
        />
        <StatCard
          icon={<Clock className="size-4 text-sky-500" />}
          label={isAr ? "متوسط الفاتورة" : "Avg. invoice"}
          value={toSystemDigits(money(stats.avgInvoice))}
          hint={
            stats.lastActivity
              ? `${isAr ? "آخر حركة" : "Last:"} ${formatFormalDate(stats.lastActivity, { isRtl: isAr })}`
              : isAr
                ? "لا حركات بعد"
                : "No activity yet"
          }
          tone="sky"
        />
      </div>

      {/* تنبيه الرصيد الدائن */}
      {balance < 0 && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-sky-500/25 bg-sky-500/10 p-3.5 text-xs text-sky-800 dark:text-sky-200">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-sky-500" />
          <p className="leading-relaxed">
            {isAr
              ? "العميل يملك رصيداً دائناً. أي مبيعات آجلة جديدة ستُخصم من هذا الرصيد تلقائياً، والفائض يبقى رصيداً على الحساب."
              : "Customer holds prepaid credit. New credit sales draw against it automatically; any surplus stays on account."}
          </p>
        </div>
      )}

      {/* ═══ أمانات المطحنة ═══ */}
      {custodyEnabled && (custody.length > 0 || custodyMoney.length > 0) && (
        <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wheat className="size-4 text-amber-500" />
              <span className="text-sm font-bold text-foreground">
                {isAr ? "أمانات الطحن العينية" : "Milling Custody"}
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                navigate({
                  to: "/milling/customer-statement",
                  search: { customerId: customer.id } as never,
                })
              }
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-bold text-amber-600 transition hover:bg-amber-500/20 dark:text-amber-300"
            >
              {isAr ? "كشف الأمانات الكامل" : "Full custody statement"}
              <ExternalLink className="size-3" />
            </button>
          </div>
          {custody.length > 0 && (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {custody.map((b) => (
                <div
                  key={`${b.item_id}-${b.warehouse_id}`}
                  className="flex items-center justify-between rounded-xl border border-border/60 bg-background/80 px-3 py-2 text-xs"
                >
                  <span className="flex items-center gap-1.5 font-bold text-foreground">
                    <Package className="size-3.5 text-amber-500" />
                    {b.name_ar}
                  </span>
                  <span className="flex items-center gap-2 font-mono text-[11px]">
                    {b.bags_balance > 0 && (
                      <span className="text-foreground">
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
            <div className="mt-2 space-y-1.5">
              <p className="text-[11px] font-semibold text-muted-foreground">
                {isAr ? "أحدث فواتير الأجور" : "Latest service invoices"}
              </p>
              {custodyMoney.map((m) => (
                <div
                  key={m.custody_entry_id}
                  className="flex items-center justify-between rounded-xl border border-border/60 bg-background/80 px-3 py-2 text-xs"
                >
                  <span className="font-bold text-foreground">
                    {m.invoice_number}
                    <span className="ms-2 text-[10px] font-normal text-muted-foreground">
                      {m.status}
                    </span>
                  </span>
                  <span className="font-mono text-[11px] text-foreground">
                    {toSystemDigits(formatSystemNumber(Number(m.total), { decimals: 2 }))}
                    {m.outstanding > 0 && (
                      <span className="ms-2 text-amber-600 dark:text-amber-300">
                        (
                        {toSystemDigits(formatSystemNumber(Number(m.outstanding), { decimals: 2 }))}{" "}
                        {isAr ? "متبقٍ" : "due"})
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ═══ سجل الفواتير والتحصيلات ═══ */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-primary" />
            <h2 className="text-sm font-bold text-foreground">
              {isAr ? "سجل الفواتير وسندات السداد الكامل" : "Invoices & Receipts History"}
            </h2>
          </div>
          <div className="flex items-center gap-1 rounded-xl border border-border/70 bg-card p-0.5">
            {(
              [
                { key: "all", ar: "الكل", en: "All", count: activity.length },
                { key: "invoices", ar: "فواتير", en: "Invoices", count: stats.invoices.length },
                { key: "payments", ar: "سندات", en: "Receipts", count: stats.payments.length },
              ] as const
            ).map((tb) => (
              <button
                key={tb.key}
                type="button"
                onClick={() => setTab(tb.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  tab === tb.key
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {isAr ? tb.ar : tb.en} ({tb.count})
              </button>
            ))}
          </div>
        </div>

        {loadingActivity ? (
          <div className="grid place-items-center py-12">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : invoicesShown.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/80 py-14 text-center text-xs text-muted-foreground">
            {isAr ? "لا توجد حركات مسجلة لهذا العميل حتى الآن" : "No records for this customer yet"}
          </div>
        ) : (
          <div className="space-y-2.5">
            {invoicesShown.map((item) => {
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
                      ? "مسددة جزئياً"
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
                  className={`overflow-hidden rounded-2xl border bg-card transition hover:border-primary/40 hover:shadow-md ${
                    isSale ? "border-border/80" : "border-emerald-500/25 bg-emerald-500/[0.03]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={`grid size-10 shrink-0 place-items-center rounded-xl border ${
                          isSale
                            ? "border-primary/20 bg-primary/10 text-primary"
                            : "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                        }`}
                      >
                        {isSale ? (
                          <Receipt className="size-4.5" />
                        ) : (
                          <CreditCard className="size-4.5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-foreground">{item.label}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          <Ltr>{formatFormalDate(item.date, { isRtl: isAr })}</Ltr>
                        </p>
                      </div>
                    </div>
                    {isSale ? (
                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusTone}`}
                      >
                        {statusText}
                      </span>
                    ) : (
                      <span className="shrink-0 font-mono text-sm font-black tabular-nums text-emerald-600 dark:text-emerald-300">
                        +<Ltr>{money(item.amount)}</Ltr>
                      </span>
                    )}
                  </div>

                  <div className="border-t border-border/50 bg-muted/10 px-4 py-2.5 text-xs">
                    {isSale ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-muted-foreground">
                            {isAr ? "إجمالي الفاتورة:" : "Total:"}
                          </span>
                          <span className="font-mono font-black text-foreground">
                            <Ltr>{money(item.amount)}</Ltr>
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px]">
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
                      <div className="space-y-1.5">
                        <p className="text-[10px] font-bold text-muted-foreground">
                          {isAr
                            ? "الفواتير التي سُددت بهذا السند:"
                            : "Invoices settled by this receipt:"}
                        </p>
                        <div className="space-y-1 rounded-xl border border-border/60 bg-background/80 p-2">
                          {item.appliedInvoices.map((inv, idx) => (
                            <div
                              key={idx}
                              className="flex items-center justify-between text-[11px]"
                            >
                              <span className="flex items-center gap-1 font-mono font-bold text-foreground">
                                <Receipt className="size-3 text-primary" />
                                {isAr ? "فاتورة" : "Invoice"} {inv.invoiceNumber}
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
  );
}

/* ─── بطاقة إحصائية صغيرة ─── */
function StatCard({
  icon,
  label,
  value,
  hint,
  tone = "default",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "emerald" | "amber" | "sky";
}) {
  const valueTone =
    tone === "emerald"
      ? "text-emerald-600 dark:text-emerald-300"
      : tone === "amber"
        ? "text-amber-600 dark:text-amber-300"
        : tone === "sky"
          ? "text-sky-600 dark:text-sky-300"
          : "text-foreground";
  return (
    <div className="rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm transition hover:border-primary/30">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {label}
        </span>
        {icon}
      </div>
      <p className={`mt-1 font-mono text-lg font-black tabular-nums ${valueTone}`}>
        <Ltr>{value}</Ltr>
      </p>
      {hint && <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}
