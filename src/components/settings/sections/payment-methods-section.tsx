/**
 * إعدادات وطرق الدفع والخزينة العامة (Comprehensive Payment Methods & Treasury Section)
 *
 * دراسة معمارية متكاملة لبيئة الأعمال والتجارة ونقاط البيع:
 * 1. كتالوج طرق الدفع المعتمدة (النظامية والمخصصة للمنشأة كالمحافظ والبنوك المحلية).
 * 2. مؤشرات حيوية فورية (KPI Vitals): الطرق المفعلة، جاهزية الربط بالدليل، الصناديق، والبنوك.
 * 3. تتبع دورة الترحيل المحاسبي التلقائي لكل طريقة (Accounting Route Preview).
 * 4. ربط الحسابات المالية الافتراضية (الصناديق 1101، البنوك 1111، المحافظ 1131، والذمم 1201).
 * 5. إدارة الصناديق والخزائن (Cashboxes & Tills)، الحسابات البنكية والمحافظ (Banks & Wallets)، وسجل أوراق القبض (Cheques).
 * 6. إضافة وتخصيص وحذف طرق الدفع الخاصة بالمنشأة بأمان تام.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { ActionButton } from "@/components/ui/action-button";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  Banknote,
  Check,
  CheckCircle2,
  CircleDollarSign,
  CreditCard,
  FileCheck2,
  FileText,
  Landmark,
  Layers,
  LoaderCircle,
  Plus,
  Receipt,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { CashboxesManagement } from "./cashboxes-management";
import { BankAccountsManagement } from "./bank-accounts-management";
import { ChequesManagement } from "./cheques-management";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  LEDGER_KIND_LABELS,
  PAYMENT_CONTEXTS,
  PAYMENT_CONTEXT_LABELS,
  type PaymentContext,
} from "@/lib/payments/payment-methods";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import {
  usePaymentAccountLinkage,
  usePaymentMethods,
  useRemoveTenantPaymentMethod,
  useSetPaymentMethodDefaultAccount,
  useUpdatePaymentMethodSettings,
  type ResolvedPaymentMethod,
} from "@/hooks/use-payment-methods";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCheques } from "@/hooks/use-cheques";
import { PaymentMethodIcon } from "@/components/ui/payment-method/payment-method-icon";
import { PaymentMethodIdentityEditor } from "@/components/ui/payment-method/payment-method-identity-editor";
import { AddPaymentMethodDialog } from "@/components/ui/payment-method/add-payment-method-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** The editable shape of one method. */
interface DraftRow {
  id: string;
  enabled: boolean;
  contexts: PaymentContext[];
}

interface DraftState {
  rows: Record<string, DraftRow>;
  order: string[];
}

function buildDraft(methods: ResolvedPaymentMethod[]): DraftState {
  const rows: Record<string, DraftRow> = {};
  const order: string[] = [];

  for (const method of methods) {
    if (!method.isActive) continue;
    rows[method.id] = {
      id: method.id,
      enabled: method.enabled,
      contexts: [...method.effectiveContexts],
    };
    order.push(method.id);
  }

  return { rows, order };
}

const CONTEXT_BADGE_INFO: Record<
  PaymentContext,
  { labelAr: string; labelEn: string; icon: typeof ShoppingCart }
> = {
  pos: { labelAr: "نقطة البيع (POS)", labelEn: "POS", icon: ShoppingCart },
  sales: { labelAr: "المبيعات", labelEn: "Sales", icon: FileText },
  purchases: { labelAr: "المشتريات", labelEn: "Purchases", icon: ShoppingBag },
  expenses: { labelAr: "المصروفات", labelEn: "Expenses", icon: Receipt },
  customer_collection: { labelAr: "التحصيل", labelEn: "Collections", icon: CircleDollarSign },
  sales_returns: { labelAr: "مردود مبيعات", labelEn: "Sales Ret.", icon: ArrowDownLeft },
  purchase_returns: { labelAr: "مردود مشتريات", labelEn: "Purch. Ret.", icon: ArrowUpRight },
};

