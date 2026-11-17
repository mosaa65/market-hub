/**
 * /opening-balances — سجل الأرصدة الافتتاحية (الشاشة الأولى).
 *
 * هذه الشاشة **سجل فقط**: القيود المحاسبية الافتتاحية بكل بنودها وتفاصيلها.
 * إنشاء القيد انتقل إلى ثلاث شاشات مستقلة تُفتح من نفس مكوّن اختيار نوع القيد:
 *   - /opening-balances/parties   → قيد الموردين والعملاء
 *   - /opening-balances/treasury  → قيد الصندوق والبنوك والمحافظ
 *   - /opening-balances/equity    → قيد الالتزامات الأخرى ورأس المال
 *
 * قواعد ثابتة هنا:
 *  1. زر «ترحيل» يظهر للمسودة المتوازنة فقط، ويختفي نهائياً بمجرد الترحيل —
 *     المرحَّل لا يُرحَّل مرتين، والخادم يرفض الترحيل المكرر أيضاً.
 *  2. الموازنة برأس المال (حـ/ 3111) إلزامية في الخادم عند الحفظ، فلا يوجد زر
 *     «موازنة آلياً» ولا ملاحظة توضيحية تُقرأ كل مرة.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  BookOpen,
  Pencil,
  Undo2,
  Eye,
  Check,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  FileCheck,
  Printer,
  X,
  Layers,
  Users,
  Truck,
  Wallet,
  Landmark,
  Building2,
  Scale,
  Coins,
} from "lucide-react";

import { printReport } from "@/lib/pdf";
import { ModuleGuard } from "@/lib/modules";
import {
  OPENING_SECTIONS,
  fetchOpeningDocuments,
  fetchOpeningLines,
  fetchCustomers,
  fetchSuppliers,
  fetchAccounts,
  fetchCashboxes,
  fetchBankAccounts,
  postOpeningDocument,
  reverseOpeningDocument,
  yer,
  type OpeningSummary,
} from "@/lib/opening-balances";
import { RecordsView, type RecordsViewMode } from "@/components/ui/records-view";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import {
  applyFilters,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { OPENING_BALANCES_COLUMNS } from "@/lib/records/registries";
import { VortexMetricCard } from "@/components/vortex-ui";
import { MillingEmpty, Pill, QueryErrorGuard } from "@/components/milling/milling-ui";
import { OpeningKindDropdown } from "@/components/opening-balances/entry-type-picker";
import { OPENING_KIND_ENTRIES } from "@/lib/opening-balances/screens";

export const Route = createFileRoute("/_app/opening-balances")({
  component: OpeningBalancesPage,
});

/** أقسام السجل (قيم فلترة بنود المستند). */
type OpeningKindFilter =
  "all" | "RECEIVABLE" | "PAYABLE" | "CASH" | "BANK" | "ASSET" | "LIABILITY" | "CAPITAL";

const KIND_FILTERS: { id: OpeningKindFilter; label: string; icon: React.ReactNode }[] = [
  { id: "all", label: "كل القيود", icon: <Layers className="size-3.5" /> },
  { id: "RECEIVABLE", label: "قيود العملاء", icon: <Users className="size-3.5" /> },
  { id: "PAYABLE", label: "قيود الموردين", icon: <Truck className="size-3.5" /> },
  { id: "CASH", label: "قيود الصندوق", icon: <Wallet className="size-3.5" /> },
  { id: "BANK", label: "قيود البنوك والمحافظ", icon: <Landmark className="size-3.5" /> },
  { id: "ASSET", label: "قيود الأصول الثابتة", icon: <Building2 className="size-3.5" /> },
  { id: "LIABILITY", label: "قيود الالتزامات", icon: <Scale className="size-3.5" /> },
  { id: "CAPITAL", label: "قيود رأس المال", icon: <Coins className="size-3.5" /> },
];

interface OpeningLogRow {
  key: string;
  id: string;
  kind: "ACCOUNTING";
  document_number: string;
  effective_date: string;
  status: "DRAFT" | "POSTED" | "REVERSED";
  notes: string | null;
  total_debits: number;
  total_credits: number;
  receivable_amount: number;
  payable_amount: number;
  cash_amount: number;
  bank_amount: number;
  asset_amount: number;
  liability_amount: number;
  capital_amount: number;
  is_balanced: boolean;
  capital_required_now: number;
  opening?: OpeningSummary;
}

