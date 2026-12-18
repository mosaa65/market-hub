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
  Loader2,
  Printer,
  Eye,
  Share2,
  ArrowDownUp,
  ArrowUp,
  ArrowDown,
  ChevronsUpDown,
  Activity,
  ArrowDownCircle,
  ArrowUpCircle,
  WalletCards,
  ListFilter,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useStatement } from "@/hooks/use-statement";
import { toDateKey } from "@/lib/time/business-date";
import { useStatementSettings } from "@/lib/statements/settings";
import { printStatementDocument } from "@/lib/statements/print";
import { exportStatementToCsv, statementFilename } from "@/lib/statements/export";
import { Ltr } from "@/components/ltr-value";
import { fmtAmount, fmtOrDash } from "@/lib/statements/format";
import { directionLabel } from "@/lib/statements/format";
import {
  paymentMethodLabel as paymentMethodLabelFromCatalog,
  paymentUiText,
} from "@/lib/payments/payment-methods";
import { kindLabel } from "@/lib/statements/engine";
import {
  DEFAULT_COMPANY_INFO,
  resolveCurrencySymbol,
  type StatementCompanyInfo,
} from "@/lib/statements/company";
import {
  StatementIntegrityBadge,
  SourceBadge,
} from "@/components/statements/statement-integrity-badge";
import { CASH_ENTITY_ID, treasuryEntityId } from "@/lib/statements/adapters/cash";
import { useCashboxes } from "@/hooks/use-cashboxes";
import type { StatementFieldKey, StatementTransaction } from "@/lib/statements/types";
import {
  ReportFilterMenu,
  type ReportFilterPreset,
  type ReportFilterValues,
} from "@/components/statements/report-filter-menu";
import { ColumnVisibilityMenu } from "@/components/statements/column-visibility-menu";
import { StatementEntryDetails } from "@/components/statements/entry-details";
import { StatementDateControls } from "@/components/statements/statement-date-controls";
import { money } from "@/lib/format";
import { toast } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { PartyPicker } from "@/components/commerce/party-picker";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsSkeleton } from "@/components/ui/records-states";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import type { FilterValues } from "@/components/ui/table-toolbar";
import {
  describeNumberRange,
  matchesNumberRange,
  parseNumberRange,
} from "@/lib/records/number-range";
import type { ColumnDefinition } from "@/lib/records/column-registry";
import { DocumentShareDialog } from "@/components/communication";
import { statementToContext } from "@/lib/communication";
import {
  DEFAULT_REPORT_PREFERENCES,
  getReportPreferences,
  saveReportPreferences,
} from "@/lib/statements/local-storage";
import { reportTypeForEntity, type ReportType } from "@/lib/statements/report-registry";
import { SearchInput } from "@/components/ui/search-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { VortexDateBadge } from "@/components/vortex-ui";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { dateOnlyIso } from "@/lib/time/business-date";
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
}

const STATEMENT_COLUMN_DEFINITIONS: ColumnDefinition[] = [
  {
    key: "index",
    labelAr: "م",
    labelEn: "#",
    defaultVisible: true,
    groupAr: "الحركة",
    groupEn: "Movement",
  },
  {
    key: "date",
    labelAr: "العملية والتاريخ",
    labelEn: "Operation & date",
    defaultVisible: true,
    essential: true,
    groupAr: "الحركة",
    groupEn: "Movement",
  },
  {
    key: "reference",
    labelAr: "المرجع",
    labelEn: "Reference",
    defaultVisible: true,
    groupAr: "الحركة",
    groupEn: "Movement",
  },
  {
    key: "kind",
    labelAr: "نوع الحركة",
    labelEn: "Type",
    defaultVisible: true,
    groupAr: "الحركة",
    groupEn: "Movement",
  },
  {
    key: "description",
    labelAr: "البيان",
    labelEn: "Description",
    defaultVisible: true,
    essential: true,
    groupAr: "الحركة",
    groupEn: "Movement",
  },
  {
    key: "debit",
    labelAr: "مدين",
    labelEn: "Debit",
    defaultVisible: true,
    groupAr: "المبالغ",
    groupEn: "Amounts",
  },
  {
    key: "credit",
    labelAr: "دائن",
    labelEn: "Credit",
    defaultVisible: true,
    groupAr: "المبالغ",
    groupEn: "Amounts",
  },
  {
    key: "balance",
    labelAr: "الرصيد",
    labelEn: "Balance",
    defaultVisible: true,
    essential: true,
    groupAr: "المبالغ",
    groupEn: "Amounts",
  },
  {
    key: "paymentMethod",
    labelAr: "طريقة الدفع",
    labelEn: "Payment method",
    defaultVisible: true,
    groupAr: "تفاصيل إضافية",
    groupEn: "Additional details",
  },
];

