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
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { RecordsView } from "@/components/ui/records-view";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { IconButton } from "@/components/ui/icon-button";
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

  // Controlled sort state for DataTable
  const [sort, setSort] = useState<DataTableSort | null>(null);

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

  // Print & Details Modals state
  const [printDoc, setPrintDoc] = useState<any>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [selectedTx, setSelectedTx] = useState<any>(null);
  const [successVoucher, setSuccessVoucher] = useState<any>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyVoucherNumber = useCallback((vNum: string, id: string) => {
    navigator.clipboard.writeText(vNum);
    setCopiedId(id);
    toast.success(isAr ? `تم نسخ رقم السند: ${vNum}` : `Copied voucher number: ${vNum}`);
    setTimeout(() => setCopiedId(null), 2000);
  }, [isAr]);

  // Load all vouchers - resilient query with fallback
  const fetchVouchers = useCallback(async () => {
    setLoading(true);
    try {
      let result = await (supabase as any)
        .from("supplier_payments")
        .select(
          `
          *,
          suppliers ( id, name, phone, balance )
        `,
        )
        .order("created_at", { ascending: false })
        .limit(200);

      if (result.error) {
        console.warn("Primary supplier_payments query returned error, using fallback:", result.error);
        result = await (supabase as any)
          .from("supplier_payments")
          .select(
            `
            id, voucher_number, supplier_id, amount, payment_method, account_code,
            payment_date, notes, cashbox_id, bank_account_id, created_at,
            suppliers ( id, name, phone, balance )
          `,
          )
          .order("created_at", { ascending: false })
          .limit(200);
      }

      if (result.error) throw result.error;
      setVouchers((result.data as any) ?? []);
    } catch (err: any) {
      console.error("Failed to load supplier vouchers:", err);
      toast.error(isAr ? "تعذر تحميل سندات الصرف" : "Failed to load payment vouchers");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  // Load suppliers list
  const fetchSuppliers = useCallback(async () => {
    try {
      const { data, error } = await (supabase as any)
        .from("suppliers")
        .select("id, name, phone, balance, is_active")
        .order("name");

      if (!error && data) {
        const activeList = data.filter((s: any) => s.is_active !== false);
        setSuppliers(
          activeList.map((s: any) => ({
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

  const currentSupplier = useMemo(() => {
    return suppliers.find((s) => s.id === selectedSupplierId);
  }, [suppliers, selectedSupplierId]);

  const resolveVoucherVessel = useCallback(
    (v: Pick<SupplierPaymentRecord, "cashbox_id" | "bank_account_id" | "payment_method">) => {
      const cashbox = v.cashbox_id ? cashboxes.find((c) => c.id === v.cashbox_id) : undefined;
      const bankAccount = v.bank_account_id
        ? allBankAccounts.find((b) => b.id === v.bank_account_id)
        : undefined;
      const cashboxName = cashbox ? ((cashbox as any).name || (cashbox as any).name_ar) : undefined;
      const bankName = bankAccount ? ((bankAccount as any).name || (bankAccount as any).name_ar) : undefined;
      const sourceDesc =
        bankName || cashboxName || defaultVesselLabel(v.payment_method, isAr ? "ar" : "en");
      return { cashboxName, bankName, sourceDesc };
    },
    [cashboxes, allBankAccounts, isAr],
  );

  // Metrics
  const metrics = useMemo(() => {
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
      totalCount: vouchers.length,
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

  // Handle Fill Balance
  const handleFillBalance = () => {
    if (currentSupplier && currentSupplier.balance > 0) {
      setAmount(String(currentSupplier.balance));
    }
  };

  // Create Supplier Voucher
  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!selectedSupplierId) {
      toast.error(isAr ? "يرجى اختيار المورد أو المستفيد أولاً" : "Please select supplier");
      return;
    }

    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      toast.error(isAr ? "يرجى إدخال مبلغ صحيح أكبر من الصفر" : "Please enter a valid amount");
      return;
    }

    setSaving(true);
    try {
      const res = await recordSupplierPaymentFn({
        supplierId: selectedSupplierId,
        amount: numAmount,
        paymentDate,
        method: settlement.paymentMethodId || method,
        cashboxId: settlement.cashboxId || null,
        bankAccountId: settlement.bankAccountId || null,
        reference: settlement.reference?.trim() || null,
        notes: notes.trim() || null,
      });

      if (!res || !res.voucherId) {
        throw new Error(isAr ? "فشل إنشاء السند، يرجى المحاولة ثانية" : "Failed to record voucher");
      }

      const generatedVoucherNumber = res.voucherNumber || `#PV-${res.voucherId.slice(0, 6)}`;
      toast.success(
        isAr
          ? `تم إصدار سند الصرف بنجاح (${generatedVoucherNumber})`
          : `Payment voucher issued (${generatedVoucherNumber})`,
      );

      // Refresh list and suppliers
      await fetchVouchers();
      await fetchSuppliers();

      const supObj = suppliers.find((s) => s.id === selectedSupplierId);
      const remainingBal = Number(supObj?.balance ?? 0) - numAmount;

      const { cashboxName, bankName } = resolveVoucherVessel({
        cashbox_id: settlement.cashboxId || null,
        bank_account_id: settlement.bankAccountId || null,
        payment_method: settlement.paymentMethodId || method,
      });

      setSuccessVoucher({
        id: res.voucherId,
        voucherNumber: generatedVoucherNumber,
        amount: numAmount,
        date: paymentDate,
        supplierName: supObj?.name || (isAr ? "مورد" : "Supplier"),
        supplierPhone: supObj?.phone,
        method: paymentMethodLabel(settlement.paymentMethodId || method, isAr ? "ar" : "en"),
        methodId: settlement.paymentMethodId || method,
        cashboxName,
        bankAccountName: bankName,
        notes: notes.trim() || undefined,
        remainingBalance: remainingBal,
      });

      // Reset form
      setCreateDrawerOpen(false);
      setAmount("");
      setNotes("");
    } catch (err: any) {
      console.error("Create supplier voucher error:", err);
      toast.error(err.message || (isAr ? "تعذر حفظ سند الصرف" : "Failed to save payment voucher"));
    } finally {
      setSaving(false);
    }
  };

  // Helper to open Print Modal for a voucher
  const handlePrintVoucher = useCallback((v: SupplierPaymentRecord) => {
    const { cashboxName, bankName } = resolveVoucherVessel(v);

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
  }, [resolveVoucherVessel, currencySymbol, isAr]);

  // Helper for WhatsApp message
  const handleWhatsAppShare = useCallback((v: SupplierPaymentRecord) => {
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
  }, [currencySymbol, isAr]);

  // Helper for viewing full voucher details
  const handleViewDetails = useCallback((v: SupplierPaymentRecord) => {
    const { sourceDesc } = resolveVoucherVessel(v);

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
  }, [resolveVoucherVessel, isAr, currencySymbol, handlePrintVoucher, handleWhatsAppShare]);

  // DataTable columns matching Sales standard
  const columns = useMemo<DataTableColumn<SupplierPaymentRecord>[]>(() => {
    return [
      {
        key: "voucher_number",
        header: isAr ? "رقم السند" : "Voucher #",
        sortable: true,
        width: "w-[180px]",
        sortValue: (v) => v.voucher_number || v.id,
        cell: (v) => {
          const vNo = v.voucher_number || `#PV-${v.id.slice(0, 6)}`;
          return (
            <div className="flex flex-col py-0.5">
              <div className="flex items-center gap-1">
                <span className="truncate font-mono text-xs font-bold text-foreground">
                  #{toSystemDigits(vNo.replace(/^#/, ""))}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    copyVoucherNumber(vNo, v.id);
                  }}
                  className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-surface-2 hover:text-foreground transition cursor-pointer"
                  aria-label={isAr ? "نسخ رقم السند" : "Copy voucher number"}
                >
                  {copiedId === v.id ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
              <VortexDateBadge date={v.payment_date || v.created_at} variant="subtle" size="sm" />
            </div>
          );
        },
      },
      {
        key: "supplier",
        header: isAr ? "المورد / المستفيد" : "Supplier / Beneficiary",
        sortable: true,
        width: "w-[220px]",
        sortValue: (v) => v.suppliers?.name || (isAr ? "مورد عام" : "General Supplier"),
        cell: (v) => {
          const name = v.suppliers?.name || (isAr ? "مورد عام" : "General Supplier");
          const phone = v.suppliers?.phone;
          return (
            <div className="flex items-center gap-2 py-0.5">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-[10px] font-bold text-muted-foreground">
                {name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <span className="block truncate text-xs font-medium text-foreground">
                  {name}
                </span>
                <span className="block truncate text-[10px] text-muted-foreground font-mono" dir="ltr">
                  {phone || (isAr ? "سداد مورد" : "Supplier Payment")}
                </span>
              </div>
            </div>
          );
        },
      },
      {
        key: "payment_method",
        header: isAr ? "طريقة الصرف والخزينة" : "Payment & Destination",
        sortable: true,
        width: "w-[180px]",
        sortValue: (v) => v.payment_method,
        cell: (v) => {
          const { sourceDesc } = resolveVoucherVessel(v);
          return (
            <div className="flex flex-col items-start gap-0.5 py-0.5">
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                <PaymentMethodChip
                  value={v.payment_method}
                  note={v.notes}
                  lang={isAr ? "ar" : "en"}
                  className="whitespace-nowrap rounded-lg border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground"
                />
              </span>
              {sourceDesc && (
                <span className="max-w-[150px] truncate ps-1 text-[10px] text-muted-foreground">
                  {sourceDesc}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "reference",
        header: isAr ? "الحساب / المرجع" : "Account / Reference",
        sortable: false,
        width: "w-[160px]",
        cell: (v) => {
          if (v.account_code) {
            return (
              <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                <Hash className="size-2.5" />
                {v.account_code}
              </span>
            );
          }
          return (
            <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
              {isAr ? "سداد حساب مورد" : "Account Payment"}
            </span>
          );
        },
      },
      {
        key: "notes",
        header: isAr ? "البيان / الملاحظات" : "Notes",
        sortable: false,
        width: "w-[160px]",
        cell: (v) => (
          <span className="block truncate text-xs text-muted-foreground max-w-[180px]" title={v.notes || ""}>
            {v.notes || "—"}
          </span>
        ),
      },
      {
        key: "amount",
        header: isAr ? "المبلغ المصروف" : "Amount",
        align: "end",
        sortable: true,
        width: "w-[140px]",
        sortValue: (v) => Number(v.amount) || 0,
        cell: (v) => (
          <div className="flex flex-col items-end py-0.5">
            <span className="font-mono text-xs font-bold tabular-nums text-foreground">
              {toSystemDigits(money(Number(v.amount) || 0))} {currencySymbol}
            </span>
          </div>
        ),
      },
      {
        key: "actions",
        header: isAr ? "الإجراءات" : "Actions",
        align: "end",
        width: "w-[128px]",
        cell: (v) => (
          <div className="inline-flex items-center gap-1.5 pe-1" onClick={(e) => e.stopPropagation()}>
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isAr ? "عرض التفاصيل" : "View details"}
              icon={<Eye />}
              round
              onClick={() => handleViewDetails(v)}
            />
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isAr ? "طباعة السند" : "Print voucher"}
              icon={<Printer />}
              round
              onClick={() => handlePrintVoucher(v)}
            />
            {v.suppliers?.phone && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isAr ? "إرسال عبر واتساب" : "WhatsApp"}
                icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
                round
                onClick={() => handleWhatsAppShare(v)}
              />
            )}
          </div>
        ),
      },
    ];
  }, [isAr, copyVoucherNumber, copiedId, resolveVoucherVessel, currencySymbol, handleViewDetails, handlePrintVoucher, handleWhatsAppShare]);

  return (
    <div className="space-y-6 pb-16">
      {/* ─── Unified Top Header & Quick Action Bar ─── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between w-full">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight">
              {isAr ? "سندات الصرف للموردين" : "Payment Vouchers"}
            </h1>
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {toSystemDigits(filteredVouchers.length.toString())}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isAr
              ? "إدارة وإصدار سندات الصرف وسداد دفعات الموردين والجهات الدائنة مع خيارات الطباعة والمشاركة"
              : "Issue, manage, and reprint supplier disbursement vouchers with WhatsApp and thermal printing"}
          </p>
        </div>

        {/* Quick action button */}
        <div className="flex w-full sm:w-auto items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              setAmount("");
              setNotes("");
              setCreateDrawerOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3 sm:px-3.5 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-95 cursor-pointer active:scale-95"
            title={isAr ? "إنشاء سند صرف جديد" : "New Payment Voucher"}
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>{isAr ? "إنشاء سند صرف" : "New Payment Voucher"}</span>
          </button>
        </div>
      </div>

      {/* ─── Unified Subnavigation Tabs ─── */}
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

      {/* ─── Vortex Metrics Cards - 2 Columns on Mobile, 4 on Desktop ─── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          title={isAr ? "إجمالي سندات الصرف" : "Total Disbursements"}
          value={`${toSystemDigits(money(metrics.totalAmount))} ${currencySymbol}`}
          subtitle={`${toSystemDigits(metrics.totalCount.toString())} ${isAr ? "سند مصروف" : "vouchers"}`}
          icon={<ArrowDownLeft className="h-4 w-4 text-emerald-500" />}
          gradient="emerald"
        />
        <VortexMetricCard
          title={isAr ? "صرفيات اليوم" : "Today's Payments"}
          value={`${toSystemDigits(money(metrics.todayAmount))} ${currencySymbol}`}
          subtitle={`${toSystemDigits(metrics.todayCount.toString())} ${isAr ? "سند صادر اليوم" : "issued today"}`}
          icon={<Calendar className="h-4 w-4 text-blue-500" />}
          gradient="blue"
        />
        <VortexMetricCard
          title={isAr ? "سندات نقدية (كاش)" : "Cash Payments"}
          value={`${toSystemDigits(money(metrics.cashAmount))} ${currencySymbol}`}
          subtitle={`${toSystemDigits(metrics.cashCount.toString())} ${isAr ? "سند نقدي" : "cash vouchers"}`}
          icon={<Wallet className="h-4 w-4 text-amber-500" />}
          gradient="amber"
        />
        <VortexMetricCard
          title={isAr ? "بنوك ومحافظ إلكترونية" : "Bank & Wallets"}
          value={`${toSystemDigits(money(metrics.bankAmount + metrics.walletCount))} ${currencySymbol}`}
          subtitle={`${toSystemDigits((metrics.bankCount + metrics.walletCount).toString())} ${isAr ? "عمليات تحويل" : "transfers"}`}
          icon={<Landmark className="h-4 w-4 text-purple-500" />}
          gradient="purple"
        />
      </div>

      {/* ─── Search and View Controls ─── */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 max-w-md">
          <VortexSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={
              isAr
                ? "البحث برقم السند، اسم المورد، الهاتف أو البيان..."
                : "Search voucher #, supplier, notes..."
            }
            className="w-full"
          />
          <button
            type="button"
            onClick={() => {
              fetchVouchers();
              fetchSuppliers();
            }}
            disabled={loading}
            title={isAr ? "تحديث البيانات" : "Refresh"}
            className="grid size-9 shrink-0 place-items-center rounded-xl border border-border/80 bg-card hover:bg-muted text-muted-foreground transition active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </button>
        </div>
        <RecordsViewToggle value={viewMode} onChange={setViewMode} />
      </div>

      {/* ─── Quick Filter Bar ─── */}
      <QuickFilterBar
        items={[
          { id: "all", label: isAr ? "كافة السندات" : "All", count: metrics.totalCount },
          { id: "cash", label: isAr ? "سندات نقدية" : "Cash", count: metrics.cashCount },
          { id: "bank", label: isAr ? "بنوك ومصارف" : "Bank", count: metrics.bankCount },
          { id: "wallet", label: isAr ? "محافظ إلكترونية" : "Wallets", count: metrics.walletCount },
          { id: "cheque", label: isAr ? "شيكات" : "Cheques", count: metrics.chequeCount },
        ]}
        value={activeTab}
        onChange={setActiveTab}
      />

      {/* ─── Unified RecordsView (Table & Cards Modes) ─── */}
      <RecordsView<SupplierPaymentRecord>
        rows={filteredVouchers}
        getRowId={(v) => v.id}
        viewMode={viewMode}
        loading={loading}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        onRowClick={(v) => handleViewDetails(v)}
        renderCard={(v) => {
          const vNo = v.voucher_number || `#PV-${v.id.slice(0, 6)}`;
          const { sourceDesc } = resolveVoucherVessel(v);
          const name = v.suppliers?.name || (isAr ? "مورد عام" : "General Supplier");
          const phone = v.suppliers?.phone;

          return (
            <div
              data-qa="payment-voucher-card"
              className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-3 transition-all duration-200 hover:shadow-md sm:p-4.5"
              onClick={() => handleViewDetails(v)}
            >
              <div>
                {/* Header: voucher number and date */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="truncate font-mono text-sm font-bold text-foreground transition group-hover:text-primary">
                        #{toSystemDigits(vNo.replace(/^#/, ""))}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          copyVoucherNumber(vNo, v.id);
                        }}
                        className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-surface-2 hover:text-foreground transition cursor-pointer"
                        aria-label={isAr ? "نسخ رقم السند" : "Copy voucher number"}
                      >
                        {copiedId === v.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <VortexDateBadge date={v.payment_date || v.created_at} variant="subtle" size="sm" />
                      {v.account_code ? (
                        <span className="inline-flex items-center rounded-full bg-surface-2 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {v.account_code}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                          {isAr ? "سداد حساب مورد" : "Account Payment"}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Supplier */}
                <div className="mt-3 border-t border-border/60 pt-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-[10px] font-bold text-muted-foreground">
                      {name.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <span className="block truncate text-xs font-medium text-foreground">
                        {name}
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground font-mono" dir="ltr">
                        {phone || (isAr ? "سداد مورد" : "Supplier Payment")}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Payment method chip & Destination */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <PaymentMethodChip
                    value={v.payment_method}
                    note={v.notes}
                    lang={isAr ? "ar" : "en"}
                    className="whitespace-nowrap rounded-lg border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground"
                  />
                  {sourceDesc && (
                    <span className="truncate text-[10px] text-muted-foreground ps-1">
                      {sourceDesc}
                    </span>
                  )}
                </div>

                {/* Note if present */}
                {v.notes && (
                  <p className="mt-2 text-[11px] text-muted-foreground line-clamp-1" title={v.notes}>
                    {v.notes}
                  </p>
                )}
              </div>

              {/* Footer: Amount and quick actions */}
              <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3">
                <div>
                  <span className="block text-[10px] text-muted-foreground">
                    {isAr ? "المبلغ المصروف" : "Amount"}
                  </span>
                  <span className="font-mono text-sm font-black tabular-nums text-foreground">
                    {toSystemDigits(money(Number(v.amount) || 0))} {currencySymbol}
                  </span>
                </div>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isAr ? "عرض التفاصيل" : "View details"}
                    icon={<Eye />}
                    round
                    onClick={() => handleViewDetails(v)}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isAr ? "طباعة السند" : "Print voucher"}
                    icon={<Printer />}
                    round
                    onClick={() => handlePrintVoucher(v)}
                  />
                  {phone && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      tooltip
                      ariaLabel={isAr ? "إرسال عبر واتساب" : "WhatsApp"}
                      icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
                      round
                      onClick={() => handleWhatsAppShare(v)}
                    />
                  )}
                </div>
              </div>
            </div>
          );
        }}
        empty={{
          icon: <Receipt />,
          title: isAr ? "لا توجد سندات صرف مطابقة" : "No matching payment vouchers",
          description:
            searchQuery || activeTab !== "all"
              ? isAr
                ? "جرب تعديل خيارات البحث أو التصفية"
                : "Try adjusting your search query or filters"
              : isAr
                ? "يمكنك تسجيل أول سند صرف للمورد الآن"
                : "Start recording your first supplier payment voucher",
          action: (
            <button
              type="button"
              onClick={() => {
                setAmount("");
                setNotes("");
                setCreateDrawerOpen(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isAr ? "إنشاء سند صرف جديد" : "New Payment Voucher"}</span>
            </button>
          ),
        }}
      />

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
            methodId: successVoucher.methodId,
            remainingBalance: successVoucher.remainingBalance,
            notes: successVoucher.notes,
          }}
          eventType="supplier_payment_voucher"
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
