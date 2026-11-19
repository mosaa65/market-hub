/**
 * /treasury/vouchers — سندات القبض والصرف العامة
 * المرحلة الثالثة: شاشة كاملة ذات تبويبي قبض وصرف، بسجلات سابقة ونموذج داخل الصفحة،
 * مع ترقيم تسلسلي، حفظ مسودة، ترحيل محاسبي متوازن، عكس موثق، وطباعة.
 */

import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useMemo } from "react";
import {
  Wallet,
  Building2,
  CreditCard,
  RefreshCw,
  Plus,
  FileText,
  Printer,
  Eye,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  ArrowLeftRight,
  Search,
  Filter,
  Info,
  Calendar,
  X,
  Send,
  Save,
  Check,
  ChevronDown,
  ExternalLink,
  ShieldAlert,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { formatSystemNumber } from "@/lib/format-preferences";
import { defaultVesselLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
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
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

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
  const { currencyCode } = useCompanyCurrency();

  // الحالة النشطة للتبويب الرئيسي (سندات القبض / سندات الصرف)
  const [activeTab, setActiveTab] = useState<"RECEIPT" | "PAYMENT">("RECEIPT");

  // الفلاتر
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "DRAFT" | "POSTED" | "REVERSED">("ALL");
  const [vesselFilter, setVesselFilter] = useState("all");

  // حالة نموذج الإنشاء/التعديل داخل الصفحة
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);

  // حقول النموذج
  const [formVoucherNumber, setFormVoucherNumber] = useState("");
  const [formDate, setFormDate] = useState(() => new Date().toISOString().split("T")[0]);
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
    queryKey: ["treasury-vouchers", activeTab, statusFilter, vesselFilter, searchQuery],
    queryFn: () =>
      fetchTreasuryVouchers({
        voucherType: activeTab,
        status: statusFilter,
        vesselId: vesselFilter,
        search: searchQuery,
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
    setFormDate(new Date().toISOString().split("T")[0]);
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

  const handleEditDraft = (v: TreasuryVoucher) => {
    if (v.status !== "DRAFT") return;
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
    setIsFormOpen(true);
  };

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
    onSuccess: () => {
      toast.success(isRtl ? "تم إلغاء وعكس السند بنجاح" : "Voucher reversed successfully");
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

  // طباعة السند في نافذة متخصصة
  const handlePrint = (v: TreasuryVoucher) => {
    setPrintingVoucher(v);
    setTimeout(() => {
      window.print();
    }, 250);
  };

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

      {/* ─── إحصائيات سريعة للتبويب ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm flex flex-col justify-between">
          <span className="text-xs font-semibold text-muted-foreground">
            {activeTab === "RECEIPT"
              ? isRtl
                ? "إجمالي المقبوضات المرحلة"
                : "Total Posted Receipts"
              : isRtl
                ? "إجمالي المدفوعات المرحلة"
                : "Total Posted Payments"}
          </span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-foreground">
              {formatSystemNumber(stats.postedTotal)}
            </span>
            <span className="text-xs font-semibold text-muted-foreground">{currencyCode}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm flex flex-col justify-between">
          <span className="text-xs font-semibold text-muted-foreground">
            {isRtl ? "السندات المرحلة والمعتمدة" : "Posted & Committed"}
          </span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
              {stats.postedCount}
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {isRtl ? "سند معتمد" : "vouchers"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm flex flex-col justify-between">
          <span className="text-xs font-semibold text-muted-foreground">
            {isRtl ? "مسودات قيد المراجعة" : "Drafts Pending"}
          </span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-amber-600 dark:text-amber-400">
              {stats.draftCount}
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {isRtl ? "مسودة" : "drafts"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm flex flex-col justify-between">
          <span className="text-xs font-semibold text-muted-foreground">
            {isRtl ? "سندات ملغاة ومعكوسة" : "Reversed Vouchers"}
          </span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-destructive">{stats.reversedCount}</span>
            <span className="text-xs font-medium text-muted-foreground">
              {isRtl ? "سند ملغي" : "reversed"}
            </span>
          </div>
        </div>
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
                  {editingVoucherId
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
                placeholder={activeTab === "RECEIPT" ? "RV-2026-0001" : "PV-2026-0001"}
                className="font-mono text-sm"
              />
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
                        ({acc.account_type})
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
                  {currencyCode}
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

          {/* أزرار الإجراءات */}
          <div className="mt-6 pt-4 border-t border-border/60 flex items-center justify-between flex-wrap gap-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsFormOpen(false)}>
              {isRtl ? "إلغاء وإغلاق" : "Cancel"}
            </Button>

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
          </div>
        </div>
      )}

      {/* ─── شريط التصفية والبحث في السجلات ─── */}
      <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div className="relative w-full sm:w-80">
          <Search className="size-4 absolute start-3 top-2.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isRtl ? "بحث برقم السند، الطرف، البيان..." : "Search vouchers..."}
            className="ps-9 text-sm"
          />
        </div>

        <div className="flex items-center gap-2.5 w-full sm:w-auto flex-wrap justify-end">
          {/* فلتر الحالة */}
          <Select value={statusFilter} onValueChange={(val: any) => setStatusFilter(val)}>
            <SelectTrigger className="w-36 text-xs font-medium">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{isRtl ? "كل الحالات" : "All Statuses"}</SelectItem>
              <SelectItem value="DRAFT">{isRtl ? "مسودة (DRAFT)" : "Draft"}</SelectItem>
              <SelectItem value="POSTED">{isRtl ? "مرحّل (POSTED)" : "Posted"}</SelectItem>
              <SelectItem value="REVERSED">{isRtl ? "ملغي (REVERSED)" : "Reversed"}</SelectItem>
            </SelectContent>
          </Select>

          {/* فلتر الوعاء المالي */}
          <Select value={vesselFilter} onValueChange={setVesselFilter}>
            <SelectTrigger className="w-44 text-xs font-medium">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{isRtl ? "كل الأوعية المالية" : "All Vessels"}</SelectItem>
              {(cashboxes ?? []).map((c) => (
                <SelectItem key={`cashbox:${c.id}`} value={`cashbox:${c.id}`}>
                  💰 {c.name_ar}
                </SelectItem>
              ))}
              {(bankAccounts ?? []).map((b) => (
                <SelectItem key={`account:${b.id}`} value={`account:${b.id}`}>
                  🏦 {b.name_ar}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* ─── جدول السجلات السابقة ─── */}
      <div className="rounded-2xl border border-border/70 bg-card overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-start">
            <thead className="bg-muted/60 text-muted-foreground font-semibold border-b border-border/60">
              <tr>
                <th className="py-3 px-4 text-start">{isRtl ? "رقم السند" : "Voucher #"}</th>
                <th className="py-3 px-3 text-start">{isRtl ? "التاريخ" : "Date"}</th>
                <th className="py-3 px-3 text-start">{isRtl ? "الطرف المقابل" : "Party"}</th>
                <th className="py-3 px-3 text-start">{isRtl ? "الوعاء المالي" : "Vessel"}</th>
                <th className="py-3 px-3 text-start">
                  {isRtl ? "الحساب المقابل" : "Counter Account"}
                </th>
                <th className="py-3 px-3 text-end">{isRtl ? "المبلغ" : "Amount"}</th>
                <th className="py-3 px-3 text-center">{isRtl ? "الحالة" : "Status"}</th>
                <th className="py-3 px-3 text-start">{isRtl ? "البيان" : "Description"}</th>
                <th className="py-3 px-4 text-center">{isRtl ? "الإجراءات" : "Actions"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {vouchersLoading ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="size-5 animate-spin mx-auto mb-2 opacity-60" />
                    <span>{isRtl ? "جارٍ تحميل السجلات..." : "Loading records..."}</span>
                  </td>
                </tr>
              ) : vouchers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-muted-foreground">
                    <FileText className="size-8 mx-auto mb-2 opacity-40" />
                    <p className="font-semibold text-sm">
                      {isRtl
                        ? "لا توجد سندات مسجلة تطابق التصفية الحالية"
                        : "No vouchers match current filter"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {isRtl
                        ? "يمكنك إصدار سند جديد بالضغط على زر إضافة سند أعلاه"
                        : "Click the add button above to issue a new voucher"}
                    </p>
                  </td>
                </tr>
              ) : (
                vouchers.map((v) => {
                  const vesselName =
                    v.cashbox?.name_ar ||
                    v.bank_account?.name_ar ||
                    defaultVesselLabel(
                      v.vessel_type === "cashbox"
                        ? "cash"
                        : v.vessel_type === "wallet"
                          ? "wallet"
                          : "bank",
                      isRtl ? "ar" : "en",
                    );

                  return (
                    <tr
                      key={v.id}
                      className="hover:bg-muted/30 transition-colors group cursor-default"
                    >
                      {/* رقم السند */}
                      <td className="py-3 px-4 font-mono font-bold text-foreground">
                        {v.voucher_number}
                      </td>

                      {/* التاريخ */}
                      <td className="py-3 px-3 text-muted-foreground font-mono">
                        {v.voucher_date}
                      </td>

                      {/* الطرف المقابل */}
                      <td className="py-3 px-3 font-semibold text-foreground">{v.party_name}</td>

                      {/* الوعاء وطريقة الدفع */}
                      <td className="py-3 px-3">
                        <div className="flex flex-col">
                          <span className="font-medium text-foreground">{vesselName}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {paymentMethodLabel(v.payment_method, isRtl ? "ar" : "en")}
                            {v.payment_reference ? ` (${v.payment_reference})` : ""}
                          </span>
                        </div>
                      </td>

                      {/* الحساب المقابل */}
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {v.counter_account?.code || v.counter_account_code}
                          </span>
                          <span
                            className="truncate max-w-[140px]"
                            title={v.counter_account?.name_ar}
                          >
                            {v.counter_account?.name_ar || "—"}
                          </span>
                        </div>
                      </td>

                      {/* المبلغ */}
                      <td className="py-3 px-3 text-end font-mono font-black text-sm">
                        <span
                          className={
                            v.voucher_type === "RECEIPT"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-foreground"
                          }
                        >
                          {v.voucher_type === "RECEIPT" ? "+" : "-"}
                          {formatSystemNumber(v.amount)}
                        </span>
                      </td>

                      {/* الحالة */}
                      <td className="py-3 px-3 text-center">
                        {v.status === "POSTED" && (
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] px-2 py-0.5">
                            {isRtl ? "مرحّل" : "POSTED"}
                          </Badge>
                        )}
                        {v.status === "DRAFT" && (
                          <Badge
                            variant="outline"
                            className="bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[10px] px-2 py-0.5"
                          >
                            {isRtl ? "مسودة" : "DRAFT"}
                          </Badge>
                        )}
                        {v.status === "REVERSED" && (
                          <Badge variant="destructive" className="text-[10px] px-2 py-0.5">
                            {isRtl ? "ملغي" : "REVERSED"}
                          </Badge>
                        )}
                      </td>

                      {/* البيان */}
                      <td
                        className="py-3 px-3 text-muted-foreground truncate max-w-[200px]"
                        title={v.description}
                      >
                        {v.description}
                      </td>

                      {/* الإجراءات */}
                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {/* زر المعاينة */}
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            onClick={() => setViewingVoucher(v)}
                            title={isRtl ? "عرض التفاصيل" : "View Details"}
                          >
                            <Eye className="size-3.5" />
                          </Button>

                          {/* زر الطباعة */}
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            onClick={() => handlePrint(v)}
                            title={isRtl ? "طباعة السند" : "Print Voucher"}
                          >
                            <Printer className="size-3.5" />
                          </Button>

                          {/* إجراءات المسودة */}
                          {v.status === "DRAFT" && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-7 text-primary"
                                onClick={() => handleEditDraft(v)}
                                title={isRtl ? "تعديل المسودة" : "Edit Draft"}
                              >
                                <FileText className="size-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-7 text-emerald-600 hover:text-emerald-700"
                                onClick={() => postMutation.mutate(v.id)}
                                title={isRtl ? "اعتماد وترحيل" : "Post & Commit"}
                              >
                                <CheckCircle2 className="size-3.5" />
                              </Button>
                            </>
                          )}

                          {/* إجراء العكس للمرحل */}
                          {v.status === "POSTED" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-destructive hover:bg-destructive/10"
                              onClick={() => {
                                setReversingVoucher(v);
                                setReversalReason("");
                              }}
                              title={isRtl ? "إلغاء وعكس السند" : "Reverse Voucher"}
                            >
                              <RotateCcw className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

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
            <DialogDescription className="font-mono text-xs">
              {viewingVoucher?.voucher_number}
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
                    {formatSystemNumber(viewingVoucher.amount)} {currencyCode}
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
                  {formatSystemNumber(printingVoucher.amount)} {currencyCode}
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
