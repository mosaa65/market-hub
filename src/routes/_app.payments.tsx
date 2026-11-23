import { cn } from "@/lib/utils";
import { ModuleGuard } from "@/lib/modules";
import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  CircleDollarSign,
  CreditCard,
  Eye,
  FileText,
  Landmark,
  Loader2,
  Plus,
  Printer,
  Receipt,
  Hash,
  RefreshCw,
  Copy,
  Check,
  Search,
  Share2,
  User,
  Users,
  Wallet,
} from "lucide-react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { recordCustomerPaymentFn } from "@/functions/treasury/record-customer-payment";
import { recordCustomerPaymentSplitsFn } from "@/functions/treasury/record-customer-payment-splits";
import { PageHeader } from "@/components/page-header";
import { PrimaryAction } from "@/components/ui/primary-action";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { todayKey } from "@/lib/time/business-date";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { getPaymentMethodDefinition, paymentMethodLabel } from "@/lib/payments/payment-methods";
import { DynamicPaymentSelector } from "@/components/ui/payment-method";
import { PaymentMethodChip } from "@/components/ui/payment-method";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { toast } from "sonner";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import {
  VortexMetricCard,
  VortexSearchInput,
  VortexDateBadge,
  VortexDrawerDialog,
  VortexTransactionDetailSheet,
} from "@/components/vortex-ui";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { buildReceiptVoucherDocument } from "@/lib/printing/voucher-document";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { useCommunicationSettings } from "@/lib/communication/settings-store";

const paymentsSearchSchema = z.object({
  customerId: z.string().optional(),
});

export const Route = createFileRoute("/_app/payments")({
  validateSearch: (search: Record<string, unknown>) => paymentsSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "سندات القبض والتحصيل — فورتيكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="payments">
      <CustomerReceiptsPage />
    </ModuleGuard>
  ),
});

interface CustomerPaymentRecord {
  id: string;
  customer_id: string;
  invoice_id: string | null;
  amount: number;
  payment_method: string;
  payment_date: string;
  note: string | null;
  payment_reference: string | null;
  transaction_type?: "receipt" | "advance" | "refund" | null;
  customer_payment_allocations?: Array<{
    amount: number;
    sales_invoices?: { invoice_number: string | null } | null;
  }>;
  cashbox_id: string | null;
  bank_account_id: string | null;
  created_at: string;
  customers?: {
    id: string;
    name: string;
    phone: string | null;
    balance?: number | null;
  } | null;
  sales_invoices?: {
    id: string;
    invoice_number: string;
    total: number;
    paid: number;
  } | null;
}

interface CustomerOption {
  id: string;
  name: string;
  phone: string | null;
  balance: number;
}

interface OpenInvoiceOption {
  id: string;
  invoice_number: string;
  total: number;
  paid: number;
  remaining: number;
  created_at: string;
}

function ReceiptTableSkeleton() {
  return (
    <div className="overflow-hidden rounded-3xl border border-border/80 bg-card shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-start text-xs border-collapse">
          <thead>
            <tr className="border-b border-border/60 bg-muted/30 text-muted-foreground font-semibold">
              <th className="px-4 py-3 text-start">...</th>
              <th className="px-3 py-3 text-start">...</th>
              <th className="px-3 py-3 text-start">...</th>
              <th className="px-3 py-3 text-start">...</th>
              <th className="px-3 py-3 text-start">...</th>
              <th className="px-3 py-3 text-start">...</th>
              <th className="px-3 py-3 text-start">...</th>
              <th className="px-4 py-3 text-end">...</th>
              <th className="px-4 py-3 text-center">...</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {Array.from({ length: 6 }).map((_, i) => (
              <tr key={i} className="animate-pulse">
                <td className="px-4 py-3.5">
                  <div className="h-5 w-24 rounded-lg bg-muted/60" />
                </td>
                <td className="px-3 py-3.5">
                  <div className="h-5 w-20 rounded-md bg-muted/60" />
                </td>
                <td className="px-3 py-3.5">
                  <div className="h-5 w-32 rounded-md bg-muted/60" />
                </td>
                <td className="px-3 py-3.5">
                  <div className="h-5 w-24 rounded-md bg-muted/60" />
                </td>
                <td className="px-3 py-3.5">
                  <div className="h-5 w-20 rounded-md bg-muted/60" />
                </td>
                <td className="px-3 py-3.5">
                  <div className="h-5 w-24 rounded-md bg-muted/60" />
                </td>
                <td className="px-3 py-3.5">
                  <div className="h-5 w-28 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5 text-end">
                  <div className="ms-auto h-5 w-20 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5 text-center">
                  <div className="mx-auto h-6 w-24 rounded-md bg-muted/60" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReceiptCardsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="animate-pulse rounded-3xl border border-border/70 bg-card p-5 shadow-xs space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="h-5 w-24 rounded-lg bg-muted/60" />
            <div className="h-5 w-20 rounded-md bg-muted/60" />
          </div>
          <div className="space-y-1.5">
            <div className="h-4 w-32 rounded bg-muted/60" />
            <div className="h-3 w-24 rounded bg-muted/60" />
          </div>
          <div className="h-16 rounded-2xl bg-muted/40" />
          <div className="flex gap-2">
            <div className="h-6 w-20 rounded-lg bg-muted/60" />
            <div className="h-6 w-24 rounded-lg bg-muted/60" />
          </div>
          <div className="h-9 rounded-xl bg-muted/50" />
        </div>
      ))}
    </div>
  );
}

function CustomerReceiptsPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const searchParams = Route.useSearch();
  const { currencySymbol } = useCompanyCurrency();
  const { settings: commSettings } = useCommunicationSettings();

  // View mode (table or cards)
  const [viewMode, setViewMode] = usePersistedViewMode("vortex-receipts-view-mode", "table");

  // Filter & Search states
  const [activeTab, setActiveTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [payments, setPayments] = useState<CustomerPaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Cashboxes and bank accounts
  const { activeCashboxes } = useCashboxes();
  const { banks, wallets } = useCompanyBankAccounts();

  // Create Voucher Modal / Drawer state
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    searchParams?.customerId || "",
  );
  const [customerInvoices, setCustomerInvoices] = useState<OpenInvoiceOption[]>([]);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(todayKey);
  const [method, setMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  // Post-save & details modal states
  const [selectedTx, setSelectedTx] = useState<any>(null);
  const [successReceipt, setSuccessReceipt] = useState<any>(null);

  // Print Preview Modal state
  const [printDoc, setPrintDoc] = useState<any>(null);
  const [printOpen, setPrintOpen] = useState(false);

  // Load all payments
  const fetchPayments = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await (supabase as any)
        .from("customer_payments")
        .select(
          `
          id, customer_id, invoice_id, amount, payment_method, payment_date, note,
          payment_reference, transaction_type, cashbox_id, bank_account_id, created_at,
          customers ( id, name, phone, balance ),
          sales_invoices ( id, invoice_number, total, paid ),
          customer_payment_allocations ( amount, sales_invoices ( invoice_number ) )
        `,
        )
        .order("created_at", { ascending: false })
        .limit(200);

      if (error) throw error;
      setPayments((data as any) ?? []);
    } catch (err: any) {
      console.error("Failed to load customer payments:", err);
      toast.error(isAr ? "تعذر تحميل سندات القبض" : "Failed to load receipts");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  // Load customer options for create voucher drawer
  const fetchCustomers = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("customers")
        .select("id, name, phone, balance")
        .eq("is_active", true)
        .order("name");

      if (!error && data) {
        setCustomers(
          data.map((c: any) => ({
            id: c.id,
            name: c.name,
            phone: c.phone,
            balance: Number(c.balance || 0),
          })),
        );
      }
    } catch (err) {
      console.error("Failed to load customers:", err);
    }
  }, []);

  useEffect(() => {
    fetchPayments();
    fetchCustomers();
  }, [fetchPayments, fetchCustomers]);

  // Load customer open invoices when customer is selected
  useEffect(() => {
    if (!selectedCustomerId) {
      setCustomerInvoices([]);
      setSelectedInvoiceId("");
      return;
    }

    let isMounted = true;
    supabase
      .from("sales_invoices")
      .select("id, invoice_number, total, paid, created_at")
      .eq("customer_id", selectedCustomerId)
      .neq("status", "cancelled")
      .neq("status", "returned")
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (!isMounted || error || !data) return;
        const openList = data
          .map((inv: any) => {
            const tot = Number(inv.total) || 0;
            const pd = Number(inv.paid) || 0;
            return {
              id: inv.id,
              invoice_number: inv.invoice_number,
              total: tot,
              paid: pd,
              remaining: Math.max(0, tot - pd),
              created_at: inv.created_at,
            };
          })
          .filter((inv) => inv.remaining > 0.01);
        setCustomerInvoices(openList);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedCustomerId]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId],
  );

  // Resolve cashbox or bank account names
  const getDestinationName = useCallback(
    (p: CustomerPaymentRecord) => {
      if (p.bank_account_id) {
        const b = banks.find((acc) => acc.id === p.bank_account_id);
        if (b) return (b as any).name || b.name_ar;
        const w = wallets.find((acc) => acc.id === p.bank_account_id);
        if (w) return (w as any).name || w.name_ar;
      }
      if (p.cashbox_id) {
        const c = activeCashboxes.find((box) => box.id === p.cashbox_id);
        if (c) return (c as any).name || c.name_ar;
      }
      return null;
    },
    [banks, wallets, activeCashboxes],
  );

  // Format voucher number: uses payment_reference if present, or formatted prefix fallback
  const getVoucherDisplayNumber = useCallback((p: CustomerPaymentRecord) => {
    if (p.payment_reference && p.payment_reference.trim().length > 0) {
      return p.payment_reference;
    }
    const year = p.payment_date ? p.payment_date.slice(0, 4) : "2026";
    return `REC-${year}-${p.id.slice(0, 6).toUpperCase()}`;
  }, []);

  // Filter payments
  const filteredPayments = useMemo(() => {
    let list = payments;

    // Filter by tab
    if (activeTab === "cash") {
      list = list.filter((p) => p.payment_method === "cash");
    } else if (activeTab === "bank") {
      list = list.filter(
        (p) => p.payment_method === "bank_transfer" || p.payment_method === "card",
      );
    } else if (activeTab === "wallet") {
      list = list.filter((p) => p.payment_method === "mobile_money");
    } else if (activeTab === "cheque") {
      list = list.filter((p) => p.payment_method === "cheque");
    }

    // Filter by search
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((p) => {
        const voucherNo = getVoucherDisplayNumber(p).toLowerCase();
        const custName = p.customers?.name?.toLowerCase() || "";
        const custPhone = p.customers?.phone || "";
        const invNo = p.sales_invoices?.invoice_number?.toLowerCase() || "";
        const memo = p.note?.toLowerCase() || "";
        return (
          voucherNo.includes(q) ||
          custName.includes(q) ||
          custPhone.includes(q) ||
          invNo.includes(q) ||
          memo.includes(q)
        );
      });
    }

    return list;
  }, [payments, activeTab, searchQuery, getVoucherDisplayNumber]);

  // Metrics
  const metrics = useMemo(() => {
    const signedAmount = (p: CustomerPaymentRecord) =>
      (p.transaction_type === "refund" ? -1 : 1) * (Number(p.amount) || 0);
    const totalAmount = payments.reduce((acc, p) => acc + signedAmount(p), 0);
    const count = payments.length;

    const todayStr = new Date().toISOString().slice(0, 10);
    const todayPayments = payments.filter((p) => p.payment_date === todayStr);
    const todayAmount = todayPayments.reduce((acc, p) => acc + signedAmount(p), 0);
    const todayCount = todayPayments.length;

    const cashAmount = payments
      .filter((p) => p.payment_method === "cash")
      .reduce((acc, p) => acc + signedAmount(p), 0);

    const bankAmount = payments
      .filter((p) => p.payment_method !== "cash")
      .reduce((acc, p) => acc + signedAmount(p), 0);

    return {
      totalAmount,
      count,
      todayAmount,
      todayCount,
      cashAmount,
      bankAmount,
    };
  }, [payments]);

  // Handle Create Voucher Submission
  const handleSaveVoucher = async () => {
    if (!selectedCustomerId) {
      toast.error(isAr ? "يرجى اختيار العميل أولاً" : "Please select a customer");
      return;
    }
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      toast.error(isAr ? "يرجى إدخال مبلغ صحيح أكبر من الصفر" : "Please enter a valid amount");
      return;
    }

    const selectedMethodId = settlement.paymentMethodId || method;
    const selectedMethod = getPaymentMethodDefinition(selectedMethodId);
    const isElectronicMethod =
      selectedMethod?.ledgerKind === "BANK" ||
      selectedMethod?.ledgerKind === "WALLET" ||
      settlement.method === "bank_transfer" ||
      settlement.method === "mobile_money" ||
      method === "bank_transfer" ||
      method === "mobile_money";

    if (isElectronicMethod && !settlement.reference?.trim()) {
      toast.error(
        isAr
          ? "يرجى إدخال رقم المرجع أو الحوالة"
          : "Payment reference / transfer number is required",
      );
      return;
    }

    setSaving(true);
    try {
      const refText = settlement.reference?.trim()
        ? `${isAr ? "رقم الحوالة/المرجع" : "Ref"}: ${settlement.reference.trim()}`
        : "";
      const combinedNote = [note.trim(), refText].filter(Boolean).join(" — ");

      const res = await recordCustomerPaymentFn({
        data: {
          customerId: selectedCustomerId,
          invoiceId: selectedInvoiceId || null,
          amount: numAmount,
          method: selectedMethodId,
          paymentDate,
          note: combinedNote || null,
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          paymentMethodId: selectedMethodId,
          paymentReference: settlement.reference?.trim() || null,
        },
      });

      if (!res?.ok || !res.paymentId) {
        throw new Error(isAr ? "لم يتم إرجاع رقم السند" : "No receipt ID returned");
      }

      const generatedReceiptNo =
        res.receiptNumber || `REC-${res.paymentId.slice(0, 6).toUpperCase()}`;
      toast.success(
        isAr
          ? `تم إصدار سند القبض بنجاح (${generatedReceiptNo})`
          : `Receipt issued (${generatedReceiptNo})`,
      );

      // Refresh data
      await fetchPayments();
      await fetchCustomers();

      // Show luxury success modal with direct print and WhatsApp options
      const custObj = customers.find((c) => c.id === selectedCustomerId);
      const remainingCustBal = Number(custObj?.balance ?? 0) - numAmount;

      setSuccessReceipt({
        id: res.paymentId,
        receiptNumber: generatedReceiptNo,
        amount: numAmount,
        currency: currencySymbol,
        customerName: custObj?.name || "عميل",
        customerPhone: custObj?.phone || null,
        method: paymentMethodLabel(selectedMethodId, isAr ? "ar" : "en"),
        paymentDate,
        notes: note.trim() || undefined,
        remainingBalance: remainingCustBal,
      });

      // Reset form
      setCreateDrawerOpen(false);
      setAmount("");
      setNote("");
      setSelectedInvoiceId("");
    } catch (err: any) {
      console.error("Save voucher error:", err);
      toast.error(err.message || (isAr ? "فشل حفظ سند القبض" : "Failed to record payment"));
    } finally {
      setSaving(false);
    }
  };

  // Open Print Preview for any voucher
  const handlePrintVoucher = (p: CustomerPaymentRecord) => {
    const voucherNo = getVoucherDisplayNumber(p);
    const destName = getDestinationName(p);
    const docData = buildReceiptVoucherDocument(
      {
        id: p.id,
        receiptNumber: voucherNo,
        date: p.payment_date,
        amount: Number(p.amount),
        currency: currencySymbol,
        method: paymentMethodLabel(p.payment_method, isAr ? "ar" : "en"),
        customer: {
          name: p.customers?.name || (isAr ? "عميل نقدي" : "Cash Customer"),
          phone: p.customers?.phone,
          balance: p.customers?.balance,
        },
        cashboxName: p.cashbox_id ? destName : null,
        bankAccountName: p.bank_account_id ? destName : null,
        invoiceNumber: p.sales_invoices?.invoice_number || null,
        notes: p.note,
        remainingBalance: p.customers?.balance ?? 0,
      },
      "Vortex ERP",
      currencySymbol,
    );
    setPrintDoc(docData);
    setPrintOpen(true);
  };

  // Share via WhatsApp
  const handleShareWhatsApp = (p: CustomerPaymentRecord) => {
    const voucherNo = getVoucherDisplayNumber(p);
    const cust = p.customers;
    const ctx = buildUnifiedContext({
      event: "payment_received",
      customer: {
        id: cust?.id || "",
        name: cust?.name || (isAr ? "العميل الكريم" : "Customer"),
        phone: cust?.phone || null,
        balance: cust?.balance ?? 0,
      },
      payment: {
        id: p.id,
        receiptNumber: voucherNo,
        date: p.payment_date,
        amount: Number(p.amount),
        method: paymentMethodLabel(p.payment_method, isAr ? "ar" : "en"),
        remainingBalance: cust?.balance ?? 0,
        notes: p.note || undefined,
      },
      language: isAr ? "ar" : "en",
    });

    const rendered = renderMessage(ctx, { settings: commSettings });
    if (!rendered.canSendWhatsApp || !rendered.whatsAppUrl) {
      toast.error(
        isAr
          ? "لا يوجد رقم هاتف صالح للعميل لإرسال رسالة واتساب"
          : "No valid phone number for WhatsApp",
      );
      return;
    }
    window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
  };

  // Open Details Sheet
  const handleOpenDetails = (p: CustomerPaymentRecord) => {
    const voucherNo = getVoucherDisplayNumber(p);
    const destName = getDestinationName(p);
    setSelectedTx({
      id: voucherNo,
      type: "payment",
      title: p.sales_invoices
        ? `سند قبض تحصيل فاتورة #${p.sales_invoices.invoice_number}`
        : "سند قبض تحصيل عميل",
      amount: Number(p.amount),
      date: p.payment_date,
      customerName: p.customers?.name || "عميل",
      customerPhone: p.customers?.phone,
      referenceNumber: voucherNo,
      method: paymentMethodLabel(p.payment_method, isAr ? "ar" : "en"),
      cashboxName: p.cashbox_id ? destName : undefined,
      bankAccountName: p.bank_account_id ? destName : undefined,
      notes: p.note || undefined,
      remainingBalance: p.customers?.balance ?? undefined,
    });
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Page Header matching Sales Invoices */}
      <PageHeader
        title={isAr ? "سندات القبض والتحصيل" : "Customer Receipts & Collections"}
        subtitle={
          isAr
            ? "سجل شامل لكافة سندات القبض والتحصيلات النقدية والبنكية مع إمكانية إعادة الطباعة والمشاركة عبر واتساب"
            : "Complete registry of customer receipt vouchers with instant re-printing and WhatsApp notifications"
        }
        actions={
          <PrimaryAction
            label={isAr ? "إضافة سند قبض" : "New Receipt"}
            icon={<Plus className="size-4" />}
            onClick={() => setCreateDrawerOpen(true)}
          />
        }
      />

      {/* Top Module Subnavigation matching Milling style */}
      <div className="flex items-center gap-2 border-b border-border/60 pb-3">
        <Link
          to="/payments"
          className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-primary text-primary-foreground shadow-xs shadow-primary/20 transition-all"
        >
          <Receipt className="size-3.5" />
          <span>{isAr ? "سندات القبض (استلام)" : "Receipt Vouchers"}</span>
        </Link>
        <Link
          to="/payment-vouchers"
          className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground transition-all"
        >
          <ArrowDownLeft className="size-3.5" />
          <span>{isAr ? "سندات الصرف (صرف)" : "Payment Vouchers"}</span>
        </Link>
      </div>

      {/* KPI Metric Cards */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <VortexMetricCard
          title={isAr ? "إجمالي المقبوضات" : "Total Receipts"}
          value={`${formatSystemNumber(metrics.totalAmount)} ${currencySymbol}`}
          subtitle={isAr ? `من ${metrics.count} سند قبض مسجل` : `From ${metrics.count} vouchers`}
          icon={<Receipt className="size-5 text-emerald-500" />}
        />
        <VortexMetricCard
          title={isAr ? "مقبوضات اليوم" : "Today's Receipts"}
          value={`${formatSystemNumber(metrics.todayAmount)} ${currencySymbol}`}
          subtitle={
            isAr ? `${metrics.todayCount} سند صادر اليوم` : `${metrics.todayCount} issued today`
          }
          icon={<Calendar className="size-5 text-sky-500" />}
        />
        <VortexMetricCard
          title={isAr ? "مقبوضات نقدية (كاش)" : "Cash Receipts"}
          value={`${formatSystemNumber(metrics.cashAmount)} ${currencySymbol}`}
          subtitle={isAr ? "توريد الصناديق والخزن" : "Cashbox inflows"}
          icon={<Wallet className="size-5 text-amber-500" />}
        />
        <VortexMetricCard
          title={isAr ? "تحويلات وبنوك ومحافظ" : "Bank & Wallets"}
          value={`${formatSystemNumber(metrics.bankAmount)} ${currencySymbol}`}
          subtitle={isAr ? "إيداعات بنكية وإلكترونية" : "Bank deposits"}
          icon={<Landmark className="size-5 text-indigo-500" />}
        />
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <QuickFilterBar
          items={[
            { id: "all", label: isAr ? "الكل" : "All", count: payments.length },
            { id: "cash", label: isAr ? "نقداً (كاش)" : "Cash" },
            { id: "bank", label: isAr ? "بنوك وبطاقات" : "Bank / Card" },
            { id: "wallet", label: isAr ? "محافظ وشبكات" : "Mobile Money" },
            { id: "cheque", label: isAr ? "شيكات" : "Cheques" },
          ]}
          value={activeTab}
          onChange={setActiveTab}
        />

        <div className="flex items-center gap-2">
          <div className="w-full md:w-64">
            <VortexSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder={
                isAr ? "بحث برقم السند، العميل، البيان..." : "Search receipt #, customer..."
              }
            />
          </div>
          <button
            type="button"
            onClick={() => {
              fetchPayments();
              fetchCustomers();
            }}
            disabled={loading}
            title={isAr ? "تحديث البيانات" : "Refresh"}
            className="grid size-10 shrink-0 place-items-center rounded-2xl border border-border/80 bg-card hover:bg-muted text-muted-foreground transition active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </button>
          <RecordsViewToggle value={viewMode} onChange={(m) => setViewMode(m as any)} />
        </div>
      </div>

      {/* Main Records Display: Table or Cards */}
      {loading ? (
        viewMode === "table" ? (
          <ReceiptTableSkeleton />
        ) : (
          <ReceiptCardsSkeleton />
        )
      ) : filteredPayments.length === 0 ? (
        <div className="flex min-h-[300px] flex-col items-center justify-center rounded-3xl border border-dashed border-border/80 bg-card/60 p-12 text-center">
          <div className="grid size-14 place-items-center rounded-3xl bg-muted/60 text-muted-foreground mb-3">
            <Receipt className="size-7 opacity-60" />
          </div>
          <h3 className="text-base font-extrabold text-foreground">
            {isAr ? "لا توجد سندات قبض مطابقة" : "No receipt vouchers found"}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground max-w-sm leading-relaxed">
            {isAr
              ? "لم يتم العثور على أي سندات قبض مطابقة لخيارات البحث المحددة. يمكنك إضافة سند جديد الآن."
              : "No receipts match the selected filters. Issue a new customer receipt."}
          </p>
          <button
            type="button"
            onClick={() => setCreateDrawerOpen(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-2xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-sm hover:opacity-95"
          >
            <Plus className="size-4" />
            <span>{isAr ? "إضافة سند قبض جديد" : "Add New Receipt"}</span>
          </button>
        </div>
      ) : viewMode === "table" ? (
        /* ─── TABLE VIEW ─── */
        <div className="overflow-hidden rounded-3xl border border-border/80 bg-card shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs border-collapse">
              <thead>
                <tr className="border-b border-border/60 bg-muted/30 text-muted-foreground font-semibold">
                  <th className="px-4 py-3 text-start">{isAr ? "رقم السند" : "Receipt #"}</th>
                  <th className="px-3 py-3 text-start">{isAr ? "التاريخ" : "Date"}</th>
                  <th className="px-3 py-3 text-start">{isAr ? "العميل" : "Customer"}</th>
                  <th className="px-3 py-3 text-start">
                    {isAr ? "المرجع / الفاتورة" : "Reference"}
                  </th>
                  <th className="px-3 py-3 text-start">{isAr ? "طريقة القبض" : "Method"}</th>
                  <th className="px-3 py-3 text-start">
                    {isAr ? "الخزينة / الحساب" : "Destination"}
                  </th>
                  <th className="px-3 py-3 text-start">{isAr ? "البيان / الملاحظات" : "Notes"}</th>
                  <th className="px-4 py-3 text-end">{isAr ? "المبلغ" : "Amount"}</th>
                  <th className="px-4 py-3 text-center">{isAr ? "الإجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {filteredPayments.map((p) => {
                  const voucherNo = getVoucherDisplayNumber(p);
                  const destName = getDestinationName(p);
                  return (
                    <tr key={p.id} className="group transition-colors hover:bg-muted/40">
                      {/* Voucher # */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-mono text-xs font-bold text-primary px-2 py-0.5 rounded-lg bg-primary/10 border border-primary/20">
                          #{toSystemDigits(voucherNo)}
                        </span>
                      </td>

                      {/* Date */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <VortexDateBadge date={p.payment_date} showWeekday size="sm" />
                      </td>

                      {/* Customer */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-bold text-foreground">
                          {p.customers?.name || (isAr ? "عميل نقدي" : "Cash Customer")}
                        </div>
                        {p.customers?.phone && (
                          <div className="text-[11px] font-mono text-muted-foreground" dir="ltr">
                            {p.customers.phone}
                          </div>
                        )}
                      </td>

                      {/* Linked Invoice & Reference */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex flex-col gap-1 items-start">
                          {p.transaction_type === "refund" ? (
                            <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              {isAr ? "صرف رصيد للعميل" : "Credit paid back"}
                            </span>
                          ) : p.customer_payment_allocations?.length ? (
                            <div className="flex flex-wrap gap-1">
                              {p.customer_payment_allocations.map((allocation, index) => (
                                <span key={`${p.id}:${index}`} className="font-mono text-[11px] font-bold text-foreground/80 px-1.5 py-0.5 rounded bg-muted">
                                  #{toSystemDigits(allocation.sales_invoices?.invoice_number ?? "—")} · {money(Number(allocation.amount))}
                                </span>
                              ))}
                            </div>
                          ) : p.sales_invoices ? (
                            <span className="font-mono text-[11px] font-bold text-foreground/80 px-1.5 py-0.5 rounded bg-muted">
                              #{toSystemDigits(p.sales_invoices.invoice_number)}
                            </span>
                          ) : (
                            <span className="text-[11px] text-muted-foreground/70">
                              {p.transaction_type === "refund"
                                ? isAr
                                  ? "استرداد رصيد للعميل"
                                  : "Customer credit refund"
                                : p.transaction_type === "advance"
                                  ? isAr
                                    ? "دفعة مقدمة"
                                    : "Advance receipt"
                                  : isAr
                                    ? "دفعة على الحساب"
                                    : "Account deposit"}
                            </span>
                          )}
                          {p.payment_reference && (
                            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-primary/90 bg-primary/10 px-1.5 py-0.5 rounded border border-primary/20">
                              <Hash className="size-2.5" />
                              {p.payment_reference}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Payment Method */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <PaymentMethodChip value={p.payment_method} />
                      </td>

                      {/* Destination / Cashbox */}
                      <td className="px-3 py-3 whitespace-nowrap text-muted-foreground font-medium">
                        {destName || "—"}
                      </td>

                      {/* Notes */}
                      <td className="px-3 py-3 max-w-[200px] truncate text-muted-foreground/80 font-normal">
                        {p.note || "—"}
                      </td>

                      {/* Amount */}
                      <td className="px-4 py-3 text-end whitespace-nowrap">
                        <div className={cn("font-mono text-sm font-extrabold tabular-nums", p.transaction_type === "refund" ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400")}>
                          {p.transaction_type === "refund" ? "−" : "+"}{money(Number(p.amount))} {currencySymbol}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 whitespace-nowrap text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {/* Print Voucher Button */}
                          <button
                            type="button"
                            title={isAr ? "طباعة سند القبض" : "Print Receipt"}
                            onClick={() => handlePrintVoucher(p)}
                            className="p-1.5 rounded-xl border border-border/80 bg-card hover:bg-primary/10 hover:text-primary hover:border-primary/30 transition text-muted-foreground cursor-pointer shadow-xs"
                          >
                            <Printer className="size-3.5" />
                          </button>

                          {/* WhatsApp Share Button */}
                          <button
                            type="button"
                            title={isAr ? "إرسال السند عبر واتساب" : "Send Receipt via WhatsApp"}
                            onClick={() => handleShareWhatsApp(p)}
                            className="p-1.5 rounded-xl border border-emerald-500/20 bg-emerald-500/5 text-emerald-600 hover:bg-emerald-500/20 transition cursor-pointer shadow-xs"
                          >
                            <WhatsAppIcon className="size-3.5" />
                          </button>

                          {/* View Details Sheet */}
                          <button
                            type="button"
                            title={isAr ? "عرض تفاصيل السند" : "View Details"}
                            onClick={() => handleOpenDetails(p)}
                            className="p-1.5 rounded-xl border border-border/80 bg-card hover:bg-muted transition text-muted-foreground cursor-pointer shadow-xs"
                          >
                            <Eye className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* ─── CARDS VIEW ─── */
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredPayments.map((p) => {
            const voucherNo = getVoucherDisplayNumber(p);
            const destName = getDestinationName(p);
            return (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-3xl border border-border/80 bg-card p-4 shadow-xs transition hover:shadow-md"
              >
                <div className="space-y-3">
                  {/* Card Header: Voucher # and Date */}
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-primary px-2.5 py-0.5 rounded-xl bg-primary/10 border border-primary/20">
                      #{toSystemDigits(voucherNo)}
                    </span>
                    <VortexDateBadge date={p.payment_date} showWeekday size="sm" />
                  </div>

                  {/* Customer Info */}
                  <div>
                    <h4 className="text-sm font-extrabold text-foreground">
                      {p.customers?.name || (isAr ? "عميل نقدي" : "Cash Customer")}
                    </h4>
                    {p.customers?.phone && (
                      <p className="text-[11px] font-mono text-muted-foreground mt-0.5" dir="ltr">
                        {p.customers.phone}
                      </p>
                    )}
                  </div>

                  {/* Amount Hero */}
                  <div className="rounded-2xl border border-border/60 bg-muted/30 p-3 text-center">
                    <span className="text-[10px] font-bold text-muted-foreground uppercase">
                      {isAr ? "المبلغ المقبوض" : "Collected Amount"}
                    </span>
                    <div className="font-mono text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {money(Number(p.amount))}{" "}
                      <span className="text-xs font-bold text-muted-foreground">
                        {currencySymbol}
                      </span>
                    </div>
                  </div>

                  {/* Details Badges */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <PaymentMethodChip value={p.payment_method} />
                    {destName && (
                      <span className="rounded-lg bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {destName}
                      </span>
                    )}
                    {p.sales_invoices && (
                      <span className="rounded-lg bg-muted px-2 py-0.5 text-[11px] font-mono font-medium text-foreground">
                        فاتورة #{toSystemDigits(p.sales_invoices.invoice_number)}
                      </span>
                    )}
                  </div>

                  {p.note && (
                    <p className="text-[11px] text-muted-foreground leading-relaxed line-clamp-2">
                      {p.note}
                    </p>
                  )}
                </div>

                {/* Card Actions */}
                <div className="mt-4 pt-3 border-t border-border/60 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handlePrintVoucher(p)}
                    className="flex-1 h-9 rounded-xl border border-border/80 bg-background hover:bg-muted text-xs font-bold text-foreground flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Printer className="size-3.5" />
                    <span>{isAr ? "طباعة" : "Print"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleShareWhatsApp(p)}
                    className="flex-1 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white flex items-center justify-center gap-1.5 transition cursor-pointer shadow-xs"
                  >
                    <WhatsAppIcon className="size-3.5" />
                    <span>{isAr ? "واتساب" : "WhatsApp"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenDetails(p)}
                    className="size-9 rounded-xl border border-border/80 bg-background hover:bg-muted text-muted-foreground flex items-center justify-center transition cursor-pointer"
                  >
                    <Eye className="size-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ─── CREATE VOUCHER DRAWER ─── */}
      <VortexDrawerDialog
        open={createDrawerOpen}
        onOpenChange={setCreateDrawerOpen}
        size="md"
        title={isAr ? "إصدار سند قبض جديد" : "New Receipt Voucher"}
        subtitle={
          isAr
            ? "تسجيل تحصيل مالي من العميل وتوليد رقم سند رسمي مع خيارات الطباعة والإرسال"
            : "Record customer payment and generate official receipt with print and share options"
        }
        icon={
          <div className="grid size-10 place-items-center rounded-2xl bg-foreground text-background shadow-md">
            <Receipt className="size-5" />
          </div>
        }
      >
        <div className="space-y-4 py-2">
          {/* Customer Selection */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground block">
              {isAr ? "العميل المستلم منه *" : "Customer *"}
            </label>
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="w-full h-11 rounded-2xl border border-border/80 bg-card px-3 text-xs font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
            >
              <option value="">{isAr ? "— اختر العميل —" : "— Select Customer —"}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}{" "}
                  {c.balance > 0
                    ? `(مديونية: ${money(c.balance)} ${currencySymbol})`
                    : "(رصيد صفر)"}
                </option>
              ))}
            </select>
          </div>

          {/* Customer Balance Banner */}
          {selectedCustomer && selectedCustomer.balance > 0 && (
            <div className="flex items-center justify-between rounded-2xl border border-amber-500/20 bg-amber-500/5 px-4 py-2.5 text-xs">
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                {isAr ? "المديونية الحالية على العميل:" : "Current Customer Debt:"}
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-rose-600 dark:text-rose-400 text-sm">
                  {money(selectedCustomer.balance)} {currencySymbol}
                </span>
                <button
                  type="button"
                  onClick={() => setAmount(String(selectedCustomer.balance))}
                  className="rounded-lg bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary hover:bg-primary/20 cursor-pointer"
                >
                  {isAr ? "سداد كامل" : "Full Pay"}
                </button>
              </div>
            </div>
          )}

          {/* Optional Invoice Allocation */}
          {customerInvoices.length > 0 && (
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground block">
                {isAr ? "تخصيص على فاتورة محددة (اختياري)" : "Link to Invoice (Optional)"}
              </label>
              <select
                value={selectedInvoiceId}
                onChange={(e) => {
                  const invId = e.target.value;
                  setSelectedInvoiceId(invId);
                  if (invId) {
                    const found = customerInvoices.find((i) => i.id === invId);
                    if (found) setAmount(String(found.remaining));
                  }
                }}
                className="w-full h-11 rounded-2xl border border-border/80 bg-card px-3 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                <option value="">
                  {isAr
                    ? "— تحصيل عام على الحساب (توزيع تلقائي FIFO) —"
                    : "— General Account Payment —"}
                </option>
                {customerInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    فاتورة #{inv.invoice_number} (المتبقي: {money(inv.remaining)} {currencySymbol})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Amount and tender are aligned as a single payment row. */}
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <label className="block text-xs font-bold text-foreground">
                {isAr ? "المبلغ المقبوض *" : "Collected Amount *"}
              </label>
              <AmountInput
                value={amount === "" ? null : Number(amount)}
                onValueChange={(val) => setAmount(val != null ? String(val) : "")}
                placeholder="0.00"
                className="h-12 w-full text-lg font-mono font-bold"
              />
            </div>

            <div className="min-w-0 space-y-1.5">
              <label className="block text-xs font-bold text-foreground">
                {isAr ? "طريقة ومصدر القبض *" : "Payment Method & Destination *"}
              </label>
              <DynamicPaymentSelector
                context="customer_collection"
                includeCredit={false}
                value={method}
                onChange={setMethod}
                settlement={settlement}
                onSettlementChange={setSettlement}
                disabled={saving}
                className="w-full"
                triggerClassName="h-12 w-full rounded-xl"
              />
            </div>
          </div>

          {/* Payment Date & Notes */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <PosDatePicker
                value={paymentDate}
                onChange={setPaymentDate}
                lang={isAr ? "ar" : "en"}
                label={isAr ? "تاريخ السند *" : "Receipt Date *"}
                controlClassName="h-11 w-full rounded-xl"
                disabled={saving}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground block">
                {isAr ? "بيان / ملاحظات السند" : "Notes / Memo"}
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={isAr ? "بيان السند أو رقم الشيك/الحوالة..." : "Memo or notes..."}
                className="w-full h-11 rounded-2xl border border-border/80 bg-card px-3 text-xs font-medium text-foreground focus:outline-none"
              />
            </div>
          </div>

          {/* Submit Button */}
          <div className="pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveVoucher}
              className="w-full h-12 rounded-2xl bg-primary hover:bg-primary/95 text-primary-foreground font-bold text-sm flex items-center justify-center gap-2 shadow-md active:scale-98 transition cursor-pointer disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Receipt className="size-4" />
              )}
              <span>
                {saving
                  ? isAr
                    ? "جارٍ حفظ وترحيل السند..."
                    : "Recording..."
                  : isAr
                    ? "اعتماد وإصدار سند القبض"
                    : "Issue Receipt Voucher"}
              </span>
            </button>
          </div>
        </div>
      </VortexDrawerDialog>

      {/* ─── SUCCESS MODAL AFTER ISSUING VOUCHER ─── */}
      {successReceipt && (
        <OperationSuccessModal
          open={Boolean(successReceipt)}
          onClose={() => setSuccessReceipt(null)}
          title={isAr ? "تم إصدار سند القبض بنجاح" : "Receipt Issued Successfully"}
          amount={successReceipt.amount}
          currency={successReceipt.currency}
          referenceNumber={successReceipt.receiptNumber}
          customer={{
            id: "",
            name: successReceipt.customerName,
            phone: successReceipt.customerPhone,
            balance: successReceipt.remainingBalance,
          }}
          payment={{
            id: successReceipt.id,
            receiptNumber: successReceipt.receiptNumber,
            date: successReceipt.paymentDate,
            amount: successReceipt.amount,
            method: successReceipt.method,
            remainingBalance: successReceipt.remainingBalance,
            notes: successReceipt.notes,
          }}
          eventType="payment_received"
          onPrint={() => {
            const pObj = payments.find((p) => p.id === successReceipt.id);
            if (pObj) {
              setSuccessReceipt(null);
              handlePrintVoucher(pObj);
            }
          }}
        />
      )}

      {/* ─── TRANSACTION DETAILS SHEET ─── */}
      <VortexTransactionDetailSheet
        open={Boolean(selectedTx)}
        onOpenChange={(op) => !op && setSelectedTx(null)}
        transaction={selectedTx}
      />

      {/* ─── LUXURY PRINT PREVIEW MODAL ─── */}
      {printDoc && (
        <LuxuryPrintPreviewModal
          open={printOpen}
          onClose={() => {
            setPrintOpen(false);
            setPrintDoc(null);
          }}
          doc={printDoc}
          documentType="payment_receipt"
          title={isAr ? "معاينة وطباعة سند القبض" : "Print Receipt Voucher"}
        />
      )}
    </div>
  );
}
