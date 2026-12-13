/**
 * /treasury/vouchers — سندات القبض والصرف العامة
 * المرحلة الثالثة: شاشة كاملة ذات تبويبي قبض وصرف، بسجلات سابقة ونموذج داخل الصفحة،
 * مع ترقيم تسلسلي، حفظ مسودة، ترحيل محاسبي متوازن، عكس موثق، وطباعة.
 */

import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useMemo, useCallback, useEffect } from "react";
import {
  Wallet,
  CreditCard,
  RefreshCw,
  Plus,
  FileText,
  Printer,
  Eye,
  RotateCcw,
  CheckCircle2,
  ArrowLeftRight,
  Info,
  X,
  Save,
  Check,
  ShieldAlert,
  PencilLine,
  AlertTriangle,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import {
  formatRevisionVersion,
  formatSystemNumber,
  toSystemDigits,
} from "@/lib/format-preferences";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { StatusBadge, documentStatusTone } from "@/components/ui/status-badge";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/icon-button";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { VortexMetricCard } from "@/components/vortex-ui";
import {
  VoucherDateStamp,
  VoucherListRow,
  VoucherRevisionBadge,
  CopyNumberButton,
} from "@/components/vouchers/voucher-display";
import { PaymentMethodChip } from "@/components/ui/payment-method";
import { todayKey } from "@/lib/time/business-date";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/ui/amount-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import {
  executeEditPostedTreasuryVoucher,
  fetchVoucherEditContext,
} from "@/lib/api/treasury-bridge";

import {
  fetchTreasuryVouchers,
  generateNextVoucherNumber,
  saveVoucherDraft,
  postVoucher,
  reverseVoucher,
  tafqit,
  type TreasuryVoucher,
  type SaveVoucherInput,
} from "@/lib/treasury/vouchers";
import { PartyAvatar } from "@/components/commerce/party-picker";

export const Route = createFileRoute("/_app/treasury/vouchers")({
  head: () => ({
    meta: [{ title: "سندات القبض والصرف العامة — الصناديق والخزينة | فورتيكس ERP" }],
  }),
  component: TreasuryVouchersPage,
});

export function TreasuryVouchersPage() {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { currencySymbol } = useCompanyCurrency();

  // الحالة النشطة للتبويب الرئيسي (سندات القبض / سندات الصرف)
  const [activeTab, setActiveTab] = useState<"RECEIPT" | "PAYMENT">("RECEIPT");

  // الفلاتر (نفس عقد TableToolbar الموحّد)
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchQuery(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);
  const [filters, setFilters] = useState<FilterValues>({});
  const statusFilter = (filters.status as string) || "ALL";
  const vesselFilter = (filters.vessel as string) || "all";
  const dateFrom = (filters.dateRange as { from?: string; to?: string } | undefined)?.from;
  const dateTo = (filters.dateRange as { from?: string; to?: string } | undefined)?.to;

  // الفرز ووضع العرض (الموحّد مع بقية شاشات السجلات)
  const [sortKey, setSortKey] = useState("newest");
  const [tableSort, setTableSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("treasury-vouchers-view-mode", "table");

  // حالة نموذج الإنشاء/التعديل داخل الصفحة
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);

  // تعديل سند مرحّل: يعكس القيد الأصلي ويعيد الترحيل بقيد جديد (نفس منهج تعديل الفواتير)
  const { hasRole } = useAuth();
  const canEditVouchers = hasRole("accountant");
  const [postedEdit, setPostedEdit] = useState<{
    revision: number;
    canEditFinancial: boolean;
    blockers: string[];
  } | null>(null);
  const [postedEditReason, setPostedEditReason] = useState("");

  // حقول النموذج
  const [formVoucherNumber, setFormVoucherNumber] = useState("");
  const [formDate, setFormDate] = useState(todayKey);
  const [formVesselType, setFormVesselType] = useState<"cashbox" | "bank" | "wallet">("cashbox");
  const [formCashboxId, setFormCashboxId] = useState<string>("");
  const [formBankAccountId, setFormBankAccountId] = useState<string>("");
  const [formPaymentMethod, setFormPaymentMethod] = useState("CASH");
  const [formPaymentReference, setFormPaymentReference] = useState("");
  const [formCounterAccountId, setFormCounterAccountId] = useState("");
  const [formCounterAccountCode, setFormCounterAccountCode] = useState("");
  const [formPartyName, setFormPartyName] = useState("");
  const [formAmount, setFormAmount] = useState<number | "">("");
  const [formDescription, setFormDescription] = useState("");
  const [formNotes, setFormNotes] = useState("");

  // حوارات العرض والعكس والطباعة
  const [viewingVoucher, setViewingVoucher] = useState<TreasuryVoucher | null>(null);
  const [reversingVoucher, setReversingVoucher] = useState<TreasuryVoucher | null>(null);
  const [reversalReason, setReversalReason] = useState("");
  const [printingVoucher, setPrintingVoucher] = useState<TreasuryVoucher | null>(null);

  // جلب الأوعية المالية (صناديق وبنوك ومحافظ)
  const { cashboxes, defaultCashbox, isLoading: cashboxesLoading } = useCashboxes();
  const {
    accounts: bankAccounts,
    defaultBank,
    defaultWallet,
    isLoading: banksLoading,
  } = useCompanyBankAccounts();

  // جلب شجرة الحسابات القابلة للترحيل
  const { data: accountsList = [] } = useQuery<
    { id: string; code: string; name_ar: string; account_type: string }[]
  >({
    queryKey: ["chart-of-accounts-postable"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("accounts" as never)
        .select("id, code, name_ar, account_type")
        .eq("is_active", true)
        .eq("is_postable", true)
        .order("code");
      if (error) throw error;
      return (data ?? []) as { id: string; code: string; name_ar: string; account_type: string }[];
    },
    staleTime: 5 * 60 * 1000,
  });

  // جلب السندات
  const {
    data: vouchers = [],
    isLoading: vouchersLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: [
      "treasury-vouchers",
      activeTab,
      statusFilter,
      vesselFilter,
      dateFrom,
      dateTo,
      debouncedSearchQuery,
    ],
    queryFn: () =>
      fetchTreasuryVouchers({
        voucherType: activeTab,
        status: statusFilter as "ALL" | "DRAFT" | "POSTED" | "REVERSED",
        vesselId: vesselFilter,
        dateFrom,
        dateTo,
        search: debouncedSearchQuery,
      }),
  });

  // تفريغ وتعبئة النموذج عند الفتح
  const handleOpenCreateForm = async () => {
    try {
      const nextNum = await generateNextVoucherNumber(activeTab);
      setFormVoucherNumber(nextNum);
    } catch {
      setFormVoucherNumber(
        `${activeTab === "RECEIPT" ? "RV" : "PV"}-${new Date().getFullYear()}-0001`,
      );
    }

    setEditingVoucherId(null);
    setPostedEdit(null);
    setFormDate(todayKey());
    setFormVesselType("cashbox");
    setFormCashboxId(defaultCashbox?.id || cashboxes?.[0]?.id || "");
    setFormBankAccountId("");
    setFormPaymentMethod("CASH");
    setFormPaymentReference("");
    setFormCounterAccountId("");
    setFormCounterAccountCode("");
    setFormPartyName("");
    setFormAmount("");
    setFormDescription("");
    setFormNotes("");
    setIsFormOpen(true);
  };

  const fillFormFromVoucher = (v: TreasuryVoucher) => {
    setEditingVoucherId(v.id);
    setFormVoucherNumber(v.voucher_number);
    setFormDate(v.voucher_date);
    setFormVesselType(v.vessel_type || "cashbox");
    setFormCashboxId(v.cashbox_id || "");
    setFormBankAccountId(v.bank_account_id || "");
    setFormPaymentMethod(v.payment_method || "CASH");
    setFormPaymentReference(v.payment_reference || "");
    setFormCounterAccountId(v.counter_account_id || "");
    setFormCounterAccountCode(v.counter_account_code || "");
    setFormPartyName(v.party_name);
    setFormAmount(v.amount);
    setFormDescription(v.description);
    setFormNotes(v.notes || "");
  };

  const handleEditDraft = (v: TreasuryVoucher) => {
    if (v.status !== "DRAFT") return;
    setPostedEdit(null);
    fillFormFromVoucher(v);
    setIsFormOpen(true);
  };

  const handleEditPosted = async (v: TreasuryVoucher) => {
    if (v.status !== "POSTED") return;
    try {
      const ctx = await fetchVoucherEditContext("treasury_voucher", v.id);
      if (!ctx.canEdit) {
        toast.error(
          isRtl
            ? "تعديل السندات مسموح فقط للمالك أو المدير أو المحاسب"
            : "Only owners, managers or accountants can edit vouchers",
        );
        return;
      }
      fillFormFromVoucher(v);
      setPostedEdit({
        revision: ctx.revision,
        canEditFinancial: ctx.canEditFinancial,
        blockers: ctx.financialBlockers,
      });
      setPostedEditReason("");
      setIsFormOpen(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: any) {
      toast.error(err?.message || (isRtl ? "تعذر تحميل بيانات السند" : "Failed to load voucher"));
    }
  };

  // طفرة حفظ تعديل السند المرحّل (عكس القيد وإعادة الترحيل)
  const editPostedMutation = useMutation({
    mutationFn: async () => {
      if (!editingVoucherId || !postedEdit) throw new Error("لا يوجد سند قيد التعديل");
      if (postedEditReason.trim().length < 3) throw new Error("يجب كتابة سبب التعديل");
      if (!formPartyName.trim()) throw new Error("يجب كتابة اسم الطرف المقابل");
      if (!formCounterAccountId) throw new Error("يجب اختيار الحساب المالي المقابل");
      if (!formAmount || Number(formAmount) <= 0)
        throw new Error("يجب إدخال مبلغ صحيح أكبر من الصفر");
      if (!formDescription.trim()) throw new Error("يجب إدخال البيان التوضيحي للسند");
      const descriptive = {
        voucherId: editingVoucherId,
        expectedRevision: postedEdit.revision,
        editReason: postedEditReason.trim(),
        paymentMethod: formPaymentMethod,
        paymentReference: formPaymentReference || null,
        partyName: formPartyName.trim(),
        description: formDescription.trim(),
        notes: formNotes || null,
      };
      return executeEditPostedTreasuryVoucher(
        postedEdit.canEditFinancial
          ? {
              ...descriptive,
              voucherDate: formDate,
              cashboxId: formVesselType === "cashbox" ? formCashboxId || null : null,
              bankAccountId: formVesselType !== "cashbox" ? formBankAccountId || null : null,
              counterAccountId: formCounterAccountId,
              counterAccountCode: formCounterAccountCode || null,
              amount: Number(formAmount),
            }
          : descriptive,
      );
    },
    onSuccess: (res) => {
      toast.success(
        res.editKind === "financial"
          ? isRtl
            ? `تم تعديل السند ${res.voucherNumber}: عُكس القيد الأصلي وأُعيد الترحيل — النسخة الحالية ${formatRevisionVersion(res.revision)}`
            : `Voucher ${res.voucherNumber} updated & re-posted — now ${formatRevisionVersion(res.revision)}`
          : isRtl
            ? `تم حفظ تعديل بيانات السند ${res.voucherNumber} — النسخة الحالية ${formatRevisionVersion(res.revision)}`
            : `Voucher ${res.voucherNumber} details updated — now ${formatRevisionVersion(res.revision)}`,
      );
      setIsFormOpen(false);
      setPostedEdit(null);
      setEditingVoucherId(null);
      queryClient.invalidateQueries({ queryKey: ["treasury-vouchers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-statement"] });
      queryClient.invalidateQueries({ queryKey: ["treasury-registers"] });
      refetch();
    },
    onError: (err: any) => {
      toast.error(err.message || "تعذر تعديل السند");
    },
  });

  // طفرة حفظ المسودة
  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      if (!formPartyName.trim()) throw new Error("يجب كتابة اسم الطرف المقابل");
      if (!formCounterAccountId) throw new Error("يجب اختيار الحساب المالي المقابل");
      if (!formAmount || Number(formAmount) <= 0)
        throw new Error("يجب إدخال مبلغ صحيح أكبر من الصفر");
      if (!formDescription.trim()) throw new Error("يجب إدخال البيان التوضيحي للسند");

      const input: SaveVoucherInput = {
        id: editingVoucherId || undefined,
        voucherNumber: formVoucherNumber,
        voucherType: activeTab,
        voucherDate: formDate,
        vesselType: formVesselType,
        cashboxId: formVesselType === "cashbox" ? formCashboxId : null,
        bankAccountId: formVesselType !== "cashbox" ? formBankAccountId : null,
        paymentMethod: formPaymentMethod,
        paymentReference: formPaymentReference,
        counterAccountId: formCounterAccountId,
        counterAccountCode: formCounterAccountCode,
        partyName: formPartyName,
        amount: Number(formAmount),
        description: formDescription,
        notes: formNotes,
      };

      return saveVoucherDraft(input);
    },
    onSuccess: (res) => {
      toast.success(
        isRtl
          ? `تم حفظ مسودة السند رقم ${res.voucherNumber} بنجاح`
          : `Voucher draft ${res.voucherNumber} saved successfully`,
      );
      setIsFormOpen(false);
      queryClient.invalidateQueries({ queryKey: ["treasury-vouchers"] });
      refetch();
    },
    onError: (err: any) => {
      toast.error(err.message || "تعذر حفظ مسودة السند");
    },
  });

  // طفرة الاعتماد والترحيل المباشر
  const postMutation = useMutation({
    mutationFn: async (voucherId: string) => {
      return postVoucher(voucherId);
    },
    onSuccess: () => {
      toast.success(
        isRtl ? "تم اعتماد السند وترحيل القيد المحاسبي بنجاح" : "Voucher posted & ledger committed",
      );
      queryClient.invalidateQueries({ queryKey: ["treasury-vouchers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-statement"] });
      queryClient.invalidateQueries({ queryKey: ["treasury-registers"] });
      refetch();
    },
    onError: (err: any) => {
      toast.error(err.message || "تعذر ترحيل السند");
    },
  });

  // طفرة الحفظ ثم الترحيل الفوري من النموذج
  const saveAndPostMutation = useMutation({
    mutationFn: async () => {
      if (!formPartyName.trim()) throw new Error("يجب كتابة اسم الطرف المقابل");
      if (!formCounterAccountId) throw new Error("يجب اختيار الحساب المالي المقابل");
      if (!formAmount || Number(formAmount) <= 0)
        throw new Error("يجب إدخال مبلغ صحيح أكبر من الصفر");
      if (!formDescription.trim()) throw new Error("يجب إدخال البيان التوضيحي للسند");

      const input: SaveVoucherInput = {
        id: editingVoucherId || undefined,
        voucherNumber: formVoucherNumber,
        voucherType: activeTab,
        voucherDate: formDate,
        vesselType: formVesselType,
        cashboxId: formVesselType === "cashbox" ? formCashboxId : null,
        bankAccountId: formVesselType !== "cashbox" ? formBankAccountId : null,
        paymentMethod: formPaymentMethod,
        paymentReference: formPaymentReference,
        counterAccountId: formCounterAccountId,
        counterAccountCode: formCounterAccountCode,
        partyName: formPartyName,
        amount: Number(formAmount),
        description: formDescription,
        notes: formNotes,
      };

      const draft = await saveVoucherDraft(input);
      return postVoucher(draft.voucherId);
    },
    onSuccess: () => {
      toast.success(
        isRtl
          ? "تم إصدار واعتماد السند وترحيله محاسبياً بنجاح"
          : "Voucher created, posted & committed",
      );
      setIsFormOpen(false);
      queryClient.invalidateQueries({ queryKey: ["treasury-vouchers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-statement"] });
      queryClient.invalidateQueries({ queryKey: ["treasury-registers"] });
      refetch();
    },
    onError: (err: any) => {
      toast.error(err.message || "تعذر إتمام الاعتماد والترحيل");
    },
  });

  // طفرة العكس والإلغاء
  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!reversingVoucher) return;
      if (!reversalReason.trim()) throw new Error("يجب تحديد سبب الإلغاء والعكس");
      return reverseVoucher(reversingVoucher.id, reversalReason);
    },
    onSuccess: (res) => {
      toast.success(
        isRtl
          ? `تم إلغاء وعكس السند بنجاح — النسخة الحالية ${formatRevisionVersion(res?.revision)}`
          : `Voucher reversed — now ${formatRevisionVersion(res?.revision)}`,
      );
      setReversingVoucher(null);
      setReversalReason("");
      queryClient.invalidateQueries({ queryKey: ["treasury-vouchers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-statement"] });
      queryClient.invalidateQueries({ queryKey: ["treasury-registers"] });
      refetch();
    },
    onError: (err: any) => {
      toast.error(err.message || "تعذر إلغاء وعكس السند");
    },
  });

  // إحصائيات التبويب النشط
  const stats = useMemo(() => {
    let postedTotal = 0;
    let postedCount = 0;
    let draftCount = 0;
    let reversedCount = 0;

    for (const v of vouchers) {
      if (v.status === "POSTED") {
        postedTotal += v.amount;
        postedCount++;
      } else if (v.status === "DRAFT") {
        draftCount++;
      } else if (v.status === "REVERSED") {
        reversedCount++;
      }
    }

    return { postedTotal, postedCount, draftCount, reversedCount };
  }, [vouchers]);

  // تسمية نوع الحساب (منع تسرّب النص الإنجليزي ASSET/LIABILITY إلى الواجهة)
  const accountTypeLabel = (type: string) => {
    switch (type) {
      case "ASSET":
        return isRtl ? "أصول" : "Asset";
      case "LIABILITY":
        return isRtl ? "خصوم" : "Liability";
      case "EQUITY":
        return isRtl ? "حقوق ملكية" : "Equity";
      case "REVENUE":
        return isRtl ? "إيرادات" : "Revenue";
      case "EXPENSE":
        return isRtl ? "مصروفات" : "Expense";
      default:
        return type;
    }
  };

  // تعريفات لوحة الفلترة الموحّدة
  const filterDefinitions = useMemo<FilterDefinition[]>(
    () => [
      {
        key: "status",
        label: isRtl ? "الحالة" : "Status",
        type: "select",
        options: [
          { value: "POSTED", label: isRtl ? "مرحّل ومعتمد" : "Posted" },
          { value: "DRAFT", label: isRtl ? "مسودة" : "Draft" },
          { value: "REVERSED", label: isRtl ? "ملغي ومعكوس" : "Reversed" },
        ],
      },
      {
        key: "vessel",
        label: isRtl ? "الوعاء المالي" : "Settlement vessel",
        type: "select",
        options: [
          ...(cashboxes ?? []).map((c) => ({ value: `cashbox:${c.id}`, label: c.name_ar })),
          ...(bankAccounts ?? []).map((b) => ({
            value: `account:${b.id}`,
            label: `${b.name_ar}${b.account_number ? ` — ${b.account_number}` : ""}`,
          })),
        ],
      },
      { key: "dateRange", label: isRtl ? "الفترة الزمنية" : "Date range", type: "date-range" },
    ],
    [isRtl, cashboxes, bankAccounts],
  );

  // خيارات الفرز الموحّدة
  const sortOptions = useMemo<SortOption[]>(
    () => [
      { value: "newest", label: isRtl ? "الأحدث أولاً" : "Newest first" },
      { value: "oldest", label: isRtl ? "الأقدم أولاً" : "Oldest first" },
      { value: "amount_desc", label: isRtl ? "الأعلى مبلغًا" : "Highest amount" },
      { value: "amount_asc", label: isRtl ? "الأقل مبلغًا" : "Lowest amount" },
      { value: "voucher_asc", label: isRtl ? "حسب رقم السند" : "By voucher #" },
    ],
    [isRtl],
  );

  // تطبيق الفرز على السجلات (الترتيب الافتراضي يأتي من الخادم)
  const sortedVouchers = useMemo(() => {
    const arr = [...vouchers];
    switch (sortKey) {
      case "oldest":
        arr.sort((a, b) => a.voucher_date.localeCompare(b.voucher_date));
        break;
      case "amount_desc":
        arr.sort((a, b) => b.amount - a.amount);
        break;
      case "amount_asc":
        arr.sort((a, b) => a.amount - b.amount);
        break;
      case "voucher_asc":
        arr.sort((a, b) =>
          a.voucher_number.localeCompare(b.voucher_number, undefined, { numeric: true }),
        );
        break;
      default:
        break;
    }
    return arr;
  }, [vouchers, sortKey]);

  const activeFilterCount = useMemo(
    () =>
      Object.values(filters).filter((v) => {
        if (v == null) return false;
        if (typeof v === "string") return v !== "";
        return Boolean(v.from || v.to);
      }).length,
    [filters],
  );

  // طباعة السند في نافذة متخصصة
  const handlePrint = useCallback((v: TreasuryVoucher) => {
    setPrintingVoucher(v);
    setTimeout(() => {
      window.print();
    }, 250);
  }, []);

  // أعمدة جدول السجلات الموحّدة (نفس عقد DataTable المستخدم في المبيعات والسندات)
  const columns = useMemo<DataTableColumn<TreasuryVoucher>[]>(() => {
    return [
      {
        key: "voucher_number",
        header: isRtl ? "رقم السند" : "Voucher #",
        sortable: true,
        width: "w-[170px]",
        cell: (v) => (
          <div className="flex flex-col py-0.5">
            <span className="flex items-center gap-1">
              <span className="truncate font-mono text-xs font-bold text-primary">
                #{toSystemDigits(v.voucher_number)}
              </span>
              <CopyNumberButton value={v.voucher_number} />
              <VoucherRevisionBadge revision={v.revision_count} />
            </span>
            <VoucherDateStamp businessDate={v.voucher_date} createdAt={v.created_at} size="sm" />
          </div>
        ),
      },
      {
        key: "party",
        header: isRtl ? "الطرف المقابل" : "Party",
        sortable: true,
        width: "w-[180px]",
        sortValue: (v) => v.party_name,
        cell: (v) => (
          <div className="flex items-center gap-2 py-0.5">
            <PartyAvatar name={v.party_name} className="size-7 text-[10px]" />
            <span className="block truncate text-xs font-medium text-foreground">
              {v.party_name}
            </span>
          </div>
        ),
      },
      {
        key: "vessel",
        header: isRtl ? "الوعاء وطريقة الدفع" : "Vessel & Method",
        sortable: false,
        width: "w-[190px]",
        cell: (v) => {
          const vesselName =
            v.cashbox?.name_ar ||
            v.bank_account?.name_ar ||
            defaultVesselLabel(
              v.vessel_type === "cashbox" ? "cash" : v.vessel_type === "wallet" ? "wallet" : "bank",
              isRtl ? "ar" : "en",
            );
          return (
            <div className="flex flex-col items-start gap-0.5 py-0.5">
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                <PaymentMethodChip
                  value={v.payment_method}
                  lang={isRtl ? "ar" : "en"}
                  className="whitespace-nowrap text-[11px]"
                />
              </span>
              <span className="max-w-[150px] truncate ps-1 text-[10px] text-muted-foreground">
                {vesselName}
                {v.payment_reference ? ` — ${v.payment_reference}` : ""}
              </span>
            </div>
          );
        },
      },
      {
        key: "counter_account",
        header: isRtl ? "الحساب المقابل" : "Counter Account",
        sortable: false,
        width: "w-[180px]",
        cell: (v) => (
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[11px] text-muted-foreground">
              {v.counter_account?.code || v.counter_account_code || "—"}
            </span>
            <span className="truncate max-w-[140px]" title={v.counter_account?.name_ar}>
              {v.counter_account?.name_ar || "—"}
            </span>
          </div>
        ),
      },
      {
        key: "description",
        header: isRtl ? "البيان" : "Description",
        sortable: false,
        width: "w-[200px]",
        cell: (v) => (
          <span className="block truncate text-xs text-muted-foreground" title={v.description}>
            {v.description}
          </span>
        ),
      },
      {
        key: "amount",
        header: isRtl ? "المبلغ" : "Amount",
        align: "end",
        sortable: true,
        width: "w-[140px]",
        sortValue: (v) => v.amount,
        cell: (v) => (
          <span
            className={cn(
              "font-mono text-xs font-bold tabular-nums",
              v.voucher_type === "RECEIPT"
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-foreground",
            )}
          >
            {v.voucher_type === "RECEIPT" ? "+" : "−"}
            {formatSystemNumber(v.amount, { currency: currencySymbol })}
          </span>
        ),
      },
      {
        key: "status",
        header: isRtl ? "الحالة" : "Status",
        align: "center",
        sortable: true,
        width: "w-[110px]",
        sortValue: (v) => v.status,
        cell: (v) => (
          <StatusBadge tone={documentStatusTone(v.status)} dot>
            {v.status === "POSTED"
              ? isRtl
                ? "مرحّل"
                : "Posted"
              : v.status === "DRAFT"
                ? isRtl
                  ? "مسودة"
                  : "Draft"
                : isRtl
                  ? "ملغي"
                  : "Reversed"}
          </StatusBadge>
        ),
      },
      {
        key: "actions",
        header: isRtl ? "الإجراءات" : "Actions",
        align: "end",
        width: "w-[128px]",
        cell: (v) => (
          <div
            className="inline-flex items-center gap-1.5 pe-1"
            onClick={(e) => e.stopPropagation()}
          >
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isRtl ? "عرض التفاصيل" : "View details"}
              icon={<Eye />}
              round
              onClick={() => setViewingVoucher(v)}
            />
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isRtl ? "طباعة السند" : "Print voucher"}
              icon={<Printer />}
              round
              onClick={() => handlePrint(v)}
            />
            {v.status === "DRAFT" && (
              <>
                <IconButton
                  size="sm"
                  variant="ghost"
                  tooltip
                  ariaLabel={isRtl ? "تعديل المسودة" : "Edit draft"}
                  icon={<FileText />}
                  round
                  onClick={() => handleEditDraft(v)}
                />
                <IconButton
                  size="sm"
                  variant="ghost"
                  tooltip
                  ariaLabel={isRtl ? "اعتماد وترحيل" : "Post & commit"}
                  icon={<CheckCircle2 className="text-emerald-600" />}
                  round
                  onClick={() => postMutation.mutate(v.id)}
                />
              </>
            )}
            {v.status === "POSTED" && canEditVouchers && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isRtl ? "تعديل السند المرحّل" : "Edit posted voucher"}
                icon={<PencilLine />}
                round
                onClick={() => void handleEditPosted(v)}
              />
            )}
            {v.status === "POSTED" && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isRtl ? "إلغاء وعكس السند" : "Reverse voucher"}
                icon={<RotateCcw className="text-destructive" />}
                round
                onClick={() => {
                  setReversingVoucher(v);
                  setReversalReason("");
                }}
              />
            )}
          </div>
        ),
      },
    ];
  }, [isRtl, currencySymbol, handlePrint, postMutation, canEditVouchers]);

  return (
    <div className="flex flex-col gap-6 p-4 md:p-8 max-w-7xl mx-auto w-full">
      {/* ─── الترويسة الرئيسية ─── */}
      <PageHeader
        title={
          isRtl
            ? "سندات القبض والصرف العامة — الصناديق والخزينة"
            : "General Receipt & Payment Vouchers — Treasury"
        }
        subtitle={
          isRtl
            ? "إصدار وإدارة سندات القبض والتوريد وسندات الصرف النقدية والبنكية وترحيلها محاسبياً بدقة تامة"
            : "Issue, manage, and post general receipt and payment vouchers with automated balanced ledger entries"
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isFetching}
              className="gap-2"
            >
              <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
              {isRtl ? "تحديث" : "Refresh"}
            </Button>

            <Button
              size="sm"
              onClick={handleOpenCreateForm}
              className="gap-2 shadow-sm font-semibold"
            >
              <Plus className="size-4" />
              {activeTab === "RECEIPT"
                ? isRtl
                  ? "سند قبض جديد"
                  : "New Receipt"
                : isRtl
                  ? "سند صرف جديد"
                  : "New Payment"}
            </Button>
          </div>
        }
      />

      {/* ─── مجموعة الصناديق والخزينة: شريط التنقل بين الشاشات ─── */}
      <div className="flex items-center gap-2 border-b border-border pb-3 flex-wrap">
        <button
          type="button"
          onClick={() => navigate({ to: "/treasury" as never })}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground transition-all border border-border/50"
        >
          <Wallet className="size-4" />
          {isRtl ? "السجلات والكشوفات" : "Registers & Statements"}
        </button>

        <button
          type="button"
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold bg-primary text-primary-foreground shadow-sm transition-all"
        >
          <FileText className="size-4" />
          {isRtl ? "سندات القبض والصرف" : "Receipt & Payment Vouchers"}
        </button>

        <button
          type="button"
          onClick={() => navigate({ to: "/transfers" as never })}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground transition-all border border-border/50"
        >
          <ArrowLeftRight className="size-4" />
          {isRtl ? "التحويلات المالية" : "Transfers"}
        </button>
      </div>

      {/* ─── تبويبات الشاشة الرئيسية: سندات القبض / سندات الصرف (تصميم مطابق للأرصدة الافتتاحية) ─── */}
      <div className="flex items-center gap-3 border-b border-border/60 pb-2">
        <button
          type="button"
          onClick={() => {
            setActiveTab("RECEIPT");
            setIsFormOpen(false);
          }}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold transition-all shadow-sm ${
            activeTab === "RECEIPT"
              ? "bg-primary text-primary-foreground"
              : "bg-surface-2 hover:bg-surface-3 text-muted-foreground hover:text-foreground"
          }`}
        >
          <Wallet className="size-4 text-emerald-400" />
          <span>{isRtl ? "سندات القبض (توريد نقد/بنك)" : "Receipt Vouchers"}</span>
          <Badge
            variant="secondary"
            className="text-xs px-2 py-0.5 rounded-full bg-background/30 text-current"
          >
            {activeTab === "RECEIPT" ? vouchers.length : "—"}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("PAYMENT");
            setIsFormOpen(false);
          }}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold transition-all shadow-sm ${
            activeTab === "PAYMENT"
              ? "bg-primary text-primary-foreground"
              : "bg-surface-2 hover:bg-surface-3 text-muted-foreground hover:text-foreground"
          }`}
        >
          <CreditCard className="size-4 text-blue-400" />
          <span>{isRtl ? "سندات الصرف (دفع نقد/بنك)" : "Payment Vouchers"}</span>
          <Badge
            variant="secondary"
            className="text-xs px-2 py-0.5 rounded-full bg-background/30 text-current"
          >
            {activeTab === "PAYMENT" ? vouchers.length : "—"}
          </Badge>
        </button>
      </div>

      {/* ─── إحصائيات سريعة للتبويب (بطاقة المقياس الموحّدة) ─── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          title={
            activeTab === "RECEIPT"
              ? isRtl
                ? "إجمالي المقبوضات المرحلة"
                : "Total Posted Receipts"
              : isRtl
                ? "إجمالي المدفوعات المرحلة"
                : "Total Posted Payments"
          }
          value={stats.postedTotal}
          type="currency"
          subtitle={
            isRtl
              ? `${toSystemDigits(stats.postedCount.toString())} سند مرحّل`
              : `${stats.postedCount} posted vouchers`
          }
          icon={
            activeTab === "RECEIPT" ? (
              <Wallet className="h-4 w-4 text-emerald-500" />
            ) : (
              <CreditCard className="h-4 w-4 text-emerald-500" />
            )
          }
          gradient="emerald"
        />
        <VortexMetricCard
          title={isRtl ? "السندات المرحلة والمعتمدة" : "Posted & Committed"}
          value={stats.postedCount}
          type="count"
          icon={<CheckCircle2 className="h-4 w-4 text-blue-500" />}
          gradient="blue"
        />
        <VortexMetricCard
          title={isRtl ? "مسودات قيد المراجعة" : "Drafts Pending"}
          value={stats.draftCount}
          type="count"
          icon={<FileText className="h-4 w-4 text-amber-500" />}
          gradient="amber"
        />
        <VortexMetricCard
          title={isRtl ? "سندات ملغاة ومعكوسة" : "Reversed Vouchers"}
          value={stats.reversedCount}
          type="count"
          icon={<RotateCcw className="h-4 w-4 text-rose-500" />}
          gradient="purple"
        />
      </div>

      {/* ─── نموذج السند داخل مساحة العمل (In-Page Workspace Form) ─── */}
      {isFormOpen && (
        <div className="rounded-2xl border-2 border-primary/30 bg-card p-5 sm:p-6 shadow-md transition-all animate-in fade-in duration-200">
          <div className="flex items-center justify-between pb-4 border-b border-border/60">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
                {activeTab === "RECEIPT" ? (
                  <Wallet className="size-5" />
                ) : (
                  <CreditCard className="size-5" />
                )}
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-foreground">
                  {postedEdit
                    ? isRtl
                      ? `تعديل السند المرحّل ${formVoucherNumber}`
                      : `Edit Posted Voucher ${formVoucherNumber}`
                    : editingVoucherId
                      ? isRtl
                        ? "تعديل مسودة السند"
                        : "Edit Voucher Draft"
                      : activeTab === "RECEIPT"
                        ? isRtl
                          ? "إصدار سند قبض عام جديد"
                          : "Issue New General Receipt"
                        : isRtl
                          ? "إصدار سند صرف عام جديد"
                          : "Issue New General Payment"}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {isRtl
                    ? "أدخل بيانات المعاملة المالية والوعاء والحساب المقابل لاعتماد السند أو حفظه كمسودة"
                    : "Enter transaction details, settlement vessel, and counter account"}
                </p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setIsFormOpen(false)}
              className="rounded-full"
            >
              <X className="size-5" />
            </Button>
          </div>

          {/* تنبيه منع التداخل والتوجيه للمسارات المتخصصة */}
          <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-3">
            <Info className="size-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div className="space-y-1 leading-relaxed">
              <p className="font-bold">
                {isRtl
                  ? "توجيه تنظيمي لمنع تداخل الحسابات:"
                  : "Accounting guidance to prevent workflow conflict:"}
              </p>
              <p>
                {isRtl
                  ? "سندات القبض والصرف العامة مخصصة للحركات المالية غير المرتبطة بالذمم التجارية (كإيداعات رأس المال، السحوبات، الإيرادات المتنوعة، الدفعات المستقلة). لتحصيل فواتير العملاء استخدم [التحصيلات]، ولسداد فواتير الموردين استخدم [شاشة الموردين]، وللمصروفات التشغيلية استخدم [المصروفات]."
                  : "General vouchers are strictly for non-trade financial movements (equity, drawings, misc revenue, independent settlements). Customer collections belong in Customers/Payments, supplier dues belong in Suppliers, and operational expenses in Expenses."}
              </p>
            </div>
          </div>

          {/* حقول النموذج */}
          <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {/* رقم السند */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                {isRtl ? "رقم السند" : "Voucher Number"}
              </Label>
              <Input
                value={formVoucherNumber}
                onChange={(e) => setFormVoucherNumber(e.target.value)}
                disabled={!!postedEdit || !!editingVoucherId}
                placeholder={activeTab === "RECEIPT" ? "RV-2026-0001" : "PV-2026-0001"}
                className="font-mono text-sm"
              />
              {postedEdit && (
                <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
                  رقم السند ثابت — التعديل يرفع نسخته من
                  <VoucherRevisionBadge revision={postedEdit.revision} showOriginal />
                  إلى <VoucherRevisionBadge revision={postedEdit.revision + 1} />
                </p>
              )}
            </div>

            {/* تاريخ السند */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">{isRtl ? "تاريخ السند" : "Date"}</Label>
              <Input
                type="date"
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                className="text-sm"
              />
            </div>

            {/* الطرف المقابل / المستفيد / المودع */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                {activeTab === "RECEIPT"
                  ? isRtl
                    ? "المودع / المستلم منه"
                    : "Received From (Party)"
                  : isRtl
                    ? "المستفيد / المدفوع له"
                    : "Paid To (Beneficiary)"}
                <span className="text-destructive ms-1">*</span>
              </Label>
              <Input
                value={formPartyName}
                onChange={(e) => setFormPartyName(e.target.value)}
                placeholder={isRtl ? "اسم الشخص أو الجهة" : "Person or entity name"}
                className="text-sm"
              />
            </div>

            {/* نوع الوعاء المالي (صندوق / بنك / محفظة) */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                {isRtl ? "نوع الوعاء المالي" : "Vessel Type"}
              </Label>
              <Select
                value={formVesselType}
                onValueChange={(val: "cashbox" | "bank" | "wallet") => {
                  setFormVesselType(val);
                  if (val === "cashbox") {
                    setFormCashboxId(defaultCashbox?.id || cashboxes?.[0]?.id || "");
                    setFormBankAccountId("");
                    setFormPaymentMethod("CASH");
                  } else {
                    const preferred = val === "wallet" ? defaultWallet : defaultBank;
                    const firstMatch =
                      preferred ??
                      bankAccounts?.find((b) =>
                        val === "wallet" ? b.kind === "WALLET" : b.kind !== "WALLET",
                      );
                    setFormBankAccountId(firstMatch?.id || "");
                    setFormCashboxId("");
                    setFormPaymentMethod(val === "wallet" ? "mobile_money" : "bank_transfer");
                  }
                }}
              >
                <SelectTrigger className="text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cashbox">
                    {isRtl ? "صندوق نقدي (خزينة)" : "Cashbox"}
                  </SelectItem>
                  <SelectItem value="bank">{isRtl ? "حساب بنكي" : "Bank Account"}</SelectItem>
                  <SelectItem value="wallet">
                    {paymentMethodLabel("wallet", isRtl ? "ar" : "en")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* الوعاء المالي المحدد */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                {formVesselType === "cashbox"
                  ? isRtl
                    ? "الصندوق النقدي"
                    : "Cashbox Account"
                  : isRtl
                    ? "الحساب البنكي / المحفظة"
                    : "Bank / Wallet Account"}
                <span className="text-destructive ms-1">*</span>
              </Label>
              {formVesselType === "cashbox" ? (
                <Select
                  value={formCashboxId}
                  onValueChange={setFormCashboxId}
                  disabled={cashboxesLoading}
                >
                  <SelectTrigger className="text-sm">
                    <SelectValue placeholder={isRtl ? "اختر الصندوق" : "Select cashbox"} />
                  </SelectTrigger>
                  <SelectContent>
                    {(cashboxes ?? []).map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name_ar} {c.is_default ? (isRtl ? "(الافتراضي)" : "(Default)") : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Select
                  value={formBankAccountId}
                  onValueChange={setFormBankAccountId}
                  disabled={banksLoading}
                >
                  <SelectTrigger className="text-sm">
                    <SelectValue placeholder={isRtl ? "اختر الحساب البنكي" : "Select account"} />
                  </SelectTrigger>
                  <SelectContent>
                    {(bankAccounts ?? [])
                      .filter((b) =>
                        formVesselType === "wallet" ? b.kind === "WALLET" : b.kind !== "WALLET",
                      )
                      .map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name_ar} {b.account_number ? `— ${b.account_number}` : ""}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* طريقة الدفع ورقم المرجع */}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">{isRtl ? "طريقة الدفع" : "Method"}</Label>
                <Select value={formPaymentMethod} onValueChange={setFormPaymentMethod}>
                  <SelectTrigger className="text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CASH">
                      {paymentMethodLabel("cash", isRtl ? "ar" : "en")}
                    </SelectItem>
                    <SelectItem value="bank_transfer">
                      {paymentMethodLabel("bank_transfer", isRtl ? "ar" : "en")}
                    </SelectItem>
                    <SelectItem value="mobile_money">
                      {paymentMethodLabel("mobile_money", isRtl ? "ar" : "en")}
                    </SelectItem>
                    <SelectItem value="cheque">
                      {paymentMethodLabel("cheque", isRtl ? "ar" : "en")}
                    </SelectItem>
                    <SelectItem value="card">
                      {paymentMethodLabel("card", isRtl ? "ar" : "en")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  {isRtl ? "رقم المرجع / الشيك" : "Ref / Cheque #"}
                </Label>
                <Input
                  value={formPaymentReference}
                  onChange={(e) => setFormPaymentReference(e.target.value)}
                  placeholder={isRtl ? "رقم الحوالة أو الشيك" : "Ref number"}
                  className="text-sm font-mono"
                />
              </div>
            </div>

            {/* الحساب المقابل من شجرة الحسابات */}
            <div className="space-y-1.5 md:col-span-2">
              <Label className="text-xs font-semibold">
                {isRtl ? "الحساب المالي المقابل (شجرة الحسابات)" : "Counter Account (COA)"}
                <span className="text-destructive ms-1">*</span>
              </Label>
              <Select
                value={formCounterAccountId}
                onValueChange={(val) => {
                  setFormCounterAccountId(val);
                  const selected = accountsList.find((a) => a.id === val);
                  setFormCounterAccountCode(selected?.code || "");
                }}
              >
                <SelectTrigger className="text-sm">
                  <SelectValue
                    placeholder={isRtl ? "اختر الحساب المقابل من دليل الحسابات" : "Select account"}
                  />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {accountsList.map((acc) => (
                    <SelectItem key={acc.id} value={acc.id}>
                      <span className="font-mono text-muted-foreground me-2">{acc.code}</span>
                      <span>{acc.name_ar}</span>
                      <span className="text-[11px] text-muted-foreground ms-2">
                        ({accountTypeLabel(acc.account_type)})
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* المبلغ */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                {isRtl ? "المبلغ" : "Amount"}
                <span className="text-destructive ms-1">*</span>
              </Label>
              <div className="relative">
                <AmountInput
                  min={0.01}
                  value={formAmount === "" ? null : formAmount}
                  onValueChange={(v) => setFormAmount(v == null ? "" : Number(v))}
                  placeholder="0.00"
                  className="pe-12 text-base font-bold font-mono"
                />
                <span className="absolute end-3 top-2.5 text-xs text-muted-foreground font-semibold">
                  {currencySymbol}
                </span>
              </div>
            </div>

            {/* تفقيط المبلغ فور إدخاله */}
            <div className="md:col-span-3 text-xs bg-muted/40 p-2.5 rounded-xl text-primary font-medium border border-border/40">
              <span className="font-bold me-1">{isRtl ? "التفقيط:" : "In Words:"}</span>
              <span>
                {typeof formAmount === "number" && formAmount > 0 ? tafqit(formAmount) : "—"}
              </span>
            </div>

            {/* البيان */}
            <div className="space-y-1.5 md:col-span-3">
              <Label className="text-xs font-semibold">
                {isRtl ? "البيان التوضيحي" : "Description / Memo"}
                <span className="text-destructive ms-1">*</span>
              </Label>
              <Input
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder={
                  activeTab === "RECEIPT"
                    ? isRtl
                      ? "مثال: إيداع نقدي لرأس المال / إيراد خدمات عامة..."
                      : "e.g., Capital contribution..."
                    : isRtl
                      ? "مثال: مسحوبات شخصية / سداد التزام عام..."
                      : "e.g., Owner drawings..."
                }
                className="text-sm"
              />
            </div>

            {/* ملاحظات إضافية */}
            <div className="space-y-1.5 md:col-span-3">
              <Label className="text-xs font-semibold">{isRtl ? "ملاحظات إضافية" : "Notes"}</Label>
              <Textarea
                rows={2}
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder={
                  isRtl ? "أي تفاصيل أو مستندات داعمة إضافية..." : "Additional details..."
                }
                className="text-sm resize-none"
              />
            </div>
          </div>

          {postedEdit && (
            <div className="mt-5 space-y-3">
              {postedEdit.canEditFinancial ? (
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs">
                  {isRtl
                    ? "تغيير المبلغ أو التاريخ أو الوعاء أو الحساب المقابل يعكس القيد الأصلي بقيد عكسي ثم يرحّل قيداً جديداً بنفس رقم السند. تغيير البيان والطرف والمرجع فقط لا يمس القيد."
                    : "Changing amount, date, vessel or counter account reverses the original entry and posts a new one with the same voucher number."}
                </div>
              ) : (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                  <div className="mb-1 flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="size-4" />
                    {isRtl
                      ? "التعديل المالي غير متاح — ستُحفظ التعديلات الوصفية فقط"
                      : "Financial edit unavailable — only descriptive changes will be saved"}
                  </div>
                  <ul className="list-disc ps-5 space-y-0.5">
                    {postedEdit.blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  {isRtl ? "سبب التعديل" : "Edit reason"}
                  <span className="text-destructive ms-1">*</span>
                </Label>
                <Textarea
                  rows={2}
                  value={postedEditReason}
                  onChange={(e) => setPostedEditReason(e.target.value)}
                  placeholder={
                    isRtl ? "مثال: خطأ في المبلغ / تغيير الحساب المقابل..." : "e.g. wrong amount..."
                  }
                  className="text-sm resize-none"
                />
              </div>
            </div>
          )}

          {/* أزرار الإجراءات */}
          <div className="mt-6 pt-4 border-t border-border/60 flex items-center justify-between flex-wrap gap-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsFormOpen(false)}>
              {isRtl ? "إلغاء وإغلاق" : "Cancel"}
            </Button>

            {postedEdit ? (
              <Button
                type="button"
                size="sm"
                onClick={() => editPostedMutation.mutate()}
                disabled={editPostedMutation.isPending || postedEditReason.trim().length < 3}
                className="gap-2 shadow-sm font-semibold"
              >
                <PencilLine className="size-4" />
                {editPostedMutation.isPending
                  ? isRtl
                    ? "جارٍ الحفظ..."
                    : "Saving..."
                  : isRtl
                    ? "حفظ التعديل وإعادة الترحيل"
                    : "Save & Re-post"}
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => saveDraftMutation.mutate()}
                  disabled={saveDraftMutation.isPending || saveAndPostMutation.isPending}
                  className="gap-2"
                >
                  <Save className="size-4" />
                  {saveDraftMutation.isPending
                    ? isRtl
                      ? "جارٍ الحفظ..."
                      : "Saving..."
                    : isRtl
                      ? "حفظ كمسودة"
                      : "Save Draft"}
                </Button>

                <Button
                  type="button"
                  size="sm"
                  onClick={() => saveAndPostMutation.mutate()}
                  disabled={saveDraftMutation.isPending || saveAndPostMutation.isPending}
                  className="gap-2 shadow-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  <Check className="size-4" />
                  {saveAndPostMutation.isPending
                    ? isRtl
                      ? "جارٍ الترحيل..."
                      : "Posting..."
                    : isRtl
                      ? "اعتماد وترحيل فوري"
                      : "Post & Commit"}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── شريط الأدوات الموحّد: بحث + فلترة + فرز + عرض (نظام السجلات الموحّد) ─── */}
      <RecordsView<TreasuryVoucher>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={isRtl ? "ar" : "en"}
            search={{
              value: searchQuery,
              onValueChange: setSearchQuery,
              placeholder: isRtl
                ? "ابحث برقم السند، الطرف، البيان أو المرجع... (/)"
                : "Search voucher #, party, memo... (/)",
              resultCount: sortedVouchers.length,
            }}
            filters={{
              definitions: filterDefinitions,
              values: filters,
              onValueChange: setFilters,
            }}
            sort={{
              options: sortOptions,
              value: sortKey,
              onValueChange: (value) => {
                setSortKey(value);
                setTableSort(null);
              },
              label: isRtl ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
          >
            {/* الفلتر السريع الموحّد — مرئي في كل أوضاع العرض */}
            <QuickFilterBar
              ariaLabel={isRtl ? "فلترة سريعة بالحالة" : "Quick status filter"}
              value={statusFilter === "ALL" ? "all" : statusFilter}
              onChange={(id) =>
                setFilters((prev) => ({
                  ...prev,
                  status: id === "all" ? undefined : id,
                }))
              }
              items={[
                { id: "all", label: isRtl ? "كل الحالات" : "All", tone: "primary" },
                { id: "POSTED", label: isRtl ? "مرحّل" : "Posted", tone: "success" },
                { id: "DRAFT", label: isRtl ? "مسودات" : "Drafts", tone: "warning" },
                { id: "REVERSED", label: isRtl ? "ملغاة" : "Reversed", tone: "danger" },
              ]}
            />
          </TableToolbar>
        }
        rows={sortedVouchers}
        getRowId={(v) => v.id}
        viewMode={viewMode}
        loading={vouchersLoading}
        refreshing={isFetching}
        columns={columns}
        sort={tableSort}
        onSortChange={setTableSort}
        onRowClick={(v) => setViewingVoucher(v)}
        minWidth={1240}
        empty={{
          icon: <FileText />,
          title: isRtl
            ? "لا توجد سندات مسجلة تطابق التصفية الحالية"
            : "No vouchers match current filters",
          description:
            searchQuery || activeFilterCount > 0
              ? isRtl
                ? "جرب تعديل خيارات البحث أو التصفية"
                : "Try adjusting your search or filters"
              : isRtl
                ? "يمكنك إصدار سند جديد من زر الإضافة أعلاه"
                : "Issue a new voucher with the add button above",
        }}
        renderListRow={(v) => {
          const vesselName =
            v.cashbox?.name_ar ||
            v.bank_account?.name_ar ||
            defaultVesselLabel(
              v.vessel_type === "cashbox" ? "cash" : v.vessel_type === "wallet" ? "wallet" : "bank",
              isRtl ? "ar" : "en",
            );
          const isReceipt = v.voucher_type === "RECEIPT";
          return (
            <VoucherListRow
              data-qa="treasury-voucher-row"
              number={toSystemDigits(v.voucher_number)}
              numberAddon={
                <span className="inline-flex items-center gap-0.5">
                  <CopyNumberButton value={v.voucher_number} />
                  <VoucherRevisionBadge revision={v.revision_count} />
                </span>
              }
              businessDate={v.voucher_date}
              createdAt={v.created_at}
              partyName={v.party_name}
              partyHint={v.description || undefined}
              tone={isReceipt ? "in" : "out"}
              amount={`${isReceipt ? "+" : "−"}${formatSystemNumber(v.amount, { currency: currencySymbol })}`}
              amountLabel={
                isReceipt ? (isRtl ? "سند قبض" : "Receipt") : isRtl ? "سند صرف" : "Payment"
              }
              meta={
                <>
                  <StatusBadge tone={documentStatusTone(v.status)} dot>
                    {v.status === "POSTED"
                      ? isRtl
                        ? "مرحّل"
                        : "Posted"
                      : v.status === "DRAFT"
                        ? isRtl
                          ? "مسودة"
                          : "Draft"
                        : isRtl
                          ? "ملغي"
                          : "Reversed"}
                  </StatusBadge>
                  <PaymentMethodChip
                    value={v.payment_method}
                    lang={isRtl ? "ar" : "en"}
                    className="whitespace-nowrap text-[11px]"
                  />
                  <span className="truncate">{vesselName}</span>
                </>
              }
              actions={
                <>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isRtl ? "عرض التفاصيل" : "View details"}
                    icon={<Eye />}
                    round
                    onClick={() => setViewingVoucher(v)}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isRtl ? "طباعة السند" : "Print voucher"}
                    icon={<Printer />}
                    round
                    onClick={() => handlePrint(v)}
                  />
                </>
              }
            />
          );
        }}
        renderCard={(v) => {
          const vesselName =
            v.cashbox?.name_ar ||
            v.bank_account?.name_ar ||
            defaultVesselLabel(
              v.vessel_type === "cashbox" ? "cash" : v.vessel_type === "wallet" ? "wallet" : "bank",
              isRtl ? "ar" : "en",
            );
          return (
            <div
              data-qa="treasury-voucher-card"
              className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-3 transition-all duration-200 hover:shadow-md sm:p-4.5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="truncate font-mono text-sm font-bold text-primary">
                        #{toSystemDigits(v.voucher_number)}
                      </span>
                      <CopyNumberButton value={v.voucher_number} size="md" />
                      <VoucherRevisionBadge revision={v.revision_count} size="md" />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <VoucherDateStamp
                        businessDate={v.voucher_date}
                        createdAt={v.created_at}
                        size="sm"
                      />
                      <StatusBadge tone={documentStatusTone(v.status)} dot>
                        {v.status === "POSTED"
                          ? isRtl
                            ? "مرحّل"
                            : "Posted"
                          : v.status === "DRAFT"
                            ? isRtl
                              ? "مسودة"
                              : "Draft"
                            : isRtl
                              ? "ملغي"
                              : "Reversed"}
                      </StatusBadge>
                    </div>
                  </div>
                </div>

                <div className="mt-3 border-t border-border/60 pt-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <PartyAvatar name={v.party_name} className="size-6 text-[10px]" />
                    <div className="min-w-0">
                      <span className="block truncate text-xs font-medium text-foreground">
                        {v.party_name}
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {v.description}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  <PaymentMethodChip
                    value={v.payment_method}
                    lang={isRtl ? "ar" : "en"}
                    className="whitespace-nowrap text-[11px]"
                  />
                  <span className="truncate">· {vesselName}</span>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2.5">
                <span
                  className={cn(
                    "font-mono text-sm font-bold tabular-nums",
                    v.voucher_type === "RECEIPT"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-foreground",
                  )}
                >
                  {v.voucher_type === "RECEIPT" ? "+" : "−"}
                  {formatSystemNumber(v.amount, { currency: currencySymbol })}
                </span>
                <div
                  className="inline-flex items-center gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isRtl ? "عرض التفاصيل" : "View details"}
                    icon={<Eye />}
                    round
                    onClick={() => setViewingVoucher(v)}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    ariaLabel={isRtl ? "طباعة السند" : "Print voucher"}
                    icon={<Printer />}
                    round
                    onClick={() => handlePrint(v)}
                  />
                </div>
              </div>
            </div>
          );
        }}
      />

      {/* ─── حوار معاينة تفاصيل السند والقيد المحاسبي ─── */}
      <Dialog open={!!viewingVoucher} onOpenChange={() => setViewingVoucher(null)}>
        <DialogContent className="max-w-md sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileText className="size-5 text-primary" />
              <span>
                {viewingVoucher?.voucher_type === "RECEIPT"
                  ? isRtl
                    ? "تفاصيل سند القبض العام"
                    : "Receipt Voucher Details"
                  : isRtl
                    ? "تفاصيل سند الصرف العام"
                    : "Payment Voucher Details"}
              </span>
            </DialogTitle>
            <DialogDescription className="flex items-center gap-2 font-mono text-xs">
              <span>{viewingVoucher?.voucher_number}</span>
              <VoucherRevisionBadge revision={viewingVoucher?.revision_count} />
            </DialogDescription>
          </DialogHeader>

          {viewingVoucher && (
            <div className="space-y-4 py-2 text-xs">
              <div className="grid grid-cols-2 gap-3 bg-muted/40 p-3.5 rounded-xl border border-border/50">
                <div>
                  <span className="text-muted-foreground block">
                    {isRtl ? "التاريخ:" : "Date:"}
                  </span>
                  <span className="font-semibold">{viewingVoucher.voucher_date}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">
                    {isRtl ? "الحالة:" : "Status:"}
                  </span>
                  <span className="font-bold">{viewingVoucher.status}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">
                    {viewingVoucher.voucher_type === "RECEIPT"
                      ? isRtl
                        ? "المستلم منه:"
                        : "Received From:"
                      : isRtl
                        ? "المدفوع له:"
                        : "Paid To:"}
                  </span>
                  <span className="font-semibold">{viewingVoucher.party_name}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">
                    {isRtl ? "المبلغ:" : "Amount:"}
                  </span>
                  <span className="font-black text-sm text-primary font-mono">
                    {formatSystemNumber(viewingVoucher.amount, { currency: currencySymbol })}
                  </span>
                </div>
              </div>

              <div>
                <span className="text-muted-foreground block mb-1">
                  {isRtl ? "البيان:" : "Memo:"}
                </span>
                <div className="p-2.5 rounded-xl bg-card border border-border/60">
                  {viewingVoucher.description}
                </div>
              </div>

              <div className="bg-muted/40 p-3 rounded-xl border border-border/50 space-y-1">
                <span className="text-muted-foreground block">
                  {isRtl ? "التفقيط المعتمد:" : "Amount in words:"}
                </span>
                <span className="font-semibold text-primary">{tafqit(viewingVoucher.amount)}</span>
              </div>

              {viewingVoucher.journal_entry_id && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-300">
                  <span className="font-bold block mb-0.5">
                    {isRtl ? "القيد المحاسبي المرتبط:" : "Linked Journal Entry:"}
                  </span>
                  <span className="font-mono text-[11px] block">
                    {viewingVoucher.journal_entry_id}
                  </span>
                  <span className="text-[11px] opacity-80 mt-0.5 block">
                    {isRtl
                      ? "تم ترحيل القيد متوازناً إلى دفتر الأستاذ العام."
                      : "Balanced journal lines committed to ledger."}
                  </span>
                </div>
              )}

              {viewingVoucher.reversal_reason && (
                <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive">
                  <span className="font-bold block mb-0.5">
                    {isRtl ? "سبب الإلغاء والعكس:" : "Reversal Reason:"}
                  </span>
                  <span>{viewingVoucher.reversal_reason}</span>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="flex items-center justify-between gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (viewingVoucher) handlePrint(viewingVoucher);
              }}
              className="gap-2"
            >
              <Printer className="size-4" />
              {isRtl ? "طباعة السند" : "Print"}
            </Button>
            <Button size="sm" onClick={() => setViewingVoucher(null)}>
              {isRtl ? "إغلاق" : "Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── حوار تأكيد إلغاء وعكس السند المرحّل ─── */}
      <Dialog open={!!reversingVoucher} onOpenChange={() => setReversingVoucher(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive text-base">
              <ShieldAlert className="size-5" />
              <span>{isRtl ? "عكس وإلغاء السند المالي" : "Reverse Financial Voucher"}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {isRtl
                ? `سيتم إلغاء السند رقم ${reversingVoucher?.voucher_number} وعكس القيد المحاسبي المرتبط به في دفتر الأستاذ دون حذف السجل التزاماً بالمعايير الرقابية.`
                : `Voucher ${reversingVoucher?.voucher_number} and its linked journal entry will be reversed with full audit trail.`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label className="font-semibold">
                {isRtl ? "سبب الإلغاء والعكس الموثق" : "Reversal Reason"}
                <span className="text-destructive ms-1">*</span>
              </Label>
              <Textarea
                rows={3}
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                placeholder={
                  isRtl ? "اكتب سبب إلغاء هذا السند بدقة للتدقيق..." : "State reason for audit..."
                }
                className="text-xs resize-none"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setReversingVoucher(null)}>
              {isRtl ? "تراجع" : "Cancel"}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => reverseMutation.mutate()}
              disabled={reverseMutation.isPending || !reversalReason.trim()}
              className="gap-2"
            >
              <RotateCcw className="size-4" />
              {reverseMutation.isPending
                ? isRtl
                  ? "جارٍ العكس..."
                  : "Reversing..."
                : isRtl
                  ? "تأكيد العكس والإلغاء"
                  : "Confirm Reversal"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── قالب الطباعة المخفي الذي يظهر فقط أثناء الطباعة (Printable Voucher Sheet) ─── */}
      {printingVoucher && (
        <div
          id="printable-voucher"
          className="hidden print:block fixed inset-0 bg-white text-black p-8 z-[99999]"
        >
          <div className="border-2 border-black p-6 rounded-lg max-w-3xl mx-auto space-y-6 text-sm">
            {/* ترويسة السند */}
            <div className="flex items-center justify-between border-b-2 border-black pb-4">
              <div>
                <h1 className="text-2xl font-black">
                  {printingVoucher.voucher_type === "RECEIPT" ? "سند قبض عام" : "سند صرف عام"}
                </h1>
                <p className="text-xs text-gray-600 mt-1">General Cash & Bank Voucher</p>
              </div>
              <div className="text-start font-mono text-xs space-y-1">
                <div>
                  <span className="font-bold">رقم السند: </span>
                  {printingVoucher.voucher_number}
                  <span className="ms-2 rounded border border-black/30 px-1 text-[10px] font-bold">
                    {formatRevisionVersion(printingVoucher.revision_count)}
                  </span>
                </div>
                <div>
                  <span className="font-bold">التاريخ: </span>
                  {printingVoucher.voucher_date}
                </div>
                <div>
                  <span className="font-bold">الحالة: </span>
                  {printingVoucher.status}
                </div>
              </div>
            </div>

            {/* تفاصيل المبلغ والطرف */}
            <div className="grid grid-cols-2 gap-4 py-2 border-b border-gray-300">
              <div>
                <span className="font-bold block text-gray-700">
                  {printingVoucher.voucher_type === "RECEIPT"
                    ? "استلمنا من الأخ / السادة:"
                    : "صرفنا للأخ / السادة:"}
                </span>
                <span className="text-base font-bold">{printingVoucher.party_name}</span>
              </div>
              <div>
                <span className="font-bold block text-gray-700">المبلغ بالأرقام:</span>
                <span className="text-lg font-black font-mono">
                  {formatSystemNumber(printingVoucher.amount, { currency: currencySymbol })}
                </span>
              </div>
            </div>

            {/* التفقيط بالكلمات */}
            <div className="p-3 bg-gray-50 border border-gray-200 rounded">
              <span className="font-bold">مبلغ وقدره كتابةً: </span>
              <span className="font-semibold">{tafqit(printingVoucher.amount)}</span>
            </div>

            {/* وسيلة الدفع والوعاء */}
            <div className="grid grid-cols-3 gap-2 text-xs border-b border-gray-300 pb-3">
              <div>
                <span className="font-bold block text-gray-600">الوعاء المالي:</span>
                <span>
                  {printingVoucher.cashbox?.name_ar ||
                    printingVoucher.bank_account?.name_ar ||
                    defaultVesselLabel(
                      printingVoucher.vessel_type === "cashbox"
                        ? "cash"
                        : printingVoucher.vessel_type === "wallet"
                          ? "wallet"
                          : "bank",
                      "ar",
                    )}
                </span>
              </div>
              <div>
                <span className="font-bold block text-gray-600">طريقة الدفع:</span>
                <span>{paymentMethodLabel(printingVoucher.payment_method, "ar")}</span>
              </div>
              <div>
                <span className="font-bold block text-gray-600">رقم المرجع / الشيك:</span>
                <span className="font-mono">{printingVoucher.payment_reference || "—"}</span>
              </div>
            </div>

            {/* البيان */}
            <div>
              <span className="font-bold block text-gray-700 mb-1">وذلك عن (البيان):</span>
              <p className="p-3 bg-gray-50 border border-gray-200 rounded text-xs leading-relaxed">
                {printingVoucher.description}
              </p>
            </div>

            {/* التوقيعات والاعتماد */}
            <div className="grid grid-cols-3 gap-6 pt-8 text-center text-xs">
              <div className="border-t border-black pt-2">
                <span className="font-bold block">توقيع المستلم / المودع</span>
                <div className="h-10"></div>
              </div>
              <div className="border-t border-black pt-2">
                <span className="font-bold block">أمين الصندوق / المنفذ</span>
                <div className="h-10"></div>
              </div>
              <div className="border-t border-black pt-2">
                <span className="font-bold block">المدير المالي / الاعتماد</span>
                <div className="h-10"></div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
