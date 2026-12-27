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
  PencilLine,
} from "lucide-react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { executeCustomerPayment } from "@/lib/api/treasury-bridge";
import { recordCustomerPaymentSplitsFn } from "@/functions/treasury/record-customer-payment-splits";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { PartyPicker, PartyAvatar } from "@/components/commerce/party-picker";
import { InvoicePicker } from "@/components/commerce/invoice-picker";
import { VortexCollectionSheet } from "@/components/vortex-ui/finance/vortex-collection-sheet";
import {
  VoucherDateStamp,
  VoucherListRow,
  SignedAmount,
  VoucherRevisionBadge,
} from "@/components/vouchers/voucher-display";
import { useVoucherRegister } from "@/components/vouchers/use-voucher-register";
import { usePaymentMethods } from "@/hooks/use-payment-methods";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { RecordsView } from "@/components/ui/records-view";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { IconButton } from "@/components/ui/icon-button";
import { useAuth } from "@/lib/auth";
import { VoucherEditDialog } from "@/components/treasury/voucher-edit-dialog";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { todayKey } from "@/lib/time/business-date";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import {
  getPaymentMethodDefinition,
  paymentMethodLabel,
  defaultVesselLabel,
} from "@/lib/payments/payment-methods";
import { DynamicPaymentSelector, PaymentMethodChip } from "@/components/ui/payment-method";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { toast } from "@/components/ui/sonner";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import {
  VortexMetricCard,
  VortexSearchInput,
  VortexDateBadge,
  VortexDrawerDialog,
} from "@/components/vortex-ui";
import { VoucherDetailsSheet } from "@/components/vouchers/voucher-details-sheet";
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
  receipt_number?: string | null;
  transaction_type?: "receipt" | "advance" | "refund" | null;
  /** رقم النسخة — 1 أصلية، وتزيد بمرة مع كل تعديل/عكس. */
  revision_count?: number | null;
  last_edited_at?: string | null;
  last_edit_reason?: string | null;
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

function CustomerReceiptsPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const searchParams = Route.useSearch();
  const { currencySymbol } = useCompanyCurrency();
  const { settings: commSettings } = useCommunicationSettings();

  // View mode (table or cards)
  const [viewMode, setViewMode] = usePersistedViewMode("vortex-receipts-view-mode", "table");

  // Controlled sort state for DataTable
  const [sort, setSort] = useState<DataTableSort | null>(null);

  // Filter & Search states
  const [activeTab, setActiveTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [payments, setPayments] = useState<CustomerPaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Cashboxes, bank accounts, and unified payment methods
  const { activeCashboxes } = useCashboxes();
  const { banks, wallets } = useCompanyBankAccounts();
  const { methods: catalogPaymentMethods } = usePaymentMethods();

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
  const [selectedPayment, setSelectedPayment] = useState<CustomerPaymentRecord | null>(null);
  const [successReceipt, setSuccessReceipt] = useState<any>(null);

  // Print Preview Modal state
  const [printDoc, setPrintDoc] = useState<any>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const { hasRole } = useAuth();
  // نفس صلاحية تعديل الفواتير (المحاسب فما فوق)
  const canEditVouchers = hasRole("accountant");
  const [editVoucherId, setEditVoucherId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyVoucherNumber = useCallback(
    (vNum: string, id: string) => {
      navigator.clipboard.writeText(vNum);
      setCopiedId(id);
      toast.success(isAr ? `تم نسخ رقم السند: ${vNum}` : `Copied voucher number: ${vNum}`);
      setTimeout(() => setCopiedId(null), 2000);
    },
    [isAr],
  );

  // Load all payments - resilient query with separate graceful allocation enrichment
  const fetchPayments = useCallback(
    async (options?: { silent?: boolean }) => {
      // التحديث اللحظي يعيد القراءة بصمت دون إظهار هيكل التحميل فوق البيانات.
      if (!options?.silent) setLoading(true);
      try {
        let result = await (supabase as any)
          .from("customer_payments")
          .select(
            `
          id, customer_id, invoice_id, amount, payment_method, payment_date, note,
          cashbox_id, bank_account_id, created_at,
          receipt_number, payment_reference, transaction_type, revision_count,
          last_edited_at, last_edit_reason,
          customers ( id, name, phone, balance ),
          sales_invoices ( id, invoice_number, total, paid )
        `,
          )
          .order("created_at", { ascending: false })
          .limit(200);

        // Fallback if full wildcard query encounters relationship ambiguity
        if (result.error) {
          console.warn(
            "Primary customer_payments query returned error, using fallback:",
            result.error,
          );
          result = await (supabase as any)
            .from("customer_payments")
            .select(
              `
            id, customer_id, invoice_id, amount, payment_method, payment_date, note,
            cashbox_id, bank_account_id, created_at,
            receipt_number, payment_reference, transaction_type, revision_count,
            last_edited_at, last_edit_reason,
            customers ( id, name, phone, balance ),
            sales_invoices ( id, invoice_number, total, paid )
          `,
            )
            .order("created_at", { ascending: false })
            .limit(200);
        }

        if (result.error) throw result.error;

        const baseList: CustomerPaymentRecord[] = (result.data as any) ?? [];

        // Safe non-blocking enrichment for customer_payment_allocations
        if (baseList.length > 0) {
          try {
            const paymentIds = baseList.map((p) => p.id);
            const { data: allocData, error: allocError } = await (supabase as any)
              .from("customer_payment_allocations")
              .select("payment_id, amount, sales_invoices ( invoice_number )")
              .in("payment_id", paymentIds);

            if (!allocError && allocData && allocData.length > 0) {
              const allocMap = new Map<string, any[]>();
              for (const item of allocData) {
                const list = allocMap.get(item.payment_id) || [];
                list.push(item);
                allocMap.set(item.payment_id, list);
              }
              for (const p of baseList) {
                if (allocMap.has(p.id)) {
                  (p as any).customer_payment_allocations = allocMap.get(p.id);
                }
              }
            }
          } catch (allocErr) {
            console.debug("Customer payment allocations enrichment skipped:", allocErr);
          }
        }

        setPayments(baseList);
      } catch (err: any) {
        console.error("Failed to load customer payments:", err);
        toast.error(isAr ? "تعذر تحميل سندات القبض" : "Failed to load receipts");
      } finally {
        setLoading(false);
      }
    },
    [isAr],
  );

  // Load customer options for create voucher drawer
  const fetchCustomers = useCallback(async () => {
    try {
      const { data, error } = await (supabase as any)
        .from("customers")
        .select("id, name, phone, balance, is_active")
        .order("name");

      if (!error && data) {
        const activeList = data.filter((c: any) => c.is_active !== false);
        setCustomers(
          activeList.map((c: any) => ({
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

  // تحديث لحظي: أي سند قبض أو حركة على حساب العميل أو سداد فاتورة من جهاز آخر.
  useRealtimeRefresh("payments", ["customer_payments", "customer_ledger"], () => {
    void fetchPayments({ silent: true });
  });
  useRealtimeRefresh("payments", ["customers"], () => {
    void fetchCustomers();
  });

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
        if (b) return (b as any).name || (b as any).name_ar;
        const w = wallets.find((acc) => acc.id === p.bank_account_id);
        if (w) return (w as any).name || (w as any).name_ar;
      }
      if (p.cashbox_id) {
        const c = activeCashboxes.find((box) => box.id === p.cashbox_id);
        if (c) return (c as any).name || (c as any).name_ar;
      }
      return defaultVesselLabel(p.payment_method, isAr ? "ar" : "en");
    },
    [banks, wallets, activeCashboxes, isAr],
  );

  // Format voucher number: uses payment_reference if present, or formatted prefix fallback
  const getVoucherDisplayNumber = useCallback((p: CustomerPaymentRecord) => {
    if (p.receipt_number && p.receipt_number.trim().length > 0) {
      return p.receipt_number;
    }
    if (p.payment_reference && p.payment_reference.trim().length > 0) {
      return p.payment_reference;
    }
    const year = p.payment_date ? p.payment_date.slice(0, 4) : "2026";
    return `REC-${year}-${p.id.slice(0, 6).toUpperCase()}`;
  }, []);

  const resolveMethodLabel = useCallback(
    (methodId: string) => {
      const found = catalogPaymentMethods.find(
        (m) => m.id === methodId || m.legacyValue === methodId,
      );
      if (found) return (isAr ? found.nameAr : found.nameEn) ?? found.nameAr;
      return paymentMethodLabel(methodId, isAr ? "ar" : "en");
    },
    [catalogPaymentMethods, isAr],
  );

  const paymentMethodFilterOptions = useMemo(() => {
    if (catalogPaymentMethods.length > 0) {
      return catalogPaymentMethods.map((m) => ({
        value: m.legacyValue || m.id,
        label: (isAr ? m.nameAr : m.nameEn) ?? m.nameAr,
      }));
    }
    return [
      { value: "cash", label: paymentMethodLabel("cash", isAr ? "ar" : "en") },
      { value: "bank_transfer", label: paymentMethodLabel("bank_transfer", isAr ? "ar" : "en") },
      { value: "mobile_money", label: paymentMethodLabel("mobile_money", isAr ? "ar" : "en") },
      { value: "cheque", label: paymentMethodLabel("cheque", isAr ? "ar" : "en") },
    ];
  }, [catalogPaymentMethods, isAr]);

  const toVoucherRow = useCallback(
    (p: CustomerPaymentRecord) => ({
      id: p.id,
      voucherNumber: getVoucherDisplayNumber(p),
      partyId: p.customer_id || null,
      partyName: p.customers?.name || (isAr ? "عميل نقدي" : "Cash Customer"),
      partyPhone: p.customers?.phone || "",
      paymentMethod: p.payment_method || "",
      paymentDate: p.payment_date || "",
      createdAt: p.created_at || "",
      amount: Number(p.amount) || 0,
      note: p.note || "",
      extraSearchText: p.sales_invoices?.invoice_number || "",
    }),
    [getVoucherDisplayNumber, isAr],
  );

  const register = useVoucherRegister({
    items: payments,
    toRow: toVoucherRow,
    isAr,
    partyLabel: isAr ? "العميل" : "Customer",
    partyKind: "customer",
    parties: customers.map((c) => ({
      id: c.id,
      name: c.name,
      phone: "phone" in c ? (c.phone as string | null) : null,
      is_system: "is_system" in c ? (c.is_system as boolean | null) : null,
    })),
    paymentMethods: paymentMethodFilterOptions,
    activeTab,
    searchQuery,
    tableSort: sort,
    onTableSortChange: setSort,
  });

  const filteredPayments = register.items;

  // Metrics
  const metrics = useMemo(() => {
    const signedAmount = (p: CustomerPaymentRecord) =>
      (p.transaction_type === "refund" ? -1 : 1) * (Number(p.amount) || 0);
    const today = todayKey();
    let totalAmount = 0;
    let todayAmount = 0;
    let todayCount = 0;
    let cashAmount = 0;
    let cashCount = 0;
    let bankAmount = 0;
    let bankCount = 0;
    let walletCount = 0;
    let chequeCount = 0;

    for (const p of payments) {
      const amt = signedAmount(p);
      totalAmount += amt;

      const pDate = p.payment_date ? p.payment_date.slice(0, 10) : "";
      if (pDate === today) {
        todayAmount += amt;
        todayCount += 1;
      }

      const m = (p.payment_method || "").toLowerCase();
      if (m === "cash") {
        cashAmount += amt;
        cashCount += 1;
      } else if (m === "mobile_money") {
        bankAmount += amt;
        walletCount += 1;
      } else if (m === "cheque") {
        chequeCount += 1;
      } else {
        bankAmount += amt;
        bankCount += 1;
      }
    }

    return {
      totalCount: payments.length,
      totalAmount,
      todayAmount,
      todayCount,
      cashAmount,
      cashCount,
      bankAmount,
      bankCount,
      walletCount,
      chequeCount,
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

      const res = await executeCustomerPayment({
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
      });

      if (!res?.paymentId) {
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
      const remainingCustBal = Number(res.newBalance);

      setSuccessReceipt({
        id: res.paymentId,
        receiptNumber: generatedReceiptNo,
        amount: numAmount,
        currency: currencySymbol,
        customerName: custObj?.name || "عميل",
        customerPhone: custObj?.phone || null,
        method: paymentMethodLabel(selectedMethodId, isAr ? "ar" : "en"),
        methodId: selectedMethodId,
        paymentDate,
        notes: note.trim() || undefined,
        remainingBalance: remainingCustBal,
        invoiceNumber:
          customerInvoices.find((inv) => inv.id === selectedInvoiceId)?.invoice_number ?? null,
        accountName: settlement.cashboxName || settlement.bankAccountName || null,
        reference: settlement.reference?.trim() || null,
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
  const handlePrintVoucher = useCallback(
    (p: CustomerPaymentRecord) => {
      const voucherNo = getVoucherDisplayNumber(p);
      const destName = getDestinationName(p);
      const docData = buildReceiptVoucherDocument(
        {
          id: p.id,
          receiptNumber: voucherNo,
          date: p.payment_date,
          amount: Number(p.amount),
          currency: currencySymbol,
          method: resolveMethodLabel(p.payment_method),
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
          revision: p.revision_count ?? null,
        },
        "Vortex ERP",
        currencySymbol,
      );
      setPrintDoc(docData);
      setPrintOpen(true);
    },
    [getVoucherDisplayNumber, getDestinationName, resolveMethodLabel, currencySymbol, isAr],
  );

  // Share via WhatsApp
  const handleShareWhatsApp = useCallback(
    (p: CustomerPaymentRecord) => {
      const voucherNo = getVoucherDisplayNumber(p);
      const cust = p.customers;
      const ctx = buildUnifiedContext({
        event: "payment_received",
        customer: {
          id: cust?.id || "",
          name: cust?.name || (isAr ? "العميل الكريم" : "Customer"),
          phone: cust?.phone || null,
          balance: cust?.balance ?? null,
        },
        payment: {
          id: p.id,
          receiptNumber: voucherNo,
          date: p.payment_date,
          amount: Number(p.amount),
          method: p.payment_method || resolveMethodLabel(p.payment_method),
          remainingBalance: cust?.balance ?? undefined,
          invoiceNumber: p.sales_invoices?.invoice_number || undefined,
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
    },
    [getVoucherDisplayNumber, resolveMethodLabel, isAr, commSettings],
  );

  // Open Details Sheet
  const handleOpenDetails = useCallback((p: CustomerPaymentRecord) => {
    setSelectedPayment(p);
  }, []);

  const selectedVoucherDetails = useMemo(() => {
    const p = selectedPayment;
    if (!p) return null;
    return {
      id: p.id,
      number: getVoucherDisplayNumber(p),
      amount: Number(p.amount) || 0,
      date: p.payment_date || p.created_at,
      createdAt: p.created_at,
      transactionType: p.transaction_type ?? null,
      partyName: p.customers?.name || (isAr ? "عميل" : "Customer"),
      partyPhone: p.customers?.phone ?? null,
      partyBalance: p.customers?.balance ?? null,
      methodLabel: resolveMethodLabel(p.payment_method),
      vesselName: getDestinationName(p),
      vesselKind: p.bank_account_id ? ("bank" as const) : ("cashbox" as const),
      reference:
        p.payment_reference && p.payment_reference !== p.receipt_number
          ? p.payment_reference
          : null,
      notes: p.note,
      linkedInvoiceNumber: p.sales_invoices?.invoice_number ?? null,
      allocations: (p.customer_payment_allocations ?? []).map((a) => ({
        invoiceNumber: a.sales_invoices?.invoice_number ?? null,
        amount: Number(a.amount) || 0,
      })),
      revisionCount: p.revision_count ?? 1,
      lastEditedAt: p.last_edited_at ?? null,
      lastEditReason: p.last_edit_reason ?? null,
    };
  }, [selectedPayment, getVoucherDisplayNumber, getDestinationName, resolveMethodLabel, isAr]);

  // DataTable columns for unified Sales-style presentation
  const columns = useMemo<DataTableColumn<CustomerPaymentRecord>[]>(() => {
    return [
      {
        key: "voucher_number",
        header: isAr ? "رقم السند" : "Voucher #",
        sortable: true,
        width: "w-[180px]",
        sortValue: (p) => getVoucherDisplayNumber(p),
        cell: (p) => {
          const voucherNo = getVoucherDisplayNumber(p);
          return (
            <div className="flex flex-col py-0.5">
              <div className="flex items-center gap-1">
                <span className="truncate font-mono text-xs font-bold text-primary">
                  {toSystemDigits(voucherNo)}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    copyVoucherNumber(voucherNo, p.id);
                  }}
                  className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-surface-2 hover:text-foreground transition cursor-pointer"
                  aria-label={isAr ? "نسخ رقم السند" : "Copy voucher number"}
                >
                  {copiedId === p.id ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
                <VoucherRevisionBadge revision={p.revision_count} />
              </div>
              <VoucherDateStamp businessDate={p.payment_date} createdAt={p.created_at} size="sm" />
            </div>
          );
        },
      },
      {
        key: "customer",
        header: isAr ? "العميل" : "Customer",
        sortable: true,
        width: "w-[220px]",
        sortValue: (p) => p.customers?.name || (isAr ? "عميل نقدي" : "Cash Customer"),
        cell: (p) => {
          const name = p.customers?.name || (isAr ? "عميل نقدي" : "Cash Customer");
          const phone = p.customers?.phone;
          const isCash = !p.customers || !p.customer_id;
          return (
            <div className="flex items-center gap-2 py-0.5">
              {isCash ? (
                <span className="grid size-7 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-[10px] font-bold text-primary">
                  {name.slice(0, 1).toUpperCase()}
                </span>
              ) : (
                <PartyAvatar name={name} className="size-7 text-[10px]" />
              )}
              <div className="min-w-0">
                <span className="block truncate text-xs font-medium text-foreground">{name}</span>
                <span
                  className="block truncate text-[10px] text-muted-foreground font-mono"
                  dir="ltr"
                >
                  {phone || (isCash ? (isAr ? "تحصيل عام" : "General Receipt") : "—")}
                </span>
              </div>
            </div>
          );
        },
      },
      {
        key: "payment_method",
        header: isAr ? "طريقة السداد والخزينة" : "Payment & Destination",
        sortable: true,
        width: "w-[180px]",
        sortValue: (p) => p.payment_method,
        cell: (p) => {
          const destName = getDestinationName(p);
          return (
            <div className="flex flex-col items-start gap-0.5 py-0.5">
              <PaymentMethodChip
                value={p.payment_method}
                note={p.note}
                lang={isAr ? "ar" : "en"}
                className="whitespace-nowrap rounded-lg border border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground"
              />
              {destName && (
                <span className="max-w-[150px] truncate ps-1 text-[10px] text-muted-foreground">
                  {destName}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "reference",
        header: isAr ? "المرجع / الربط" : "Reference / Allocation",
        sortable: false,
        width: "w-[160px]",
        cell: (p) => {
          const inv = p.sales_invoices?.invoice_number;
          const alloc = (p.customer_payment_allocations as any)?.[0]?.sales_invoices
            ?.invoice_number;
          const target = inv || alloc;
          if (target) {
            return (
              <span className="inline-flex items-center gap-1 rounded-md bg-blue-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                <FileText className="size-3" />
                {target}
              </span>
            );
          }
          if (p.payment_reference) {
            return (
              <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                <Hash className="size-2.5" />
                {p.payment_reference}
              </span>
            );
          }
          return (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
              {p.transaction_type === "refund"
                ? isAr
                  ? "استرداد رصيد"
                  : "Refund"
                : p.transaction_type === "advance"
                  ? isAr
                    ? "دفعة مقدمة"
                    : "Advance"
                  : isAr
                    ? "دفعة على الحساب"
                    : "On Account"}
            </span>
          );
        },
      },
      {
        key: "note",
        header: isAr ? "البيان / الملاحظات" : "Notes",
        sortable: false,
        width: "w-[160px]",
        cell: (p) => (
          <span
            className="block truncate text-xs text-muted-foreground max-w-[180px]"
            title={p.note || ""}
          >
            {p.note || "—"}
          </span>
        ),
      },
      {
        key: "amount",
        header: isAr ? "المبلغ المقبوض" : "Amount",
        align: "start",
        sortable: true,
        width: "w-[140px]",
        sortValue: (p) => Number(p.amount) || 0,
        cell: (p) => (
          <div className="flex flex-col items-start py-0.5">
            <SignedAmount
              direction={p.transaction_type === "refund" ? "out" : "in"}
              className="text-xs"
            >
              {toSystemDigits(money(Number(p.amount) || 0))}
            </SignedAmount>
          </div>
        ),
      },
      {
        key: "actions",
        header: isAr ? "الإجراءات" : "Actions",
        align: "end",
        width: "w-[128px]",
        cell: (p) => (
          <div
            className="inline-flex items-center gap-1.5 pe-1"
            onClick={(e) => e.stopPropagation()}
          >
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isAr ? "عرض التفاصيل" : "View details"}
              icon={<Eye />}
              round
              onClick={() => handleOpenDetails(p)}
            />
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isAr ? "طباعة السند" : "Print voucher"}
              icon={<Printer />}
              round
              onClick={() => handlePrintVoucher(p)}
            />
            {canEditVouchers && p.transaction_type !== "refund" && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isAr ? "تعديل السند" : "Edit voucher"}
                icon={<PencilLine />}
                round
                onClick={() => setEditVoucherId(p.id)}
              />
            )}
            {p.customers?.phone && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isAr ? "إرسال عبر واتساب" : "WhatsApp"}
                icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
                round
                onClick={() => handleShareWhatsApp(p)}
              />
            )}
          </div>
        ),
      },
    ];
  }, [
    isAr,
    getVoucherDisplayNumber,
    copyVoucherNumber,
    copiedId,
    getDestinationName,
    currencySymbol,
    handleOpenDetails,
    handlePrintVoucher,
    handleShareWhatsApp,
    canEditVouchers,
  ]);

  return (
    <div className="space-y-6 pb-16">
      {/* ─── Unified Top Header & Quick Action Bar ─── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between w-full">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight">
              {isAr ? "سندات القبض والتحصيل" : "Receipt Vouchers"}
            </h1>
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {toSystemDigits(filteredPayments.length.toString())}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isAr
              ? "سجل شامل لكافة سندات القبض والتحصيلات النقدية والبنكية مع إمكانية إعادة الطباعة والمشاركة عبر واتساب"
              : "Complete registry of customer receipts with instant re-printing and WhatsApp notifications"}
          </p>
        </div>

        {/* Quick action button */}
        <div className="flex w-full sm:w-auto items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setCreateDrawerOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3 sm:px-3.5 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-95 cursor-pointer active:scale-95"
            title={isAr ? "إنشاء سند قبض جديد" : "New Receipt Voucher"}
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>{isAr ? "إنشاء سند قبض" : "New Receipt"}</span>
          </button>
        </div>
      </div>

      {/* ─── Vortex Metrics Cards - 2 Columns on Mobile, 4 on Desktop ─── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          title={isAr ? "إجمالي المقبوضات" : "Total Receipts"}
          value={metrics.totalAmount}
          type="currency"
          subtitle={`${toSystemDigits(metrics.totalCount.toString())} ${isAr ? "سند مسجل" : "receipts"}`}
          icon={<Receipt className="h-4 w-4 text-emerald-500" />}
          gradient="emerald"
        />
        <VortexMetricCard
          title={isAr ? "مقبوضات اليوم" : "Today's Receipts"}
          value={metrics.todayAmount}
          type="currency"
          subtitle={`${toSystemDigits(metrics.todayCount.toString())} ${isAr ? "سند صادر اليوم" : "issued today"}`}
          icon={<Calendar className="h-4 w-4 text-blue-500" />}
          gradient="blue"
        />
        <VortexMetricCard
          title={isAr ? "مقبوضات كاش (نقدية)" : "Cash Receipts"}
          value={metrics.cashAmount}
          type="currency"
          subtitle={`${toSystemDigits(metrics.cashCount.toString())} ${isAr ? "سند نقدي" : "cash vouchers"}`}
          icon={<Wallet className="h-4 w-4 text-amber-500" />}
          gradient="amber"
        />
        <VortexMetricCard
          title={isAr ? "بنوك ومحافظ إلكترونية" : "Bank & Wallets"}
          value={metrics.bankAmount}
          type="currency"
          subtitle={`${toSystemDigits((metrics.bankCount + metrics.walletCount).toString())} ${isAr ? "عمليات تحويل" : "transfers"}`}
          icon={<Landmark className="h-4 w-4 text-purple-500" />}
          gradient="purple"
        />
      </div>

      {/* ─── Unified RecordsToolbar (Search, Filter, Sort, View) ─── */}
      <RecordsView<CustomerPaymentRecord>
        toolbar={
          <>
            <RecordsToolbar
              sticky={false}
              searchValue={searchQuery}
              onSearchChange={setSearchQuery}
              searchPlaceholder={
                isAr
                  ? "ابحث برقم السند، اسم العميل، الهاتف، أو الملاحظات..."
                  : "Search voucher #, customer, phone, notes..."
              }
              resultCount={filteredPayments.length}
              compactSearch={false}
              activeFilterCount={register.activeFilterCount}
              onFilterOpen={register.openFilter}
              onClearFilters={register.clearFilters}
              onSortOpen={register.openSort}
              sortActive={register.sortActive}
              viewMode={viewMode}
              onViewModeChange={(m) => setViewMode(m as any)}
              filterChips={
                <QuickFilterBar
                  ariaLabel={isAr ? "فلترة سريعة بوسيلة الدفع" : "Quick payment filter"}
                  items={[
                    { id: "all", label: isAr ? "الكل" : "All", count: metrics.totalCount },
                    { id: "cash", label: isAr ? "نقدية (كاش)" : "Cash", count: metrics.cashCount },
                    {
                      id: "bank",
                      label: isAr ? "بنوك وبطاقات" : "Bank / Card",
                      count: metrics.bankCount,
                    },
                    {
                      id: "wallet",
                      label: isAr ? "محافظ وشبكات" : "Mobile Money",
                      count: metrics.walletCount,
                    },
                    { id: "cheque", label: isAr ? "شيكات" : "Cheques", count: metrics.chequeCount },
                  ]}
                  value={activeTab}
                  onChange={setActiveTab}
                />
              }
            />
            {register.panels}
          </>
        }
        rows={filteredPayments}
        getRowId={(p) => p.id}
        viewMode={viewMode}
        loading={loading}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        onRowClick={(p) => handleOpenDetails(p)}
        renderCard={(p) => {
          const voucherNo = getVoucherDisplayNumber(p);
          const destName = getDestinationName(p);
          const name = p.customers?.name || (isAr ? "عميل نقدي" : "Cash Customer");
          const phone = p.customers?.phone;
          const isCash = !p.customers || !p.customer_id;
          const inv = p.sales_invoices?.invoice_number;
          const alloc = (p.customer_payment_allocations as any)?.[0]?.sales_invoices
            ?.invoice_number;
          const target = inv || alloc;

          return (
            <div
              data-qa="receipt-voucher-card"
              className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-3 transition-all duration-200 hover:shadow-md sm:p-4.5"
              onClick={() => handleOpenDetails(p)}
            >
              <div>
                {/* Header: voucher number and date */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="truncate font-mono text-sm font-bold text-primary">
                        {toSystemDigits(voucherNo)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          copyVoucherNumber(voucherNo, p.id);
                        }}
                        className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-surface-2 hover:text-foreground transition cursor-pointer"
                        aria-label={isAr ? "نسخ رقم السند" : "Copy voucher number"}
                      >
                        {copiedId === p.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <VoucherRevisionBadge revision={p.revision_count} size="md" />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <VoucherDateStamp
                        businessDate={p.payment_date}
                        createdAt={p.created_at}
                        size="sm"
                      />
                      {target ? (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                          <FileText className="size-2.5" />
                          {target}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          {p.transaction_type === "refund"
                            ? isAr
                              ? "استرداد رصيد"
                              : "Refund"
                            : isAr
                              ? "دفعة على الحساب"
                              : "On Account"}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Customer */}
                <div className="mt-3 border-t border-border/60 pt-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    {isCash ? (
                      <span className="grid size-7 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-[10px] font-bold text-primary">
                        {name.slice(0, 1).toUpperCase()}
                      </span>
                    ) : (
                      <PartyAvatar name={name} className="size-7 text-[10px]" />
                    )}
                    <div className="min-w-0">
                      <span className="block truncate text-xs font-medium text-foreground">
                        {name}
                      </span>
                      <span
                        className="block truncate text-[10px] text-muted-foreground font-mono"
                        dir="ltr"
                      >
                        {phone || (isCash ? (isAr ? "تحصيل عام" : "General Receipt") : "—")}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Payment method chip & Destination */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <PaymentMethodChip
                    value={p.payment_method}
                    note={p.note}
                    lang={isAr ? "ar" : "en"}
                    className="whitespace-nowrap rounded-lg border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground"
                  />
                  {destName && (
                    <span className="truncate text-[10px] text-muted-foreground ps-1">
                      {destName}
                    </span>
                  )}
                </div>

                {/* Note if present */}
                {p.note && (
                  <p className="mt-2 text-[11px] text-muted-foreground line-clamp-1" title={p.note}>
                    {p.note}
                  </p>
                )}
              </div>

              {/* Footer: Amount and quick actions */}
              <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3">
                <div>
                  <span className="block text-[10px] text-muted-foreground">
                    {isAr ? "المبلغ المقبوض" : "Amount"}
                  </span>
                  <SignedAmount
                    direction={p.transaction_type === "refund" ? "out" : "in"}
                    className="text-sm font-black"
                  >
                    {toSystemDigits(money(Number(p.amount) || 0))}
                  </SignedAmount>
                </div>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isAr ? "عرض التفاصيل" : "View details"}
                    icon={<Eye />}
                    round
                    onClick={() => handleOpenDetails(p)}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isAr ? "طباعة السند" : "Print voucher"}
                    icon={<Printer />}
                    round
                    onClick={() => handlePrintVoucher(p)}
                  />
                  {canEditVouchers && p.transaction_type !== "refund" && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      tooltip
                      ariaLabel={isAr ? "تعديل السند" : "Edit voucher"}
                      icon={<PencilLine />}
                      round
                      onClick={() => setEditVoucherId(p.id)}
                    />
                  )}
                  {phone && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      tooltip
                      ariaLabel={isAr ? "إرسال عبر واتساب" : "WhatsApp"}
                      icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
                      round
                      onClick={() => handleShareWhatsApp(p)}
                    />
                  )}
                </div>
              </div>
            </div>
          );
        }}
        renderListRow={(p) => {
          const voucherNo = getVoucherDisplayNumber(p);
          const destName = getDestinationName(p);
          const name = p.customers?.name || (isAr ? "عميل نقدي" : "Cash Customer");
          const phone = p.customers?.phone;
          const isRefund = p.transaction_type === "refund";
          const target =
            p.sales_invoices?.invoice_number ||
            (p.customer_payment_allocations as any)?.[0]?.sales_invoices?.invoice_number;
          return (
            <VoucherListRow
              data-qa="receipt-voucher-row"
              number={toSystemDigits(voucherNo)}
              businessDate={p.payment_date}
              createdAt={p.created_at}
              partyName={name}
              partyHint={phone ? <span dir="ltr">{phone}</span> : undefined}
              tone={isRefund ? "out" : "in"}
              amount={`${isRefund ? "−" : "+"}${toSystemDigits(money(Number(p.amount) || 0))}`}
              amountLabel={isAr ? "المبلغ المقبوض" : "Amount"}
              numberAddon={
                <span className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      copyVoucherNumber(voucherNo, p.id);
                    }}
                    className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                    aria-label={isAr ? "نسخ رقم السند" : "Copy voucher number"}
                  >
                    {copiedId === p.id ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                  <VoucherRevisionBadge revision={p.revision_count} />
                </span>
              }
              meta={
                <>
                  <PaymentMethodChip
                    value={p.payment_method}
                    note={p.note}
                    lang={isAr ? "ar" : "en"}
                    className="whitespace-nowrap rounded-lg border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground"
                  />
                  {destName ? <span className="truncate">{destName}</span> : null}
                  {target ? (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                      <FileText className="size-2.5" />
                      {target}
                    </span>
                  ) : null}
                </>
              }
              actions={
                <>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isAr ? "عرض التفاصيل" : "View details"}
                    icon={<Eye />}
                    round
                    onClick={() => handleOpenDetails(p)}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isAr ? "طباعة السند" : "Print voucher"}
                    icon={<Printer />}
                    round
                    onClick={() => handlePrintVoucher(p)}
                  />
                  {canEditVouchers && p.transaction_type !== "refund" && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      tooltip
                      ariaLabel={isAr ? "تعديل السند" : "Edit voucher"}
                      icon={<PencilLine />}
                      round
                      onClick={() => setEditVoucherId(p.id)}
                    />
                  )}
                  {phone ? (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      tooltip
                      ariaLabel={isAr ? "إرسال عبر واتساب" : "WhatsApp"}
                      icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
                      round
                      onClick={() => handleShareWhatsApp(p)}
                    />
                  ) : null}
                </>
              }
            />
          );
        }}
        empty={{
          icon: <Receipt />,
          title: isAr ? "لا توجد سندات قبض مطابقة" : "No matching receipts",
          description:
            searchQuery || activeTab !== "all"
              ? isAr
                ? "جرب تعديل خيارات البحث أو التصفية"
                : "Try adjusting your search query or filters"
              : isAr
                ? "يمكنك تسجيل أول سند قبض للعميل الآن"
                : "Start recording your first customer receipt",
          action: (
            <button
              type="button"
              onClick={() => setCreateDrawerOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isAr ? "إنشاء سند قبض جديد" : "New Receipt"}</span>
            </button>
          ),
        }}
      />

      {/* ─── CREATE VOUCHER SHEET (Unified VortexCollectionSheet) ─── */}
      <VortexCollectionSheet
        open={createDrawerOpen}
        onOpenChange={(open) => {
          setCreateDrawerOpen(open);
          if (!open) {
            setSelectedInvoiceId("");
          }
        }}
        customer={
          selectedCustomer
            ? {
                id: selectedCustomer.id,
                name: selectedCustomer.name,
                phone: selectedCustomer.phone,
                balance: Number(selectedCustomer.balance) || 0,
              }
            : null
        }
        initialInvoiceId={selectedInvoiceId || null}
        invoices={customerInvoices.map((inv) => ({
          id: inv.id,
          total: Number(inv.total) || 0,
          paid: Number(inv.paid) || 0,
        }))}
        partySelection={
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground block">
              {isAr ? "العميل *" : "Customer *"}
            </label>
            <PartyPicker
              kind="customer"
              lang={isAr ? "ar" : "en"}
              label={isAr ? "اختر العميل" : "Select Customer"}
              value={selectedCustomerId}
              onChange={(val) => {
                setSelectedCustomerId(val);
                setSelectedInvoiceId("");
              }}
              options={customers.map((c) => ({
                id: c.id,
                name: c.name,
                phone: c.phone,
                balance: c.balance,
              }))}
              className="w-full"
            />
          </div>
        }
        invoiceSelection={
          customerInvoices.length > 0 ? (
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground block">
                {isAr ? "تخصيص على فاتورة محددة (اختياري)" : "Link to Invoice (Optional)"}
              </label>
              <InvoicePicker
                lang={isAr ? "ar" : "en"}
                label={isAr ? "الفاتورة المرتبطة" : "Linked invoice"}
                emptyLabel={isAr ? "تحصيل عام على الحساب" : "General on-account collection"}
                value={selectedInvoiceId}
                onChange={setSelectedInvoiceId}
                options={customerInvoices.map((inv) => ({
                  id: inv.id,
                  invoiceNumber: inv.invoice_number,
                  total: inv.total,
                  paid: inv.paid,
                  date: inv.created_at,
                }))}
              />
            </div>
          ) : null
        }
        onSuccess={() => {
          void fetchPayments();
          void fetchCustomers();
        }}
      />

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
            methodId: successReceipt.methodId,
            remainingBalance: successReceipt.remainingBalance,
            notes: successReceipt.notes,
            invoiceNumber: successReceipt.invoiceNumber ?? null,
          }}
          paymentAccount={successReceipt.accountName}
          paymentReference={successReceipt.reference}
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
      <VoucherDetailsSheet
        open={Boolean(selectedPayment)}
        onOpenChange={(op) => !op && setSelectedPayment(null)}
        kind="receipt"
        voucher={selectedVoucherDetails}
        onPrint={selectedPayment ? () => handlePrintVoucher(selectedPayment) : undefined}
        onWhatsApp={selectedPayment ? () => handleShareWhatsApp(selectedPayment) : undefined}
        onEdit={
          selectedPayment && canEditVouchers && selectedPayment.transaction_type !== "refund"
            ? () => setEditVoucherId(selectedPayment.id)
            : undefined
        }
      />

      <VoucherEditDialog
        open={!!editVoucherId}
        onOpenChange={(o) => !o && setEditVoucherId(null)}
        documentType="customer_payment"
        documentId={editVoucherId}
        onSaved={() => {
          void fetchPayments();
        }}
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
