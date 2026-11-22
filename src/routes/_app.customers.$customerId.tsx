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
  ArrowDownToLine,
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
import { CustomerRefundDialog } from "@/components/customers/customer-refund-dialog";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { useModules } from "@/lib/modules";
import { Button } from "@/components/ui/button";
import { CustomerMovementsPanel } from "@/components/customers/customer-movements-panel";
import {
  loadCustomerMovements,
  type CustomerMovement,
} from "@/lib/statements/adapters/customer-movements";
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
  const [refundOpen, setRefundOpen] = useState(false);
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

  // ─── حركات العميل الموحّدة: الفواتير والسندات والرصيد الافتتاحي ───
  const { data: ledgerData, isLoading: loadingActivity } = useQuery({
    queryKey: ["customer-movements", customerId],
    queryFn: () => loadCustomerMovements(customerId),
    staleTime: 0,
  });
  const activity: CustomerMovement[] = ledgerData?.movements ?? [];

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
      queryKey: ["customer-movements", customerId],
      mode: "invalidate",
      debounceMs: 100,
    },
    queryClient,
  );
  useRealtimeTable<{ id: string }>(
    {
      table: "customer_payments",
      filter: `customer_id=eq.${customerId}`,
      queryKey: ["customer-movements", customerId],
      mode: "invalidate",
      debounceMs: 100,
    },
    queryClient,
  );
  // الرصيد الافتتاحي وتسوية الدفعة المقدمة يُكتبان في الدفتر مباشرة.
  useRealtimeTable<{ id: string }>(
    {
      table: "customer_ledger",
      filter: `customer_id=eq.${customerId}`,
      queryKey: ["customer-movements", customerId],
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
    const invoices = activity.filter((row) => row.kind === "invoice");
    const receipts = activity.filter((row) => row.kind === "receipt");
    /*
     * «المشتريات» = إجمالي كل فواتير العميل نقدًا وآجلًا. سابقًا كانت تُحسب
     * من `sales_invoices.total` بينما «المدفوعات» من جدول السندات الذي لا
     * يحتوي الدفع الفوري، فيبدو كل عميل نقدي مدينًا. الآن الطرفان من نفس
     * المصدر (الدفتر) ولنفس المستندات.
     */
    const totalInvoiced = invoices.reduce((sum, row) => sum + row.amount, 0);
    /*
     * «المحصل» = كل ما خفّض ذمة العميل داخل سجل فواتيره: ما دُفع على الفواتير
     * (نقدًا أو تحويلًا) + ما استُهلك من رصيد دائن + السندات المستقلة.
     */
    const invoicePaid = invoices.reduce(
      (sum, row) => sum + (row.invoice?.paid ?? row.credit),
      0,
    );
    const receiptPaid = receipts.reduce((sum, row) => sum + row.amount, 0);
    // `invoice.paid` already includes receipts later applied to invoices. Adding
    // the receipt rows again would double count those payments.
    const totalPaid = invoicePaid;
    const totalRemaining = invoices.reduce((sum, row) => sum + (row.invoice?.remaining ?? 0), 0);
    const opening = activity.filter((row) => row.kind === "opening");
    const openingDebit = opening.reduce((sum, row) => sum + row.debit, 0);
    const openingCredit = opening.reduce((sum, row) => sum + row.credit, 0);
    const lastActivity = activity.length > 0 ? activity[activity.length - 1].occurredAt : null;
    const avgInvoice = invoices.length > 0 ? totalInvoiced / invoices.length : 0;
    const ledgerRow = ledgerIndex.get(customerId);
    /*
     * الرصيد من الدفتر مباشرة (مصدر الحقيقة)؛ ونصف تمهيدي من customers.balance
     * قبل وصول ملخص الذمم حتى لا تظهر البطاقة صفرًا لحظة التحميل.
     */
    const balance =
      ledgerData !== undefined
        ? ledgerData.ledgerBalance
        : ledgerRow
          ? ledgerRow.ledgerBalance
          : Number(customer?.balance ?? 0);
    return {
      invoices,
      receipts,
      totalInvoiced,
      totalPaid,
      invoicePaid,
      receiptPaid,
      totalRemaining,
      openingDebit,
      openingCredit,
      hasOpening: opening.length > 0,
      lastActivity,
      avgInvoice,
      balance,
    };
  }, [activity, ledgerData, ledgerIndex, customerId, customer]);

  const creditLimit = Number(customer?.credit_limit) || 0;
  const balance = stats.balance;
  const isOverCredit = creditLimit > 0 && balance > creditLimit;
  const creditUsage =
    creditLimit > 0 ? Math.min(100, Math.max(0, (balance / creditLimit) * 100)) : 0;
  /**
   * الرصيد الدائن = ما للمنشأة عند العميل (دفعة مقدمة / فائض سداد)، وتمثّله
   * قيمة الرصيد السالبة في الدفتر أو في بطاقة العميل. هذا هو المبلغ القابل
   * للاسترداد نقداً (سحب) أو للخصم التلقائي عند بيع آجل من نقطة البيع.
   */
  const creditBalance = Math.max(0, -balance);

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
            {creditBalance > 0 && (
              <button
                type="button"
                onClick={() => setRefundOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-700 transition hover:bg-amber-500/20 active:scale-95 dark:text-amber-300"
                title={
                  isAr
                    ? "سحب الرصيد الدائن للعميل نقداً أو تحويلاً — أو سيُخصم تلقائياً عند بيعه بالأجل"
                    : "Pay out the customer's credit balance, or it is applied automatically on credit sales"
                }
              >
                <ArrowDownToLine className="size-4" />
                {isAr ? "استرداد الرصيد" : "Refund credit"}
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
      <CustomerRefundDialog
        open={refundOpen}
        onOpenChange={setRefundOpen}
        customerId={customer.id}
        customerName={customer.name || ""}
        creditBalance={creditBalance}
      />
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
          label={isAr ? "المسدّد على الفواتير" : "Paid on invoices"}
          value={toSystemDigits(money(stats.totalPaid))}
          hint={
            isAr
              ? `${stats.receipts.length} سند قبض مسجل؛ يشمل المسدد النقدي والآجل`
              : `${stats.receipts.length} receipts recorded; includes cash and credit payments`
          }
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

      {/* ═══ سجل الفواتير والسندات والرصيد الافتتاحي ═══ */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-primary" />
            <h2 className="text-sm font-bold text-foreground">
              {isAr
                ? "سجل الفواتير والسندات والرصيد الافتتاحي"
                : "Invoices, Receipts & Opening Balance"}
            </h2>
          </div>
          {stats.hasOpening && (
            <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 font-mono text-[10px] font-bold text-sky-700 dark:text-sky-300">
              {isAr ? "رصيد افتتاحي: " : "Opening: "}
              <Ltr>{money(stats.openingDebit - stats.openingCredit)}</Ltr>
            </span>
          )}
        </div>

        {loadingActivity ? (
          <div className="grid place-items-center py-12">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <CustomerMovementsPanel movements={activity} isAr={isAr} />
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
