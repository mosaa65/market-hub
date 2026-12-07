import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Wallet,
  Receipt,
  FileText,
  ShoppingCart,
  Pencil,
  Phone,
  Mail,
  MapPin,
  Calendar,
  Building2,
  Clock,
  Sparkles,
  TrendingUp,
  TrendingDown,
  Loader2,
  RotateCcw,
  ShieldCheck,
  CreditCard,
  Banknote,
  DollarSign,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { supplierMessage } from "@/lib/whatsapp-templates";
import { Ltr } from "@/components/ltr-value";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { isSystemCashSupplierName } from "@/components/contacts/supplier-form-dialog";
import { SupplierMovementsPanel } from "@/components/suppliers/supplier-movements-panel";
import { SupplierPaymentVoucherDialog } from "@/components/suppliers/supplier-payment-voucher-dialog";
import {
  loadSupplierMovements,
  type SupplierMovement,
} from "@/lib/statements/adapters/supplier-movements";

export const Route = createFileRoute("/_app/suppliers/$supplierId")({
  head: () => ({ meta: [{ title: "ملف المورد — فورتيكس ERP" }] }),
  component: SupplierProfilePage,
});

interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  balance: number;
  is_active: boolean;
  is_system?: boolean;
  system_key?: string | null;
  created_at: string;
}

