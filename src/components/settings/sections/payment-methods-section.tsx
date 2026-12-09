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
import { Switch } from "@/components/ui/switch";
import {
  SettingsPanel,
  SettingsSaveBar,
  SettingsStat,
} from "@/components/settings/settings-blocks";
import { toast } from "@/components/ui/sonner";
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  Banknote,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  CreditCard,
  FileCheck2,
  FileText,
  Landmark,
  LoaderCircle,
  Plus,
  Receipt,
  ShoppingBag,
  ShoppingCart,
  Trash2,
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
import { ActionButton } from "@/components/ui/action-button";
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

/** One colour per settlement family, used for the round avatar in each row. */
const FAMILY_TONE: Record<string, string> = {
  CASH: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  BANK: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
  WALLET: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  CARD: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  CREDIT: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  OTHER: "bg-muted text-muted-foreground",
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
  const [expandedId, setExpandedId] = useState<string | null>(null);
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

  const brokenIds = new Set(linkage.broken.map((row) => row.method_id));
  const familyTone = (kind: string) => FAMILY_TONE[kind] ?? FAMILY_TONE.OTHER;

  if (isLoading) {
    return (
      <div role="status" aria-live="polite" className="space-y-2">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded-xl bg-muted/50" />
          ))}
        </div>
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-14 animate-pulse rounded-xl bg-muted/40" />
        ))}
        <span className="sr-only">{isAr ? "جارٍ التحميل…" : "Loading…"}</span>
      </div>
    );
  }

  const tabs = [
    {
      id: "catalog" as const,
      icon: <CreditCard />,
      label: isAr ? "طرق الدفع" : "Methods",
      count: ordered.length,
    },
    {
      id: "cashboxes" as const,
      icon: <Banknote />,
      label: isAr ? "الصناديق" : "Cashboxes",
      count: activeCashboxes.length,
    },
    {
      id: "banks" as const,
      icon: <Landmark />,
      label: isAr ? "البنوك والمحافظ" : "Banks & wallets",
      count: bankAccounts.length,
    },
    {
      id: "cheques" as const,
      icon: <FileCheck2 />,
      label: isAr ? "الشيكات" : "Cheques",
      count: cheques.length,
    },
  ];

  return (
    <div className="flex flex-col gap-3" dir={isAr ? "rtl" : "ltr"}>
      {/* ── Compact status strip ── */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <SettingsStat
          tone="primary"
          icon={<CreditCard />}
          label={isAr ? "طرق مفعّلة" : "Enabled methods"}
          value={`${activeEnabledCount} / ${ordered.length}`}
        />
        <SettingsStat
          tone={linkage.hasIssues ? "danger" : "success"}
          icon={linkage.hasIssues ? <AlertTriangle /> : <CheckCircle2 />}
          label={isAr ? "الربط المحاسبي" : "Ledger linkage"}
          value={
            linkage.hasIssues
              ? isAr
                ? `${linkage.broken.length} بلا حساب`
                : `${linkage.broken.length} unlinked`
              : isAr
                ? "سليم"
                : "Healthy"
          }
        />
        <SettingsStat
          tone="warning"
          icon={<Banknote />}
          label={
            defaultCashbox
              ? `${isAr ? "الرئيسي:" : "Default:"} ${defaultCashbox.name_ar}`
              : isAr
                ? "الصناديق النشطة"
                : "Active cashboxes"
          }
          value={activeCashboxes.length}
        />
        <SettingsStat
          tone="info"
          icon={<Landmark />}
          label={
            isAr
              ? `${banks.length} بنك · ${wallets.length} محفظة`
              : `${banks.length} banks · ${wallets.length} wallets`
          }
          value={bankAccounts.length}
        />
      </div>

      {/* ── Linkage alert (only when needed) ── */}
      {linkage.hasIssues && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/[0.06] px-3 py-2 text-xs"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-destructive">
              {isAr
                ? "طرق مفعّلة بلا حساب تسوية — اختر لها حسابًا حتى لا يتعثر التحصيل:"
                : "Enabled methods without a settlement account — link one so collections post correctly:"}
            </p>
            <div className="mt-1 flex flex-wrap gap-1">
              {linkage.broken.map((row) => (
                <span
                  key={row.method_id}
                  className="rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] font-semibold text-destructive"
                >
                  {row.method_name}
                  {row.account_code ? ` · ${row.account_code}` : ""}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── Segmented tabs (scroll horizontally on phones) ── */}
      <div className="flex items-center gap-2">
        <div
          role="tablist"
          aria-label={isAr ? "أقسام الخزينة" : "Treasury sections"}
          className="flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-xl border border-border/60 bg-muted/40 p-1 [scrollbar-width:none]"
        >
          {tabs.map((tab) => {
            const active = mainTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMainTab(tab.id)}
                className={cn(
                  "flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition [&_svg]:size-3.5",
                  active
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
                )}
              >
                {tab.icon}
                <span className="whitespace-nowrap">{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[10.5px] tabular-nums",
                      active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {mainTab === "catalog" && (
          <ActionButton
            type="button"
            size="sm"
            icon={<Plus />}
            onClick={() => setIsAddDialogOpen(true)}
            className="shrink-0"
          >
            <span className="hidden sm:inline">{isAr ? "طريقة جديدة" : "New method"}</span>
            <span className="sm:hidden">{isAr ? "جديد" : "New"}</span>
          </ActionButton>
        )}
      </div>

      {mainTab === "cashboxes" && <CashboxesManagement />}
      {mainTab === "banks" && <BankAccountsManagement />}
      {mainTab === "cheques" && <ChequesManagement />}

      {mainTab === "catalog" && (
        <>
          {isFallback && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span className="flex-1">
                {isAr
                  ? "تعذّرت قراءة إعداداتك من الخادم؛ المعروض هو الكتالوج الافتراضي."
                  : "Could not read your configuration; showing the default catalogue."}
              </span>
              <button type="button" onClick={() => refetch()} className="font-bold underline">
                {isAr ? "إعادة المحاولة" : "Retry"}
              </button>
            </div>
          )}

          <SettingsPanel
            icon={<CreditCard />}
            title={isAr ? "طرق الدفع" : "Payment methods"}
            meta={
              <span className="hidden text-[11px] text-muted-foreground sm:inline">
                {isAr ? "الترتيب = أولوية الظهور في نقطة البيع" : "Order = POS priority"}
              </span>
            }
            bodyClassName="p-0"
          >
            <div className="border-b border-border/50 p-2">
              <TableToolbar
                lang={lang}
                search={{
                  value: query,
                  onValueChange: setQuery,
                  placeholder: isAr ? "ابحث: نقدي، بنك، محفظة…" : "Search: cash, bank, wallet…",
                  resultCount: visibleMethods.length,
                }}
                filters={{
                  definitions: filterDefinitions,
                  values: filters,
                  onValueChange: setFilters,
                }}
                sort={{ options: sortOptions, value: sortKey, onValueChange: setSortKey }}
              />
            </div>

            {visibleMethods.length === 0 ? (
              <div className="space-y-2 px-4 py-10 text-center">
                <CreditCard className="mx-auto size-8 text-muted-foreground" />
                <p className="text-[13px] font-semibold text-foreground">
                  {isAr ? "لا توجد طرق مطابقة" : "No matching methods"}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {isAr
                    ? "غيّر البحث أو التصفية، أو أضف طريقة جديدة."
                    : "Change the search or filters, or add a method."}
                </p>
              </div>
            ) : (
              <ul
                className="max-h-[68vh] divide-y divide-border/40 overflow-y-auto overscroll-contain"
                aria-label={isAr ? "قائمة طرق الدفع" : "Payment methods list"}
              >
                {visibleMethods.map((method) => {
                  const index = ordered.findIndex((item) => item.id === method.id);
                  const row = draft.rows[method.id];
                  if (!row) return null;
                  const isCredit = Boolean(method.isCreditTerm);
                  const expanded = expandedId === method.id;
                  const tone = familyTone(method.ledgerKind);
                  const name = isAr ? method.nameAr : (method.nameEn ?? method.nameAr);
                  const familyLabel =
                    LEDGER_KIND_LABELS[method.ledgerKind]?.[isAr ? "ar" : "en"] ??
                    method.ledgerKind;
                  const accountLabel = isCredit
                    ? isAr
                      ? "ذمم العملاء 1201"
                      : "Receivables 1201"
                    : method.defaultAccount
                      ? `${method.defaultAccount.code} ${method.defaultAccount.nameAr}`.trim()
                      : method.defaultAccountCode
                        ? `${isAr ? "افتراضي" : "Default"} ${method.defaultAccountCode}`
                        : isAr
                          ? "غير مربوط"
                          : "Unlinked";
                  const unlinked = brokenIds.has(method.id);
                  const canPickAccount =
                    !isCredit &&
                    (method.ledgerKind === "CASH" ||
                      method.ledgerKind === "BANK" ||
                      method.ledgerKind === "WALLET");
                  const choices = canPickAccount
                    ? (accountChoices[method.ledgerKind as "CASH" | "BANK" | "WALLET"] ?? [])
                    : [];

                  return (
                    <li
                      key={method.id}
                      tabIndex={-1}
                      onKeyDown={(event) => {
                        if (event.altKey && event.key === "ArrowUp" && index > 0) {
                          event.preventDefault();
                          move(method.id, -1);
                        }
                        if (
                          event.altKey &&
                          event.key === "ArrowDown" &&
                          index < ordered.length - 1
                        ) {
                          event.preventDefault();
                          move(method.id, 1);
                        }
                      }}
                      className={cn("transition-colors", expanded && "bg-muted/30")}
                    >
                      {/* Row: avatar · name + subline · order · switch */}
                      <div
                        className={cn(
                          "flex items-center gap-2.5 px-3 py-2",
                          !row.enabled && "opacity-60",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedId(expanded ? null : method.id)}
                          aria-expanded={expanded}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-start"
                        >
                          <span
                            className={cn(
                              "grid size-10 shrink-0 place-items-center rounded-full",
                              tone,
                            )}
                          >
                            <PaymentMethodIcon
                              iconKey={method.iconKey}
                              methodId={method.id}
                              ledgerKind={method.ledgerKind}
                              className="size-[18px]"
                            />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-[13.5px] font-semibold text-foreground">
                                {name}
                              </span>
                              {!method.isSystem && (
                                <span className="shrink-0 rounded bg-primary/10 px-1 text-[10px] font-bold text-primary">
                                  {isAr ? "مخصصة" : "Custom"}
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11.5px] text-muted-foreground">
                              <span className="shrink-0">{familyLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={cn(
                                  "truncate",
                                  unlinked && "font-semibold text-destructive",
                                )}
                              >
                                {accountLabel}
                              </span>
                              {row.enabled && (
                                <>
                                  <span aria-hidden="true" className="hidden sm:inline">
                                    ·
                                  </span>
                                  <span className="hidden shrink-0 sm:inline">
                                    {isAr
                                      ? `${row.contexts.length} شاشات`
                                      : `${row.contexts.length} screens`}
                                  </span>
                                </>
                              )}
                            </span>
                          </span>
                          <ChevronDown
                            className={cn(
                              "size-4 shrink-0 text-muted-foreground transition-transform",
                              expanded && "rotate-180",
                            )}
                          />
                        </button>

                        <div className="hidden items-center rounded-lg border border-border/60 sm:flex">
                          <button
                            type="button"
                            onClick={() => move(method.id, -1)}
                            disabled={index === 0 || sortKey !== ""}
                            aria-label={isAr ? "رفع الأولوية" : "Move up"}
                            className="grid size-7 place-items-center text-muted-foreground hover:text-foreground disabled:opacity-25"
                          >
                            <ArrowUp className="size-3.5" />
                          </button>
                          <span className="w-5 text-center font-mono text-[11px] font-bold tabular-nums">
                            {index + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => move(method.id, 1)}
                            disabled={index === ordered.length - 1 || sortKey !== ""}
                            aria-label={isAr ? "خفض الأولوية" : "Move down"}
                            className="grid size-7 place-items-center text-muted-foreground hover:text-foreground disabled:opacity-25"
                          >
                            <ArrowDown className="size-3.5" />
                          </button>
                        </div>

                        <Switch
                          checked={row.enabled}
                          onCheckedChange={(checked) => toggleEnabled(method.id, checked)}
                          aria-label={isAr ? `تفعيل ${method.nameAr}` : `Enable ${name}`}
                        />
                      </div>

                      {/* Inline editor */}
                      {expanded && (
                        <div className="space-y-2.5 px-3 pb-3 ps-[3.75rem]">
                          {/* Phone: order controls */}
                          <div className="flex items-center gap-2 sm:hidden">
                            <span className="text-[11px] font-semibold text-muted-foreground">
                              {isAr ? "الترتيب" : "Order"}
                            </span>
                            <div className="flex items-center rounded-lg border border-border/60">
                              <button
                                type="button"
                                onClick={() => move(method.id, -1)}
                                disabled={index === 0 || sortKey !== ""}
                                aria-label={isAr ? "رفع الأولوية" : "Move up"}
                                className="grid size-8 place-items-center disabled:opacity-25"
                              >
                                <ArrowUp className="size-4" />
                              </button>
                              <span className="w-6 text-center font-mono text-xs font-bold">
                                {index + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => move(method.id, 1)}
                                disabled={index === ordered.length - 1 || sortKey !== ""}
                                aria-label={isAr ? "خفض الأولوية" : "Move down"}
                                className="grid size-8 place-items-center disabled:opacity-25"
                              >
                                <ArrowDown className="size-4" />
                              </button>
                            </div>
                          </div>

                          {/* Settlement account */}
                          {canPickAccount && row.enabled && (
                            <div className="space-y-1">
                              <label
                                htmlFor={`pm-account-${method.id}`}
                                className="text-[11px] font-semibold text-muted-foreground"
                              >
                                {isAr ? "حساب التسوية الافتراضي" : "Default settlement account"}
                              </label>
                              <select
                                id={`pm-account-${method.id}`}
                                value={method.defaultAccount?.id ?? ""}
                                disabled={choices.length === 0}
                                onChange={(event) => {
                                  const accountId = event.target.value || null;
                                  void setDefaultAccount(method.id, accountId)
                                    .then(() => {
                                      void refetch();
                                      toast.success(
                                        isAr ? "تم ربط الحساب" : "Settlement account linked",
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
                                className="h-9 w-full max-w-md rounded-lg border border-input bg-background px-2.5 text-xs font-semibold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-50"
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
                                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                  {isAr
                                    ? "لا توجد حسابات من هذا النوع بعد. أضفها من تبويب الصناديق أو البنوك."
                                    : "No accounts of this type yet. Add one from the Cashboxes or Banks tab."}
                                </p>
                              )}
                            </div>
                          )}

                          {/* Where it appears */}
                          {row.enabled && (
                            <div className="space-y-1">
                              <span className="block text-[11px] font-semibold text-muted-foreground">
                                {isAr ? "تظهر في" : "Shown in"}
                              </span>
                              <div className="flex flex-wrap gap-1">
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
                                        "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition",
                                        on
                                          ? "border-primary/40 bg-primary/10 text-primary"
                                          : "border-border/60 text-muted-foreground hover:text-foreground",
                                      )}
                                    >
                                      {on ? (
                                        <Check className="size-3" />
                                      ) : (
                                        <IconComponent className="size-3" />
                                      )}
                                      {isAr ? meta.labelAr : meta.labelEn}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {!row.enabled && (
                            <p className="text-[11px] text-muted-foreground">
                              {isAr
                                ? "الطريقة معطّلة ولن تظهر في أي شاشة. فعّلها لضبط حسابها وأماكن ظهورها."
                                : "Disabled — it won't appear anywhere. Enable it to set its account and screens."}
                            </p>
                          )}

                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <PaymentMethodIdentityEditor
                              method={method}
                              onSaved={() => void refetch()}
                            />
                            {!method.isSystem && (
                              <ActionButton
                                type="button"
                                size="sm"
                                tone="ghost"
                                icon={<Trash2 />}
                                onClick={() => setMethodToDelete(method)}
                                className="text-destructive hover:bg-destructive/10"
                              >
                                {isAr ? "حذف" : "Delete"}
                              </ActionButton>
                            )}
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </SettingsPanel>
        </>
      )}

      <SettingsSaveBar
        lang={isAr ? "ar" : "en"}
        dirty={isDirty}
        saving={isSaving}
        message={isAr ? "لديك تعديلات غير محفوظة على طرق الدفع" : "Unsaved payment method changes"}
        onSave={handleSave}
        onDiscard={reset}
      />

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