function rowMatchesKind(row: OpeningLogRow, kind: OpeningKindFilter): boolean {
  if (kind === "all") return true;
  switch (kind) {
    case "RECEIVABLE":
      return row.receivable_amount > 0;
    case "PAYABLE":
      return row.payable_amount > 0;
    case "CASH":
      return row.cash_amount > 0;
    case "BANK":
      return row.bank_amount > 0;
    case "ASSET":
      return row.asset_amount > 0;
    case "LIABILITY":
      return row.liability_amount > 0;
    case "CAPITAL":
      return row.capital_amount > 0;
    default:
      return true;
  }
}

/** الشاشة التي تنتمي إليها أقسام المستند — لاختيار شاشة التعديل المناسبة. */
function rowEntryScreen(row: OpeningLogRow): string {
  if (row.receivable_amount > 0 || row.payable_amount > 0) return "PARTIES";
  if (row.cash_amount > 0 || row.bank_amount > 0) return "TREASURY";
  return "EQUITY";
}

const SECTION_AMOUNT_COLUMNS: { key: string; header: string }[] = [
  { key: "receivable_amount", header: "ذمم العملاء" },
  { key: "payable_amount", header: "ذمم الموردين" },
  { key: "cash_amount", header: "النقدية بالصندوق" },
  { key: "bank_amount", header: "الأرصدة البنكية" },
  { key: "asset_amount", header: "الأصول الثابتة" },
  { key: "liability_amount", header: "التزامات أخرى" },
  { key: "capital_amount", header: "رأس المال" },
];

