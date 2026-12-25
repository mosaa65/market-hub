/**
 * /statements/$entityType — شاشة كشف الحساب
 *
 * لكل نوع كشف مسار مستقل في القائمة الجانبية: العملاء، الموردون، والصندوق/البنك.
 * التقارير التشغيلية لها قسم مستقل تماماً تحت /reports ولا تُعرض هنا.
 */

import { ModuleGuard } from "@/lib/modules";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import {
  FileSpreadsheet,
  Printer,
  Share2,
  Activity,
  ArrowDownCircle,
  ArrowUpCircle,
  WalletCards,
  ListFilter,
  Filter as FilterIcon,
  ArrowDownUp,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { statementKeys, useStatement } from "@/hooks/use-statement";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { useStatementSettings } from "@/lib/statements/settings";
import { printStatementDocument } from "@/lib/statements/print";
import { exportStatementToCsv, statementFilename } from "@/lib/statements/export";
import { Ltr } from "@/components/ltr-value";
import { detailCellText, fmtAmount, fmtOrDash } from "@/lib/statements/format";
import {
  hideEmptyStatementColumns,
  scopeStatementColumnVisibility,
  statementColumnDefinitions,
} from "@/lib/statements/column-definitions";
import { StatementAccountInsights } from "@/components/statements/account-insights";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { paymentMethodLabel as paymentMethodLabelFromCatalog } from "@/lib/payments/payment-methods";
import { kindLabel } from "@/lib/statements/engine";
import {
  DEFAULT_COMPANY_INFO,
  resolveCurrencySymbol,
  type StatementCompanyInfo,
} from "@/lib/statements/company";
import { StatementIntegrityBadge } from "@/components/statements/statement-integrity-badge";
import {
  CASH_ENTITY_ID,
  isValidTreasuryEntityId,
  treasuryEntityId,
} from "@/lib/statements/adapters/cash";
import { useCashboxes } from "@/hooks/use-cashboxes";
import {
  TreasuryAccountPicker,
  type TreasuryAccountKind,
  type TreasuryAccountOption,
} from "@/components/treasury/treasury-account-picker";
import { ToolbarAction } from "@/components/ui/table-toolbar";
import { describeDateRange } from "@/components/ui/records-date-range";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import type {
  StatementFieldKey,
  StatementResult,
  StatementTransaction,
} from "@/lib/statements/types";
import { StatementEntryDetails } from "@/components/statements/entry-details";
import { StatementDateControls } from "@/components/statements/statement-date-controls";
import { money } from "@/lib/format";
import { toast } from "@/components/ui/sonner";
import { PartyPicker } from "@/components/commerce/party-picker";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import type { FilterValues } from "@/components/ui/table-toolbar";
import {
  describeNumberRange,
  matchesNumberRange,
  parseNumberRange,
} from "@/lib/records/number-range";
import { DocumentShareDialog } from "@/components/communication";
import { statementToContext } from "@/lib/communication";
import { getReportPreferences, saveReportPreferences } from "@/lib/statements/local-storage";
import { reportTypeForEntity } from "@/lib/statements/report-registry";
import { VortexDateBadge } from "@/components/vortex-ui";
import { CopyNumberButton } from "@/components/vouchers/voucher-display";
import { getRecordsFilterSettings } from "@/lib/records/filter-settings";
import {
  datePresetMode,
  isDatePreset,
  matchDatePreset,
  resolveDatePreset,
} from "@/lib/records/date-presets";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import {
  CustomerFormDialog,
  type CustomerRecord,
} from "@/components/contacts/customer-form-dialog";
import {
  SupplierFormDialog,
  type SupplierRecord,
} from "@/components/contacts/supplier-form-dialog";

const accountStatementSearchSchema = z.object({
  customerId: z.string().optional(),
  entityId: z.string().optional(),
});

const statementParamsSchema = z.object({
  entityType: z.enum(["customer", "supplier", "cash"]),
});

export const Route = createFileRoute("/_app/statements/$entityType")({
  parseParams: (params) => statementParamsSchema.parse(params),
  validateSearch: (search: Record<string, unknown>) => accountStatementSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "كشوفات الحسابات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="payments">
      <StatementPage />
    </ModuleGuard>
  ),
});

interface PartyOption {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number;
  /** حقول قائمة الخزينة فقط. */
  kind?: TreasuryAccountKind;
  code?: string | null;
  hint?: string | null;
  currency?: string | null;
  isDefault?: boolean | null;
}

type StatementSortField = "date" | "debit" | "credit" | "balance" | "amount" | "reference";

const STATEMENT_SORT_OPTIONS = [
  { value: "date-desc", label: "التاريخ: الأحدث أولاً" },
  { value: "date-asc", label: "التاريخ: الأقدم أولاً" },
  { value: "amount-desc", label: "قيمة الحركة: الأكبر أولاً" },
  { value: "amount-asc", label: "قيمة الحركة: الأصغر أولاً" },
  { value: "debit-desc", label: "المدين: الأكبر أولاً" },
  { value: "debit-asc", label: "المدين: الأصغر أولاً" },
  { value: "credit-desc", label: "الدائن: الأكبر أولاً" },
  { value: "credit-asc", label: "الدائن: الأصغر أولاً" },
  { value: "balance-desc", label: "الرصيد: الأكبر أولاً" },
  { value: "balance-asc", label: "الرصيد: الأصغر أولاً" },
  { value: "reference-asc", label: "رقم المرجع: تصاعدي" },
  { value: "reference-desc", label: "رقم المرجع: تنازلي" },
];

/** مفتاح حفظ «إعدادات الفلترة» لشاشات الكشوفات (عملاء، موردين، صندوق). */
const STATEMENT_FILTER_SETTINGS_SCOPE = "statements";

/** عدد الحركات المعروضة في كل دفعة — نفس حجم صفحة سجل المبيعات. */
const STATEMENT_PAGE_SIZE = 50;

/** مفاتيح الفلاتر المتقدمة التي تُطبَّق على حركات الكشف محليًا. */
const MOVEMENT_FILTER_KEYS = [
  "kind",
  "payment_method",
  "amount",
  "debit",
  "credit",
  "balance",
  "reference",
  "weekday",
] as const;