export function PaymentMethodsSection() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { methods, isLoading, isFallback, refetch } = usePaymentMethods();
  const linkage = usePaymentAccountLinkage();
  const { save, isSaving } = useUpdatePaymentMethodSettings();
  const { setDefaultAccount } = useSetPaymentMethodDefaultAccount();
  const { remove: removeTenantMethod, isRemoving: isDeletingTenantMethod } =
    useRemoveTenantPaymentMethod();
  const { activeCashboxes, cashboxes, defaultCashbox } = useCashboxes();
  const { accounts: bankAccounts, banks, wallets } = useCompanyBankAccounts();
  const { cheques } = useCheques();

  // Navigation tab state
  const [mainTab, setMainTab] = useState<"catalog" | "cashboxes" | "banks" | "cheques">("catalog");
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [methodToDelete, setMethodToDelete] = useState<ResolvedPaymentMethod | null>(null);

  // Draft and table filters
  const [draft, setDraft] = useState<DraftState>({ rows: {}, order: [] });
  const [savedSnapshot, setSavedSnapshot] = useState<DraftState>({ rows: {}, order: [] });
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = usePersistedViewMode("payment-methods", "list");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState("");

  const accountChoices = useMemo(
    () => ({
      CASH: activeCashboxes.map((box) => ({
        id: box.account_id,
        label: box.name_ar,
        code: box.account?.code ?? "",
        sublabel: isAr ? "صندوق خزانة" : "Cashbox",
      })),
      BANK: banks
        .map((bank) => ({
          id: bank.account_id,
          label: bank.name_ar,
          code: bank.account?.code ?? "",
          sublabel: bank.bank_name || (isAr ? "حساب بنكي" : "Bank"),
        }))
        .filter((entry, index, list) => list.findIndex((e) => e.id === entry.id) === index),
      WALLET: wallets
        .map((wallet) => ({
          id: wallet.account_id,
          label: wallet.name_ar,
          code: wallet.account?.code ?? "",
          sublabel: LEDGER_KIND_LABELS.WALLET[isAr ? "ar" : "en"],
        }))
        .filter((entry, index, list) => list.findIndex((e) => e.id === entry.id) === index),
    }),
    [activeCashboxes, banks, wallets, isAr],
  );

  useEffect(() => {
    if (methods.length === 0) return;
    const next = buildDraft(methods);
    setDraft(next);
    setSavedSnapshot(next);
  }, [methods]);

  const ordered = useMemo(
    () =>
      draft.order
        .map((id) => methods.find((m) => m.id === id))
        .filter((m): m is ResolvedPaymentMethod => Boolean(m)),
    [draft.order, methods],
  );

  const businessMethods = useMemo(() => methods.filter((method) => method.isActive), [methods]);

  const activeEnabledCount = useMemo(
    () => ordered.filter((m) => draft.rows[m.id]?.enabled).length,
    [draft.rows, ordered],
  );

  const filterDefinitions = useMemo<FilterDefinition[]>(
    () => [
      {
        key: "enabled",
        label: isAr ? "الحالة" : "Status",
        type: "select",
        options: [
          { value: "enabled", label: isAr ? "مفعّلة" : "Enabled" },
          { value: "disabled", label: isAr ? "معطّلة" : "Disabled" },
        ],
      },
      {
        key: "provenance",
        label: isAr ? "الملكية" : "Ownership",
        type: "select",
        options: [
          { value: "system", label: isAr ? "نظامية معتمدة" : "System" },
          { value: "tenant", label: isAr ? "مخصصة للمنشأة" : "Business" },
        ],
      },
      {
        key: "ledgerKind",
        label: isAr ? "عائلة التسوية" : "Settlement family",
        type: "select",
        options: Array.from(new Set(businessMethods.map((method) => method.ledgerKind))).map(
          (kind) => ({
            value: kind,
            label: LEDGER_KIND_LABELS[kind]
              ? isAr
                ? LEDGER_KIND_LABELS[kind].ar
                : LEDGER_KIND_LABELS[kind].en
              : kind,
          }),
        ),
      },
      {
        key: "context",
        label: isAr ? "السياق" : "Context",
        type: "select",
        options: PAYMENT_CONTEXTS.map((context) => ({
          value: context,
          label: isAr ? PAYMENT_CONTEXT_LABELS[context].ar : PAYMENT_CONTEXT_LABELS[context].en,
        })),
      },
    ],
    [businessMethods, isAr],
  );

  const sortOptions = useMemo<SortOption[]>(
    () => [
      { value: "order", label: isAr ? "ترتيب العرض (نقطة البيع)" : "Display order (POS)" },
      { value: "name", label: isAr ? "الاسم" : "Name" },
      { value: "family", label: isAr ? "عائلة التسوية" : "Settlement family" },
      { value: "status", label: isAr ? "الحالة" : "Status" },
      { value: "provenance", label: isAr ? "الملكية" : "Ownership" },
    ],
    [isAr],
  );

  const visibleMethods = useMemo(() => {
    const searchTerm = query.trim().toLocaleLowerCase(isAr ? "ar" : "en");
    const selectedEnabled = filters.enabled;
    const selectedProvenance = filters.provenance;
    const selectedLedgerKind = filters.ledgerKind;
    const selectedContext = filters.context;

    const result = ordered.filter((method) => {
      if (selectedEnabled === "enabled" && !draft.rows[method.id]?.enabled) return false;
      if (selectedEnabled === "disabled" && draft.rows[method.id]?.enabled) return false;
      if (selectedProvenance === "system" && !method.isSystem) return false;
      if (selectedProvenance === "tenant" && method.isSystem) return false;
      if (selectedLedgerKind && method.ledgerKind !== selectedLedgerKind) return false;
      if (
        selectedContext &&
        !draft.rows[method.id]?.contexts.includes(selectedContext as PaymentContext)
      ) {
        return false;
      }
      if (!searchTerm) return true;

      const haystack = [
        method.nameAr,
        method.nameEn,
        method.id,
        method.ledgerKind,
        method.isSystem ? "system نظامية" : "tenant منشأة",
        ...method.allowedContexts,
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase(isAr ? "ar" : "en");
      return haystack.includes(searchTerm);
    });

    if (!sortKey || sortKey === "order") return result;
    return [...result].sort((a, b) => {
      switch (sortKey) {
        case "name":
          return (isAr ? a.nameAr : (a.nameEn ?? a.nameAr)).localeCompare(
            isAr ? b.nameAr : (b.nameEn ?? b.nameAr),
            isAr ? "ar" : "en",
          );
        case "family":
          return a.ledgerKind.localeCompare(b.ledgerKind);
        case "status":
          return Number(draft.rows[b.id]?.enabled) - Number(draft.rows[a.id]?.enabled);
        case "provenance":
          return Number(a.isSystem) - Number(b.isSystem);
        default:
          return a.effectiveSortOrder - b.effectiveSortOrder;
      }
    });
  }, [draft.rows, filters, isAr, ordered, query, sortKey]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedSnapshot),
    [draft, savedSnapshot],
  );

  const toggleEnabled = useCallback((id: string, enabled: boolean) => {
    setDraft((prev) =>
      prev.rows[id]
        ? { ...prev, rows: { ...prev.rows, [id]: { ...prev.rows[id], enabled } } }
        : prev,
    );
  }, []);

  const toggleContext = useCallback((id: string, context: PaymentContext, on: boolean) => {
    setDraft((prev) => {
      const row = prev.rows[id];
      if (!row) return prev;
      const contexts = on
        ? Array.from(new Set([...row.contexts, context]))
        : row.contexts.filter((c) => c !== context);
      return { ...prev, rows: { ...prev.rows, [id]: { ...row, contexts } } };
    });
  }, []);

  const move = useCallback((id: string, direction: -1 | 1) => {
    setDraft((prev) => {
      const index = prev.order.indexOf(id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= prev.order.length) return prev;

      const order = [...prev.order];
      [order[index], order[target]] = [order[target], order[index]];
      return { ...prev, order };
    });
  }, []);

  const reset = useCallback(() => setDraft(savedSnapshot), [savedSnapshot]);

  const handleSave = useCallback(async () => {
    const payload = draft.order.map((id, index) => ({
      payment_method_id: id,
      enabled: draft.rows[id].enabled,
      sort_order: index * 10,
      enabled_contexts: draft.rows[id].contexts,
    }));

    if (payload.length === 0) {
      toast.info(isAr ? "لا توجد تغييرات لحفظها" : "Nothing to save");
      return;
    }

    try {
      await save(payload);
      setSavedSnapshot(draft);
      toast.success(isAr ? "تم حفظ إعدادات طرق الدفع بنجاح" : "Payment methods saved successfully");
    } catch (error) {
      console.error("Failed to save payment method settings", error);
      toast.error(
        isAr
          ? "تعذّر حفظ إعدادات طرق الدفع. تحقق من صلاحياتك."
          : "Could not save payment methods. Check your permissions.",
      );
    }
  }, [draft, save, isAr]);

  const confirmDeleteTenantMethod = async () => {
    if (!methodToDelete) return;
    try {
      await removeTenantMethod(methodToDelete.id);
      toast.success(
        isAr ? "تم حذف طريقة الدفع المخصصة بنجاح" : "Payment method deleted successfully",
      );
      setMethodToDelete(null);
      void refetch();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر حذف طريقة الدفع. قد تكون مرتبطة بفواتير سابقة؛ يمكنك تعطيلها بدلاً من حذفها."
            : "Could not delete payment method. It may have prior records; disable it instead.",
      );
    }
  };

  if (isLoading) {
    return (
      <Card className="rounded-3xl border-border/80">
        <CardContent className="py-12">
          <div role="status" aria-live="polite" className="space-y-4">
            <div className="flex items-center justify-center gap-3">
              <LoaderCircle className="h-6 w-6 animate-spin text-primary" />
              <span className="text-xs font-semibold text-muted-foreground">
                {isAr
                  ? "جارٍ تحميل منظومة طرق الدفع والخزينة..."
                  : "Loading payment methods & treasury..."}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-24 rounded-2xl bg-muted/40 animate-pulse" />
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* ── Executive KPI Vitals Bar ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Metric 1: Active Methods */}
        <div className="rounded-2xl border border-border/70 bg-card/75 p-3.5 shadow-2xs backdrop-blur-xs flex items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-muted-foreground">
              {isAr ? "طرق الدفع المفعلة" : "Active Methods"}
            </p>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-bold font-mono text-foreground">
                {activeEnabledCount}
              </span>
              <span className="text-xs text-muted-foreground font-mono">/ {ordered.length}</span>
            </div>
            <p className="text-[10px] text-muted-foreground">
              {isAr ? "جاهزة للاستخدام في الشاشات" : "Available in pickers"}
            </p>
          </div>
          <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
            <CreditCard className="h-5 w-5" />
          </div>
        </div>

        {/* Metric 2: Accounting Linkage */}
        <div
          className={cn(
            "rounded-2xl border p-3.5 shadow-2xs backdrop-blur-xs flex items-center justify-between gap-3",
            linkage.hasIssues
              ? "border-rose-500/40 bg-rose-500/10 text-rose-950 dark:text-rose-200"
              : "border-emerald-500/30 bg-emerald-500/5 text-emerald-950 dark:text-emerald-200",
          )}
        >
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-muted-foreground">
              {isAr ? "صحة الربط المحاسبي" : "Chart Linkage"}
            </p>
            <div className="flex items-center gap-1.5">
              {linkage.hasIssues ? (
                <>
                  <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                  <span className="text-xs font-bold text-rose-700 dark:text-rose-300">
                    {isAr
                      ? `${linkage.broken.length} بحاجة لربط`
                      : `${linkage.broken.length} unlinked`}
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    {isAr ? "سليم 100%" : "100% Healthy"}
                  </span>
                </>
              )}
            </div>
            <p className="text-[10px] text-muted-foreground">
              {linkage.hasIssues
                ? isAr
                  ? "توجد طرق بلا حساب في الدليل"
                  : "Active methods without account"
                : isAr
                  ? "كافة الطرق مسوّاة في الدليل"
                  : "All methods mapped to ledger"}
            </p>
          </div>
          <div
            className={cn(
              "rounded-xl p-2.5",
              linkage.hasIssues
                ? "bg-rose-500/20 text-rose-600"
                : "bg-emerald-500/15 text-emerald-600",
            )}
          >
            <Layers className="h-5 w-5" />
          </div>
        </div>

        {/* Metric 3: Cashboxes */}
        <div className="rounded-2xl border border-border/70 bg-card/75 p-3.5 shadow-2xs backdrop-blur-xs flex items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-muted-foreground">
              {isAr ? "الصناديق والخزائن" : "Cashboxes & Tills"}
            </p>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-bold font-mono text-foreground">
                {activeCashboxes.length}
              </span>
              <span className="text-xs text-muted-foreground">{isAr ? "صندوق نشط" : "active"}</span>
            </div>
            <p className="text-[10px] text-muted-foreground truncate max-w-[130px]">
              {defaultCashbox
                ? `${isAr ? "الرئيسي:" : "Default:"} ${defaultCashbox.name_ar}`
                : isAr
                  ? "لم يُعيّن افتراضي"
                  : "No default set"}
            </p>
          </div>
          <div className="rounded-xl bg-amber-500/10 p-2.5 text-amber-600 dark:text-amber-400">
            <Banknote className="h-5 w-5" />
          </div>
        </div>

        {/* Metric 4: Banks & Wallets */}
        <div className="rounded-2xl border border-border/70 bg-card/75 p-3.5 shadow-2xs backdrop-blur-xs flex items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-muted-foreground">
              {isAr ? "البنوك والمحافظ" : "Banks & Wallets"}
            </p>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-bold font-mono text-foreground">
                {bankAccounts.length}
              </span>
              <span className="text-xs text-muted-foreground">
                {isAr ? "حساب ومحفظة" : "accounts"}
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground">
              {isAr
                ? `${banks.length} بنك • ${wallets.length} محفظة`
                : `${banks.length} banks • ${wallets.length} wallets`}
            </p>
          </div>
          <div className="rounded-xl bg-indigo-500/10 p-2.5 text-indigo-600 dark:text-indigo-400">
            <Landmark className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* ── Accounting Warning Banner (When linkage broken) ── */}
      {linkage.hasIssues && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/[0.08] p-4 text-xs">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="font-bold text-rose-800 dark:text-rose-200">
              {isAr
                ? `تنبيه محاسبي عاجل: ${linkage.broken.length} طريقة دفع مفعّلة بلا حساب في دليل الحسابات`
                : `Accounting Alert: ${linkage.broken.length} active method(s) lack a chart account`}
            </p>
            <p className="text-[11px] leading-relaxed text-rose-700/90 dark:text-rose-300/90">
              {isAr
                ? "التحصيل بهذه الطرق سيتعثر أو يرحل على حساب غير مخصص. يرجى اختيار الحساب الافتراضي لكل طريقة في البطاقات أدناه أو تفعيل حسابها في دليل الحسابات."
                : "Collecting with these methods will fail or land on an unintended account. Please select the default settlement account for each."}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {linkage.broken.map((row) => (
                <span
                  key={row.method_id}
                  className="rounded-lg border border-rose-500/30 bg-background/80 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-700 dark:text-rose-300"
                >
                  {row.method_name} {row.account_code ? `(كود ${row.account_code})` : "(بلا كود)"}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── Treasury & Payment Navigation Tabs ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-border/80 bg-muted/40 p-1.5 shadow-2xs">
          <button
            type="button"
            onClick={() => setMainTab("catalog")}
            className={cn(
              "flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition",
              mainTab === "catalog"
                ? "bg-background text-foreground shadow-xs font-bold"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <CreditCard className="h-4 w-4" />
            <span>{isAr ? "طرق الدفع والكتالوج" : "Payment Methods"}</span>
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-mono">
              {ordered.length}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => setMainTab("cashboxes")}
            className={cn(
              "flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition",
              mainTab === "cashboxes"
                ? "bg-background text-foreground shadow-xs font-bold"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <Banknote className="h-4 w-4" />
            <span>{isAr ? "الصناديق والخزائن" : "Cashboxes & Tills"}</span>
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-mono">
              {activeCashboxes.length}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => setMainTab("banks")}
            className={cn(
              "flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition",
              mainTab === "banks"
                ? "bg-background text-foreground shadow-xs font-bold"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <Landmark className="h-4 w-4" />
            <span>{isAr ? "الحسابات البنكية والمحافظ" : "Bank Accounts & Wallets"}</span>
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-mono">
              {bankAccounts.length}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => setMainTab("cheques")}
            className={cn(
              "flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition",
              mainTab === "cheques"
                ? "bg-background text-foreground shadow-xs font-bold"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <FileCheck2 className="h-4 w-4" />
            <span>{isAr ? "سجل أوراق القبض والشيكات" : "Cheques Register"}</span>
            {cheques.length > 0 && (
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-mono">
                {cheques.length}
              </Badge>
            )}
          </button>
        </div>

        {mainTab === "catalog" && (
          <Button
            type="button"
            onClick={() => setIsAddDialogOpen(true)}
            className="gap-1.5 rounded-xl h-9 px-4 text-xs font-bold shadow-xs"
          >
            <Plus className="h-4 w-4" />
            <span>{isAr ? "إضافة طريقة دفع مخصصة" : "Add Payment Method"}</span>
          </Button>
        )}
      </div>

      {mainTab === "cashboxes" && <CashboxesManagement />}
      {mainTab === "banks" && <BankAccountsManagement />}
      {mainTab === "cheques" && <ChequesManagement />}

      {mainTab === "catalog" && (
        <>
          {/* Informational Guidelines Card */}
          <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 text-xs leading-relaxed text-muted-foreground flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <span className="font-bold text-foreground block">
                {isAr
                  ? "الكتالوج الموحد وتخصيص التسوية المالية"
                  : "Unified Catalog & Settlement Scoping"}
              </span>
              <span>
                {isAr
                  ? "رتّب طرق الدفع بالأولية التي تناسب كاشير نقطة البيع والفواتير. لكل طريقة حساب تسوية في الدليل، وأقسام ظهور مخصصة تضمن الدقة وسرعة العمل."
                  : "Order payment methods to match your cashier workflow. Map default settlement accounts and customize appearances per module."}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge variant="outline" className="text-[11px] font-medium bg-background/80">
                {isAr ? "الترتيب يحدد أولوية الكاشير" : "Order defines POS priority"}
              </Badge>
            </div>
          </div>

          {/* Fallback Warning */}
          {isFallback && (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-[11px] text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="flex-1">
                {isAr
                  ? "تعذّر قراءة إعداداتك من الخادم، والمعروض هو الكتالوج الافتراضي. الحفظ قد لا يعمل قبل استعادة الاتصال."
                  : "Your configuration could not be read; this is the default catalogue. Saving may fail until the connection is restored."}
              </span>
              <button
                type="button"
                onClick={() => refetch()}
                className="shrink-0 underline decoration-dotted font-bold"
              >
                {isAr ? "إعادة المحاولة" : "Retry"}
              </button>
            </div>
          )}

          {/* Main Payment Methods Directory Card */}
          <Card className="rounded-3xl border-border/80 shadow-xs">
            <CardHeader className="border-b border-border/50 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base font-bold">
                    <span className="rounded-xl bg-primary/10 p-2 text-primary">
                      <CreditCard className="h-5 w-5" />
                    </span>
                    {isAr ? "دليل طرق الدفع والتسوية" : "Payment Methods & Settlement Directory"}
                  </CardTitle>
                  <CardDescription className="mt-1 text-xs">
                    {isAr
                      ? "تفعيل/تعطيل، إعادة الترتيب، ضبط الحسابات الافتراضية، وتحديد أقسام الظهور لكل طريقة."
                      : "Enable/disable, reorder, link default accounts, and configure presentation contexts."}
                  </CardDescription>
                </div>

                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-xs font-mono">
                    {isAr
                      ? `${visibleMethods.length} طريقة ظاهرة`
                      : `${visibleMethods.length} visible`}
                  </Badge>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 pt-5">
              <TableToolbar
                sticky
                lang={lang}
                search={{
                  value: query,
                  onValueChange: setQuery,
                  placeholder: isAr
                    ? "ابحث بالاسم أو المعرّف أو عائلة التسوية أو القسم..."
                    : "Search name, ID, family or context...",
                  resultCount: visibleMethods.length,
                }}
                filters={{
                  definitions: filterDefinitions,
                  values: filters,
                  onValueChange: setFilters,
                }}
                sort={{ options: sortOptions, value: sortKey, onValueChange: setSortKey }}
                viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
              >
                <p className="px-1 text-[11px] text-muted-foreground" aria-live="polite">
                  {isAr
                    ? `عرض ${visibleMethods.length} من أصل ${ordered.length} طريقة`
                    : `Showing ${visibleMethods.length} of ${ordered.length} methods`}
                </p>
              </TableToolbar>

              {visibleMethods.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-border/80 p-12 text-center space-y-3 bg-muted/10">
                  <CreditCard className="h-10 w-10 text-muted-foreground mx-auto" />
                  <p className="text-sm font-bold text-foreground">
                    {isAr ? "لا توجد طرق دفع مطابقة لبحثك" : "No matching payment methods"}
                  </p>
                  <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                    {isAr
                      ? "جرّب تغيير كلمات البحث أو إعادة تعيين عوامل التصفية، أو أنشئ طريقة دفع مخصصة جديدة."
                      : "Try changing your search term, resetting filters, or add a new custom payment method."}
                  </p>
                  <Button
                    type="button"
                    onClick={() => setIsAddDialogOpen(true)}
                    className="gap-1.5 rounded-xl h-9 px-4 text-xs font-bold"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{isAr ? "إضافة طريقة دفع مخصصة" : "Add Custom Method"}</span>
                  </Button>
                </div>
              ) : (
                <div
                  className={cn(
                    viewMode === "cards"
                      ? "grid max-h-[70vh] grid-cols-1 gap-3.5 overflow-y-auto overscroll-y-contain pr-1 md:grid-cols-2 xl:grid-cols-3"
                      : viewMode === "list"
                        ? "grid max-h-[70vh] grid-cols-1 gap-2.5 overflow-y-auto overscroll-y-contain pr-1"
                        : "overflow-x-auto rounded-2xl border border-border/70",
                  )}
                  role="list"
                  aria-label={isAr ? "دليل طرق الدفع" : "Payment methods directory"}
                >
                  {visibleMethods.map((method) => {
                    const index = ordered.findIndex((item) => item.id === method.id);
                    const row = draft.rows[method.id];
                    if (!row) return null;
                    const isCredit = Boolean(method.isCreditTerm);

                    return (
                      <div
                        key={method.id}
                        role="listitem"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.altKey && event.key === "ArrowUp") {
                            event.preventDefault();
                            if (index > 0) move(method.id, -1);
                          }
                          if (event.altKey && event.key === "ArrowDown") {
                            event.preventDefault();
                            if (index < ordered.length - 1) move(method.id, 1);
                          }
                        }}
                        className={cn(
                          "rounded-2xl border p-4 transition-all space-y-3 bg-card/85",
                          row.enabled
                            ? "border-border/80 shadow-2xs hover:border-primary/50"
                            : "border-border/40 bg-muted/20 opacity-65",
                          viewMode === "table" &&
                            "min-w-[48rem] rounded-none border-x-0 border-t-0 shadow-none",
                        )}
                      >
                        {/* ── Card Header: Icon, Identity, Badges, Order, Master Switch ── */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <div
                              className={cn(
                                "grid h-10 w-10 shrink-0 place-items-center rounded-xl border transition",
                                method.ledgerKind === "CASH" &&
                                  "border-emerald-500/30 bg-emerald-500/10 text-emerald-600",
                                method.ledgerKind === "BANK" &&
                                  "border-indigo-500/30 bg-indigo-500/10 text-indigo-600",
                                method.ledgerKind === "WALLET" &&
                                  "border-sky-500/30 bg-sky-500/10 text-sky-600",
                                method.ledgerKind === "CARD" &&
                                  "border-purple-500/30 bg-purple-500/10 text-purple-600",
                                method.ledgerKind === "CREDIT" &&
                                  "border-amber-500/30 bg-amber-500/10 text-amber-600",
                                !["CASH", "BANK", "WALLET", "CARD", "CREDIT"].includes(
                                  method.ledgerKind,
                                ) && "border-border/80 bg-muted/40 text-muted-foreground",
                              )}
                            >
                              <PaymentMethodIcon
                                iconKey={method.iconKey}
                                methodId={method.id}
                                ledgerKind={method.ledgerKind}
                                className="h-5 w-5"
                              />
                            </div>

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-sm text-foreground truncate">
                                  {isAr ? method.nameAr : (method.nameEn ?? method.nameAr)}
                                </span>
                                {isCredit && (
                                  <Badge
                                    variant="outline"
                                    className="h-5 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300 font-medium"
                                  >
                                    {isAr ? "ذمم عملاء (آجل)" : "Receivables (Credit)"}
                                  </Badge>
                                )}
                                {method.requiresReference && (
                                  <Badge
                                    variant="outline"
                                    className="h-5 border-border/80 px-1.5 text-[10px] text-muted-foreground"
                                  >
                                    {isAr ? "رقم حوالة/مرجع" : "Ref required"}
                                  </Badge>
                                )}
                                <Badge
                                  variant="outline"
                                  className="h-5 border-border/80 px-1.5 text-[10px] font-medium"
                                >
                                  {LEDGER_KIND_LABELS[method.ledgerKind]?.[isAr ? "ar" : "en"] ??
                                    method.ledgerKind}
                                </Badge>
                                {!method.isSystem ? (
                                  <Badge
                                    variant="outline"
                                    className="h-5 border-primary/50 bg-primary/10 px-1.5 text-[10px] text-primary font-bold"
                                  >
                                    {isAr ? "مخصصة للمنشأة" : "Tenant Custom"}
                                  </Badge>
                                ) : method.isAuthored ? (
                                  <Badge
                                    variant="outline"
                                    className="h-5 border-border/80 px-1.5 text-[10px] text-muted-foreground"
                                  >
                                    {isAr ? "اسم/أيقونة مخصصة" : "Renamed"}
                                  </Badge>
                                ) : null}
                              </div>

                              <p className="text-[11px] text-muted-foreground flex items-center gap-2 font-mono">
                                <span className="text-[10px] uppercase">{method.id}</span>
                                {method.defaultAccountCode && (
                                  <span className="text-primary font-bold">
                                    {isAr
                                      ? `دليل: ${method.defaultAccountCode}`
                                      : `Acc: ${method.defaultAccountCode}`}
                                  </span>
                                )}
                              </p>
                            </div>
                          </div>

                          {/* Order Priority Controls & Master Switch */}
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="flex items-center gap-0.5 rounded-lg border border-border/70 bg-muted/30 p-0.5">
                              <button
                                type="button"
                                onClick={() => move(method.id, -1)}
                                disabled={index === 0 || sortKey !== ""}
                                aria-label={isAr ? "تحريك لأعلى" : "Move up"}
                                className="rounded p-1 text-muted-foreground transition hover:bg-background hover:text-foreground disabled:opacity-25"
                                title={isAr ? "رفع الأولوية" : "Move up"}
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <span className="w-5 text-center font-mono text-[11px] font-bold text-foreground">
                                {index + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => move(method.id, 1)}
                                disabled={index === ordered.length - 1 || sortKey !== ""}
                                aria-label={isAr ? "تحريك لأسفل" : "Move down"}
                                className="rounded p-1 text-muted-foreground transition hover:bg-background hover:text-foreground disabled:opacity-25"
                                title={isAr ? "خفض الأولوية" : "Move down"}
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <Switch
                              checked={row.enabled}
                              onCheckedChange={(checked) => toggleEnabled(method.id, checked)}
                              aria-label={
                                isAr
                                  ? `تفعيل ${method.nameAr}`
                                  : `Enable ${method.nameEn ?? method.nameAr}`
                              }
                            />
                          </div>
                        </div>

                        {/* ── Accounting Route Preview (أين تذهب الأموال؟) ── */}
                        <div className="rounded-xl border border-border/60 bg-muted/25 px-3 py-2 text-[11px] flex items-center justify-between gap-2">
                          <span className="text-muted-foreground font-medium flex items-center gap-1.5">
                            <Layers className="h-3.5 w-3.5 text-primary" />
                            {isAr ? "مسار القيد المالي:" : "Ledger Route:"}
                          </span>
                          <span className="font-semibold text-foreground font-mono">
                            {isCredit
                              ? isAr
                                ? "مدين: ذمم العملاء (1201) — آجل"
                                : "Dr: Receivables (1201) — Credit"
                              : method.defaultAccount
                                ? `${method.defaultAccount.nameAr} (${method.defaultAccount.code})`
                                : method.defaultAccountCode
                                  ? `${isAr ? "حساب افتراضي" : "Default Acc"} (${method.defaultAccountCode})`
                                  : isAr
                                    ? "غير مربوط بحساب"
                                    : "Unlinked"}
                          </span>
                        </div>

                        {/* ── Settlement Default Account Selector ── */}
                        {!isCredit &&
                          row.enabled &&
                          (method.ledgerKind === "CASH" ||
                            method.ledgerKind === "BANK" ||
                            method.ledgerKind === "WALLET") &&
                          (() => {
                            const choices =
                              accountChoices[method.ledgerKind as "CASH" | "BANK" | "WALLET"] ?? [];
                            const current = method.defaultAccount?.id ?? "";
                            return (
                              <div className="space-y-1.5 border-t border-border/40 pt-2.5">
                                <label
                                  className="text-[11px] font-semibold text-muted-foreground flex items-center justify-between"
                                  htmlFor={`pm-account-${method.id}`}
                                >
                                  <span>
                                    {isAr
                                      ? "الحساب المالي الافتراضي للتسوية"
                                      : "Default Settlement Account"}
                                  </span>
                                  {method.defaultAccount && (
                                    <span className="text-[10px] text-emerald-600 font-mono">
                                      {isAr ? "✓ مربوط بنجاح" : "✓ Linked"}
                                    </span>
                                  )}
                                </label>
                                <select
                                  id={`pm-account-${method.id}`}
                                  value={current}
                                  disabled={choices.length === 0}
                                  onChange={(event) => {
                                    const accountId = event.target.value || null;
                                    void setDefaultAccount(method.id, accountId)
                                      .then(() => {
                                        void refetch();
                                        toast.success(
                                          isAr
                                            ? "تم ربط وتحديث الحساب المالي بنجاح"
                                            : "Settlement account linked successfully",
                                        );
                                      })
                                      .catch((error: unknown) => {
                                        toast.error(
                                          error instanceof Error
                                            ? error.message
                                            : isAr
                                              ? "تعذّر ربط الحساب"
                                              : "Could not link the account",
                                        );
                                      });
                                  }}
                                  className="h-8 w-full rounded-xl border border-input/80 bg-background px-2.5 text-xs font-semibold text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/25 disabled:opacity-50"
                                >
                                  <option value="">
                                    {isAr
                                      ? `افتراضي النظام (${method.defaultAccountCode ?? "—"})`
                                      : `System default (${method.defaultAccountCode ?? "—"})`}
                                  </option>
                                  {choices.map((choice) => (
                                    <option key={choice.id} value={choice.id}>
                                      {choice.code ? `${choice.code} — ` : ""}
                                      {choice.label} ({choice.sublabel})
                                    </option>
                                  ))}
                                </select>
                                {choices.length === 0 && (
                                  <p className="text-[10px] text-amber-600 dark:text-amber-400">
                                    {isAr
                                      ? "لا توجد صناديق أو بنوك معرفة في هذا القسم. أضفها من التبويبات بالأعلى."
                                      : "No accounts defined for this family. Add one from tabs above."}
                                  </p>
                                )}
                              </div>
                            );
                          })()}

                        {/* ── Contexts Scoping Chips ── */}
                        {row.enabled && (
                          <div className="space-y-1.5 border-t border-border/40 pt-2.5">
                            <span className="text-[11px] font-semibold text-muted-foreground block">
                              {isAr ? "أماكن الظهور والاستخدام:" : "Appearances in Modules:"}
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {PAYMENT_CONTEXTS.filter((c) =>
                                method.allowedContexts.includes(c),
                              ).map((context) => {
                                const on = row.contexts.includes(context);
                                const meta = CONTEXT_BADGE_INFO[context];
                                const IconComponent = meta.icon;
                                return (
                                  <button
                                    key={context}
                                    type="button"
                                    aria-pressed={on}
                                    onClick={() => toggleContext(method.id, context, !on)}
                                    className={cn(
                                      "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[10px] font-semibold transition-all",
                                      on
                                        ? "border-primary/50 bg-primary/10 text-foreground font-bold shadow-2xs"
                                        : "border-border/60 bg-muted/20 text-muted-foreground hover:border-primary/40 hover:text-foreground",
                                    )}
                                  >
                                    <IconComponent className="h-3 w-3" />
                                    <span>{isAr ? meta.labelAr : meta.labelEn}</span>
                                    {on && <Check className="h-2.5 w-2.5 text-primary ms-0.5" />}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-2.5">
                          <PaymentMethodIdentityEditor
                            method={method}
                            onSaved={() => void refetch()}
                          />
                          {!method.isSystem && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setMethodToDelete(method)}
                              className="h-7 gap-1 px-2 text-[11px] text-rose-600 hover:bg-rose-500/10 hover:text-rose-700"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>{isAr ? "حذف" : "Delete"}</span>
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* Sticky action bar when dirty */}
      {isDirty || isSaving ? (
        <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 flex max-w-[calc(100vw-2rem)] flex-wrap items-center justify-end gap-2 rounded-2xl border border-border/80 bg-card/95 p-2.5 shadow-xl backdrop-blur-md">
          <span className="px-2 text-xs font-semibold text-foreground">
            {isAr ? "لديك تعديلات غير محفوظة على طرق الدفع" : "You have unsaved changes"}
          </span>
          <ActionButton
            tone="ghost"
            size="sm"
            icon={<RotateCcw />}
            onClick={reset}
            disabled={isSaving}
          >
            {isAr ? "تراجع" : "Revert"}
          </ActionButton>
          <ActionButton size="sm" icon={<Save />} onClick={handleSave} loading={isSaving}>
            {isAr ? "حفظ التغييرات" : "Save changes"}
          </ActionButton>
        </div>
      ) : null}

      <AddPaymentMethodDialog
        open={isAddDialogOpen}
        onOpenChange={setIsAddDialogOpen}
        onCreated={() => {
          void refetch();
          toast.success(
            isAr ? "تم إنشاء طريقة الدفع الجديدة بنجاح" : "Custom payment method created",
          );
        }}
      />

      <AlertDialog
        open={Boolean(methodToDelete)}
        onOpenChange={(open) => !open && setMethodToDelete(null)}
      >
        <AlertDialogContent className="rounded-3xl border-border/80">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-base font-bold text-rose-600">
              <Trash2 className="h-5 w-5" />
              <span>{isAr ? "تأكيد حذف طريقة الدفع" : "Confirm Method Deletion"}</span>
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              {isAr
                ? `هل أنت متأكد من رغبتك في حذف طريقة الدفع «${methodToDelete?.nameAr}»؟ في حال وُجدت فواتير سابقة تعتمد عليها، سيمنع النظام الحذف لحماية القيود المحاسبية، وسيمكنك تعطيلها بدلاً من ذلك.`
                : `Are you sure you want to delete "${methodToDelete?.nameEn ?? methodToDelete?.nameAr}"? If prior records exist, deletion will be blocked to protect ledger integrity.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="rounded-xl text-xs">
              {isAr ? "إلغاء" : "Cancel"}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteTenantMethod}
              disabled={isDeletingTenantMethod}
              className="rounded-xl bg-rose-600 text-white hover:bg-rose-700 text-xs font-bold"
            >
              {isDeletingTenantMethod ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              {isAr ? "تأكيد الحذف" : "Confirm Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
