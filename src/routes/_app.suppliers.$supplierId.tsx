import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ChevronLeft } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { openWhatsAppGated } from "@/lib/communication/send-policy";
import { normalizeWhatsAppPhone } from "@/lib/communication/phone";
import { getCommunicationSettings } from "@/lib/communication/settings";
import { supplierMessage } from "@/lib/whatsapp-templates";
import {
  SupplierFormDialog,
  isSystemCashSupplierName,
} from "@/components/contacts/supplier-form-dialog";
import { ProfilePageSkeleton } from "@/components/contacts/profile/profile-skeleton";
import { SupplierPaymentVoucherDialog } from "@/components/suppliers/supplier-payment-voucher-dialog";
import { SupplierRefundVoucherDialog } from "@/components/suppliers/supplier-refund-voucher-dialog";
import { SupplierProfileCard } from "@/components/suppliers/profile/supplier-profile-card";
import {
  SupplierActivityChart,
  SupplierKpiStrip,
  SupplierOpenInvoices,
} from "@/components/suppliers/profile/supplier-insights";
import { SupplierActivityLedger } from "@/components/suppliers/profile/supplier-activity-ledger";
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
  const [refundOpen, setRefundOpen] = useState(false);
  // التعديل يفتح نموذج المورد فوق الملف مباشرة بدل الانتقال لقائمة الموردين.
  const [editOpen, setEditOpen] = useState(false);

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
    staleTime: 30_000,
  });

  // ─── حركات المورد الموحّدة (فواتير، سندات صرف، مرتجعات، افتتاحي وتسويات) ───
  const { data: movementsData, isLoading: loadingActivity } = useQuery({
    queryKey: ["supplier-movements", supplierId],
    queryFn: () => loadSupplierMovements(supplierId),
    staleTime: 30_000,
  });
  const activity: SupplierMovement[] = useMemo(
    () => movementsData?.movements ?? [],
    [movementsData],
  );

  // ─── التحديث الفوري ───
  useRealtimeTable<{ id: string }>(
    {
      table: "suppliers",
      filter: `id=eq.${supplierId}`,
      queryKey: ["supplier", supplierId],
      mode: "invalidate",
    },
    queryClient,
  );
  // السندات والدفتر (الافتتاحي والتسويات) تغيّر السجل والرصيد أيضاً.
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
  useRealtimeTable<{ id: string }>(
    {
      table: "supplier_payments",
      filter: `supplier_id=eq.${supplierId}`,
      queryKey: ["supplier-movements", supplierId],
      mode: "invalidate",
      debounceMs: 100,
    },
    queryClient,
  );
  useRealtimeTable<{ id: string }>(
    {
      table: "supplier_ledger",
      filter: `supplier_id=eq.${supplierId}`,
      queryKey: ["supplier-movements", supplierId],
      mode: "invalidate",
      debounceMs: 100,
    },
    queryClient,
  );

  // ─── الإحصائيات ───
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
    // موجب = مستحق للمورد علينا، سالب = دفعة مقدمة لدى المورد.
    // الدفتر مصدر الحقيقة؛ رصيد suppliers.balance المخزّن احتياطي قبل وصول الحركات.
    const balance = Number(movementsData?.ledgerBalance ?? supplier?.balance ?? 0);
    const avgInvoice = invoices.length > 0 ? totalInvoiced / invoices.length : 0;
    // المصدر مرتب الأحدث أولاً.
    const lastActivity = activity.length > 0 ? activity[0].occurredAt : null;
    return {
      invoicesCount: invoices.length,
      paymentsCount: payments.length,
      returnsCount: returns.length,
      totalInvoiced,
      totalPaid,
      totalRemaining,
      totalReturns,
      avgInvoice,
      lastActivity,
      balance,
    };
  }, [activity, movementsData, supplier]);

  const openCount = activity.filter(
    (row) => row.kind === "invoice" && (row.invoice?.remaining ?? 0) > 0.009,
  ).length;

  const whatsAppMsg = useMemo(() => {
    if (!supplier) return "";
    return supplierMessage({
      name: supplier.name,
      balance: stats.balance,
      lang: isAr ? "ar" : "en",
    });
  }, [supplier, stats.balance, isAr]);

  if (loadingSupplier) {
    return <ProfilePageSkeleton />;
  }

  if (!supplier) {
    return (
      <div className="grid min-h-[60vh] place-items-center space-y-3 text-center">
        <p className="text-sm text-muted-foreground">
          {isAr ? "لم يتم العثور على هذا المورد" : "Supplier not found"}
        </p>
        <Button
          variant="outline"
          icon={<ArrowRight className="size-4" />}
          onClick={() => navigate({ to: "/suppliers" })}
        >
          {isAr ? "عودة لقائمة الموردين" : "Back to suppliers"}
        </Button>
      </div>
    );
  }

  const isCashSupplier = Boolean(supplier.is_system) || isSystemCashSupplierName(supplier.name);
  const commSettings = getCommunicationSettings();
  const supplierNoticeEnabled =
    commSettings.channels.whatsapp && commSettings.events.supplier_notice !== false;
  const whatsappEnabled =
    normalizeWhatsAppPhone(supplier.phone) !== null &&
    supplierNoticeEnabled &&
    Boolean(whatsAppMsg.trim());

  const goStatement = () =>
    navigate({
      to: "/statements/$entityType",
      params: { entityType: "supplier" },
      search: { supplierId: supplier.id } as never,
    });
  const openInvoice = (invoiceId: string) =>
    navigate({ to: "/purchases", search: { invoiceId } as never });
  const openPay = isCashSupplier ? undefined : () => setPaymentOpen(true);

  return (
    <div className="space-y-3 pb-8" dir={isAr ? "rtl" : "ltr"}>
      <nav className="flex items-center gap-1 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={() => navigate({ to: "/suppliers" })}
          className="font-semibold transition hover:text-primary"
        >
          {isAr ? "الموردون" : "Suppliers"}
        </button>
        <ChevronLeft className="size-3.5 ltr:rotate-180" />
        <span className="truncate font-bold text-foreground">{supplier.name}</span>
      </nav>

      <div className="grid items-start gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)]">
        <SupplierProfileCard
          supplier={supplier}
          isAr={isAr}
          balance={stats.balance}
          isCashSupplier={isCashSupplier}
          whatsappEnabled={whatsappEnabled}
          onWhatsApp={() => {
            openWhatsAppGated({
              phone: supplier.phone,
              message: whatsAppMsg,
              eventKey: "supplier_notice",
            });
          }}
          onStatement={goStatement}
          onLedger={goStatement}
          onPay={() => setPaymentOpen(true)}
          onRefund={isCashSupplier ? undefined : () => setRefundOpen(true)}
          onNewPurchase={() =>
            navigate({ to: "/purchase-pos", search: { supplierId: supplier.id } as never })
          }
          onEdit={isCashSupplier ? undefined : () => setEditOpen(true)}
        />

        <div className="min-w-0 space-y-3">
          <SupplierKpiStrip isAr={isAr} openCount={openCount} stats={stats} />

          <div className="grid gap-3 md:grid-cols-5">
            <div className="md:col-span-3">
              <SupplierActivityChart movements={activity} isAr={isAr} />
            </div>
            <div className="md:col-span-2">
              <SupplierOpenInvoices
                movements={activity}
                isAr={isAr}
                onOpenInvoice={openInvoice}
                onPay={openPay}
              />
            </div>
          </div>

          <SupplierActivityLedger
            movements={activity}
            isAr={isAr}
            loading={loadingActivity}
            onOpenInvoice={openInvoice}
          />
        </div>
      </div>

      {!isCashSupplier && (
        <SupplierFormDialog
          open={editOpen}
          initial={supplier}
          onClose={() => setEditOpen(false)}
          onSavedComplete={() => {
            void queryClient.invalidateQueries({ queryKey: ["supplier", supplierId] });
          }}
        />
      )}

      {!isCashSupplier && (
        <SupplierRefundVoucherDialog
          open={refundOpen}
          onOpenChange={setRefundOpen}
          supplier={{
            id: supplier.id,
            name: supplier.name,
            phone: supplier.phone,
            balance: stats.balance,
            isSystem: Boolean(supplier.is_system),
          }}
          onSuccess={() => {
            void queryClient.invalidateQueries({ queryKey: ["supplier", supplierId] });
            void queryClient.invalidateQueries({ queryKey: ["supplier-movements", supplierId] });
          }}
        />
      )}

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