const STATEMENT_SORT_OPTIONS = [
  { value: "date-desc", label: "التاريخ: الأحدث أولاً" },
  { value: "date-asc", label: "التاريخ: الأقدم أولاً" },
  { value: "debit-desc", label: "المدين: الأكبر أولاً" },
  { value: "credit-desc", label: "الدائن: الأكبر أولاً" },
  { value: "balance-desc", label: "الرصيد: الأكبر أولاً" },
];

function periodPresets() {
  const today = new Date();
  const iso = toDateKey;
  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const startOfYear = new Date(today.getFullYear(), 0, 1);
  const daysAgo = (n: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() - n);
    return d;
  };
  return [
    { key: "all", ar: "الكل", en: "All", from: "", to: "" },
    { key: "m30", ar: "30 يوم", en: "30d", from: iso(daysAgo(30)), to: iso(today) },
    { key: "m90", ar: "90 يوم", en: "90d", from: iso(daysAgo(90)), to: iso(today) },
    { key: "ytd", ar: "هذه السنة", en: "YTD", from: iso(startOfYear), to: iso(today) },
    { key: "month", ar: "هذا الشهر", en: "This month", from: iso(startOfMonth), to: iso(today) },
  ];
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** هل يصلح المعرّف لنوع الكشف؟ يمنع إرسال معرّف الصندوق كمعرّف مورد/عميل. */
function isPartyIdValidFor(type: "customer" | "supplier" | "cash", id: string): boolean {
  if (!id) return false;
  if (type === "cash") return id.startsWith("treasury:") || id === CASH_ENTITY_ID;
  return UUID_PATTERN.test(id);
}

