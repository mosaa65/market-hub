import { cn } from "@/lib/utils";
import { ModuleGuard } from "@/lib/modules";
import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  ArrowDownLeft,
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
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { recordSupplierPaymentFn } from "@/functions/treasury/record-supplier-payment";
import { PageHeader } from "@/components/page-header";
import { PrimaryAction } from "@/components/ui/primary-action";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { todayKey } from "@/lib/time/business-date";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
import { AmountInput } from "@/components/ui/amount-input";
import { DynamicPaymentSelector, PaymentMethodChip } from "@/components/ui/payment-method";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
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
import { buildSupplierVoucherDocument } from "@/lib/printing/voucher-document";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { useCommunicationSettings } from "@/lib/communication/settings-store";

const paymentVouchersSearchSchema = z.object({
  supplierId: z.string().optional(),
});

export const Route = createFileRoute("/_app/payment-vouchers")({
  validateSearch: (search: Record<string, unknown>) => paymentVouchersSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "سندات الصرف — فورتيكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="purchases">
      <SupplierPaymentVouchersPage />
    </ModuleGuard>
  ),
});

interface SupplierPaymentRecord {
  id: string;
  voucher_number: string;
  supplier_id: string;
  amount: number;
  payment_method: string;
  account_code: string | null;
  payment_date: string;
  notes: string | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
  created_at: string;
  suppliers?: {
    id: string;
    name: string;
    phone: string | null;
    balance?: number | null;
  } | null;
}

interface SupplierOption {
  id: string;
  name: string;
  phone: string | null;
  balance: number;
}

function PaymentVoucherTableSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead className="bg-muted/40 border-b border-border/70 text-xs font-semibold text-muted-foreground uppercase">
            <tr>
              <th className="px-4 py-3.5">...</th>
              <th className="px-4 py-3.5">...</th>
              <th className="px-4 py-3.5">...</th>
              <th className="px-4 py-3.5">...</th>
              <th className="px-4 py-3.5">...</th>
              <th className="px-4 py-3.5">...</th>
              <th className="px-4 py-3.5">...</th>
              <th className="px-4 py-3.5">...</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {Array.from({ length: 6 }).map((_, i) => (
              <tr key={i} className="animate-pulse">
                <td className="px-4 py-3.5">
                  <div className="h-5 w-24 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5">
                  <div className="h-5 w-20 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5">
                  <div className="h-5 w-32 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5">
                  <div className="h-5 w-24 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5">
                  <div className="h-5 w-24 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5 text-left">
                  <div className="h-5 w-20 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5">
                  <div className="h-5 w-28 rounded-md bg-muted/60" />
                </td>
                <td className="px-4 py-3.5 text-center">
                  <div className="mx-auto h-6 w-20 rounded-md bg-muted/60" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PaymentVoucherCardsSkeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="animate-pulse rounded-2xl border border-border/70 bg-card p-5 shadow-xs space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="h-5 w-24 rounded-md bg-muted/60" />
            <div className="h-5 w-20 rounded-md bg-muted/60" />
          </div>
          <div className="space-y-1.5">
            <div className="h-4 w-32 rounded bg-muted/60" />
            <div className="h-3 w-24 rounded bg-muted/60" />
          </div>
          <div className="h-16 rounded-xl bg-muted/40" />
          <div className="flex gap-2">
            <div className="h-6 w-20 rounded-md bg-muted/60" />
            <div className="h-6 w-24 rounded-md bg-muted/60" />
          </div>
          <div className="h-9 rounded-xl bg-muted/50" />
        </div>
      ))}
    </div>
  );
}

function SupplierPaymentVouchersPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const searchParams = Route.useSearch();
  const { currencySymbol } = useCompanyCurrency();
  const { settings: commSettings } = useCommunicationSettings();

  // View mode (table or cards)
  const [viewMode, setViewMode] = usePersistedViewMode(
    "vortex-payment-vouchers-view-mode",
    "table",
  );

  // Filter & Search states
  const [activeTab, setActiveTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [vouchers, setVouchers] = useState<SupplierPaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Cashboxes and bank accounts
  const { cashboxes } = useCashboxes();
  const { accounts: allBankAccounts } = useCompanyBankAccounts();

  // Create Voucher Modal / Drawer state
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    searchParams?.supplierId || "",
  );
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(todayKey);
  const [method, setMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  // Post-save & details modal states
  const [selectedTx, setSelectedTx] = useState<any>(null);
  const [successVoucher, setSuccessVoucher] = useState<any>(null);

  // Print Preview Modal state
  const [printDoc, setPrintDoc] = useState<any>(null);
  const [printOpen, setPrintOpen] = useState(false);

  // Load all supplier payments
  const fetchVouchers = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await (supabase as any)
        .from("supplier_payments")
        .select(
          `
          id, voucher_number, supplier_id, amount, payment_method, account_code,
          payment_date, notes, cashbox_id, bank_account_id, created_at,
          suppliers ( id, name, phone, balance )
        `,
        )
        .order("created_at", { ascending: false })
        .limit(250);

      if (error) throw error;
      setVouchers((data as any) ?? []);
    } catch (err: any) {
      console.error("Failed to load supplier payment vouchers:", err);
      toast.error(isAr ? "تعذر تحميل سندات الصرف" : "Failed to load payment vouchers");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  // Load supplier options for create voucher drawer
  const fetchSuppliers = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("suppliers")
        .select("id, name, phone, balance")
        .order("name");

      if (!error && data) {
        setSuppliers(
          data.map((s: any) => ({
            id: s.id,
            name: s.name,
            phone: s.phone,
            balance: Number(s.balance || 0),
          })),
        );
      }
    } catch (err) {
      console.error("Failed to load suppliers:", err);
    }
  }, []);

  useEffect(() => {
    fetchVouchers();
    fetchSuppliers();
  }, [fetchVouchers, fetchSuppliers]);

  // Handle URL search params
  useEffect(() => {
    if (searchParams?.supplierId) {
      setSelectedSupplierId(searchParams.supplierId);
      setCreateDrawerOpen(true);
    }
  }, [searchParams?.supplierId]);

  const resolveVoucherVessel = useCallback(
    (v: Pick<SupplierPaymentRecord, "cashbox_id" | "bank_account_id" | "payment_method">) => {
      const cashbox = v.cashbox_id ? cashboxes.find((c) => c.id === v.cashbox_id) : undefined;
      const bankAccount = v.bank_account_id
        ? allBankAccounts.find((b) => b.id === v.bank_account_id)
        : undefined;
      const cashboxName = cashbox?.name_ar;
      const bankName = bankAccount?.name_ar;
      const sourceDesc =
        bankName || cashboxName || defaultVesselLabel(v.payment_method, isAr ? "ar" : "en");
      return { cashboxName, bankName, sourceDesc };
    },
    [cashboxes, allBankAccounts, isAr],
  );

  // Selected supplier details
  const currentSupplier = useMemo(() => {
    return suppliers.find((s) => s.id === selectedSupplierId) || null;
  }, [suppliers, selectedSupplierId]);

  // Quick fill total balance
  const handleFillBalance = () => {
    if (currentSupplier && currentSupplier.balance > 0) {
      setAmount(String(currentSupplier.balance));
    }
  };

  // Submit Handler
  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = parseFloat(amount);
    if (!selectedSupplierId) {
      toast.error(isAr ? "يرجى اختيار المورد أولاً" : "Please select a supplier");
      return;
    }
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      toast.error(isAr ? "يرجى إدخال مبلغ صحيح أكبر من الصفر" : "Please enter a valid amount");
      return;
    }

    const isElectronicMethod =
      method === "bank_transfer" ||
      method === "mobile_money" ||
      settlement.method === "bank_transfer" ||
      settlement.paymentMethodId === "bank_transfer" ||
      settlement.paymentMethodId === "mobile_money";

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
      const refNote = settlement.reference?.trim()
        ? `${isAr ? "رقم الحوالة/المرجع" : "Ref"}: ${settlement.reference.trim()}`
        : "";
      const combinedNotes = [notes.trim(), refNote].filter(Boolean).join(" — ");

      const res = await recordSupplierPaymentFn({
        data: {
          supplierId: selectedSupplierId,
          amount: parsedAmount,
          paymentMethod: settlement.paymentMethodId || settlement.method || method,
          paymentDate: paymentDate || todayKey(),
          notes: combinedNotes || undefined,
          cashboxId: settlement.cashboxId || undefined,
          bankAccountId: settlement.bankAccountId || undefined,
        },
      });

      if (!res.ok) {
        throw new Error(isAr ? "فشل تسجيل سند الصرف" : "Failed to record payment voucher");
      }

      toast.success(isAr ? "تم إصدار سند الصرف بنجاح" : "Payment voucher issued successfully");

      const voucherNum = res.voucherNumber || `PV-${new Date().getFullYear()}`;

      const effectiveMethod = settlement.paymentMethodId || settlement.method || method;
      const chosenCashboxName =
        (settlement.cashboxId
          ? cashboxes.find((c) => c.id === settlement.cashboxId)?.name_ar
          : undefined) || settlement.cashboxName;
      const chosenBankName =
        (settlement.bankAccountId
          ? allBankAccounts.find((b) => b.id === settlement.bankAccountId)?.name_ar
          : undefined) || settlement.bankAccountName;

      // Set success modal state
      setSuccessVoucher({
        voucherNumber: voucherNum,
        amount: parsedAmount,
        supplierName: currentSupplier?.name || "المورد",
        supplierPhone: currentSupplier?.phone,
        date: paymentDate || todayKey(),
        method: paymentMethodLabel(effectiveMethod, isAr ? "ar" : "en"),
        remainingBalance:
          res.newBalance ?? (currentSupplier ? currentSupplier.balance - parsedAmount : 0),
        notes: notes.trim() || null,
<<<<<<< HEAD
        cashboxName: activeCashboxes.find((c) => c.id === selectedCashboxId)?.name_ar,
        bankAccountName: [...banks, ...wallets].find((b) => b.id === selectedBankAccountId)
          ?.name_ar,
=======
        cashboxName: chosenCashboxName || undefined,
        bankAccountName: chosenBankName || undefined,
>>>>>>> origin/fix/treasury-vessels-unification
      });

      // Reset form
      setAmount("");
      setNotes("");
      setSettlement({ method: "cash", paymentMethodId: "cash", reference: "" });
      setCreateDrawerOpen(false);

      // Refresh list
      fetchVouchers();
      fetchSuppliers();
    } catch (err: any) {
      console.error("Error creating payment voucher:", err);
      toast.error(err.message || (isAr ? "حدث خطأ أثناء حفظ السند" : "An error occurred"));
    } finally {
      setSaving(false);
    }
  };

  // KPI Metrics Calculation
  const metrics = useMemo(() => {
    const today = todayKey();
    let totalAmount = 0;
    let todayAmount = 0;
    let todayCount = 0;
    let cashAmount = 0;
    let cashCount = 0;
    let bankAmount = 0;
    let bankCount = 0;

    for (const v of vouchers) {
      const amt = Number(v.amount) || 0;
      totalAmount += amt;

      const vDate = v.payment_date ? v.payment_date.slice(0, 10) : "";
      if (vDate === today) {
        todayAmount += amt;
        todayCount += 1;
      }

      const m = (v.payment_method || "").toLowerCase();
      if (m === "cash") {
        cashAmount += amt;
        cashCount += 1;
      } else {
        bankAmount += amt;
        bankCount += 1;
      }
    }

    return {
      totalCount: vouchers.length,
      totalAmount,
      todayAmount,
      todayCount,
      cashAmount,
      cashCount,
      bankAmount,
      bankCount,
    };
  }, [vouchers]);

  // Filtered vouchers list
  const filteredVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      // Tab filter
      const m = (v.payment_method || "").toLowerCase();
      if (activeTab === "cash") {
        if (m !== "cash") return false;
      } else if (activeTab === "bank") {
        if (!["bank", "bank_transfer", "transfer", "card"].includes(m)) return false;
      } else if (activeTab === "wallet") {
        if (!m.includes("wallet") && m !== "mobile_money") return false;
      } else if (activeTab === "cheque") {
        if (!m.includes("cheque")) return false;
      }

      // Search query
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      const num = (v.voucher_number || "").toLowerCase();
      const sName = (v.suppliers?.name || "").toLowerCase();
      const sPhone = (v.suppliers?.phone || "").toLowerCase();
      const n = (v.notes || "").toLowerCase();

      return num.includes(q) || sName.includes(q) || sPhone.includes(q) || n.includes(q);
    });
  }, [vouchers, activeTab, searchQuery]);

  // Quick tabs definition
  const filterTabs = useMemo(
    () => [
      { id: "all", label: isAr ? "كافة السندات" : "All", count: vouchers.length },
      { id: "cash", label: isAr ? "نقداً" : "Cash", count: metrics.cashCount },
      { id: "bank", label: isAr ? "بنكي / تحويل" : "Bank", count: metrics.bankCount },
      { id: "wallet", label: isAr ? "محافظ" : "Wallets" },
      { id: "cheque", label: isAr ? "شيكات" : "Cheques" },
    ],
    [isAr, vouchers.length, metrics.cashCount, metrics.bankCount],
  );

  // Helper to open Print Modal for a voucher
  const handlePrintVoucher = (v: SupplierPaymentRecord) => {
<<<<<<< HEAD
    const cashboxName =
      activeCashboxes.find((c) => c.id === v.cashbox_id)?.name_ar ||
      ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name_ar ||
      (activeCashboxes.find((c) => c.id === v.cashbox_id) as any)?.name_ar ||
      ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name;
    const bankName =
      [...banks, ...wallets].find((b) => b.id === v.bank_account_id)?.name_ar ||
      ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name_ar ||
      (activeCashboxes.find((c) => c.id === v.cashbox_id) as any)?.name_ar ||
      ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name;
=======
    const { cashboxName, bankName } = resolveVoucherVessel(v);
>>>>>>> origin/fix/treasury-vessels-unification

    const doc = buildSupplierVoucherDocument(
      {
        id: v.id,
        voucherNumber: v.voucher_number || `#PV-${v.id.slice(0, 6)}`,
        date: v.payment_date || v.created_at,
        amount: Number(v.amount) || 0,
        currency: currencySymbol,
        method: paymentMethodLabel(v.payment_method, isAr ? "ar" : "en"),
        supplier: {
          name: v.suppliers?.name || (isAr ? "مورد نقدي" : "Supplier"),
          phone: v.suppliers?.phone,
          balance: v.suppliers?.balance,
        },
        cashboxName,
        bankAccountName: bankName,
        notes: v.notes,
        remainingBalance: v.suppliers?.balance,
      },
      "فورتيكس ERP",
      currencySymbol,
    );

    setPrintDoc(doc);
    setPrintOpen(true);
  };

  // Helper for WhatsApp message
  const handleWhatsAppShare = (v: SupplierPaymentRecord) => {
    const phone = v.suppliers?.phone ? v.suppliers.phone.replace(/[^0-9]/g, "") : "";
    const sName = v.suppliers?.name || "المورد الكريم";
    const vNum = v.voucher_number || `#PV-${v.id.slice(0, 6)}`;
    const amt = money(Number(v.amount) || 0);
    const date = v.payment_date ? v.payment_date.slice(0, 10) : "";
    const methodStr = paymentMethodLabel(v.payment_method, "ar");
    const notesStr = v.notes?.trim() ? `البيان: ${v.notes}` : "";

    const text = `السلام عليكم ورحمة الله وبركاته،\nالأخ / المورد: ${sName}\nتم إصدار سند صرف لصالحكم برقم: ${vNum}\nالمبلغ: ${amt} ${currencySymbol}\nطريقة الصرف: ${methodStr}\nالتاريخ: ${date}\n${notesStr ? notesStr + "\n" : ""}شكراً لتعاملكم معنا.`;

    if (phone) {
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, "_blank");
    } else {
      navigator.clipboard?.writeText(text);
      toast.success(
        isAr
          ? "تم نسخ رسالة سند الصرف إلى الحافظة (لا يوجد هاتف مسجل)"
          : "Voucher message copied to clipboard",
      );
    }
  };

  // Helper for viewing full voucher details
  const handleViewDetails = (v: SupplierPaymentRecord) => {
<<<<<<< HEAD
    const cashboxName =
      activeCashboxes.find((c) => c.id === v.cashbox_id)?.name_ar ||
      ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name_ar ||
      (activeCashboxes.find((c) => c.id === v.cashbox_id) as any)?.name_ar ||
      ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name;
    const bankName =
      [...banks, ...wallets].find((b) => b.id === v.bank_account_id)?.name_ar ||
      ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name_ar ||
      (activeCashboxes.find((c) => c.id === v.cashbox_id) as any)?.name_ar ||
      ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name;
=======
    const { sourceDesc } = resolveVoucherVessel(v);
>>>>>>> origin/fix/treasury-vessels-unification

    setSelectedTx({
      id: v.id,
      title: isAr ? "تفاصيل سند الصرف" : "Payment Voucher Details",
      referenceNumber: v.voucher_number || `#PV-${v.id.slice(0, 6)}`,
      amount: Number(v.amount) || 0,
      currency: currencySymbol,
      date: v.payment_date || v.created_at,
      status: "completed",
      statusLabel: isAr ? "معتمد ومرحل" : "Approved",
      statusColor: "emerald",
      paymentMethod: paymentMethodLabel(v.payment_method, isAr ? "ar" : "en"),
      party: {
        role: "supplier",
        name: v.suppliers?.name || (isAr ? "مورد" : "Supplier"),
        phone: v.suppliers?.phone,
        secondaryText:
          v.suppliers?.balance !== undefined
            ? `الرصيد: ${money(Number(v.suppliers.balance))} ${currencySymbol}`
            : undefined,
      },
      metadata: [
        {
          label: isAr ? "طريقة الدفع" : "Method",
          value: paymentMethodLabel(v.payment_method, isAr ? "ar" : "en"),
        },
        {
          label: isAr ? "الحساب / الخزينة" : "Account",
          value: sourceDesc,
        },
        { label: isAr ? "تاريخ السند" : "Date", value: v.payment_date?.slice(0, 10) },
      ],
      notes: v.notes || undefined,
      actions: [
        {
          label: isAr ? "طباعة السند" : "Print",
          icon: <Printer className="w-4 h-4" />,
          onClick: () => {
            setSelectedTx(null);
            handlePrintVoucher(v);
          },
          variant: "primary",
        },
        {
          label: isAr ? "إرسال عبر واتساب" : "WhatsApp",
          icon: <WhatsAppIcon className="w-4 h-4" />,
          onClick: () => handleWhatsAppShare(v),
        },
      ],
    });
  };

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-7xl mx-auto">
      {/* ── Page Header ── */}
      <PageHeader
        title={isAr ? "سندات الصرف للموردين" : "Supplier Payment Vouchers"}
        subtitle={
          isAr
            ? "إدارة وإصدار سندات الصرف وسداد دفعات الموردين والجهات الدائنة مع خيارات الطباعة والمشاركة"
            : "Manage, issue, and reprint supplier disbursement vouchers with WhatsApp and thermal printing"
        }
        actions={
          <PrimaryAction
            onClick={() => {
              setAmount("");
              setNotes("");
              setCreateDrawerOpen(true);
            }}
            label={isAr ? "إضافة سند صرف" : "New Payment Voucher"}
            icon={<Plus className="w-4 h-4" />}
          />
        }
      />

      {/* ── Top Module Subnavigation ── */}
      <div className="flex items-center gap-2 border-b border-border/60 pb-3">
        <Link
          to="/payments"
          className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground transition-all"
        >
          <Receipt className="size-3.5" />
          <span>{isAr ? "سندات القبض (استلام)" : "Receipt Vouchers"}</span>
        </Link>
        <Link
          to="/payment-vouchers"
          className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-primary text-primary-foreground shadow-xs shadow-primary/20 transition-all"
        >
          <ArrowDownLeft className="size-3.5" />
          <span>{isAr ? "سندات الصرف (صرف)" : "Payment Vouchers"}</span>
        </Link>
      </div>

      {/* ── Metric Cards ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <VortexMetricCard
          label={isAr ? "إجمالي سندات الصرف" : "Total Disbursements"}
          value={`${formatSystemNumber(metrics.totalAmount)} ${currencySymbol}`}
          subtitle={isAr ? `${metrics.totalCount} سند مسجل` : `${metrics.totalCount} vouchers`}
          icon={<Receipt className="w-5 h-5 text-rose-600 dark:text-rose-400" />}
        />

        <VortexMetricCard
          label={isAr ? "صرفيات اليوم" : "Today's Disbursements"}
          value={`${formatSystemNumber(metrics.todayAmount)} ${currencySymbol}`}
          subtitle={isAr ? `${metrics.todayCount} سند اليوم` : `${metrics.todayCount} today`}
          icon={<Calendar className="w-5 h-5 text-amber-600 dark:text-amber-400" />}
        />

        <VortexMetricCard
          label={isAr ? "السندات النقدية" : "Cash Disbursements"}
          value={`${formatSystemNumber(metrics.cashAmount)} ${currencySymbol}`}
          subtitle={isAr ? `${metrics.cashCount} سند نقدي` : `${metrics.cashCount} cash`}
          icon={<Wallet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />}
        />

        <VortexMetricCard
          label={isAr ? "البنوك والمحافظ" : "Bank & Wallets"}
          value={`${formatSystemNumber(metrics.bankAmount)} ${currencySymbol}`}
          subtitle={isAr ? `${metrics.bankCount} سند بنكي` : `${metrics.bankCount} transfer`}
          icon={<Landmark className="w-5 h-5 text-blue-600 dark:text-blue-400" />}
        />
      </div>

      {/* ── Filter Bar & Controls ── */}
      <div className="space-y-4">
        <QuickFilterBar items={filterTabs} value={activeTab} onChange={setActiveTab} />

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="w-full sm:max-w-md">
            <VortexSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder={
                isAr
                  ? "البحث برقم السند، اسم المورد، الهاتف أو البيان..."
                  : "Search voucher #, supplier, notes..."
              }
            />
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => {
                fetchVouchers();
                fetchSuppliers();
              }}
              disabled={loading}
              title={isAr ? "تحديث البيانات" : "Refresh"}
              className="grid size-10 shrink-0 place-items-center rounded-2xl border border-border/80 bg-card hover:bg-muted text-muted-foreground transition active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </button>
            <RecordsViewToggle value={viewMode} onChange={setViewMode} />
          </div>
        </div>
      </div>

      {/* ── Main Records Section ── */}
      {loading ? (
        viewMode === "table" ? (
          <PaymentVoucherTableSkeleton />
        ) : (
          <PaymentVoucherCardsSkeleton />
        )
      ) : filteredVouchers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/80 p-12 text-center bg-card/40">
          <Receipt className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
          <h3 className="text-base font-semibold text-foreground mb-1">
            {isAr ? "لا توجد سندات صرف مطابقة" : "No payment vouchers found"}
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            {isAr
              ? "لم يتم العثور على أي سندات صرف توافق خيارات التصفية أو البحث الحالية"
              : "No payment records match the current filters or search term"}
          </p>
          <button
            onClick={() => {
              setActiveTab("all");
              setSearchQuery("");
            }}
            className="text-sm font-medium text-primary hover:underline"
          >
            {isAr ? "إعادة ضبط التصفية" : "Reset filters"}
          </button>
        </div>
      ) : viewMode === "table" ? (
        /* ── TABLE VIEW ── */
        <div className="rounded-2xl border border-border/70 bg-card overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="bg-muted/40 border-b border-border/70 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3.5">{isAr ? "رقم السند" : "Voucher #"}</th>
                  <th className="px-4 py-3.5">{isAr ? "التاريخ" : "Date"}</th>
                  <th className="px-4 py-3.5">
                    {isAr ? "المورد / المستفيد" : "Supplier / Beneficiary"}
                  </th>
                  <th className="px-4 py-3.5">{isAr ? "طريقة الصرف" : "Method"}</th>
                  <th className="px-4 py-3.5">{isAr ? "الحساب / الخزينة" : "Source Account"}</th>
                  <th className="px-4 py-3.5 text-left">{isAr ? "المبلغ المصروف" : "Amount"}</th>
                  <th className="px-4 py-3.5">{isAr ? "البيان" : "Memo"}</th>
                  <th className="px-4 py-3.5 text-center">{isAr ? "الإجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredVouchers.map((v) => {
<<<<<<< HEAD
                  const cashboxName =
                    activeCashboxes.find((c) => c.id === v.cashbox_id)?.name_ar ||
                    ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)
                      ?.name_ar ||
                    (activeCashboxes.find((c) => c.id === v.cashbox_id) as any)?.name_ar ||
                    ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name;
                  const bankName =
                    [...banks, ...wallets].find((b) => b.id === v.bank_account_id)?.name_ar ||
                    ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)
                      ?.name_ar ||
                    (activeCashboxes.find((c) => c.id === v.cashbox_id) as any)?.name_ar ||
                    ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name;
                  const sourceDesc =
                    bankName || cashboxName || (isAr ? "الخزينة الرئيسية" : "Main Vault");