function SupplierProfilePage() {
  const { supplierId } = Route.useParams();
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [paymentOpen, setPaymentOpen] = useState(false);

  // ─── بيانات المورد ───
  const { data: supplier, isLoading: loadingSupplier } = useQuery({
    queryKey: ["supplier", supplierId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("suppliers")
        .select("*")
        .eq("id", supplierId)
        .single();
      if (error) throw error;
      return data as Supplier;
    },
    staleTime: 0,
  });

  // ─── حركات المورد الموحّدة (فواتير، سندات، مرتجعات، تسويات) ───
  const { data: movementsData, isLoading: loadingActivity } = useQuery({
    queryKey: ["supplier-movements", supplierId],
    queryFn: () => loadSupplierMovements(supplierId),
    staleTime: 0,
  });

  const activity: SupplierMovement[] = movementsData?.movements ?? [];

  // ─── اشتراكات التحديث الفوري ───
  useRealtimeTable<{ id: string }>(
    {
      table: "suppliers",
      filter: `id=eq.${supplierId}`,
      queryKey: ["supplier", supplierId],
      mode: "invalidate",
    },
    queryClient,
  );
  useRealtimeTable<{ id: string }>(
    {
      table: "purchase_invoices",
      filter: `supplier_id=eq.${supplierId}`,
      queryKey: ["supplier-movements", supplierId],
      mode: "invalidate",
      debounceMs: 100,
    },
    queryClient,
  );
  useRealtimeTable<{ id: string }>(
    {
      table: "purchase_returns",
      filter: `supplier_id=eq.${supplierId}`,
      queryKey: ["supplier-movements", supplierId],
      mode: "invalidate",
      debounceMs: 100,
    },
    queryClient,
  );

  // ─── الإحصائيات والحسابات الدقيقة ───
  const stats = useMemo(() => {
    const invoices = activity.filter((row) => row.kind === "invoice");
    const payments = activity.filter((row) => row.kind === "payment");
    const returns = activity.filter((row) => row.kind === "return");

    const totalInvoiced =
      movementsData?.totalPurchases ?? invoices.reduce((sum, r) => sum + r.amount, 0);
    const totalPaid =
      movementsData?.totalPaid ?? invoices.reduce((sum, r) => sum + (r.invoice?.paid ?? 0), 0);
    const totalRemaining =
      movementsData?.totalRemaining ??
      invoices.reduce((sum, r) => sum + (r.invoice?.remaining ?? 0), 0);
    const totalReturns =
      movementsData?.totalReturns ?? returns.reduce((sum, r) => sum + r.amount, 0);

    const balance = Number(supplier?.balance ?? movementsData?.ledgerBalance ?? 0);
    const avgInvoice = invoices.length > 0 ? totalInvoiced / invoices.length : 0;
    const lastActivity = activity.length > 0 ? activity[0].occurredAt : null;

    return {
      invoices,
      payments,
      returns,
      totalInvoiced,
      totalPaid,
      totalRemaining,
      totalReturns,
      avgInvoice,
      balance,
      lastActivity,
    };
  }, [activity, movementsData, supplier]);

  const balance = stats.balance;
  /** الرصيد الدائن للمورد (مستحق له علينا) */
  const isPayable = balance > 0;
  /** دفعة مقدمة / فائض لصالحنا عند المورد */
  const isAdvance = balance < 0;

  const whatsAppMsg = useMemo(() => {
    if (!supplier) return "";
    return supplierMessage({
      name: supplier.name,
      balance: String(Math.abs(balance)),
      lang: isAr ? "ar" : "en",
    });
  }, [supplier, balance, isAr]);

  if (loadingSupplier) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Loader2 className="size-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!supplier) {
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <Building2 className="mx-auto size-12 text-muted-foreground" />
        <h2 className="mt-4 text-lg font-bold text-foreground">
          {isAr ? "المورد غير موجود" : "Supplier not found"}
        </h2>
        <button
          type="button"
          onClick={() => navigate({ to: "/suppliers" })}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
        >
          <ArrowRight className="size-4" />
          {isAr ? "العودة لدليل الموردين" : "Back to suppliers"}
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 pb-20 sm:p-6" dir={isAr ? "rtl" : "ltr"}>
      {/* ═══ ترويسة الرجوع والمورد ═══ */}
      <div>
        <button
          type="button"
          onClick={() => navigate({ to: "/suppliers" })}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-surface px-3 py-1.5 text-xs font-semibold text-muted-foreground transition hover:border-primary/40 hover:text-foreground active:scale-95"
        >
          <ArrowRight className="size-3.5" />
          <span>{isAr ? "كل الموردين والحسابات" : "All suppliers"}</span>
        </button>
      </div>

      {/* ═══ بطاقة البطل (Hero Card) ═══ */}
      <div className="relative overflow-hidden rounded-3xl border border-border/80 bg-gradient-to-b from-card via-card to-card/60 p-6 shadow-md">
        <div className="absolute -top-12 -start-12 size-48 rounded-full bg-primary/10 blur-3xl pointer-events-none" />
        <div className="absolute top-0 end-0 size-64 bg-radial from-primary/5 to-transparent pointer-events-none" />

        <div className="relative flex flex-col items-center text-center">
          {/* الصورة الرمزية والحالة */}
          <div className="relative">
            <PartyAvatar
              name={supplier.name}
              className="relative size-28 sm:size-36 text-4xl sm:text-5xl ring-4 ring-background shadow-xl"
            />
            <span
              className={`absolute bottom-0 end-0 grid size-8 sm:size-9 place-items-center rounded-full border-4 border-background text-white shadow-md ${
                supplier.is_active ? "bg-emerald-500" : "bg-muted-foreground"
              }`}
              title={supplier.is_active ? (isAr ? "نشط" : "Active") : isAr ? "غير نشط" : "Inactive"}
            >
              <Building2 className="size-4" />
            </span>
          </div>

          <h1 className="mt-4 text-2xl sm:text-3xl font-black text-foreground">{supplier.name}</h1>

          {/* وسوم الحالة والصفة */}
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-bold ${
                supplier.is_active
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                  : "border-border bg-muted text-muted-foreground"
              }`}
            >
              <Sparkles className="size-3" />
              {supplier.is_active
                ? isAr
                  ? "مورد نشط"
                  : "Active supplier"
                : isAr
                  ? "غير نشط"
                  : "Inactive"}
            </span>

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-bold ${
                isPayable
                  ? "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                  : isAdvance
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                    : "border-border bg-muted text-muted-foreground"
              }`}
            >
              {isPayable
                ? isAr
                  ? "مستحق له"
                  : "Payable"
                : isAdvance
                  ? isAr
                    ? "دفعة مقدمة"
                    : "Advance"
                  : isAr
                    ? "متزن"
                    : "Settled"}
            </span>

            {supplier.is_system && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/25 bg-sky-500/10 px-3 py-1 text-[11px] font-bold text-sky-600 dark:text-sky-300">
                <ShieldCheck className="size-3" />
                {isAr ? "مورد نقدي نظامي" : "System cash supplier"}
              </span>
            )}
          </div>

          {/* شرائح بيانات التواصل */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs">
            {supplier.phone && (
              <a
                href={`tel:${supplier.phone}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-3 py-1.5 font-mono transition hover:border-primary/40 hover:text-primary"
              >
                <Phone className="size-3.5 text-primary" />
                <Ltr>{supplier.phone}</Ltr>
              </a>
            )}
            {supplier.email && (
              <a
                href={`mailto:${supplier.email}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-3 py-1.5 transition hover:border-primary/40 hover:text-primary"
              >
                <Mail className="size-3.5 text-primary" />
                <span className="max-w-[220px] truncate">{supplier.email}</span>
              </a>
            )}
            {supplier.address && (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-3 py-1.5">
                <MapPin className="size-3.5 text-primary" />
                <span className="max-w-[240px] truncate">{supplier.address}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface/80 px-3 py-1.5 text-[11px]">
              <Calendar className="size-3.5 text-muted-foreground" />
              <span>
                {isAr ? "مورد منذ" : "Supplier since"}{" "}
                <Ltr>{formatFormalDate(supplier.created_at, { isRtl: isAr })}</Ltr>
              </span>
            </span>
          </div>

          {/* أزرار الإجراءات السريعة */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            {supplier.phone && <WhatsAppButton phone={supplier.phone} message={whatsAppMsg} />}
            <button
              type="button"
              onClick={() =>
                navigate({
                  to: "/statements/$entityType",
                  params: { entityType: "supplier" },
                  search: { supplierId: supplier.id } as never,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-4 py-2 text-xs font-bold text-foreground transition hover:border-primary/40 hover:bg-surface-2 active:scale-95"
            >
              <FileText className="size-4 text-primary" />
              {isAr ? "كشف حساب كامل" : "Statement"}
            </button>
            {!isSystemCashSupplierName(supplier.name) && (
              <button
                type="button"
                onClick={() => setPaymentOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 transition hover:bg-emerald-500/20 active:scale-95"
              >
                <Banknote className="size-4" />
                {isAr ? "سند صرف دفعة" : "New payment voucher"}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                navigate({
                  to: "/purchase-pos",
                  search: { supplierId: supplier.id } as never,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground transition hover:bg-primary/90 active:scale-95"
            >
              <ShoppingCart className="size-4" />
              {isAr ? "فاتورة شراء جديدة" : "New purchase"}
            </button>
            <button
              type="button"
              onClick={() =>
                navigate({
                  to: "/suppliers",
                  search: { edit: supplier.id } as never,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-4 py-2 text-xs font-bold text-muted-foreground transition hover:border-primary/40 hover:text-foreground active:scale-95"
            >
              <Pencil className="size-4" />
              {isAr ? "تعديل البيانات" : "Edit"}
            </button>
          </div>
        </div>
      </div>

      {/* ═══ بطاقات المؤشرات المالية (Financial KPI Cards) ═══ */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-6">
        {/* بطاقة الرصيد الرئيسي */}
        <div
          className={`col-span-2 rounded-2xl border p-4 shadow-sm transition sm:col-span-2 ${
            isPayable
              ? "border-amber-500/30 bg-gradient-to-br from-amber-500/15 via-amber-500/5 to-transparent"
              : isAdvance
                ? "border-emerald-500/30 bg-gradient-to-br from-emerald-500/15 via-emerald-500/5 to-transparent"
                : "border-border/70 bg-card"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              {isPayable
                ? isAr
                  ? "المستحق للمورد (علينا)"
                  : "Due to supplier"
                : isAdvance
                  ? isAr
                    ? "دفعة مقدمة (فائض لصالحنا)"
                    : "Advance to supplier"
                  : isAr
                    ? "الحساب متزن"
                    : "Settled"}
            </span>
            {balance !== 0 ? (
              isPayable ? (
                <TrendingUp className="size-4 text-amber-500" />
              ) : (
                <TrendingDown className="size-4 text-emerald-500" />
              )
            ) : null}
          </div>
          <p
            className={`mt-1 font-mono text-2xl font-black tabular-nums ${
              isPayable
                ? "text-amber-600 dark:text-amber-300"
                : isAdvance
                  ? "text-emerald-600 dark:text-emerald-300"
                  : "text-foreground"
            }`}
          >
            <Ltr>{money(Math.abs(balance))}</Ltr>
          </p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            {isPayable
              ? isAr
                ? "مطلوب سداده للمورد"
                : "Outstanding payable"
              : isAdvance
                ? isAr
                  ? "رصيد دائن على المورد"
                  : "Prepaid advance"
                : isAr
                  ? "لا توجد مستحقات"
                  : "No dues"}
          </p>
        </div>

        {/* إجمالي فواتير الشراء */}
        <StatCard
          icon={<Receipt className="size-4 text-primary" />}
          label={isAr ? "إجمالي التوريدات" : "Total purchases"}
          value={toSystemDigits(money(stats.totalInvoiced))}
          hint={`${stats.invoices.length} ${isAr ? "فاتورة شراء" : "invoices"}`}
        />

        {/* المسدد على الفواتير */}
        <StatCard
          icon={<CreditCard className="size-4 text-emerald-500" />}
          label={isAr ? "المسدد للمورد" : "Total paid"}
          value={toSystemDigits(money(stats.totalPaid))}
          hint={
            isAr
              ? `${stats.payments.length} سند صرف مسجل مع مسدد الفواتير`
              : `${stats.payments.length} vouchers recorded`
          }
          tone="emerald"
        />

        {/* المتبقي المطلوب سداده */}
        <StatCard
          icon={<Wallet className="size-4 text-amber-500" />}
          label={isAr ? "المتبقي على الفواتير" : "Open dues"}
          value={toSystemDigits(money(stats.totalRemaining))}
          hint={isAr ? "مجموع المتبقي من الفواتير" : "Sum of open invoice remainders"}
          tone="amber"
        />

        {/* مرتجعات المشتريات */}
        <StatCard
          icon={<RotateCcw className="size-4 text-sky-500" />}
          label={isAr ? "المرتجعات" : "Returns"}
          value={toSystemDigits(money(stats.totalReturns))}
          hint={`${stats.returns.length} ${isAr ? "عملية إرجاع" : "returns"}`}
          tone="sky"
        />
      </div>

      {/* ═══ تنبيه الدفعة المقدمة ═══ */}
      {isAdvance && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-sky-500/25 bg-sky-500/10 p-3.5 text-xs text-sky-800 dark:text-sky-200">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-sky-500" />
          <p className="leading-relaxed">
            {isAr
              ? "المورد لديه دفعة مقدمة / رصيد دائن لصالحنا. أي فواتير شراء آجلة جديدة ستُخصم من هذا الرصيد تلقائياً حتى استنفاذه."
              : "Supplier has an advance payment / surplus credit in our favor. Any new credit purchases will offset against it automatically."}
          </p>
        </div>
      )}

      {/* ═══ سجل الفواتير وسندات الصرف والمرتجعات ═══ */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-primary" />
            <h2 className="text-sm font-bold text-foreground">
              {isAr ? "سجل الفواتير وسندات الصرف والمرتجعات" : "Purchases, Vouchers & Returns Log"}
            </h2>
          </div>
          {stats.lastActivity && (
            <span className="font-mono text-[11px] text-muted-foreground">
              {isAr ? "آخر حركة: " : "Last movement: "}
              <Ltr>{formatFormalDate(stats.lastActivity, { isRtl: isAr })}</Ltr>
            </span>
          )}
        </div>

        {loadingActivity ? (
          <div className="grid place-items-center py-12">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <SupplierMovementsPanel movements={activity} isAr={isAr} />
        )}
      </div>

      <SupplierPaymentVoucherDialog
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        supplier={supplier}
        onSuccess={() => {
          void queryClient.invalidateQueries({ queryKey: ["supplier", supplierId] });
          void queryClient.invalidateQueries({ queryKey: ["supplier-movements", supplierId] });
        }}
      />
    </div>
  );
}

/* ─── بطاقة إحصائية مدمجة ─── */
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