export function StatementPage() {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const LEGACY_PANEL = false;
  const searchParams = Route.useSearch();
  const { entityType: partyType } = Route.useParams();
  const { settings } = useStatementSettings();
  const { activeCashboxes } = useCashboxes();
  const savedPreferences = useMemo(() => getReportPreferences(), []);
  const queryClient = useQueryClient();

  // مسار كل نوع كشف هو مصدر الحقيقة؛ لا تختلط الأنواع في شاشة واحدة.
  // المعرّف المحفوظ يخص نوع الكشف الذي حُفظ فيه فقط؛ كان معرّف الصندوق
  // («treasury:...») يتسرّب إلى كشف الموردين فيُرسل كـ supplier_id ويفشل الطلب.
  const savedEntityId = savedPreferences.entityType === partyType ? savedPreferences.entityId : "";
  const [partyId, setPartyId] = useState<string>(
    searchParams.entityId ?? searchParams.customerId ?? savedEntityId ?? "",
  );
  // نفس المكوّن يُعاد استخدامه عند التنقل بين /statements/customer و supplier و cash،
  // فنصفّر الاختيار عند تغيّر النوع حتى لا يُستخدم معرّف نوع آخر.
  const [lastPartyType, setLastPartyType] = useState(partyType);
  if (lastPartyType !== partyType) {
    setLastPartyType(partyType);
    setPartyId(searchParams.entityId ?? "");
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
  const [sortField, setSortField] = useState<"date" | "debit" | "credit" | "balance">("date");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [sortOpen, setSortOpen] = useState(false);
  const [sortValue, setSortValue] = useState("date-desc");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [quickFilter, setQuickFilter] = useState("all");
  const [recordFilters, setRecordFilters] = useState<
    Record<string, string | { from?: string; to?: string } | undefined>
  >(() => ({
    date: {
      from: savedPreferences.from || undefined,
      to: savedPreferences.to || undefined,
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
  const [visibleColumns, setVisibleColumns] = useState<Record<StatementFieldKey, boolean>>({
    index: true,
    date: true,
    reference: true,
    kind: true,
    description: true,
    debit: true,
    credit: true,
    balance: true,
    paymentMethod: true,
    ...savedPreferences.visibleColumns,
  });

  useEffect(() => {
    saveReportPreferences({
      reportType: reportTypeForEntity(partyType),
      entityType: partyType,
      entityId: partyId,
      from,
      to,
      preset: activePreset,
      includeZeroRows: includeZero,
      visibleColumns,
    });
  }, [partyType, partyId, from, to, activePreset, includeZero, visibleColumns]);

  // جلب أطراف الحسابات
  useEffect(() => {
    let cancelled = false;

    async function loadParties() {
      if (partyType === "cash") {
        const mainCashbox = activeCashboxes.find((box) => box.is_default) ?? activeCashboxes[0];
        const treasuryOptions: PartyOption[] = [
          {
            id: treasuryEntityId("cashbox", mainCashbox?.id ?? "none"),
            name: mainCashbox
              ? ar
                ? `${paymentUiText("defaultTill", "ar")} — ${mainCashbox.name_ar}`
                : `Main cashbox — ${mainCashbox.name_en || mainCashbox.name_ar}`
              : ar
                ? `${paymentUiText("defaultTill", "ar")} (غير مسجل)`
                : "Main cashbox (not configured)",
          },
          {
            id: "treasury:group:bank",
            name: ar ? "حساب البنوك" : "Bank account",
          },
          {
            id: "treasury:group:wallet",
            name: ar ? "حساب المحافظ" : "Wallet account",
          },
        ];
        setPartyList(treasuryOptions);
        const preferred = searchParams.entityId ?? savedEntityId;
        // كما في فروع العملاء والموردين: نحفظ اختيار المستخدم الحالي إن كان سليماً.
        setPartyId((current) => {
          if (current && treasuryOptions.some((option) => option.id === current)) return current;
          if (preferred && treasuryOptions.some((option) => option.id === preferred))
            return preferred;
          return treasuryOptions[0].id;
        });
        return;
      }

      setLoadingParties(true);
      /*
       * لا نصفّر `partyId` هنا.
       *
       * كان `setPartyId("")` يُنفَّذ في كل مرة يعاد فيها تشغيل الأثر، فيمسح
       * الاختيار الذي اختاره المستخدم للتو ويُعيد اختيار «أول طرف» تلقائياً —
       * فيبدو المكوّن كأنه يرجف ولا يحفظ الاختيار. الاختيار يُثبَّت مرة واحدة
       * عند التحميل فقط، أو يبقى كما هو إن كان لا يزال موجوداً في القائمة.
       */
      setDetailEntry(null);
      const table = partyType === "customer" ? "customers" : "suppliers";
      try {
        // نفس منطق الكاش في سجلات العملاء والمبيعات: React Query بمفتاح النوع
        // و staleTime، فلا يُعاد جلب القائمة عند التنقل بين الكشوفات.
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
        setPartyList(list);

        const deepLink =
          partyType === "customer"
            ? (searchParams.customerId ?? searchParams.entityId)
            : searchParams.entityId;

        // نحترم اختيار المستخدم الحالي إن كان لا يزال موجوداً في القائمة.
        setPartyId((current) => {
          if (current && list.some((p) => p.id === current)) return current;
          if (deepLink && list.some((p) => p.id === deepLink)) return deepLink;
          return list[0]?.id ?? "";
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
    searchParams.customerId,
    searchParams.entityId,
    savedEntityId,
    ar,
    queryClient,
  ]);

  // استدعاء محرك كشف الحساب
  const { result, layout, company, isLoading, isError, error, hasSourceData, derived, refetch } =
    useStatement({
      entityType: partyType,
      entityId: partyId,
      from: from || null,
      to: to || null,
      includeZeroRows: includeZero,
      enabled: isPartyIdValidFor(partyType, partyId),
    });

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
  const rawRows = result?.transactions ?? [];

  // تصفية وفرز الحركات
  const statementRows = useMemo(() => {
    let rows = [...rawRows];

    if (tableSearch.trim()) {
      const q = tableSearch.toLowerCase().trim();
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

    rows.sort((a, b) => {
      if (sortField === "date") {
        const t1 = new Date(a.occurredAt).getTime();
        const t2 = new Date(b.occurredAt).getTime();
        return sortDirection === "asc" ? t1 - t2 : t2 - t1;
      }
      if (sortField === "debit") {
        const v1 = a.debit ?? 0;
        const v2 = b.debit ?? 0;
        return sortDirection === "asc" ? v1 - v2 : v2 - v1;
      }
      if (sortField === "credit") {
        const v1 = a.credit ?? 0;
        const v2 = b.credit ?? 0;
        return sortDirection === "asc" ? v1 - v2 : v2 - v1;
      }
      if (sortField === "balance") {
        return sortDirection === "asc"
          ? a.runningBalance - b.runningBalance
          : b.runningBalance - a.runningBalance;
      }
      return 0;
    });

    return rows;
  }, [rawRows, tableSearch, sortField, sortDirection, partyType, lang, quickFilter]);
  const toggleSort = (field: "date" | "debit" | "credit" | "balance") => {
    if (sortField === field) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("desc");
    }
  };

  const filterDefinitions = [
    { key: "date", label: ar ? "التاريخ" : "Date", type: "date-range" as const },
    {
      key: "include_zero",
      label: ar ? "إظهار الحركات المسددة" : "Include settled movements",
      type: "boolean" as const,
    },
  ];

  /** تطبيق فترة من مكوّن التاريخ أو من فترة لوحة التحكم، مع مزامنة شيت الفلترة. */
  function applyDateRange(next: { from: string; to: string; preset: string }) {
    setFrom(next.from);
    setTo(next.to);
    setActivePreset(next.preset);
    setRecordFilters((current) => ({
      ...current,
      date: { from: next.from || undefined, to: next.to || undefined },
    }));
  }

  function applyRecordFilters(next: typeof recordFilters) {
    setRecordFilters(next);
    const dateRange = next.date;
    if (dateRange && typeof dateRange === "object") {
      setFrom(dateRange.from ?? "");
      setTo(dateRange.to ?? "");
      setActivePreset("custom");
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
  }

  function handlePrintPDF() {
    if (!result || !layout || !company) return;
    printStatementDocument({
      result,
      layout,
      lang,
      currencySymbol,
      company: company as StatementCompanyInfo,
      includeOpeningRow: layout.showOpeningRow,
    });
  }

  function handleExportCsv() {
    if (!result || !layout) return;
    exportStatementToCsv({
      result,
      layout,
      lang,
      filename: statementFilename(result, lang),
      currencySymbol,
    });
    toast.success(ar ? "تم تصدير الملف (CSV)" : "File exported (CSV)");
  }

  const activeParty = useMemo(
    () => partyList.find((p) => p.id === partyId) ?? null,
    [partyList, partyId],
  );

  const shareContext = useMemo(() => {
    if (!result || partyType === "cash") return null;
    return statementToContext(result);
  }, [partyType, result]);

  function handleShareStatement() {
    if (!result) return;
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

  const alignClass = (align: "start" | "center" | "end") =>
    align === "end" ? "text-end" : align === "center" ? "text-center" : "text-start";

  const columns = (layout?.columns ?? []).filter((column) => visibleColumns[column.key]);
  const columnOptions = (layout?.columns ?? []).map((column) => ({
    key: column.key,
    label: column.label,
  }));

  const renderCell = (row: StatementTransaction, key: StatementFieldKey): React.ReactNode => {
    switch (key) {
      case "index":
        return <Ltr className="font-mono text-xs text-muted-foreground">{row.index}</Ltr>;
      case "date":
        return (
          <div className="flex min-w-[10.5rem] flex-col items-start gap-1">
            <Ltr className="font-mono text-xs font-bold text-primary">{row.reference ?? "—"}</Ltr>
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
        return <Ltr className="font-mono text-rose-500 font-bold">{fmtOrDash(row.debit)}</Ltr>;
      case "credit":
        return <Ltr className="font-mono text-emerald-500 font-bold">{fmtOrDash(row.credit)}</Ltr>;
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
      default:
        return "—";
    }
  };

  const recordColumns: DataTableColumn<StatementTransaction>[] = columns.map((column) => ({
    key: column.key,
    header: column.label,
    align: column.align,
    width: column.width,
    sortable: ["date", "debit", "credit", "balance"].includes(column.key),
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

  // إن أخرج الفهرس الطرفَ الحالي من القائمة ننتقل لأول طرف مطابق.
  useEffect(() => {
    if (partyType === "cash" || partyIndexActiveCount === 0) return;
    if (filteredParties.length === 0) return;
    if (!filteredParties.some((party) => party.id === partyId)) {
      setPartyId(filteredParties[0].id);
    }
  }, [filteredParties, partyId, partyType, partyIndexActiveCount]);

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
                disabled={!result || partyType === "cash"}
                className="h-8 gap-1.5 text-xs text-primary border-primary/30 hover:bg-primary/10 rounded-xl"
              >
                <Share2 className="h-3.5 w-3.5" />
                {ar ? "مشاركة الكشف" : "Share"}
              </Button>
              <Button
                onClick={handleExportCsv}
                variant="outline"
                size="sm"
                disabled={!result}
                className="h-8 gap-1.5 text-xs text-emerald-500 border-emerald-500/30 hover:bg-emerald-500/10 rounded-xl"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {ar ? "تصدير CSV" : "CSV"}
              </Button>
              <Button
                onClick={handlePrintPDF}
                size="sm"
                disabled={!result}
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
        {/* بطاقة اختيار الحساب — بنفس مساحة التحكم الموحدة في صفحات السجلات */}
        <div className="panel-elevated flex flex-wrap items-center gap-3 p-3 sm:p-4">
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2.5 sm:w-auto sm:flex-1">
            {/* قائمة منسدلة لاختيار الطرف */}
            {partyType !== "cash" || partyList.length > 0 ? (
              partyType === "customer" || partyType === "supplier" ? (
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
                  className="h-10 min-w-0 flex-1 sm:min-w-[13rem] sm:max-w-md lg:max-w-lg"
                />
              ) : (
                <Select value={partyId} onValueChange={setPartyId}>
                  <SelectTrigger className="h-10 w-full min-w-0 text-xs font-medium bg-surface rounded-xl border-border/80 shadow-sm sm:w-[15rem] lg:w-[18rem]">
                    <SelectValue
                      placeholder={
                        loadingParties ? t("common.loading") : ar ? "اختر الحساب" : "Select account"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent className="max-h-[300px]">
                    {partyList.map((party) => (
                      <SelectItem key={party.id} value={party.id}>
                        {party.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )
            ) : null}

            {(partyType === "customer" || partyType === "supplier") && (
              <Button
                type="button"
                variant={partyIndexActiveCount > 0 ? "default" : "outline"}
                size="sm"
                onClick={() => setPartyIndexOpen(true)}
                className="relative h-9 shrink-0 gap-1.5 rounded-full px-3 text-[11px] font-bold"
                title={ar ? "فهرسة الحسابات حسب الرصيد" : "Index accounts by balance"}
              >
                <ListFilter className="h-3.5 w-3.5" />
                <span>{ar ? "فهرس" : "Index"}</span>
                {partyIndexActiveCount > 0 && (
                  <span className="grid min-w-4 place-items-center rounded-full bg-background/90 px-1 font-mono text-[10px] text-primary">
                    {filteredParties.length}
                  </span>
                )}
              </Button>
            )}

            {/* مكوّن التاريخ بجانب منتقي الطرف + زر فترة لوحة التحكم */}
            <StatementDateControls from={from} to={to} lang={lang} onChange={applyDateRange} />
          </div>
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
            <button
              type="button"
              onClick={() => setPartyIndex({})}
              className="ms-auto font-bold text-primary hover:underline"
            >
              {ar ? "إلغاء الفهرس" : "Clear index"}
            </button>
          </div>
        )}

        {/* بطاقات الإجماليات الأربع — نفس VortexMetricCard المستخدمة في المبيعات */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <VortexMetricCard
            title={ar ? "إجمالي الحركات" : "Total movements"}
            value={rawRows.length}
            type="count"
            subtitle={ar ? "عملية في الكشف" : "operations in statement"}
            icon={<Activity className="text-sky-500" />}
            tone="info"
          />
          <VortexMetricCard
            title={ar ? "إجمالي المدين" : "Total debit"}
            value={totalDebit}
            type="currency"
            currency={currencySymbol}
            subtitle={ar ? "المبالغ الواردة" : "Incoming amounts"}
            icon={<ArrowDownCircle className="text-rose-500" />}
            tone="danger"
          />
          <VortexMetricCard
            title={ar ? "إجمالي الدائن" : "Total credit"}
            value={totalCredit}
            type="currency"
            currency={currencySymbol}
            subtitle={ar ? "المبالغ الصادرة" : "Outgoing amounts"}
            icon={<ArrowUpCircle className="text-emerald-500" />}
            tone="success"
          />
          <VortexMetricCard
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

        {/* شريط الأدوات القديم؛ الشريط الفعلي موحد أدناه ضمن RecordsView. */}
        {LEGACY_PANEL && (
          <div className="hidden flex-wrap items-center justify-between gap-2.5">
            <div className="flex-1 min-w-[220px] max-w-md">
              <SearchInput
                value={tableSearch}
                onValueChange={setTableSearch}
                placeholder={
                  ar
                    ? "ابحث في حركات الكشف (رقم الفاتورة، السند، البيان...) (/)"
                    : "Search statement records... (/)"
                }
                resultCountText={
                  statementRows.length !== rawRows.length
                    ? `${statementRows.length}/${rawRows.length}`
                    : String(statementRows.length)
                }
                enableSlashShortcut
                containerClassName="w-full"
              />
            </div>

            <div className="flex items-center gap-2">
              {/* قائمة الفرز المنسدلة */}
              <Popover open={sortOpen} onOpenChange={setSortOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant={
                      sortField !== "date" || sortDirection !== "desc" ? "default" : "outline"
                    }
                    size="sm"
                    className={cn(
                      "h-8 gap-1.5 px-2.5 text-xs rounded-xl",
                      sortField !== "date" && "bg-primary text-primary-foreground",
                    )}
                  >
                    <ArrowDownUp className="h-3.5 w-3.5" />
                    <span>{ar ? "ترتيب" : "Sort"}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-[200px] p-1.5">
                  <div className="border-b border-border/60 px-2 py-1.5 text-xs font-semibold">
                    {ar ? "خيارات الترتيب" : "Sort options"}
                  </div>
                  <div className="space-y-0.5 pt-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setSortField("date");
                        setSortDirection("desc");
                        setSortOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-2 py-1.5 transition hover:bg-surface-2",
                        sortField === "date" &&
                          sortDirection === "desc" &&
                          "font-semibold text-primary",
                      )}
                    >
                      <span>{ar ? "التاريخ: الأحدث أولاً" : "Date: Newest"}</span>
                      {sortField === "date" && sortDirection === "desc" && "✓"}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSortField("date");
                        setSortDirection("asc");
                        setSortOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-2 py-1.5 transition hover:bg-surface-2",
                        sortField === "date" &&
                          sortDirection === "asc" &&
                          "font-semibold text-primary",
                      )}
                    >
                      <span>{ar ? "التاريخ: الأقدم أولاً" : "Date: Oldest"}</span>
                      {sortField === "date" && sortDirection === "asc" && "✓"}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSortField("debit");
                        setSortDirection("desc");
                        setSortOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-2 py-1.5 transition hover:bg-surface-2",
                        sortField === "debit" &&
                          sortDirection === "desc" &&
                          "font-semibold text-primary",
                      )}
                    >
                      <span>{ar ? "المدين: الأكبر أولاً" : "Debit: Highest"}</span>
                      {sortField === "debit" && sortDirection === "desc" && "✓"}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSortField("credit");
                        setSortDirection("desc");
                        setSortOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-2 py-1.5 transition hover:bg-surface-2",
                        sortField === "credit" &&
                          sortDirection === "desc" &&
                          "font-semibold text-primary",
                      )}
                    >
                      <span>{ar ? "الدائن: الأكبر أولاً" : "Credit: Highest"}</span>
                      {sortField === "credit" && sortDirection === "desc" && "✓"}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSortField("balance");
                        setSortDirection("desc");
                        setSortOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-2 py-1.5 transition hover:bg-surface-2",
                        sortField === "balance" &&
                          sortDirection === "desc" &&
                          "font-semibold text-primary",
                      )}
                    >
                      <span>{ar ? "الرصيد: الأكبر أولاً" : "Balance: Highest"}</span>
                      {sortField === "balance" && sortDirection === "desc" && "✓"}
                    </button>
                  </div>
                </PopoverContent>
              </Popover>

              <ReportFilterMenu
                values={{
                  from,
                  to,
                  preset: activePreset,
                  includeZeroRows: includeZero,
                }}
                presets={[] as ReportFilterPreset[]}
                onChange={(next) => {
                  setFrom(next.from);
                  setTo(next.to);
                  setActivePreset(next.preset);
                  setIncludeZero(next.includeZeroRows);
                }}
                onReset={resetOptions}
                labels={{
                  trigger: ar ? "تصفية الكشف" : "Filter statement",
                  title: ar ? "تصفية الكشف" : "Statement filters",
                  date: ar ? "التاريخ والفترة" : "Date and period",
                  period: ar ? "الفترة" : "Period",
                  options: ar ? "خيارات إضافية" : "More options",
                  includeZeroRows: ar ? "إظهار الفواتير المسددة" : "Include settled",
                  reset: ar ? "إعادة ضبط الفلاتر" : "Reset filters",
                  back: ar ? "رجوع" : "Back",
                  from: ar ? "من" : "From",
                  to: ar ? "إلى" : "To",
                }}
              />

              <ColumnVisibilityMenu
                columns={columnOptions}
                visible={visibleColumns}
                onChange={(key, value) =>
                  setVisibleColumns((current) => ({ ...current, [key]: value }))
                }
                label={ar ? "الأعمدة" : "Columns"}
                title={ar ? "إظهار أعمدة الكشف" : "Visible columns"}
              />
            </div>
          </div>
        )}

        {result?.integrity.hasGap && (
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

        {/* ═══ جدول الكشف القديم؛ جدول RecordsView هو المعروض فعلياً أدناه. ═══ */}
        {LEGACY_PANEL && (
          <div className="hidden panel-elevated p-0 overflow-hidden rounded-2xl border border-border/70 shadow-sm">
            <div className="p-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-border/60">
              <div className="flex items-center gap-2">
                <SourceBadge derived={derived} hasSourceData={hasSourceData} />
                {result && (
                  <span className="text-[11px] text-muted-foreground font-medium">
                    {statementRows.length} {ar ? "حركة معروضة" : "entries shown"}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-muted-foreground">
                {result ? directionLabel(result!.direction, result!.entityType, lang) : ""}
              </span>
            </div>

            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-surface-2/60">
                  <TableRow>
                    {columns.map((col) => {
                      const isSortableCol = ["date", "debit", "credit", "balance"].includes(
                        col.key,
                      );
                      const isActiveSort = sortField === col.key;

                      return (
                        <TableHead
                          key={col.key}
                          onClick={() => {
                            if (isSortableCol) {
                              toggleSort(col.key as "date" | "debit" | "credit" | "balance");
                            }
                          }}
                          className={cn(
                            col.key === "debit" && "text-end text-rose-500 font-semibold",
                            col.key === "credit" && "text-end text-emerald-500 font-semibold",
                            col.key === "balance" && "text-end font-semibold",
                            isSortableCol && "cursor-pointer hover:bg-surface-3 transition-colors",
                            alignClass(col.align),
                          )}
                          style={col.width ? { width: col.width } : undefined}
                        >
                          <div
                            className={cn(
                              "inline-flex items-center gap-1.5",
                              col.align === "end" && "justify-end w-full",
                            )}
                          >
                            <span>{col.label}</span>
                            {isSortableCol &&
                              (isActiveSort ? (
                                sortDirection === "asc" ? (
                                  <ArrowUp className="h-3 w-3 text-primary" />
                                ) : (
                                  <ArrowDown className="h-3 w-3 text-primary" />
                                )
                              ) : (
                                <ChevronsUpDown className="h-3 w-3 opacity-40" />
                              ))}
                          </div>
                        </TableHead>
                      );
                    })}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell
                        colSpan={Math.max(columns.length, 1)}
                        className="py-12 text-center"
                      >
                        <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                      </TableCell>
                    </TableRow>
                  ) : !partyId ? (
                    <TableRow>
                      <TableCell
                        colSpan={Math.max(columns.length, 1)}
                        className="py-12 text-center text-muted-foreground text-xs"
                      >
                        {ar ? "اختر حسابًا لعرض الكشف" : "Select an account to view the statement"}
                      </TableCell>
                    </TableRow>
                  ) : statementRows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={Math.max(columns.length, 1)}
                        className="py-12 text-center text-muted-foreground text-xs"
                      >
                        {tableSearch
                          ? ar
                            ? "لا توجد نتائج مطابقة لبحثك في هذا الكشف"
                            : "No matching records found"
                          : ar
                            ? "لا توجد حركات حسابية مسجلة لهذه الفترة"
                            : "No statement records for this period"}
                      </TableCell>
                    </TableRow>
                  ) : (
                    <>
                      {layout?.showOpeningRow && !tableSearch && (
                        <TableRow className="bg-surface/70 hover:bg-surface/70">
                          {columns.map((col) => {
                            let content: React.ReactNode = "—";
                            if (col.key === "index")
                              content = (
                                <span className="font-mono text-xs text-muted-foreground">—</span>
                              );
                            else if (col.key === "kind")
                              content = (
                                <span className="text-xs font-medium italic text-muted-foreground">
                                  {kindLabel("opening", partyType, lang)}
                                </span>
                              );
                            else if (col.key === "description")
                              content = (
                                <span className="text-xs italic text-muted-foreground">
                                  {ar ? "رصيد ما قبل بداية الفترة" : "Balance before period start"}
                                </span>
                              );
                            else if (col.key === "date")
                              content = result?.period.from ? (
                                <VortexDateBadge
                                  date={dateOnlyIso(result.period.from)}
                                  size="sm"
                                  showWeekday={false}
                                  showTime={false}
                                />
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              );
                            else if (col.key === "balance")
                              content = (
                                <span className="font-mono text-xs font-bold">
                                  <Ltr>{fmtAmount(result?.openingBalance ?? 0)}</Ltr>
                                </span>
                              );
                            return (
                              <TableCell key={col.key} className={alignClass(col.align)}>
                                {content}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      )}

                      {statementRows.map((row) => (
                        <TableRow
                          key={row.id}
                          className="cursor-pointer hover:bg-surface-2/60 transition-colors"
                          onClick={() => setDetailEntry(row)}
                          title={ar ? "عرض تفاصيل القيد" : "View entry details"}
                        >
                          {columns.map((col) => (
                            <TableCell key={col.key} className={alignClass(col.align)}>
                              {renderCell(row, col.key)}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </>
                  )}

                  {statementRows.length > 0 && (
                    <TableRow className="border-t-2 border-border font-bold bg-surface-2/50">
                      {columns.map((col) => {
                        let content: React.ReactNode = "";
                        if (col.key === "kind")
                          content = (
                            <span className="text-xs">{ar ? "الإجمالي الكلي:" : "Total:"}</span>
                          );
                        else if (col.key === "debit")
                          content = (
                            <span className="font-mono text-rose-500 font-bold">
                              <Ltr>{money(totalDebit)}</Ltr>
                            </span>
                          );
                        else if (col.key === "credit")
                          content = (
                            <span className="font-mono text-emerald-500 font-bold">
                              <Ltr>{fmtOrDash(totalCredit)}</Ltr>
                            </span>
                          );
                        else if (col.key === "balance")
                          content = (
                            <span className="font-mono text-primary text-sm font-bold">
                              <Ltr>{money(closingBalance)}</Ltr>
                            </span>
                          );
                        return (
                          <TableCell key={col.key} className={cn(alignClass(col.align), "text-xs")}>
                            {content}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            {statementRows.length > 0 && (
              <div className="p-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 text-[11px] text-muted-foreground">
                <span>
                  {ar ? "الرصيد الختامي" : "Closing balance"}:{" "}
                  <b className="font-mono text-foreground font-bold">
                    {money(closingBalance)} {currencySymbol}
                  </b>
                </span>
              </div>
            )}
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
        />
        <RecordsSortPanel
          open={sortOpen}
          onClose={() => setSortOpen(false)}
          options={STATEMENT_SORT_OPTIONS}
          value={sortValue}
          onSubmit={(value) => {
            setSortValue(value);
            const [field, direction] = value.split("-");
            const nextField = field as "date" | "debit" | "credit" | "balance";
            setSortField(nextField);
            setSortDirection(direction === "asc" ? "asc" : "desc");
            setSortOpen(false);
          }}
          title={ar ? "ترتيب الحركات" : "Sort movements"}
        />
        {isLoading ? (
          /*
           * نفس أنميشن التحميل المستخدم في شاشتي المنتجات وحركة المخزون.
           * `RecordsSkeleton` يرسم رأس جدول وأعمدة واقعية بتأثير اشتعال
           * `shimmer`، فيرى المشغّل شكل الكشف قبل وصول البيانات.
           */
          <div className="panel-elevated -mx-1 overflow-clip rounded-2xl border border-border/70 sm:mx-0">
            <RecordsSkeleton mode="table" />
          </div>
        ) : (
          <RecordsView
            rows={statementRows}
            getRowId={(row) => row.id}
            viewMode="table"
            columns={recordColumns}
            sort={controlledSort}
            onSortChange={setSortFromTable}
            loading={false}
            error={isError ? error : null}
            onRetry={() => void refetch()}
            minWidth={720}
            pageSize={0}
            onRowClick={(row) => setDetailEntry(row)}
            empty={{
              title: ar ? "لا توجد حركات في الكشف" : "No statement movements",
              description: ar
                ? "جرّب تغيير الفترة أو الحساب المحدد."
                : "Try changing the period or selected account.",
            }}
            toolbar={
              <RecordsToolbar
                sticky={false}
                searchValue={tableSearch}
                onSearchChange={setTableSearch}
                searchPlaceholder={
                  ar ? "ابحث في رقم المرجع أو البيان" : "Search reference or description"
                }
                resultCount={statementRows.length}
                activeFilterCount={(from || to ? 1 : 0) + (includeZero ? 1 : 0)}
                onFilterOpen={() => setFiltersOpen(true)}
                onClearFilters={resetOptions}
                filterLabel={ar ? "فلترة" : "Filter"}
                sortActive={sortValue !== "date-desc"}
                onSortOpen={() => setSortOpen(true)}
                sortLabel={ar ? "ترتيب" : "Sort"}
                columns={STATEMENT_COLUMN_DEFINITIONS}
                columnVisibility={visibleColumns}
                onToggleColumn={(key) =>
                  setVisibleColumns((current) => ({
                    ...current,
                    [key]: !current[key as StatementFieldKey],
                  }))
                }
                onResetColumns={() =>
                  setVisibleColumns(
                    Object.fromEntries(
                      STATEMENT_COLUMN_DEFINITIONS.map((column) => [column.key, true]),
                    ) as Record<StatementFieldKey, boolean>,
                  )
                }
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
                      label: ar ? "وارد" : "Incoming",
                      count: rawRows.filter((row) => row.debit > 0).length,
                      tone: "success",
                    },
                    {
                      id: "credit",
                      label: ar ? "صادر" : "Outgoing",
                      count: rawRows.filter((row) => row.credit > 0).length,
                      tone: "warning",
                    },
                  ]}
                />
              </RecordsToolbar>
            }
          />
        )}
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
