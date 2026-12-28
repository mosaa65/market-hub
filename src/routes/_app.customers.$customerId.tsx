import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ArrowRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { useI18n } from "@/lib/i18n";
import { useDebtIndex } from "@/hooks/use-debts-overview";
import { CustomerCommunicationMenu } from "@/components/communication/customer-communication-menu";
import {
  CustomerFormDialog,
  isSystemCashCustomerName,
} from "@/components/contacts/customer-form-dialog";
import { VortexCollectionSheet } from "@/components/vortex-ui/finance/vortex-collection-sheet";
import { ProfilePageSkeleton } from "@/components/contacts/profile/profile-skeleton";
import { useModules } from "@/lib/modules";
import { Button } from "@/components/ui/button";
import { CustomerProfileCard } from "@/components/customers/profile/customer-profile-card";
import {
  CustomerActivityChart,
  CustomerKpiStrip,
  CustomerOpenInvoices,
} from "@/components/customers/profile/customer-insights";
import { CustomerActivityLedger } from "@/components/customers/profile/customer-activity-ledger";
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

function CustomerProfilePage() {
  const { customerId } = Route.useParams();
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const { isModuleEnabled } = useModules();
  const { index: ledgerIndex } = useDebtIndex("customer");
  const [refundOpen, setRefundOpen] = useState(false);
  // التحصيل والتعديل يفتحان نماذجهما فوق الملف مباشرة بدل الانتقال لشاشة أخرى.
  const [collectOpen, setCollectOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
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
    staleTime: 30_000,
  });

  // ─── حركات العميل الموحّدة: الفواتير والسندات والرصيد الافتتاحي ───
  const { data: ledgerData, isLoading: loadingActivity } = useQuery({
    queryKey: ["customer-movements", customerId],
    queryFn: () => loadCustomerMovements(customerId),
    staleTime: 30_000,
  });
  const activity: CustomerMovement[] = useMemo(() => ledgerData?.movements ?? [], [ledgerData]);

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
      // الأرصدة السالبة (نواتج سُلّمت قبل طحنها) تظهر أيضاً حتى لا تختفي عن العميل.
      return bal.filter(
        (b) => Math.abs(b.bags_balance) > 0.0005 || Math.abs(b.kg_balance) > 0.0005,
      );
    },
    staleTime: 30_000,
  });
  const { data: custodyMoney = [] } = useQuery({
    queryKey: ["customer-custody-money", customerId],
    enabled: custodyEnabled && !!customer,
    queryFn: async (): Promise<CustodyMoneyRow[]> =>
      (await fetchCustodyServiceMoney(customerId)).filter((row) => Number(row.outstanding) > 0),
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
    const invoicePaid = invoices.reduce((sum, row) => sum + (row.invoice?.paid ?? row.credit), 0);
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

  const openCount = activity.filter(
    (row) => row.kind === "invoice" && (row.invoice?.remaining ?? 0) > 0.009,
  ).length;

  if (loadingCustomer) {
    return <ProfilePageSkeleton />;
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

  const goStatement = () =>
    navigate({
      to: "/statements/$entityType",
      params: { entityType: "customer" },
      search: { customerId: customer.id } as never,
    });
  const goCollect = () => setCollectOpen(true);
  const refreshCustomer = () => {
    void queryClient.invalidateQueries({ queryKey: ["customer", customerId] });
    void queryClient.invalidateQueries({ queryKey: ["customer-movements", customerId] });
  };
  const canEdit = !isSystemCashCustomerName(customer.name);
  const openInvoice = (invoiceId: string) =>
    navigate({ to: "/sales", search: { invoiceId } as never });
  const canCollect = isModuleEnabled("payments");

  const whatsappSlot = (trigger: ReactNode) => (
    <CustomerCommunicationMenu
      customer={{
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        balance,
        hasLedgerActivity: Boolean(
          ledgerIndex.get(customer.id)?.lastMovementAt || balance !== 0 || activity.length > 0,
        ),
      }}
      onSelectStatementPdf={goStatement}
      onSelectStatementExcel={goStatement}
      trigger={trigger}
    />
  );

  return (
    <div className="space-y-3 pb-8" dir={isAr ? "rtl" : "ltr"}>
      {/* مسار التنقل — بديل زر «كل العملاء» العائم فوق الغلاف */}
      <nav className="flex items-center gap-1 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={() => navigate({ to: "/customers" })}
          className="font-semibold transition hover:text-primary"
        >
          {isAr ? "العملاء" : "Customers"}
        </button>
        <ChevronLeft className="size-3.5 ltr:rotate-180" />
        <span className="truncate font-bold text-foreground">{customer.name}</span>
      </nav>

      <div className="grid items-start gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)]">
        <CustomerProfileCard
          customer={customer}
          isAr={isAr}
          balance={balance}
          creditLimit={creditLimit}
          isOverCredit={isOverCredit}
          creditUsage={creditUsage}
          creditBalance={creditBalance}
          canCollect={canCollect}
          whatsappSlot={whatsappSlot}
          onStatement={goStatement}
          onCollect={goCollect}
          onRefund={() => setRefundOpen(true)}
          onNewSale={() => navigate({ to: "/pos", search: { customerId: customer.id } as never })}
          onEdit={canEdit ? () => setEditOpen(true) : undefined}
          custodyEnabled={custodyEnabled}
          custody={custody}
          custodyMoney={custodyMoney}
          onCustodyStatement={() =>
            navigate({
              to: "/milling/customer-statement",
              search: { customerId: customer.id } as never,
            })
          }
        />

        <div className="min-w-0 space-y-3">
          <CustomerKpiStrip
            isAr={isAr}
            openCount={openCount}
            stats={{
              invoicesCount: stats.invoices.length,
              receiptsCount: stats.receipts.length,
              totalInvoiced: stats.totalInvoiced,
              totalPaid: stats.totalPaid,
              totalRemaining: stats.totalRemaining,
              avgInvoice: stats.avgInvoice,
              lastActivity: stats.lastActivity,
              balance,
            }}
          />

          <div className="grid gap-3 md:grid-cols-5">
            <div className="md:col-span-3">
              <CustomerActivityChart movements={activity} isAr={isAr} />
            </div>
            <div className="md:col-span-2">
              <CustomerOpenInvoices
                movements={activity}
                isAr={isAr}
                onOpenInvoice={openInvoice}
                onCollect={canCollect ? goCollect : undefined}
              />
            </div>
          </div>

          <CustomerActivityLedger
            movements={activity}
            isAr={isAr}
            loading={loadingActivity}
            onOpenInvoice={openInvoice}
          />
        </div>
      </div>

      <VortexCollectionSheet
        open={collectOpen}
        onOpenChange={setCollectOpen}
        customer={{ id: customer.id, name: customer.name, phone: customer.phone, balance }}
        onSuccess={refreshCustomer}
      />

      {canEdit && (
        <CustomerFormDialog
          open={editOpen}
          initial={customer}
          onClose={() => setEditOpen(false)}
          onSavedComplete={refreshCustomer}
        />
      )}

      {/* سند صرف عميل: نفس نموذج سند القبض، يُصرف من الرصيد الدائن فقط */}
      <VortexCollectionSheet
        open={refundOpen}
        onOpenChange={setRefundOpen}
        voucherKind="payout"
        customer={{ id: customer.id, name: customer.name, phone: customer.phone, balance }}
        onSuccess={refreshCustomer}
      />
    </div>
  );
}