const WEEKDAY_OPTIONS_AR = [
  "الأحد",
  "الإثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];
const WEEKDAY_OPTIONS_EN = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** هل يصلح المعرّف لنوع الكشف؟ يمنع إرسال معرّف الصندوق كمعرّف مورد/عميل. */
function isPartyIdValidFor(type: "customer" | "supplier" | "cash", id: string): boolean {
  if (!id) return false;
  if (type === "cash") return isValidTreasuryEntityId(id);
  return UUID_PATTERN.test(id);
}

function pickInitialPartyId(
  type: "customer" | "supplier" | "cash",
  candidates: Array<string | undefined | null>,
): string {
  for (const candidate of candidates) {
    if (candidate && isPartyIdValidFor(type, candidate)) return candidate;
  }
  return "";
}

export function StatementPage() {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const { currencyCode: baseCurrencyCode } = useCompanyCurrency();
  const searchParams = Route.useSearch();
  const { entityType: partyType } = Route.useParams();
  const { settings } = useStatementSettings();
  const { activeCashboxes } = useCashboxes();
  const { banks, wallets } = useCompanyBankAccounts();
  /*
   * الفترة عند فتح الكشف: إن حدّد المستخدم فترة افتراضية في «إعدادات الفلترة»
   * (اليوم، أمس، هذا الأسبوع…) تُحسب لحظة الفتح وتتقدّم على آخر فترة محفوظة.
   */
  const savedPreferences = useMemo(() => {
    const prefs = getReportPreferences();
    const { defaultDatePreset } = getRecordsFilterSettings(STATEMENT_FILTER_SETTINGS_SCOPE);
    if (!defaultDatePreset) return prefs;
    const range = resolveDatePreset(defaultDatePreset);
    return { ...prefs, from: range.from, to: range.to, preset: datePresetMode(defaultDatePreset) };
  }, []);
  const queryClient = useQueryClient();

  // مسار كل نوع كشف هو مصدر الحقيقة؛ لا تختلط الأنواع في شاشة واحدة.
  const savedEntityId = savedPreferences.entityType === partyType ? savedPreferences.entityId : "";
  const [partyId, setPartyId] = useState<string>(() =>
    pickInitialPartyId(
      partyType,
      partyType === "customer"
        ? [searchParams.customerId, searchParams.entityId, savedEntityId]
        : [searchParams.entityId, savedEntityId],
    ),
  );
  // نفس المكوّن يُعاد استخدامه عند التنقل بين /statements/customer و supplier و cash،
  // فنصفّر الاختيار ونحترم معرّفات الرابط الصالحة فقط لكل نوع.
  const [lastPartyType, setLastPartyType] = useState(partyType);
  if (lastPartyType !== partyType) {
    setLastPartyType(partyType);
    setPartyId(
      pickInitialPartyId(
        partyType,
        partyType === "customer"
          ? [searchParams.customerId, searchParams.entityId]
          : [searchParams.entityId],
      ),
    );
  }
  const [partyList, setPartyList] = useState<PartyOption[]>([]);
  const [loadingParties, setLoadingParties] = useState(false);
  const [detailEntry, setDetailEntry] = useState<StatementTransaction | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  // ── فهرس الحسابات: تصفية قائمة العملاء/الموردين قبل اختيار الطرف ──
  const [partyIndexOpen, setPartyIndexOpen] = useState(false);
  const [partyIndex, setPartyIndex] = useState<FilterValues>({});
  const [customerFormOpen, setCustomerFormOpen] = useState(false);
  const [supplierFormOpen, setSupplierFormOpen] = useState(false);

  // ── البحث والفرز في جدول كشف الحساب ──
  const [tableSearch, setTableSearch] = useState("");
  const [sortField, setSortField] = useState<StatementSortField>("date");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [sortOpen, setSortOpen] = useState(false);
  const [sortValue, setSortValue] = useState("date-desc");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [quickFilter, setQuickFilter] = useState("all");
  const [recordFilters, setRecordFilters] = useState<
    Record<string, string | { from?: string; to?: string; preset?: string } | undefined>
  >(() => ({
    date: {
      from: savedPreferences.from || undefined,
      to: savedPreferences.to || undefined,
      preset: matchDatePreset(savedPreferences.from, savedPreferences.to) ?? undefined,
    },
    include_zero: savedPreferences.includeZeroRows || settings.includeZeroRowsDefault ? "true" : "",
  }));

  // ── خيارات الفلترة والفترة ──
  const [from, setFrom] = useState(savedPreferences.from);
  const [to, setTo] = useState(savedPreferences.to);
  const [activePreset, setActivePreset] = useState(savedPreferences.preset);
  const [includeZero, setIncludeZero] = useState(
    savedPreferences.includeZeroRows || settings.includeZeroRowsDefault,
  );
  // الأعمدة الظاهرة: الافتراضي بحسب نوع الكشف + اختيار المستخدم المحفوظ
  // `columnChoices` اختيارات المستخدم الخام (تُحفظ كما هي)، و`visibleColumns` نسختها
  // المقيّدة بنوع الكشف الحالي — فلا يضيع اختيار عمود خاص بالصندوق عند فتح كشف عميل.
  const [columnChoices, setVisibleColumns] = useState<Partial<Record<StatementFieldKey, boolean>>>(
    () => ({ ...(savedPreferences.visibleColumns ?? {}) }),
  );
  // الأعمدة الاختيارية الفارغة في كل صفوف الكشف الحالي (تُحسب بعد تحميل الكشف).
  const [emptyColumnKeys, setEmptyColumnKeys] = useState<ReadonlySet<StatementFieldKey>>(
    () => new Set(),
  );
  const visibleColumns = useMemo(
    () =>
      hideEmptyStatementColumns(
        scopeStatementColumnVisibility(partyType, columnChoices),
        columnChoices,
        emptyColumnKeys,
      ),
    [partyType, columnChoices, emptyColumnKeys],
  );
  const statementColumnDefs = useMemo(() => statementColumnDefinitions(partyType), [partyType]);

  useEffect(() => {
    saveReportPreferences({
      reportType: reportTypeForEntity(partyType),
      entityType: partyType,
      entityId: partyId,
      from,
      to,
      preset: activePreset,
      includeZeroRows: includeZero,
      visibleColumns: columnChoices,
    });
  }, [partyType, partyId, from, to, activePreset, includeZero, columnChoices]);

  // مسح أي نافذة تفاصيل أو مشاركة أو بحث/فلتر سريع عند تغيّر الحساب المختار لمنع اختلاط البيانات.
  useEffect(() => {
    setDetailEntry(null);
    setShareOpen(false);
    setTableSearch("");
    setQuickFilter("all");
  }, [partyId, partyType]);

  // جلب أطراف الحسابات
  useEffect(() => {
    let cancelled = false;

    async function loadParties() {
      if (partyType === "cash") {
        // كل وعاء مالي خيار مستقل، مع حسابات تجميعية لكل نوع ولإجمالي الخزينة.
        const treasuryOptions: PartyOption[] = [
          {
            id: CASH_ENTITY_ID,
            name: ar ? "إجمالي الخزينة (كل الأوعية)" : "Whole treasury (all vessels)",
            kind: "group",
            hint: ar ? "كل الصناديق والبنوك والمحافظ" : "All cashboxes, banks and wallets",
          },
        ];
        if (activeCashboxes.length > 0) {
          treasuryOptions.push({
            id: "treasury:group:cash",
            name: ar ? "كل الصناديق" : "All cashboxes",
            kind: "group",
            hint: ar ? `${activeCashboxes.length} صندوق` : `${activeCashboxes.length} cashboxes`,
          });
        }
        if (banks.length > 0) {
          treasuryOptions.push({
            id: "treasury:group:bank",
            name: ar ? "كل الحسابات البنكية" : "All bank accounts",
            kind: "group",
            hint: ar ? `${banks.length} حساب` : `${banks.length} accounts`,
          });
        }
        if (wallets.length > 0) {
          treasuryOptions.push({
            id: "treasury:group:wallet",
            name: ar ? "كل المحافظ الإلكترونية" : "All e-wallets",
            kind: "group",
            hint: ar ? `${wallets.length} محفظة` : `${wallets.length} wallets`,
          });
        }
        for (const box of activeCashboxes) {
          treasuryOptions.push({
            id: treasuryEntityId("cashbox", box.id),
            name: ar ? box.name_ar : box.name_en || box.name_ar,
            kind: "cashbox",
            code: box.code,
            hint: [box.code, box.account?.code].filter(Boolean).join(" · "),
            currency: box.currency_code ?? null,
            isDefault: box.is_default,
          });
        }
        for (const [kind, list] of [
          ["bank", banks],
          ["wallet", wallets],
        ] as const) {
          for (const account of list) {
            treasuryOptions.push({
              id: treasuryEntityId("account", account.id),
              name: ar ? account.name_ar : account.name_en || account.name_ar,
              kind,
              code: account.account?.code ?? null,
              hint: [account.bank_name, account.account_number, account.account?.code]
                .filter(Boolean)
                .join(" · "),
              currency: account.currency_code || account.currency || null,
              isDefault: account.is_default,
            });
          }
        }
        const deepCashId = searchParams.entityId ?? savedEntityId;
        const selectedTreasuryId = (id: string) =>
          treasuryOptions.find((option) => option.id === id)?.id ?? "";
        const deepSelection =
          deepCashId && isPartyIdValidFor("cash", deepCashId) ? selectedTreasuryId(deepCashId) : "";
        setPartyList(treasuryOptions);
        setPartyId((current) => selectedTreasuryId(current) || deepSelection);
        return;
      }

      setLoadingParties(true);
      const table = partyType === "customer" ? "customers" : "suppliers";
      try {
        const list = await queryClient.fetchQuery({
          queryKey: ["statements", "parties", table],
          staleTime: 60_000,
          queryFn: async () => {
            const { data, error: queryError } = await supabase
              .from(table)
              .select("id, name, phone, balance")
              .eq("is_active", true)
              .order("name")
              .limit(5000);
            if (queryError) throw queryError;
            return ((data ?? []) as PartyOption[]).map((party) => ({
              ...party,
              balance: Number(party.balance ?? 0),
            }));
          },
        });

        if (cancelled) return;

        const deepLink =
          partyType === "customer"
            ? (searchParams.customerId ?? searchParams.entityId)
            : searchParams.entityId;
        const validDeepLink = deepLink && isPartyIdValidFor(partyType, deepLink) ? deepLink : "";

        let nextList = list;
        if (validDeepLink && !nextList.some((p) => p.id === validDeepLink)) {
          const { data: extraParty } = await supabase
            .from(table)
            .select("id, name, phone, balance, is_active")
            .eq("id", validDeepLink)
            .maybeSingle();
          if (extraParty && !cancelled) {
            const extra = extraParty as PartyOption & { is_active?: boolean | null };
            nextList = [
              {
                id: extra.id,
                name:
                  extra.is_active === false
                    ? `${extra.name} ${ar ? "(غير نشط)" : "(inactive)"}`
                    : extra.name,
                phone: extra.phone,
                balance: Number(extra.balance ?? 0),
              },
              ...nextList,
            ];
          }
        }

        if (cancelled) return;
        setPartyList(nextList);

        // نحترم اختيار المستخدم أو الرابط العميق الصالح، ولا نختار أول طرف تلقائيًا بصمت.
        setPartyId((current) => {
          if (current && isPartyIdValidFor(partyType, current)) return current;
          if (validDeepLink) return validDeepLink;
          return "";
        });
      } catch (cause) {
        if (!cancelled) {
          setPartyList([]);
          toast.error(
            cause instanceof Error
              ? cause.message
              : ar
                ? "تعذّر تحميل قائمة الحسابات"
                : "Could not load accounts",
          );
        }
      } finally {
        if (!cancelled) setLoadingParties(false);
      }
    }

    void loadParties();
    return () => {
      cancelled = true;
    };
  }, [
    partyType,
    activeCashboxes,
    banks,
    wallets,
    searchParams.customerId,
    searchParams.entityId,
    savedEntityId,
    ar,
    queryClient,
  ]);

  // استدعاء محرك كشف الحساب
  const {
    result,
    layout,
    company,
    warnings,
    partialData,
    isLoading,
    detailsLoading,
    isError,
    error,
    refetch,
  } = useStatement({
    columnVisibility: visibleColumns,
    entityType: partyType,
    entityId: partyId,
    from: from || null,
    to: to || null,
    includeZeroRows: includeZero,
    enabled: isPartyIdValidFor(partyType, partyId),
  });

  // تحديث لحظي لكشف الحساب: أي فاتورة أو مرتجع أو سند أو قيد على الطرف.
  useRealtimeInvalidate(
    "statements",
    [
      "customer_ledger",
      "supplier_ledger",
      "customer_payments",
      "supplier_payments",
      "sales_invoices",
      "purchase_invoices",
      "sales_returns",
      "purchase_returns",
      "treasury_vouchers",
      "custody_ledger",
      "journal_entries",
    ],
    [statementKeys.all],
    { enabled: isPartyIdValidFor(partyType, partyId) },
  );

  const isResultAligned = Boolean(
    result &&
    partyId &&
    isPartyIdValidFor(partyType, partyId) &&
    result.entity?.id === partyId &&
    !isLoading,
  );

  const currencySymbol = useMemo(
    () =>
      resolveCurrencySymbol(
        settings.currencySymbolOverride,
        company?.currencySymbol ?? DEFAULT_COMPANY_INFO.currencySymbol,
      ),
    [settings.currencySymbolOverride, company?.currencySymbol],
  );

  const totalDebit = result?.totalDebit ?? 0;
  const totalCredit = result?.totalCredit ?? 0;
  const closingBalance = result?.closingBalance ?? 0;
  const rawRows = useMemo(() => result?.transactions ?? [], [result]);

  // عمود بلا أي قيمة في كل صفوف الكشف لا يُعرض كعمود فراغات — ما لم يختره المستخدم.
  useEffect(() => {
    if (detailsLoading) return;
    const base = (baseCurrencyCode ?? "").trim();
    const empty = new Set<StatementFieldKey>();
    if (rawRows.length > 0) {
      for (const def of statementColumnDefs) {
        const key = def.key as StatementFieldKey;
        const hasValue = rawRows.some((row) => {
          if (key === "paymentMethod") return String(row.meta?.paymentMethod ?? "").trim() !== "";
          if (key === "currency") return Boolean(row.currencyCode || row.details?.currency || base);
          const text = detailCellText(row, key, lang);
          return text.trim() !== "" && text !== "—";
        });
        if (!hasValue) empty.add(key);
      }
    }
    setEmptyColumnKeys((current) => {
      if (current.size === empty.size && [...empty].every((key) => current.has(key))) {
        return current;
      }
      return empty;
    });
  }, [rawRows, detailsLoading, statementColumnDefs, lang, baseCurrencyCode]);
  // قناتا البحث كما في سجل المبيعات: الكتابة فورية، والتصفية الثقيلة تتبع قيمة مؤجلة.
  const deferredSearch = useDeferredValue(tableSearch);
  const isFilterPending = tableSearch !== deferredSearch;
  const [visibleCount, setVisibleCount] = useState(STATEMENT_PAGE_SIZE);

  // فهارس الحركات المتقدمة
  const movementIndex = useMemo(() => {
    const str = (key: string) => {
      const value = recordFilters[key];
      return typeof value === "string" ? value : "";
    };
    return {
      kind: str("kind"),
      paymentMethod: str("payment_method"),
      reference: str("reference"),
      weekday: str("weekday"),
      amount: parseNumberRange(recordFilters.amount),
      debit: parseNumberRange(recordFilters.debit),
      credit: parseNumberRange(recordFilters.credit),
      balance: parseNumberRange(recordFilters.balance),
    };
  }, [recordFilters]);

  // تصفية وفرز الحركات
  const statementRows = useMemo(() => {
    let rows = [...rawRows];

    if (deferredSearch.trim()) {
      const q = deferredSearch.toLowerCase().trim();
      rows = rows.filter((r) => {
        const ref = (r.reference || "").toLowerCase();
        const desc = (r.description || "").toLowerCase();
        const kind = kindLabel(r.kind, partyType, lang).toLowerCase();
        const pm = String(r.meta?.paymentMethod ?? "").toLowerCase();
        const deb = String(r.debit ?? "");
        const cred = String(r.credit ?? "");
        return (
          ref.includes(q) ||
          desc.includes(q) ||
          kind.includes(q) ||
          pm.includes(q) ||
          deb.includes(q) ||
          cred.includes(q)
        );
      });
    }

    if (quickFilter === "debit") rows = rows.filter((row) => row.debit > 0);
    if (quickFilter === "credit") rows = rows.filter((row) => row.credit > 0);

    // ── الفهارس المتقدمة ──
    const idx = movementIndex;
    rows = rows.filter((row) => {
      if (idx.kind && row.kind !== idx.kind) return false;
      if (idx.paymentMethod) {
        const pm =
          String(row.meta?.paymentMethod ?? "")
            .trim()
            .toLowerCase() || "none";
        if (pm !== idx.paymentMethod) return false;
      }
      if (idx.reference === "has" && !row.reference) return false;
      if (idx.reference === "none" && row.reference) return false;
      if (idx.weekday !== "") {
        const day = new Date(row.occurredAt).getDay();
        if (String(day) !== idx.weekday) return false;
      }
      const amount = Math.max(Number(row.debit ?? 0), Number(row.credit ?? 0));
      if (!matchesNumberRange(amount, idx.amount)) return false;
      if (idx.debit && !(row.debit > 0 && matchesNumberRange(row.debit, idx.debit))) return false;
      if (idx.credit && !(row.credit > 0 && matchesNumberRange(row.credit, idx.credit)))
        return false;
      if (!matchesNumberRange(row.runningBalance, idx.balance)) return false;
      return true;
    });

    const dir = sortDirection === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      switch (sortField) {
        case "date":
          return (new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime()) * dir;
        case "debit":
          return ((a.debit ?? 0) - (b.debit ?? 0)) * dir;
        case "credit":
          return ((a.credit ?? 0) - (b.credit ?? 0)) * dir;
        case "balance":
          return (a.runningBalance - b.runningBalance) * dir;
        case "amount":
          return (
            (Math.max(a.debit ?? 0, a.credit ?? 0) - Math.max(b.debit ?? 0, b.credit ?? 0)) * dir
          );
        case "reference":
          return (
            String(a.reference ?? "").localeCompare(String(b.reference ?? ""), undefined, {
              numeric: true,
            }) * dir
          );
        default:
          return 0;
      }
    });

    return rows;
  }, [
    rawRows,
    deferredSearch,
    sortField,
    sortDirection,
    partyType,
    lang,
    quickFilter,
    movementIndex,
  ]);

  // إعادة العرض من أول دفعة عند تغيّر النتائج.
  useEffect(() => {
    setVisibleCount(STATEMENT_PAGE_SIZE);
  }, [statementRows]);

  const visibleRows = useMemo(
    () => statementRows.slice(0, visibleCount),
    [statementRows, visibleCount],
  );

  // إجماليات الحركات المعروضة بعد الفلترة — لتمييزها عن إجمالي الكشف.
  const filteredTotals = useMemo(
    () =>
      statementRows.reduce(
        (acc, row) => ({ debit: acc.debit + row.debit, credit: acc.credit + row.credit }),
        { debit: 0, credit: 0 },
      ),
    [statementRows],
  );

  const kindOptions = useMemo(
    () =>
      Array.from(new Set(rawRows.map((row) => row.kind))).map((kind) => ({
        value: kind,
        label: kindLabel(kind, partyType, lang),
      })),
    [rawRows, partyType, lang],
  );

  const paymentMethodOptions = useMemo(
    () =>
      Array.from(
        new Set(
          rawRows.map(
            (row) =>
              String(row.meta?.paymentMethod ?? "")
                .trim()
                .toLowerCase() || "none",
          ),
        ),
      ).map((pm) => ({
        value: pm,
        label:
          pm === "none"
            ? ar
              ? "بدون طريقة دفع"
              : "No payment method"
            : paymentMethodLabelFromCatalog(pm, ar ? "ar" : "en"),
      })),
    [rawRows, ar],
  );

  const filterDefinitions = [
    { key: "date", label: ar ? "التاريخ" : "Date", type: "date-range" as const },
    {
      key: "kind",
      label: ar ? "نوع الحركة" : "Movement type",
      type: "select" as const,
      options: kindOptions,
    },
    {
      key: "payment_method",
      label: ar ? "طريقة الدفع" : "Payment method",
      type: "select" as const,
      options: paymentMethodOptions,
    },
    {
      key: "amount",
      label: ar ? "قيمة الحركة" : "Movement amount",
      type: "number-range" as const,
    },
    {
      key: "debit",
      label: ar ? "المدين" : "Debit",
      type: "number-range" as const,
    },
    {
      key: "credit",
      label: ar ? "الدائن" : "Credit",
      type: "number-range" as const,
    },
    {
      key: "balance",
      label: ar ? "الرصيد بعد الحركة" : "Running balance",
      type: "number-range" as const,
    },
    {
      key: "reference",
      label: ar ? "رقم المرجع" : "Reference",
      type: "select" as const,
      options: [
        { value: "has", label: ar ? "له مرجع" : "Has reference" },
        { value: "none", label: ar ? "بدون مرجع" : "No reference" },
      ],
    },
    {
      key: "weekday",
      label: ar ? "يوم الأسبوع" : "Weekday",
      type: "select" as const,
      options: (ar ? WEEKDAY_OPTIONS_AR : WEEKDAY_OPTIONS_EN).map((label, index) => ({
        value: String(index),
        label,
      })),
    },
    {
      key: "include_zero",
      label: ar ? "إظهار الحركات المسددة" : "Include settled movements",
      type: "boolean" as const,
    },
  ];

  const movementFilterCount = MOVEMENT_FILTER_KEYS.filter((key) => {
    const value = recordFilters[key];
    if (value == null || value === "") return false;
    if (typeof value === "object") return Boolean(value.from || value.to);
    return true;
  }).length;

  function applyRecordFilters(next: typeof recordFilters) {
    setRecordFilters(next);
    const dateRange = next.date;
    if (dateRange && typeof dateRange === "object") {
      setFrom(dateRange.from ?? "");
      setTo(dateRange.to ?? "");
      setActivePreset(
        "preset" in dateRange && isDatePreset(dateRange.preset)
          ? datePresetMode(dateRange.preset)
          : dateRange.from || dateRange.to
            ? "custom"
            : "all",
      );
    } else {
      setFrom("");
      setTo("");
      setActivePreset("all");
    }
    setIncludeZero(next.include_zero === "true");
  }

  function resetOptions() {
    setActivePreset("all");
    setFrom("");
    setTo("");
    setIncludeZero(settings.includeZeroRowsDefault);
    setRecordFilters({
      date: {},
      include_zero: settings.includeZeroRowsDefault ? "true" : "",
    });
    setQuickFilter("all");
  }

  const hasActiveRowFilter = Boolean(
    deferredSearch.trim() || quickFilter !== "all" || movementFilterCount > 0,
  );

  const filterDescription = useMemo(() => {
    if (!hasActiveRowFilter) return null;
    const parts: string[] = [];
    if (deferredSearch.trim()) {
      parts.push(ar ? `بحث: ${deferredSearch.trim()}` : `Search: ${deferredSearch.trim()}`);
    }
    if (quickFilter === "debit") {
      parts.push(ar ? "عرض: المدين فقط" : "Quick: Debit only");
    } else if (quickFilter === "credit") {
      parts.push(ar ? "عرض: الدائن فقط" : "Quick: Credit only");
    }
    if (movementIndex.kind) {
      parts.push(
        ar
          ? `النوع: ${kindLabel(movementIndex.kind as StatementTransaction["kind"], partyType, lang)}`
          : `Type: ${kindLabel(movementIndex.kind as StatementTransaction["kind"], partyType, lang)}`,
      );
    }
    if (movementIndex.paymentMethod) {
      parts.push(
        ar
          ? `طريقة الدفع: ${movementIndex.paymentMethod}`
          : `Method: ${movementIndex.paymentMethod}`,
      );
    }
    if (movementIndex.reference) {
      parts.push(
        ar
          ? `مرجع: ${movementIndex.reference === "has" ? "موجود" : "بدون"}`
          : `Ref: ${movementIndex.reference}`,
      );
    }
    return parts.join(" · ");
  }, [hasActiveRowFilter, deferredSearch, quickFilter, movementIndex, partyType, lang, ar]);

  const exportableResult = useMemo<StatementResult | null>(() => {
    if (!isResultAligned || !result) return null;
    if (!hasActiveRowFilter) {
      return {
        ...result,
        transactions: statementRows.map((row, idx) => ({ ...row, index: idx + 1 })),
      };
    }
    const filteredDebit = statementRows.reduce((sum, row) => sum + Number(row.debit ?? 0), 0);
    const filteredCredit = statementRows.reduce((sum, row) => sum + Number(row.credit ?? 0), 0);
    return {
      ...result,
      transactions: statementRows.map((row, idx) => ({ ...row, index: idx + 1 })),
      totalDebit: Math.round((filteredDebit + Number.EPSILON) * 100) / 100,
      totalCredit: Math.round((filteredCredit + Number.EPSILON) * 100) / 100,
      countedRows: statementRows.length,
      filterDescription: filterDescription ?? undefined,
    };
  }, [isResultAligned, result, hasActiveRowFilter, statementRows, filterDescription]);

  function handlePrintPDF() {
    if (!exportableResult || !layout || !company) return;
    printStatementDocument({
      result: exportableResult,
      layout,
      lang,
      currencySymbol,
      company: company as StatementCompanyInfo,
      includeOpeningRow: layout.showOpeningRow && !hasActiveRowFilter,
    });
  }

  function handleExportCsv() {
    if (!exportableResult || !layout) return;
    exportStatementToCsv({
      result: exportableResult,
      layout,
      lang,
      filename: statementFilename(exportableResult, lang),
      currencySymbol,
    });
    toast.success(ar ? "تم تصدير الملف (CSV)" : "File exported (CSV)");
  }

  const activeParty = useMemo(
    () => partyList.find((p) => p.id === partyId) ?? null,
    [partyList, partyId],
  );

  const shareContext = useMemo(() => {
    if (!exportableResult || partyType === "cash") return null;
    return statementToContext(exportableResult);
  }, [partyType, exportableResult]);

  function handleShareStatement() {
    if (!exportableResult || !isResultAligned) return;
    if (partyType === "cash") {
      toast.info(
        ar
          ? "مشاركة كشف الصندوق غير متاحة — اختر حساب عميل أو مورد."
          : "Treasury statement sharing is not available — select a customer or supplier.",
      );
      return;
    }
    if (statementRows.length === 0) {
      toast.warning(
        ar
          ? "لا توجد أي حركات مالية في هذه الفترة لمشاركتها"
          : "No transactions in this period to share",
      );
      return;
    }
    setShareOpen(true);
  }

  /*
   * أعمدة السجل على الشاشة بنفس تنسيق سجلات المبيعات والمشتريات: عمود «العملية
   * والتاريخ» يحمل رقم المرجع مع زر النسخ وشارة التاريخ والوقت، فلا داعي لعمود
   * الترقيم «م» ولا لعمود «المرجع» المنفصل (يبقيان في الطباعة والتصدير).
   */
  const columns = (layout?.columns ?? []).filter(
    (column) => column.key !== "index" && column.key !== "reference" && visibleColumns[column.key],
  );

  /**
   * بند 14.6: يعرض المبلغ بالعملة الأصلية بجانب الأساسي («أصلي ≈ أساسي») عندما
   * تكون عملة الحركة أجنبية (تختلف عن العملة الأساسية ولها أصل محفوظ).
   * الأساسي يبقى الأساس في الخلية؛ الأصلي سطر صغير تحته.
   */
  const renderOriginalHint = (row: StatementTransaction, baseValue: number) => {
    const currency = (row.currencyCode ?? "").trim().toUpperCase();
    if (!currency || currency === (baseCurrencyCode ?? "").trim().toUpperCase()) return null;
    if (row.originalAmount == null || Math.abs(baseValue) < 0.005) return null;
    const rate = Number(row.exchangeRate) || 1;
    const originalValue =
      Math.abs(Number(row.originalAmount)) < 0.005 ? baseValue / rate : Number(row.originalAmount);
    return (
      <Ltr className="mt-0.5 block text-[10px] font-normal text-muted-foreground">
        {fmtAmount(originalValue)} {currency} ≈
      </Ltr>
    );
  };

  const renderCell = (row: StatementTransaction, key: StatementFieldKey): React.ReactNode => {
    switch (key) {
      case "index":
        return <Ltr className="font-mono text-xs text-muted-foreground">{row.index}</Ltr>;
      case "date":
        return (
          <div className="flex min-w-[10.5rem] flex-col items-start py-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <Ltr className="truncate font-mono text-xs font-bold text-primary">
                {row.reference ?? "—"}
              </Ltr>
              {row.reference ? <CopyNumberButton value={row.reference} /> : null}
            </div>
            <VortexDateBadge
              date={row.occurredAt}
              variant="subtle"
              size="sm"
              showWeekday={false}
              showTime
            />
          </div>
        );
      case "kind":
        return (
          <span className="text-xs font-semibold">{kindLabel(row.kind, partyType, lang)}</span>
        );
      case "reference":
        return (
          <Ltr className="font-mono text-xs text-primary font-medium">{row.reference ?? "—"}</Ltr>
        );
      case "description":
        return <span className="text-xs text-muted-foreground">{row.description ?? "—"}</span>;
      case "debit":
        return (
          <div>
            <Ltr className="font-mono text-rose-500 font-bold">{fmtOrDash(row.debit)}</Ltr>
            {renderOriginalHint(row, row.debit)}
          </div>
        );
      case "credit":
        return (
          <div>
            <Ltr className="font-mono text-emerald-500 font-bold">{fmtOrDash(row.credit)}</Ltr>
            {renderOriginalHint(row, row.credit)}
          </div>
        );
      case "balance":
        return (
          <Ltr className="font-mono font-bold text-foreground">{fmtAmount(row.runningBalance)}</Ltr>
        );
      case "paymentMethod": {
        const rawPm = String(row.meta?.paymentMethod ?? "")
          .trim()
          .toLowerCase();
        const breakdown = String(row.meta?.paymentBreakdown ?? "").trim();
        const pmLabel = paymentMethodLabelFromCatalog(rawPm, ar ? "ar" : "en");
        return (
          <span
            className={`text-xs ${rawPm ? "font-medium text-foreground" : "text-muted-foreground"}`}
            title={breakdown || undefined}
          >
            {pmLabel}
            {breakdown && (
              <span className="block text-[10px] font-normal text-muted-foreground">
                {breakdown}
              </span>
            )}
          </span>
        );
      }
      case "settlementStatus": {
        const status = row.details?.settlementStatus;
        if (!status) return <span className="text-xs text-muted-foreground">—</span>;
        const tone =
          status === "paid"
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
            : status === "partial"
              ? "border-amber-500/30 bg-amber-500/10 text-amber-600"
              : "border-rose-500/30 bg-rose-500/10 text-rose-600";
        return (
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${tone}`}
          >
            {detailCellText(row, key, lang)}
          </span>
        );
      }
      case "documentTotal":
      case "subtotal":
      case "discount":
      case "tax":
      case "paidAmount":
      case "remainingAmount":
        return (
          <Ltr
            className={`font-mono text-xs ${
              key === "remainingAmount" && (row.details?.remainingAmount ?? 0) > 0.004
                ? "font-bold text-amber-600"
                : "text-foreground"
            }`}
          >
            {detailCellText(row, key, lang)}
          </Ltr>
        );
      case "ageDays": {
        const age = row.details?.ageDays;
        return (
          <Ltr
            className={`font-mono text-xs ${
              age == null
                ? "text-muted-foreground"
                : age > 90
                  ? "font-bold text-rose-600"
                  : age > 30
                    ? "text-amber-600"
                    : ""
            }`}
          >
            {detailCellText(row, key, lang)}
          </Ltr>
        );
      }
      case "relatedDocument":
      case "paymentReference":
        return (
          <Ltr className="font-mono text-xs text-primary">{detailCellText(row, key, lang)}</Ltr>
        );
      case "currency": {
        const text = detailCellText(row, key, lang);
        // حركة بلا عملة محفوظة مسجلة بالعملة الأساسية للشركة.
        const shown = text === "—" ? (baseCurrencyCode ?? "—") : text;
        return <Ltr className="font-mono text-xs font-semibold text-foreground">{shown}</Ltr>;
      }
      default: {
        const text = detailCellText(row, key, lang);
        if (text === "—" && detailsLoading) {
          return (
            <span className="inline-block h-3 w-14 animate-pulse rounded bg-muted" aria-hidden />
          );
        }
        return (
          <span
            className={`block max-w-[16rem] truncate text-xs ${text === "—" ? "text-muted-foreground" : "text-foreground"}`}
            title={text !== "—" ? text : undefined}
          >
            {text}
          </span>
        );
      }
    }
  };

  const recordColumns: DataTableColumn<StatementTransaction>[] = columns.map((column) => ({
    key: column.key,
    header: column.label,
    align: column.align,
    width: column.width,
    sortable: [
      "date",
      "debit",
      "credit",
      "balance",
      "reference",
      "documentTotal",
      "paidAmount",
      "remainingAmount",
      "ageDays",
    ].includes(column.key),
    sortValue: (row) => {
      switch (column.key) {
        case "date":
          return row.occurredAt;
        case "debit":
          return row.debit;
        case "credit":
          return row.credit;
        case "balance":
          return row.runningBalance;
        case "reference":
          return row.reference ?? "";
        case "documentTotal":
          return row.details?.documentTotal ?? row.documentTotal ?? 0;
        case "paidAmount":
          return row.details?.paidAmount ?? row.paidAmount ?? 0;
        case "remainingAmount":
          return row.details?.remainingAmount ?? row.remainingAmount ?? 0;
        case "ageDays":
          return row.details?.ageDays ?? -1;
        default:
          return "";
      }
    },
    cell: (row) => renderCell(row, column.key),
  }));

  const controlledSort: DataTableSort | null = {
    key: sortField,
    direction: sortDirection,
  };

  function setSortFromTable(next: DataTableSort | null) {
    if (!next) return;
    const field = next.key as typeof sortField;
    setSortField(field);
    setSortDirection(next.direction);
    setSortValue(`${field}-${next.direction}`);
  }

  const partyIndexDefinitions = useMemo(
    () => [
      {
        key: "balance",
        label:
          partyType === "supplier"
            ? ar
              ? "المستحق للمورد"
              : "Owed to supplier"
            : ar
              ? "مديونية العميل"
              : "Customer debt",
        type: "number-range" as const,
        placeholder: ar ? "مثال: 1000000" : "e.g. 1000000",
      },
      {
        key: "balance_state",
        label: ar ? "حالة الرصيد" : "Balance state",
        type: "select" as const,
        options: [
          {
            value: "positive",
            label:
              partyType === "supplier" ? (ar ? "علينا له" : "We owe") : ar ? "مدين" : "Owes us",
          },
          {
            value: "negative",
            label:
              partyType === "supplier"
                ? ar
                  ? "له علينا رصيد مقدم"
                  : "Advance"
                : ar
                  ? "دائن (رصيد مقدم)"
                  : "Credit",
          },
          { value: "zero", label: ar ? "مُصفّر" : "Settled" },
        ],
      },
      {
        key: "has_phone",
        label: ar ? "رقم الجوال" : "Phone number",
        type: "select" as const,
        options: [
          { value: "yes", label: ar ? "لديه رقم" : "Has phone" },
          { value: "no", label: ar ? "بدون رقم" : "No phone" },
        ],
      },
      {
        key: "order",
        label: ar ? "ترتيب القائمة" : "List order",
        type: "select" as const,
        options: [
          { value: "balance-desc", label: ar ? "الرصيد: الأكبر" : "Balance: high" },
          { value: "balance-asc", label: ar ? "الرصيد: الأصغر" : "Balance: low" },
          { value: "name", label: ar ? "الاسم" : "Name" },
        ],
      },
    ],
    [ar, partyType],
  );

  const partyBalanceIndex = useMemo(() => parseNumberRange(partyIndex.balance), [partyIndex]);

  const filteredParties = useMemo<PartyOption[]>(() => {
    const state = typeof partyIndex.balance_state === "string" ? partyIndex.balance_state : "";
    const phone = typeof partyIndex.has_phone === "string" ? partyIndex.has_phone : "";
    const order = typeof partyIndex.order === "string" ? partyIndex.order : "";
    const list = partyList.filter((party) => {
      const balance = Number(party.balance ?? 0);
      if (!matchesNumberRange(balance, partyBalanceIndex)) return false;
      if (state === "positive" && !(balance > 0.005)) return false;
      if (state === "negative" && !(balance < -0.005)) return false;
      if (state === "zero" && Math.abs(balance) > 0.005) return false;
      if (phone === "yes" && !String(party.phone ?? "").trim()) return false;
      if (phone === "no" && String(party.phone ?? "").trim()) return false;
      return true;
    });
    if (order === "balance-desc")
      list.sort((a, b) => Number(b.balance ?? 0) - Number(a.balance ?? 0));
    else if (order === "balance-asc")
      list.sort((a, b) => Number(a.balance ?? 0) - Number(b.balance ?? 0));
    return list;
  }, [partyList, partyIndex, partyBalanceIndex]);

  const partyIndexActiveCount = Object.entries(partyIndex).filter(([key, value]) => {
    if (key === "order" || value == null || value === "") return false;
    if (typeof value === "object") return Boolean(value.from || value.to);
    return true;
  }).length;

  const filteredPartiesTotal = useMemo(
    () => filteredParties.reduce((sum, party) => sum + Number(party.balance ?? 0), 0),
    [filteredParties],
  );

  function applyPartyIndex(next: FilterValues) {
    setPartyIndex(next);
    setPartyIndexOpen(false);
  }

  // لا نبدّل الحساب المختار تلقائيًا بصمت عند تفعيل الفهرس — نحتفظ باختيار المستخدم ونُنبّهه فقط.
  const selectedOutsideIndex =
    partyType !== "cash" &&
    partyIndexActiveCount > 0 &&
    Boolean(partyId) &&
    !filteredParties.some((party) => party.id === partyId);

  // تصفير الفهرس عند الانتقال بين كشف العملاء والموردين.
  useEffect(() => {
    setPartyIndex({});
  }, [partyType]);

  const selectedAccountOptions = useMemo<PartyOption[]>(
    () =>
      filteredParties.map((party) => ({
        id: party.id,
        name: party.name,
        phone: party.phone,
        balance: party.balance,
      })),
    [filteredParties],
  );

  const treasuryPickerOptions = useMemo<TreasuryAccountOption[]>(
    () =>
      partyList.map((party) => ({
        id: party.id,
        name: party.name,
        kind: party.kind ?? "group",
        code: party.code,
        hint: party.hint,
        currency: party.currency,
        isDefault: party.isDefault,
      })),
    [partyList],
  );

  const statementFilterCount = (from || to ? 1 : 0) + (includeZero ? 1 : 0) + movementFilterCount;

  /** شرائح الفلاتر النشطة تحت صف الحساب — قابلة للإزالة فرديًا مثل سجلات المبيعات. */
  const statementFilterChips = useMemo(() => {
    const chips: { key: string; label: string; onRemove: () => void }[] = [];
    const remove = (key: string) => () =>
      applyRecordFilters({ ...recordFilters, [key]: key === "date" ? {} : undefined });
    if (from || to) {
      chips.push({
        key: "date",
        label: `${ar ? "التاريخ" : "Date"}: ${describeDateRange({ from, to }, lang)}`,
        onRemove: remove("date"),
      });
    }
    for (const def of filterDefinitions) {
      if (def.key === "date" || def.key === "include_zero") continue;
      const value = recordFilters[def.key];
      if (value == null || value === "") continue;
      let text = "";
      if (def.type === "number-range") {
        const range = parseNumberRange(value as FilterValues[string]);
        text = range ? describeNumberRange(range, ar) : "";
      } else if (typeof value === "string") {
        text = def.options?.find((option) => option.value === value)?.label ?? value;
      }
      if (text)
        chips.push({ key: def.key, label: `${def.label}: ${text}`, onRemove: remove(def.key) });
    }
    if (includeZero) {
      chips.push({
        key: "include_zero",
        label: ar ? "إظهار الحركات المسددة" : "Including settled",
        onRemove: remove("include_zero"),
      });
    }
    return chips;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordFilters, from, to, includeZero, ar, lang, kindOptions, paymentMethodOptions]);

  const selectedAccountLabel = ar
    ? partyType === "customer"
      ? "العميل"
      : partyType === "supplier"
        ? "المورد"
        : "الحساب"
    : partyType;

  return (
    <>
      <PageHeader
        title={
          ar
            ? partyType === "customer"
              ? "كشف حساب العملاء"
              : partyType === "supplier"
                ? "كشف حساب الموردين"
                : "كشف الصندوق والبنك"
            : partyType === "customer"
              ? "Customer Statements"
              : partyType === "supplier"
                ? "Supplier Statements"
                : "Cash & Bank Statement"
        }
        subtitle={
          ar
            ? "حركات الحساب والرصيد المتسلسل مع الطباعة والتصدير والمشاركة"
            : "Account movements and running balance with printing, export, and sharing"
        }
        actions={
          <div className="flex items-center gap-2">
            <>
              <Button
                onClick={handleShareStatement}
                variant="outline"
                size="sm"
                disabled={!isResultAligned || partyType === "cash"}
                className="h-8 gap-1.5 text-xs text-primary border-primary/30 hover:bg-primary/10 rounded-xl"
              >
                <Share2 className="h-3.5 w-3.5" />
                {ar ? "مشاركة الكشف" : "Share"}
              </Button>
              <Button
                onClick={handleExportCsv}
                variant="outline"
                size="sm"
                disabled={!isResultAligned}
                className="h-8 gap-1.5 text-xs text-emerald-500 border-emerald-500/30 hover:bg-emerald-500/10 rounded-xl"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {ar ? "تصدير CSV" : "CSV"}
              </Button>
              <Button
                onClick={handlePrintPDF}
                size="sm"
                disabled={!isResultAligned}
                className="h-8 gap-1.5 text-xs bg-primary rounded-xl"
              >
                <Printer className="h-3.5 w-3.5" />
                {ar ? "طباعة PDF فاخر" : "Print PDF"}
              </Button>
            </>
          </div>
        }
      />

      <div className="space-y-4">
        {/*
         * صف الحساب: القائمة الموحدة ممتدة على كامل عرض الحاوية، ثم الفهرس
         * (للعملاء والموردين) والفلترة والفرز في نهاية الصف بنفس أزرار السجلات.
         */}
        <div className="panel-elevated space-y-2 p-2.5 sm:p-3">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <div className="min-w-0 flex-1">
              {partyType === "customer" || partyType === "supplier" ? (
                <PartyPicker
                  kind={partyType}
                  options={selectedAccountOptions}
                  value={partyId}
                  onChange={setPartyId}
                  lang={lang}
                  label={selectedAccountLabel}
                  emptyLabel={
                    ar ? `اختر ${selectedAccountLabel}` : `Select ${selectedAccountLabel}`
                  }
                  className="h-10 w-full min-w-0"
                />
              ) : (
                <TreasuryAccountPicker
                  options={treasuryPickerOptions}
                  value={partyId}
                  onChange={setPartyId}
                  lang={lang}
                  loading={loadingParties && partyList.length === 0}
                />
              )}
            </div>

            {(partyType === "customer" || partyType === "supplier") && (
              <ToolbarAction
                label={ar ? "فهرس" : "Index"}
                icon={<ListFilter />}
                badge={partyIndexActiveCount > 0 ? filteredParties.length : 0}
                active={partyIndexOpen || partyIndexActiveCount > 0}
                onClick={() => setPartyIndexOpen(true)}
              />
            )}
            <ToolbarAction
              label={ar ? "فلترة" : "Filter"}
              icon={<FilterIcon />}
              badge={statementFilterCount}
              active={filtersOpen || statementFilterCount > 0}
              onClick={() => setFiltersOpen(true)}
              controls="statement-filter-panel"
            />
            <ToolbarAction
              label={ar ? "ترتيب" : "Sort"}
              icon={<ArrowDownUp />}
              active={sortOpen || sortValue !== "date-desc"}
              onClick={() => setSortOpen(true)}
              controls="statement-sort-panel"
            />
          </div>

          {statementFilterChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {statementFilterChips.map((chip) => (
                <span
                  key={chip.key}
                  className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/10 py-0.5 pe-1 ps-2.5 text-[11px] font-medium text-primary"
                >
                  {chip.label}
                  <button
                    type="button"
                    onClick={chip.onRemove}
                    aria-label={ar ? `إزالة ${chip.label}` : `Remove ${chip.label}`}
                    className="grid size-4 place-items-center rounded-full transition-colors hover:bg-primary/25"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={resetOptions}
                className="rounded-full px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-3 hover:text-foreground"
              >
                {ar ? "مسح الكل" : "Clear all"}
              </button>
            </div>
          )}
        </div>

        {partyIndexActiveCount > 0 && partyType !== "cash" && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2 text-[11px]">
            <ListFilter className="h-3.5 w-3.5 text-primary" />
            <span className="font-semibold text-foreground">
              {ar
                ? `${filteredParties.length} من ${partyList.length} ${partyType === "customer" ? "عميل" : "مورد"} مطابق للفهرس`
                : `${filteredParties.length} of ${partyList.length} accounts match`}
            </span>
            {partyBalanceIndex && (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-primary">
                {describeNumberRange(partyBalanceIndex, ar)}
              </span>
            )}
            <span className="text-muted-foreground">
              {ar ? "إجمالي أرصدتهم:" : "Total balance:"}{" "}
              <b className="font-mono text-foreground">
                <Ltr>{money(filteredPartiesTotal)}</Ltr>
              </b>
            </span>
            {filteredParties.length === 0 && (
              <span className="text-amber-700">
                {ar
                  ? "لا توجد حسابات مطابقة — عدّل الفهرس."
                  : "No matching accounts — adjust the index."}
              </span>
            )}
            {selectedOutsideIndex && (
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-amber-700 font-semibold">
                {ar
                  ? "الحساب المعروض حاليًا خارج نطاق الفهرس النشط"
                  : "Currently selected account is outside the active index"}
              </span>
            )}
            <button
              type="button"
              onClick={() => setPartyIndex({})}
              className="ms-auto font-bold text-primary hover:underline"
            >
              {ar ? "إلغاء الفهرس" : "Clear index"}
            </button>
          </div>
        )}

        {/* بطاقات الإجماليات الأربع — بعناوين سياقية صحيحة لكل نوع حساب */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <VortexMetricCard
            animateValue
            tinted
            loading={Boolean(partyId) && isLoading}
            title={ar ? "إجمالي الحركات" : "Total movements"}
            value={rawRows.length}
            type="count"
            subtitle={ar ? "عملية دفترية في الكشف" : "ledger entries in statement"}
            icon={<Activity className="text-sky-500" />}
            tone="info"
          />
          <VortexMetricCard
            animateValue
            tinted
            loading={Boolean(partyId) && isLoading}
            title={ar ? "إجمالي المدين" : "Total debit"}
            value={totalDebit}
            type="currency"
            currency={currencySymbol}
            subtitle={
              partyType === "customer"
                ? ar
                  ? "مبيعات / عليه لنا"
                  : "Sales / owed to us"
                : partyType === "supplier"
                  ? ar
                    ? "سدادات ومرتجعات / لنا عنده"
                    : "Payments & returns"
                  : ar
                    ? "وارد (تحصيلات/إيداعات)"
                    : "Inflows"
            }
            icon={<ArrowDownCircle className="text-rose-500" />}
            tone="danger"
          />
          <VortexMetricCard
            animateValue
            tinted
            loading={Boolean(partyId) && isLoading}
            title={ar ? "إجمالي الدائن" : "Total credit"}
            value={totalCredit}
            type="currency"
            currency={currencySymbol}
            subtitle={
              partyType === "customer"
                ? ar
                  ? "تحصيلات ومرتجعات / له علينا"
                  : "Collections & returns"
                : partyType === "supplier"
                  ? ar
                    ? "مشتريات / علينا له"
                    : "Purchases / payable"
                  : ar
                    ? "صادر (مدفوعات/مصروفات)"
                    : "Outflows"
            }
            icon={<ArrowUpCircle className="text-emerald-500" />}
            tone="success"
          />
          <VortexMetricCard
            animateValue
            tinted
            loading={Boolean(partyId) && isLoading}
            title={ar ? "الرصيد الختامي" : "Closing balance"}
            value={closingBalance}
            type="currency"
            currency={currencySymbol}
            subtitle={ar ? "الرصيد بعد آخر حركة" : "Balance after latest movement"}
            icon={<WalletCards className="text-primary" />}
            tone="default"
            highlight
          />
        </div>

        {isResultAligned && result ? (
          <StatementAccountInsights
            result={result}
            entityType={partyType}
            lang={ar ? "ar" : "en"}
            currencySymbol={currencySymbol}
          />
        ) : null}

        {partialData && warnings.length > 0 && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-3.5 py-2.5 text-[11px] text-amber-800 dark:text-amber-200 space-y-1">
            <div className="font-bold">
              {ar
                ? "تنبيه: تم عرض الكشف ببيانات جزئية في أحد المصادر المساندة:"
                : "Warning: partial data in one or more supporting sources:"}
            </div>
            <ul className="list-disc ps-4 space-y-0.5">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {isResultAligned && result?.integrity.hasGap && (
          <StatementIntegrityBadge
            integrity={result.integrity}
            variant="panel"
            customerId={partyType === "customer" ? partyId : undefined}
            onReconciled={() => void refetch()}
          />
        )}
        {from && to && from > to && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-3.5 py-2 text-[11px] text-amber-700">
            {ar
              ? "تاريخ البداية بعد تاريخ النهاية — سيظهر الكشف فارغًا."
              : "Start date is after end date — the statement will be empty."}
          </div>
        )}

        <RecordsFilterPanel
          open={partyIndexOpen}
          onClose={() => setPartyIndexOpen(false)}
          definitions={partyIndexDefinitions}
          values={partyIndex}
          onSubmit={applyPartyIndex}
          title={
            ar ? (partyType === "customer" ? "فهرس العملاء" : "فهرس الموردين") : "Accounts index"
          }
        />
        <RecordsFilterPanel
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          definitions={filterDefinitions}
          values={recordFilters}
          onSubmit={(next) => {
            applyRecordFilters(next);
            setFiltersOpen(false);
          }}
          title={ar ? "تصفية الكشف" : "Filter statement"}
          settingsScope={STATEMENT_FILTER_SETTINGS_SCOPE}
          dateRangeControl={(value, setValue) => {
            const range = typeof value === "object" && value ? value : {};
            return (
              <StatementDateControls
                from={range.from ?? ""}
                to={range.to ?? ""}
                lang={lang}
                embedded
                onChange={(next) =>
                  setValue({
                    from: next.from || undefined,
                    to: next.to || undefined,
                    preset: matchDatePreset(next.from, next.to) ?? undefined,
                  })
                }
              />
            );
          }}
        />
        <RecordsSortPanel
          open={sortOpen}
          onClose={() => setSortOpen(false)}
          options={STATEMENT_SORT_OPTIONS}
          value={sortValue}
          onSubmit={(value) => {
            setSortValue(value);
            const [field, direction] = value.split("-");
            const nextField = field as StatementSortField;
            setSortField(nextField);
            setSortDirection(direction === "asc" ? "asc" : "desc");
            setSortOpen(false);
          }}
          title={ar ? "ترتيب الحركات" : "Sort movements"}
        />
        {/*
         * الجدول يظهر دائمًا بشكله الرسمي (رأس الأعمدة + شريط البحث والتصفية
         * السريعة) كما في سجل المبيعات: قبل اختيار الحساب تظهر رسالة توجيه داخل
         * الجدول، وأثناء التحميل يرسم `RecordsView` هيكل الأعمدة نفسه.
         */}
        {
          <>
            {(movementFilterCount > 0 || quickFilter !== "all" || deferredSearch.trim()) &&
              rawRows.length > 0 && (
                <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border/60 bg-muted/30 px-3.5 py-2 text-[11px] text-muted-foreground">
                  <span className="font-semibold text-foreground">
                    {ar
                      ? `${statementRows.length} من ${rawRows.length} حركة مطابقة`
                      : `${statementRows.length} of ${rawRows.length} movements`}
                  </span>
                  <span>
                    {ar ? "مدين المعروض:" : "Shown debit:"}{" "}
                    <b className="font-mono text-foreground">
                      <Ltr>{money(filteredTotals.debit)}</Ltr>
                    </b>
                  </span>
                  <span>
                    {ar ? "دائن المعروض:" : "Shown credit:"}{" "}
                    <b className="font-mono text-foreground">
                      <Ltr>{money(filteredTotals.credit)}</Ltr>
                    </b>
                  </span>
                </div>
              )}
            <RecordsView
              rows={partyId ? visibleRows : []}
              getRowId={(row) => row.id}
              viewMode="table"
              columns={recordColumns}
              sort={controlledSort}
              onSortChange={setSortFromTable}
              loading={Boolean(partyId) && isLoading}
              error={isError ? error : null}
              onRetry={() => void refetch()}
              minWidth={720}
              refreshing={isFilterPending}
              infinite
              hasMore={visibleRows.length < statementRows.length}
              onLoadMore={() =>
                setVisibleCount((count) =>
                  Math.min(count + STATEMENT_PAGE_SIZE, statementRows.length),
                )
              }
              pageSize={STATEMENT_PAGE_SIZE}
              totalCount={statementRows.length}
              onRowClick={(row) => setDetailEntry(row)}
              empty={
                partyId
                  ? {
                      title: ar ? "لا توجد حركات في الكشف" : "No statement movements",
                      description: ar
                        ? "جرّب تغيير الفترة أو الحساب المحدد."
                        : "Try changing the period or selected account.",
                    }
                  : {
                      title: ar
                        ? `اختر ${selectedAccountLabel} لعرض كشف الحساب`
                        : `Select a ${selectedAccountLabel} to view its statement`,
                      description: ar
                        ? "لا يتم اختيار أي حساب تلقائيًا لضمان عزل البيانات وعرض كشف الحساب الصحيح فقط."
                        : "No account is auto-selected to ensure strict single-entity isolation.",
                    }
              }
              toolbar={
                <RecordsToolbar
                  sticky={false}
                  searchValue={tableSearch}
                  onSearchChange={setTableSearch}
                  searchPlaceholder={
                    ar ? "ابحث في رقم المرجع أو البيان" : "Search reference or description"
                  }
                  resultCount={statementRows.length}
                  hideFilter
                  columns={statementColumnDefs}
                  columnVisibility={visibleColumns}
                  onToggleColumn={(key) =>
                    setVisibleColumns((current) => ({
                      ...current,
                      [key]: !visibleColumns[key as StatementFieldKey],
                    }))
                  }
                  onResetColumns={() => setVisibleColumns({})}
                >
                  <QuickFilterBar
                    value={quickFilter}
                    onChange={setQuickFilter}
                    ariaLabel={ar ? "تصفية الحركات السريعة" : "Quick movement filters"}
                    items={[
                      {
                        id: "all",
                        label: ar ? "الكل" : "All",
                        count: rawRows.length,
                        tone: "primary",
                      },
                      {
                        id: "debit",
                        label:
                          partyType === "customer"
                            ? ar
                              ? "مدين (فواتير)"
                              : "Debit (Sales)"
                            : partyType === "supplier"
                              ? ar
                                ? "مدين (سدادات)"
                                : "Debit (Payments)"
                              : ar
                                ? "وارد"
                                : "Incoming",
                        count: rawRows.filter((row) => row.debit > 0).length,
                        tone: "success",
                      },
                      {
                        id: "credit",
                        label:
                          partyType === "customer"
                            ? ar
                              ? "دائن (سدادات)"
                              : "Credit (Payments)"
                            : partyType === "supplier"
                              ? ar
                                ? "دائن (فواتير)"
                                : "Credit (Purchases)"
                              : ar
                                ? "صادر"
                                : "Outgoing",
                        count: rawRows.filter((row) => row.credit > 0).length,
                        tone: "warning",
                      },
                    ]}
                  />
                </RecordsToolbar>
              }
            />
          </>
        }
      </div>

      {/* تفاصيل القيد المنبثقة */}
      <StatementEntryDetails
        entry={detailEntry}
        entityType={partyType}
        onClose={() => setDetailEntry(null)}
      />

      {/* نافذة مشاركة الكشف */}
      {shareContext && activeParty && (
        <DocumentShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          title={ar ? "مشاركة كشف الحساب" : "Share Statement"}
          documentType="statement"
          customer={{
            id: activeParty.id,
            name: activeParty.name,
            phone: activeParty.phone ?? null,
            balance: Number(activeParty.balance ?? closingBalance),
            hasLedgerActivity: statementRows.length > 0,
          }}
          statement={shareContext}
          onPrintPdf={handlePrintPDF}
          onExportExcel={handleExportCsv}
        />
      )}

      <CustomerFormDialog
        open={customerFormOpen}
        onClose={() => setCustomerFormOpen(false)}
        onSaved={(record: CustomerRecord) => {
          setPartyList((current) => [...current, record]);
          setPartyId(record.id);
          setCustomerFormOpen(false);
        }}
      />
      <SupplierFormDialog
        open={supplierFormOpen}
        onClose={() => setSupplierFormOpen(false)}
        onSaved={(record: SupplierRecord) => {
          setPartyList((current) => [...current, record]);
          setPartyId(record.id);
          setSupplierFormOpen(false);
        }}
      />
    </>
  );
}