=======
                  const { sourceDesc } = resolveVoucherVessel(v);
>>>>>>> origin/fix/treasury-vessels-unification

                  return (
                    <tr
                      key={v.id}
                      className="hover:bg-muted/30 transition-colors group cursor-pointer"
                      onClick={() => handleViewDetails(v)}
                    >
                      {/* رقم السند */}
                      <td className="px-4 py-3.5 whitespace-nowrap font-mono font-medium text-foreground">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200/60 dark:border-rose-900/40">
                            {v.voucher_number || `#PV-${v.id.slice(0, 6)}`}
                          </span>
                        </div>
                      </td>

                      {/* التاريخ */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-muted-foreground text-xs">
                        <VortexDateBadge date={v.payment_date || v.created_at} />
                      </td>

                      {/* المورد */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="font-medium text-foreground flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-muted-foreground" />
                          <span>{v.suppliers?.name || (isAr ? "مورد نقدي" : "Supplier")}</span>
                        </div>
                        {v.suppliers?.phone && (
                          <div className="text-xs text-muted-foreground font-mono mt-0.5">
                            {v.suppliers.phone}
                          </div>
                        )}
                      </td>

                      {/* طريقة الصرف */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <PaymentMethodChip value={v.payment_method} />
                      </td>

                      {/* الحساب / الخزينة */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-xs text-muted-foreground">
                        {sourceDesc}
                      </td>

                      {/* المبلغ */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-left font-mono font-bold text-rose-600 dark:text-rose-400">
                        {formatSystemNumber(Number(v.amount) || 0)} {currencySymbol}
                      </td>

                      {/* البيان */}
                      <td
                        className="px-4 py-3.5 max-w-[200px] truncate text-xs text-muted-foreground"
                        title={v.notes || ""}
                      >
                        {v.notes?.trim() || "—"}
                      </td>

                      {/* الإجراءات */}
                      <td
                        className="px-4 py-3.5 whitespace-nowrap text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-center gap-1.5">
                          {/* عرض التفاصيل */}
                          <button
                            type="button"
                            onClick={() => handleViewDetails(v)}
                            title={isAr ? "عرض التفاصيل" : "View Details"}
                            className="p-1.5 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted/70 transition-colors"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {/* إعادة الطباعة */}
                          <button
                            type="button"
                            onClick={() => handlePrintVoucher(v)}
                            title={isAr ? "طباعة السند" : "Print Voucher"}
                            className="p-1.5 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted/70 transition-colors"
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          {/* مشاركة واتساب */}
                          <button
                            type="button"
                            onClick={() => handleWhatsAppShare(v)}
                            title={isAr ? "مشاركة عبر واتساب" : "Share via WhatsApp"}
                            className="p-1.5 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors"
                          >
                            <WhatsAppIcon className="w-4 h-4" />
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
        /* ── CARDS VIEW ── */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredVouchers.map((v) => {
<<<<<<< HEAD
            const cashboxName =
              activeCashboxes.find((c) => c.id === v.cashbox_id)?.name_ar ||
              ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name_ar ||
              (activeCashboxes.find((c) => c.id === v.cashbox_id) as any)?.name_ar ||
              ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name;
            const bankName =
              [...banks, ...wallets].find((b) => b.id === v.bank_account_id)?.name_ar ||
              ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name_ar ||
              (activeCashboxes.find((c) => c.id === v.cashbox_id) as any)?.name_ar ||
              ([...banks, ...wallets].find((b) => b.id === v.bank_account_id) as any)?.name;
            const sourceDesc =
              bankName || cashboxName || (isAr ? "الخزينة الرئيسية" : "Main Vault");
=======
            const { sourceDesc } = resolveVoucherVessel(v);
>>>>>>> origin/fix/treasury-vessels-unification

            return (
              <div
                key={v.id}
                onClick={() => handleViewDetails(v)}
                className="group relative rounded-2xl border border-border/70 bg-card p-5 hover:border-border hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
              >
                <div>
                  {/* Top row */}
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200/60 dark:border-rose-900/40">
                      {v.voucher_number || `#PV-${v.id.slice(0, 6)}`}
                    </span>
                    <span className="text-xs text-muted-foreground font-medium">
                      <VortexDateBadge date={v.payment_date || v.created_at} />
                    </span>
                  </div>

                  {/* Supplier info */}
                  <div className="mb-3">
                    <div className="font-semibold text-foreground text-base flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-muted-foreground" />
                      <span>{v.suppliers?.name || (isAr ? "مورد نقدي" : "Supplier")}</span>
                    </div>
                    {v.suppliers?.phone && (
                      <p className="text-xs text-muted-foreground font-mono mt-0.5">
                        {v.suppliers.phone}
                      </p>
                    )}
                  </div>

                  {/* Amount Hero */}
                  <div className="rounded-xl bg-muted/40 p-3 mb-3 border border-border/50">
                    <span className="text-xs text-muted-foreground block mb-0.5">
                      {isAr ? "المبلغ المصروف" : "Disbursed Amount"}
                    </span>
                    <div className="text-xl font-bold font-mono text-rose-600 dark:text-rose-400">
                      {formatSystemNumber(Number(v.amount) || 0)} {currencySymbol}
                    </div>
                  </div>

                  {/* Details row */}
                  <div className="space-y-1.5 text-xs text-muted-foreground mb-4">
                    <div className="flex justify-between items-center">
                      <span>{isAr ? "طريقة الصرف:" : "Method:"}</span>
                      <span className="font-medium text-foreground">
                        {paymentMethodLabel(v.payment_method, isAr ? "ar" : "en")}
                      </span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span>{isAr ? "الخزينة / الحساب:" : "Account:"}</span>
                      <span className="font-medium text-foreground">{sourceDesc}</span>
                    </div>

                    {v.notes && (
                      <div className="pt-1 text-xs border-t border-border/40 text-foreground/80 line-clamp-2">
                        {v.notes}
                      </div>
                    )}
                  </div>
                </div>

                {/* Bottom Action buttons */}
                <div
                  className="flex items-center justify-end gap-2 pt-3 border-t border-border/60"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => handleWhatsAppShare(v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300 hover:bg-emerald-100 transition-colors"
                  >
                    <WhatsAppIcon className="w-3.5 h-3.5" />
                    <span>{isAr ? "واتساب" : "WhatsApp"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePrintVoucher(v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-foreground bg-muted hover:bg-muted/80 transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{isAr ? "طباعة" : "Print"}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── CREATE PAYMENT VOUCHER DRAWER ── */}
      <VortexDrawerDialog
        open={createDrawerOpen}
        onOpenChange={setCreateDrawerOpen}
        title={isAr ? "إصدار سند صرف مورد جديد" : "Issue Supplier Payment Voucher"}
        description={
          isAr
            ? "تسجيل دفعة صرف نقدية أو بنكية لحساب المورد مع ترحيل قيد محاسبي مزدوج آلي"
            : "Record disbursement to supplier account with automated double-entry accounting posting"
        }
      >
        <form onSubmit={handleCreateVoucher} className="space-y-4 pt-2">
          {/* اختيار المورد */}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1.5">
              {isAr ? "المورد / المستفيد *" : "Supplier / Beneficiary *"}
            </label>
            <select
              value={selectedSupplierId}
              onChange={(e) => setSelectedSupplierId(e.target.value)}
              required
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="">{isAr ? "— اختر المورد —" : "— Select Supplier —"}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.phone ? `(${s.phone})` : ""} — {isAr ? "الرصيد المستحق:" : "Balance:"}{" "}
                  {formatSystemNumber(s.balance)} {currencySymbol}
                </option>
              ))}
            </select>
          </div>

          {/* معلومات رصيد المورد السريع */}
          {currentSupplier && (
            <div className="flex items-center justify-between rounded-xl bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200/60 dark:border-rose-900/30 p-3 text-xs">
              <div>
                <span className="text-muted-foreground block">
                  {isAr ? "المبلغ المستحق للمورد حالياً:" : "Current Due Balance:"}
                </span>
                <span className="text-sm font-bold font-mono text-rose-600 dark:text-rose-400">
                  {formatSystemNumber(currentSupplier.balance)} {currencySymbol}
                </span>
              </div>
              {currentSupplier.balance > 0 && (
                <button
                  type="button"
                  onClick={handleFillBalance}
                  className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200 font-medium hover:bg-rose-200 text-xs transition-colors"
                >
                  {isAr ? "صرف كامل المستحق" : "Disburse Full"}
                </button>
              )}
            </div>
          )}

          {/* المبلغ */}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1.5">
              {isAr ? "المبلغ المصروف *" : "Disbursement Amount *"}
            </label>
            <AmountInput
              value={amount === "" ? null : Number(amount)}
              onValueChange={(val) => setAmount(val != null ? String(val) : "")}
              currency={currencySymbol}
              placeholder="0.00"
            />
          </div>

          {/* طريقة ومصدر الصرف مع حقل الحوالة/المرجع */}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1.5">
              {isAr ? "طريقة ومصدر الصرف *" : "Payment Method & Source *"}
            </label>
            <DynamicPaymentSelector
              context="purchases"
              includeCredit={false}
              value={method}
              onChange={(nextMethod) => {
                setMethod(nextMethod);
                setSettlement((prev) => ({
                  ...prev,
                  method: nextMethod,
                  paymentMethodId: nextMethod,
                }));
              }}
              settlement={settlement}
              onSettlementChange={setSettlement}
              disabled={saving}
            />
          </div>

          {/* تاريخ السند */}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1.5">
              {isAr ? "تاريخ السند" : "Voucher Date"}
            </label>
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          {/* البيان / ملاحظات */}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1.5">
              {isAr ? "البيان / ملاحظات الصرف" : "Memo / Notes"}
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder={
                isAr
                  ? "مثال: سداد دفعة عن فاتورة توريد أو سداد حساب..."
                  : "e.g. Disbursement for supplier invoice..."
              }
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary resize-none"
            />
          </div>

          {/* الأزرار */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <button
              type="button"
              onClick={() => setCreateDrawerOpen(false)}
              className="px-4 py-2 rounded-xl text-sm font-medium border border-input bg-background hover:bg-muted text-foreground transition-colors"
            >
              {isAr ? "إلغاء" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors shadow-xs"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Receipt className="w-4 h-4" />
              )}
              <span>{isAr ? "اعتماد وإصدار سند الصرف" : "Confirm & Issue Voucher"}</span>
            </button>
          </div>
        </form>
      </VortexDrawerDialog>

      {/* ── OPERATION SUCCESS MODAL (سند الصرف الأنيق) ── */}
      {successVoucher && (
        <OperationSuccessModal
          open={Boolean(successVoucher)}
          onClose={() => setSuccessVoucher(null)}
          title={isAr ? "تم إصدار سند الصرف بنجاح" : "Payment Voucher Issued"}
          amount={successVoucher.amount}
          currency={currencySymbol}
          referenceNumber={successVoucher.voucherNumber}
          customer={{
            id: "",
            name: successVoucher.supplierName,
            phone: successVoucher.supplierPhone,
            balance: successVoucher.remainingBalance,
          }}
          payment={{
            id: successVoucher.voucherNumber,
            receiptNumber: successVoucher.voucherNumber,
            date: successVoucher.date,
            amount: successVoucher.amount,
            method: successVoucher.method,
            remainingBalance: successVoucher.remainingBalance,
            notes: successVoucher.notes,
          }}
          onPrint={() => {
            const doc = buildSupplierVoucherDocument(
              {
                id: successVoucher.voucherNumber,
                voucherNumber: successVoucher.voucherNumber,
                date: successVoucher.date,
                amount: successVoucher.amount,
                currency: currencySymbol,
                method: successVoucher.method,
                supplier: {
                  name: successVoucher.supplierName,
                  phone: successVoucher.supplierPhone,
                  balance: successVoucher.remainingBalance,
                },
                cashboxName: successVoucher.cashboxName,
                bankAccountName: successVoucher.bankAccountName,
                notes: successVoucher.notes,
                remainingBalance: successVoucher.remainingBalance,
              },
              "فورتيكس ERP",
              currencySymbol,
            );
            setSuccessVoucher(null);
            setPrintDoc(doc);
            setPrintOpen(true);
          }}
        />
      )}

      {/* ── TRANSACTION DETAIL SHEET ── */}
      {selectedTx && (
        <VortexTransactionDetailSheet
          open={!!selectedTx}
          onOpenChange={(open) => !open && setSelectedTx(null)}
          transaction={selectedTx}
        />
      )}

      {/* ── LUXURY PRINT PREVIEW MODAL ── */}
      {printDoc && (
        <LuxuryPrintPreviewModal open={printOpen} onOpenChange={setPrintOpen} doc={printDoc} />
      )}
    </div>
  );
}