export function OpeningBalancesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();

  /* ------------------------------ حالة السجل ------------------------------ */
  const [viewMode, setViewMode] = useState<RecordsViewMode>("table");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "DRAFT" | "POSTED" | "REVERSED">("all");
  const [kindFilter, setKindFilter] = useState<OpeningKindFilter>("all");
  void setKindFilter;
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<FilterValues>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  /** نوع القيد المطلوب إنشاؤه من زر «قيد جديد». */
  const [newEntryKind, setNewEntryKind] = useState("PARTIES");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const openingColumns = useColumnVisibility("opening-balances", OPENING_BALANCES_COLUMNS);

  const documents = useQuery({
    queryKey: ["opening", "documents"],
    queryFn: fetchOpeningDocuments,
  });
  const customers = useQuery({ queryKey: ["opening", "customers"], queryFn: fetchCustomers });
  const suppliers = useQuery({ queryKey: ["opening", "suppliers"], queryFn: fetchSuppliers });
  const accounts = useQuery({ queryKey: ["opening", "accounts"], queryFn: fetchAccounts });
  const cashboxes = useQuery({ queryKey: ["opening", "cashboxes"], queryFn: fetchCashboxes });
  const bankAccounts = useQuery({
    queryKey: ["opening", "bankAccounts"],
    queryFn: fetchBankAccounts,
  });

  const selectedOpeningId = selectedKey?.startsWith("ob:") ? selectedKey.slice(3) : null;
  const lines = useQuery({
    queryKey: ["opening", "lines", selectedOpeningId],
    queryFn: () => fetchOpeningLines(selectedOpeningId!),
    enabled: Boolean(selectedOpeningId),
  });
  const selected = documents.data?.find((d) => d.id === selectedOpeningId) ?? null;

  /* ------------------------------- الإجراءات ------------------------------- */

  const runMutation = <TData, TVars>(
    fn: (v: TVars) => Promise<TData>,
    okMessage: string,
    afterSuccess?: (data: TData) => void,
  ) => ({
    mutationFn: fn,
    onSuccess: (data: TData) => {
      setError(null);
      setNotice(okMessage);
      afterSuccess?.(data);
      void qc.invalidateQueries({ queryKey: ["opening"] });
    },
    onError: (e: Error) => {
      setNotice(null);
      setError(e.message);
    },
  });

  const post = useMutation(
    runMutation<void, string>(
      async (id) => postOpeningDocument(id),
      "تم ترحيل القيد الافتتاحي بنجاح إلى دفتر الأستاذ",
    ),
  );

  const reverse = useMutation(
    runMutation<void, { id: string; reason: string }>(
      async (v) => reverseOpeningDocument(v.id, v.reason),
      "تم عكس القيد الافتتاحي بنجاح",
    ),
  );

  /* -------------------------------- البيانات ------------------------------- */

  const unifiedRows = useMemo<OpeningLogRow[]>(
    () =>
      (documents.data ?? []).map((doc) => ({
        key: `ob:${doc.id}`,
        id: doc.id,
        kind: "ACCOUNTING",
        document_number: doc.document_number,
        effective_date: doc.effective_date,
        status: doc.status,
        notes: doc.notes,
        total_debits: Number(doc.total_debits || 0),
        total_credits: Number(doc.total_credits || 0),
        receivable_amount: Number(doc.receivable_amount || 0),
        payable_amount: Number(doc.payable_amount || 0),
        cash_amount: Number(doc.cash_amount || 0),
        bank_amount: Number(doc.bank_amount || 0),
        asset_amount: Number(doc.asset_amount || 0),
        liability_amount: Number(doc.liability_amount || 0),
        capital_amount: Number(doc.capital_amount || 0),
        is_balanced: Boolean(doc.is_balanced),
        capital_required_now: Number(doc.capital_required_now || 0),
        opening: doc,
      })),
    [documents.data],
  );

  /** عدّادات شرائح الحالة السريعة — على المجموعة الكاملة لا على المفلترة. */
  const openingCounts = useMemo(
    () => ({
      total: unifiedRows.length,
      posted: unifiedRows.filter((row) => row.status === "POSTED").length,
      draft: unifiedRows.filter((row) => row.status === "DRAFT").length,
      reversed: unifiedRows.filter((row) => row.status === "REVERSED").length,
    }),
    [unifiedRows],
  );

  const openingFilterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "kind",
        label: "نوع القيد",
        type: "select",
        options: KIND_FILTERS.filter((filter) => filter.id !== "all").map((filter) => ({
          value: filter.id,
          label: filter.label,
        })),
      },
      { key: "effective_date", label: "تاريخ السريان", type: "date-range" },
    ],
    [],
  );

  const activeFilterCount = useMemo(
    () =>
      Object.values(filters).filter((value) => {
        if (value == null) return false;
        if (typeof value === "string") return value !== "";
        return Boolean(value.from || value.to);
      }).length,
    [filters],
  );

  const filteredRows = useMemo(() => {
    let list = unifiedRows;
    if (statusFilter !== "all") list = list.filter((row) => row.status === statusFilter);
    if (kindFilter !== "all") list = list.filter((row) => rowMatchesKind(row, kindFilter));
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (row) =>
          row.document_number.toLowerCase().includes(q) ||
          row.effective_date.includes(q) ||
          (row.notes && row.notes.toLowerCase().includes(q)),
      );
    }
    return applyFilters(
      list,
      filters,
      {
        kind: (row) => {
          const first = KIND_FILTERS.find(
            (filter) => filter.id !== "all" && rowMatchesKind(row, filter.id),
          );
          return first?.id ?? "";
        },
      },
      { dateAccessors: { effective_date: (row) => row.effective_date } },
    );
  }, [unifiedRows, statusFilter, kindFilter, searchQuery, filters]);

  const sortedRows = useMemo(() => {
    if (!sort?.key) return filteredRows;
    const dir = sort.direction === "desc" ? -1 : 1;
    const valueOf = (row: OpeningLogRow): string | number => {
      switch (sort.key) {
        case "document_number":
          return row.document_number;
        case "effective_date":
          return row.effective_date;
        case "status":
          return row.status;
        case "notes":
          return row.notes ?? "";
        default:
          return Number((row as unknown as Record<string, unknown>)[sort.key] ?? 0);
      }
    };
    return [...filteredRows].sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av).localeCompare(String(bv), "ar") * dir;
    });
  }, [filteredRows, sort]);

  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "", label: "الافتراضي (الأحدث أولاً)" },
      { value: "document_number", label: "رقم المستند" },
      { value: "effective_date", label: "تاريخ السريان" },
      { value: "status", label: "الحالة" },
      { value: "total_debits", label: "إجمالي المدين" },
      { value: "total_credits", label: "إجمالي الدائن" },
    ],
    [],
  );

  const kpiData = useMemo(() => {
    const list = documents.data ?? [];
    return {
      totalDebits: list.reduce((acc, doc) => acc + Number(doc.total_debits || 0), 0),
      totalCredits: list.reduce((acc, doc) => acc + Number(doc.total_credits || 0), 0),
      postedCount: list.filter((doc) => doc.status === "POSTED").length,
      draftCount: list.filter((doc) => doc.status === "DRAFT").length,
    };
  }, [documents.data]);

  /* -------------------------- الانتقال إلى الإنشاء -------------------------- */

  const startNewEntry = () => {
    const target = OPENING_KIND_ENTRIES.find((entry) => entry.id === newEntryKind);
    void navigate({ to: (target?.path ?? "/opening-balances/parties") as "/opening-balances" });
  };

  /** تعديل مسودة: يفتح شاشة القيد التي تنتمي إليها أقسام المستند. */
  const handleEditDraft = (document: OpeningSummary) => {
    const row = unifiedRows.find((item) => item.id === document.id);
    const screen = row ? rowEntryScreen(row) : "PARTIES";
    void navigate({
      to: `/opening-balances/${screen.toLowerCase()}` as "/opening-balances/parties",
      search: { edit: document.id } as never,
    });
  };

  const handlePrintOpeningVoucher = () => {
    if (!selected) return;
    const lineRows = (lines.data ?? []).map((line) => {
      const isDebit = line.side === "DEBIT";
      const customer = customers.data?.find((x) => x.id === line.customer_id);
      const supplier = suppliers.data?.find((x) => x.id === line.supplier_id);
      const cashbox = cashboxes.data?.find((x) => x.id === line.cashbox_id || x.id === line.ref_id);
      const bank = bankAccounts.data?.find(
        (x) => x.id === line.bank_account_id || x.id === line.ref_id,
      );
      const account = accounts.data?.find((x) => x.code === line.ledger_account_code);

      const entity = customer
        ? `عميل: ${customer.name}`
        : supplier
          ? `مورد: ${supplier.name}`
          : cashbox
            ? `صندوق: ${cashbox.name_ar} (${cashbox.code})`
            : bank
              ? `${bank.kind === "WALLET" ? "محفظة" : "بنك"}: ${bank.bank_name} — ${bank.name_ar}`
              : "—";

      return {
        section: OPENING_SECTIONS.find((sec) => sec.value === line.section)?.label ?? line.section,
        side: isDebit ? "مدين" : "دائن",
        account: `${line.ledger_account_code || "—"}${account ? ` — ${account.name_ar}` : ""}`,
        party: entity,
        desc: line.description || "",
        debit: isDebit ? yer(Number(line.amount)) : "—",
        credit: !isDebit ? yer(Number(line.amount)) : "—",
      };
    });

    printReport({
      title: "سند قيد افتتاحي للمنشأة",
      subtitle: `مستند رقم: ${selected.document_number}${selected.notes ? ` — ${selected.notes}` : ""}`,
      date: `تاريخ السريان: ${selected.effective_date}`,
      currency: "ر.ي",
      summaryCards: [
        { label: "إجمالي المدين (الأصول)", value: yer(selected.total_debits), color: "#10b981" },
        {
          label: "إجمالي الدائن (الخصوم ورأس المال)",
          value: yer(selected.total_credits),
          color: "#6366f1",
        },
        {
          label: "حالة القيد",
          value:
            selected.status === "POSTED"
              ? "مرحَّل نهائياً"
              : selected.status === "REVERSED"
                ? "معكوس"
                : "مسودة غير مرحلة",
          color: selected.status === "POSTED" ? "#10b981" : "#f59e0b",
        },
      ],
      columns: [
        { key: "section", header: "القسم المحاسبي" },
        { key: "side", header: "الطرف" },
        { key: "account", header: "رقم واسم الحساب" },
        { key: "party", header: "الطرف" },
        { key: "desc", header: "البيان والشرح" },
        { key: "debit", header: "المدين (ر.ي)", align: "right" },
        { key: "credit", header: "الدائن (ر.ي)", align: "right" },
      ],
      rows: lineRows,
    });
  };

  /* ------------------------------ أعمدة الجدول ------------------------------ */

  const allColumns: DataTableColumn<OpeningLogRow>[] = [
    {
      key: "document_number",
      header: "رقم السند",
      sortable: true,
      cell: (row) => (
        <div className="flex flex-col gap-0.5 py-0.5">
          <span className="font-mono text-xs font-bold text-foreground">{row.document_number}</span>
          <span className="font-mono text-[10px] text-muted-foreground">{row.effective_date}</span>
        </div>
      ),
    },
    {
      key: "kind",
      header: "نوع القيد",
      sortable: true,
      cell: (row) => (
        <Pill tone="sky">
          {OPENING_KIND_ENTRIES.find((entry) => entry.id === rowEntryScreen(row))?.label ??
            "قيد محاسبي"}
        </Pill>
      ),
    },
    {
      key: "status",
      header: "الحالة",
      sortable: true,
      cell: (row) => (
        <Pill
          tone={row.status === "POSTED" ? "emerald" : row.status === "REVERSED" ? "rose" : "amber"}
        >
          {row.status === "POSTED"
            ? "مرحَّل نهائياً"
            : row.status === "REVERSED"
              ? "معكوس"
              : "مسودة غير مرحلة"}
        </Pill>
      ),
    },
    {
      key: "total_debits",
      header: "إجمالي المدين (الأصول)",
      align: "end",
      sortable: true,
      cell: (row) => (
        <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">
          {yer(row.total_debits)}
        </span>
      ),
    },
    {
      key: "total_credits",
      header: "إجمالي الدائن (الخصوم)",
      align: "end",
      sortable: true,
      cell: (row) => (
        <span className="font-mono text-xs font-bold text-foreground">
          {yer(row.total_credits)}
        </span>
      ),
    },
    ...SECTION_AMOUNT_COLUMNS.map<DataTableColumn<OpeningLogRow>>((col) => ({
      key: col.key,
      header: col.header,
      align: "end",
      sortable: true,
      cell: (row) => (
        <span className="font-mono text-xs text-foreground">
          {yer(Number((row as unknown as Record<string, unknown>)[col.key] ?? 0))}
        </span>
      ),
    })),
    {
      key: "notes",
      header: "الملاحظات",
      cell: (row) => (
        <span className="block max-w-[16rem] truncate text-xs text-muted-foreground">
          {row.notes || "—"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "الإجراءات المتاحة",
      align: "center",
      width: "w-44",
      cell: (row) => (
        <div
          className="flex items-center justify-center gap-1.5"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setSelectedKey(row.key)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
            title="عرض التفاصيل"
          >
            <Eye className="size-3.5" />
            <span className="hidden sm:inline">تفاصيل</span>
          </button>

          {/*
           * التعديل والترحيل للمسودة فقط. بعد الترحيل يختفي زر الترحيل نهائياً
           * (لا يتحول إلى زر معطّل) — المستند المرحَّل لا يُرحَّل ثانياً.
           */}
          {row.opening && row.status === "DRAFT" && (
            <>
              <button
                type="button"
                onClick={() => handleEditDraft(row.opening!)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-semibold text-foreground transition hover:bg-muted"
                title="تعديل المسودة"
              >
                <Pencil className="size-3" />
                <span>تعديل</span>
              </button>
              <button
                type="button"
                onClick={() => post.mutate(row.id)}
                disabled={!row.is_balanced || post.isPending}
                className="cursor-pointer rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-30"
                title={row.is_balanced ? "ترحيل إلى الأستاذ" : "القيد غير متوازن بعد"}
              >
                ترحيل
              </button>
            </>
          )}

          {row.status === "POSTED" && (
            <button
              type="button"
              onClick={() => {
                const reason = window.prompt("ما هو سبب عكس القيد الافتتاحي؟");
                if (!reason?.trim()) return;
                reverse.mutate({ id: row.id, reason: reason.trim() });
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20 dark:text-rose-300"
              title="عكس القيد الافتتاحي"
            >
              <Undo2 className="size-3" />
              <span>عكس</span>
            </button>
          )}
        </div>
      ),
    },
  ];

  const documentColumns = useMemo(
    () => allColumns.filter((column) => openingColumns.visibility[column.key] !== false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openingColumns.visibility],
  );

  /* --------------------------------- العرض --------------------------------- */

  return (
    <ModuleGuard moduleId="expenses">
      <div className="w-full space-y-3" dir="rtl">
        {/* شريط العنوان + اختيار نوع القيد لفتح شاشة الإنشاء */}
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
          <div>
            <h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">
              سجل الأرصدة الافتتاحية
            </h1>
            <p className="text-[11px] font-medium text-muted-foreground">
              كل القيود الافتتاحية وتفاصيلها — الإنشاء من شاشات القيد الثلاث
            </p>
          </div>

          <div className="flex w-full items-end gap-2 sm:w-auto">
            <div className="min-w-0 flex-1 sm:w-64">
              <span className="mb-1 block text-[10px] font-bold text-muted-foreground">
                نوع القيد المطلوب إنشاؤه
              </span>
              <OpeningKindDropdown
                size="lg"
                label="نوع القيد الجديد"
                options={OPENING_KIND_ENTRIES.filter((entry) => entry.id !== "all")}
                value={newEntryKind}
                onChange={setNewEntryKind}
              />
            </div>
            <button
              type="button"
              onClick={startNewEntry}
              className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 text-xs font-bold text-white shadow-sm transition hover:opacity-95"
            >
              <Check className="size-4" />
              <span>قيد جديد</span>
            </button>
          </div>
        </div>

        <QueryErrorGuard
          error={documents.error ?? customers.error ?? suppliers.error ?? accounts.error}
        />

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <p>{error}</p>
          </div>
        )}
        {notice && !error && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <Check className="size-4" />
            <p>{notice}</p>
          </div>
        )}

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <VortexMetricCard
            title="إجمالي الأصول المدينة"
            value={yer(kpiData.totalDebits)}
            type="currency"
            currency={false}
            icon={<TrendingUp className="size-4 text-emerald-500" />}
          />
          <VortexMetricCard
            title="إجمالي الالتزامات الدائنة"
            value={yer(kpiData.totalCredits)}
            type="currency"
            currency={false}
            icon={<TrendingDown className="size-4 text-rose-500" />}
          />
          <VortexMetricCard
            title="القيود المرحَّلة نهائياً"
            value={kpiData.postedCount}
            type="count"
            currency={false}
            tone="success"
            icon={<FileCheck className="size-4" />}
          />
          <VortexMetricCard
            title="مسودات قيد غير مرحلة"
            value={kpiData.draftCount}
            type="count"
            currency={false}
            tone={kpiData.draftCount > 0 ? "warning" : "neutral"}
            icon={<BookOpen className="size-4" />}
          />
        </div>

        <RecordsToolbar
          searchValue={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="بحث في رقم المستند أو التاريخ أو الملاحظات..."
          resultCount={sortedRows.length}
          filterLabel="فلترة"
          activeFilterCount={activeFilterCount}
          onFilterOpen={() => setFiltersOpen(true)}
          onClearFilters={() => setFilters({})}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onSortOpen={() => setSortOpen(true)}
          sortActive={Boolean(sort?.key)}
          sortLabel="ترتيب"
          columns={openingColumns.available}
          columnVisibility={openingColumns.visibility}
          onToggleColumn={openingColumns.toggle}
          onResetColumns={openingColumns.reset}
        >
          <QuickFilterBar
            value={statusFilter}
            onChange={(id) => setStatusFilter(id as typeof statusFilter)}
            ariaLabel="فلترة أرصدة الافتتاح السريعة"
            items={[
              { id: "all", label: "الكل", count: openingCounts.total, tone: "primary" },
              { id: "POSTED", label: "المرحَّلة", count: openingCounts.posted, tone: "success" },
              { id: "DRAFT", label: "المسودات", count: openingCounts.draft, tone: "warning" },
              { id: "REVERSED", label: "المعكوسة", count: openingCounts.reversed, tone: "danger" },
            ]}
          />
        </RecordsToolbar>

        <RecordsFilterPanel
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          definitions={openingFilterDefinitions}
          values={filters}
          onSubmit={(next) => {
            setFilters(next);
            setFiltersOpen(false);
          }}
        />

        <RecordsView
          rows={sortedRows}
          getRowId={(row) => row.key}
          viewMode={viewMode}
          loading={documents.isLoading}
          columns={documentColumns}
          sort={sort}
          onSortChange={setSort}
          onRowClick={(row) => setSelectedKey(row.key)}
          renderCard={(row) => (
            <div
              key={row.key}
              onClick={() => setSelectedKey(row.key)}
              className={`group relative flex cursor-pointer flex-col justify-between rounded-2xl border p-3.5 transition-all ${
                row.key === selectedKey
                  ? "border-primary bg-primary/5 shadow-md shadow-primary/10"
                  : "border-border/80 bg-surface/80 hover:border-primary/40 hover:bg-surface"
              }`}
            >
              <div className="flex items-start justify-between border-b border-border/50 pb-2.5">
                <div className="min-w-0">
                  <span className="font-mono text-sm font-bold text-foreground">
                    {row.document_number}
                  </span>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    تاريخ السريان: {row.effective_date}
                  </p>
                </div>
                <Pill
                  tone={
                    row.status === "POSTED"
                      ? "emerald"
                      : row.status === "REVERSED"
                        ? "rose"
                        : "amber"
                  }
                >
                  {row.status === "POSTED"
                    ? "مرحَّل"
                    : row.status === "REVERSED"
                      ? "معكوس"
                      : "مسودة"}
                </Pill>
              </div>

              <div className="py-2">
                <Pill tone="sky">
                  {OPENING_KIND_ENTRIES.find((entry) => entry.id === rowEntryScreen(row))?.label ??
                    "قيد محاسبي"}
                </Pill>
              </div>

              <div className="grid grid-cols-2 gap-2 py-2 text-xs">
                <div className="min-w-0">
                  <span className="block text-[11px] text-muted-foreground">المدين (الأصول)</span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    {yer(row.total_debits)}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="block text-[11px] text-muted-foreground">الدائن (الخصوم)</span>
                  <span className="font-mono font-bold text-foreground">
                    {yer(row.total_credits)}
                  </span>
                </div>
              </div>

              {row.notes && (
                <p className="truncate border-t border-border/40 pt-2 text-[11px] text-muted-foreground">
                  {row.notes}
                </p>
              )}

              <div className="mt-2 flex items-center justify-between border-t border-border/50 pt-2">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {row.is_balanced ? "✓ قيد متوازن" : "⚠ غير متوازن"}
                </span>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelectedKey(row.key);
                  }}
                  className="text-xs font-bold text-primary hover:underline"
                >
                  عرض البنود ←
                </button>
              </div>
            </div>
          )}
          empty={{
            title: "لا توجد قيود افتتاحية مسجلة",
            description:
              "اختر نوع القيد من الأعلى ثم اضغط «قيد جديد» لتسجيل أول رصيد افتتاحي للمنشأة.",
            icon: <BookOpen className="size-6 text-primary" />,
          }}
        />

        {selected && (
          <OpeningDetailsSheet
            title={`تفاصيل المستند ${selected.document_number}`}
            subtitle="الأطراف المحاسبية والحسابات المقيدة وتوجيه الأستاذ العام"
            icon={<Layers className="size-5" />}
            onClose={() => setSelectedKey(null)}
            extraHeaderActions={
              <button
                type="button"
                onClick={handlePrintOpeningVoucher}
                disabled={!lines.data?.length}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-bold text-foreground shadow-xs transition hover:bg-muted disabled:opacity-40"
                title="طباعة سند القيد الافتتاحي"
              >
                <Printer className="size-3.5 text-primary" />
                <span>طباعة السند</span>
              </button>
            }
            footer={
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handlePrintOpeningVoucher}
                  disabled={!lines.data?.length}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border bg-surface px-4 py-2 text-xs font-bold text-foreground transition hover:bg-muted disabled:opacity-40"
                >
                  <Printer className="size-3.5 text-primary" />
                  <span>طباعة سند القيد (PDF)</span>
                </button>

                {/* الترحيل للمسودة فقط — يختفي كلياً بعد الترحيل. */}
                {selected.status === "DRAFT" && (
                  <button
                    type="button"
                    onClick={() => post.mutate(selected.id)}
                    disabled={!selected.is_balanced || post.isPending}
                    className="cursor-pointer rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ترحيل المستند الآن
                  </button>
                )}
              </div>
            }
          >
            <div className="grid grid-cols-2 gap-3">
              <SheetStat
                label="إجمالي المدين (الأصول)"
                value={yer(selected.total_debits)}
                tone="emerald"
              />
              <SheetStat label="إجمالي الدائن (الخصوم)" value={yer(selected.total_credits)} />
              <SheetStat label="تاريخ السريان" value={selected.effective_date} />
              <SheetStat
                label="الحالة"
                value={
                  selected.status === "POSTED"
                    ? "مرحَّل نهائياً"
                    : selected.status === "REVERSED"
                      ? "معكوس"
                      : "مسودة غير مرحلة"
                }
              />
            </div>

            {selected.notes && (
              <p className="mt-3 rounded-2xl border border-border/70 bg-surface/60 p-3 text-xs text-muted-foreground">
                {selected.notes}
              </p>
            )}

            <h4 className="mb-2 mt-5 text-xs font-bold text-muted-foreground">بنود القيد</h4>
            {lines.isLoading ? (
              <p className="p-6 text-center text-xs text-muted-foreground">
                جارٍ تحميل تفاصيل البنود…
              </p>
            ) : !lines.data?.length ? (
              <MillingEmpty title="لا توجد بنود مسجلة لهذا المستند" hint="" />
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/70">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/70 bg-muted/30 text-start text-muted-foreground">
                      <th className="p-3 text-start font-semibold">القسم والطرف</th>
                      <th className="p-3 text-start font-semibold">طرف القيد</th>
                      <th className="p-3 text-start font-semibold">الحساب</th>
                      <th className="p-3 text-start font-semibold">البيان</th>
                      <th className="p-3 text-end font-semibold">المبلغ (ر.ي)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {lines.data.map((line) => {
                      const isDebit = line.side === "DEBIT";
                      const customer = customers.data?.find((x) => x.id === line.customer_id);
                      const supplier = suppliers.data?.find((x) => x.id === line.supplier_id);
                      const cashbox = cashboxes.data?.find(
                        (x) => x.id === line.cashbox_id || x.id === line.ref_id,
                      );
                      const bank = bankAccounts.data?.find(
                        (x) => x.id === line.bank_account_id || x.id === line.ref_id,
                      );
                      const account = accounts.data?.find(
                        (x) => x.code === line.ledger_account_code,
                      );
                      const entity = customer
                        ? `عميل: ${customer.name}`
                        : supplier
                          ? `مورد: ${supplier.name}`
                          : cashbox
                            ? `صندوق: ${cashbox.name_ar} (${cashbox.code})`
                            : bank
                              ? `${bank.kind === "WALLET" ? "محفظة" : "بنك"}: ${bank.bank_name} — ${bank.name_ar}`
                              : null;

                      return (
                        <tr key={line.id} className="transition hover:bg-muted/30">
                          <td className="p-3">
                            <span className="block font-semibold text-foreground">
                              {OPENING_SECTIONS.find((sec) => sec.value === line.section)?.label ??
                                line.section}
                            </span>
                            {entity && (
                              <span className="mt-0.5 block text-[11px] font-medium text-primary/90">
                                {entity}
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <Pill tone={isDebit ? "emerald" : "rose"}>
                              {isDebit ? "مدين (أصل)" : "دائن (التزام/ملكية)"}
                            </Pill>
                          </td>
                          <td className="p-3 font-mono text-muted-foreground">
                            <div>{line.ledger_account_code || "—"}</div>
                            {account && (
                              <div className="max-w-[130px] truncate font-sans text-[10px] text-muted-foreground">
                                {account.name_ar}
                              </div>
                            )}
                          </td>
                          <td className="p-3 font-medium text-foreground">{line.description}</td>
                          <td className="p-3 text-end font-mono font-bold text-foreground">
                            {yer(line.amount)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </OpeningDetailsSheet>
        )}

        <RecordsSortPanel
          open={sortOpen}
          onClose={() => setSortOpen(false)}
          options={sortOptions}
          value={sort?.key ?? ""}
          onSubmit={(value) => {
            setSort(value ? { key: value, direction: "asc" } : null);
            setSortOpen(false);
          }}
          title="ترتيب السجل"
        />
      </div>
    </ModuleGuard>
  );
}

/* ─── لوحة التفاصيل الجانبية ─── */

function OpeningDetailsSheet({
  title,
  subtitle,
  icon,
  onClose,
  extraHeaderActions,
  footer,
  children,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  onClose: () => void;
  extraHeaderActions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/65 backdrop-blur-xs animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative h-full w-full max-w-2xl overflow-y-auto border-s border-border/80 bg-background/95 p-4 shadow-2xl backdrop-blur-md animate-in slide-in-from-left duration-200 sm:p-5"
        onClick={(event) => event.stopPropagation()}
        dir="rtl"
      >
        <div className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full bg-primary/20 blur-3xl" />

        <div className="flex items-start justify-between border-b border-border/60 pb-4">
          <div className="flex items-center gap-3">
            <div className="grid size-12 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary shadow-sm">
              {icon}
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-foreground">{title}</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {extraHeaderActions}
            <button
              type="button"
              onClick={onClose}
              className="grid size-9 cursor-pointer place-items-center rounded-full bg-surface-2 text-muted-foreground transition hover:text-foreground"
              title="إغلاق"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="mt-4">{children}</div>

        {footer && <div className="mt-5 border-t border-border/60 pt-4">{footer}</div>}
      </div>
    </div>
  );
}

function SheetStat({ label, value, tone }: { label: string; value: string; tone?: "emerald" }) {
  return (
    <div className="rounded-xl border border-border/70 bg-surface/60 p-3">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div
        className={`mt-1 font-mono text-sm font-bold ${
          tone === "emerald" ? "text-emerald-600 dark:text-emerald-400" : "text-foreground"
        }`}
      >
        {value}
      </div>
    </div>
  );
}
