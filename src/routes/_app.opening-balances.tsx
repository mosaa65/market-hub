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
import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useRealtimeSubscription } from "@/domains/realtime";
import { toast } from "@/components/ui/sonner";
import {
  BookOpen,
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
  Loader2,
  Pencil,
  Package,
} from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { printReport } from "@/lib/pdf";
import { formatFormalDateTime } from "@/lib/format-preferences";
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
  fetchStockableItems,
  fetchStockWarehouses,
  postOpeningDocument,
  reverseOpeningDocument,
  isOpeningReversalDoc,
  yer,
  type OpeningSummary,
} from "@/lib/opening-balances";
import { RecordsView } from "@/components/ui/records-view";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { RecordsColumnPicker } from "@/components/ui/records-column-picker";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { IconButton } from "@/components/ui/icon-button";
import { defaultDateFilterValues } from "@/lib/records/filter-settings";
import {
  TableToolbar,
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

export const Route = createFileRoute("/_app/opening-balances")({
  component: OpeningBalancesRoute,
});

/**
 * جذر قسم الأرصدة الافتتاحية.
 *
 * عند /opening-balances بالضبط نعرض السجل، وأي مسار فرعي يُترك للـ Outlet.
 */
function OpeningBalancesRoute() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isRoot = pathname.replace(/\/$/, "") === "/opening-balances";
  return (
    <ModuleGuard moduleId="expenses">{isRoot ? <OpeningBalancesPage /> : <Outlet />}</ModuleGuard>
  );
}

/** أقسام السجل (قيم فلترة بنود المستند). */
type OpeningKindFilter =
  "all" | "STOCK" | "RECEIVABLE" | "PAYABLE" | "CASH" | "BANK" | "ASSET" | "LIABILITY" | "CAPITAL";

const KIND_FILTERS: { id: OpeningKindFilter; label: string; icon: React.ReactNode }[] = [
  { id: "all", label: "كل القيود", icon: <Layers className="size-3.5" /> },
  { id: "STOCK", label: "قيود المخزون", icon: <Package className="size-3.5" /> },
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
  created_at?: string;
  status: "DRAFT" | "POSTED" | "REVERSED";
  is_reversal: boolean;
  /** 1 = لم يُعدَّل؛ يزيد مع كل تعديل مرحّل بقيد تسوية. */
  revision_count: number;
  notes: string | null;
  total_debits: number;
  total_credits: number;
  stock_amount: number;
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
    case "STOCK":
      return row.stock_amount > 0;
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

/** شرائح الفلترة السريعة للحالة. */
type OpeningQuickFilter = "all" | "DRAFT" | "POSTED" | "REVERSED" | "EDITED";

function rowMatchesQuick(row: OpeningLogRow, filter: OpeningQuickFilter): boolean {
  switch (filter) {
    case "POSTED":
      return row.status === "POSTED" && !row.is_reversal;
    case "DRAFT":
      return row.status === "DRAFT";
    case "REVERSED":
      // المعكوس ومستند عكسه معاً، كما يحسبهما عدّاد الشريحة.
      return row.status === "REVERSED" || row.is_reversal;
    case "EDITED":
      return row.revision_count > 1;
    default:
      return true;
  }
}

function rowMatchesStatusFilter(row: OpeningLogRow, status: string): boolean {
  switch (status) {
    case "REVERSAL":
      return row.is_reversal;
    case "EDITED":
      return row.revision_count > 1;
    case "POSTED":
      return row.status === "POSTED" && !row.is_reversal;
    default:
      return row.status === status;
  }
}

/**
 * المسودة تُعدَّل مباشرة، والمرحّل يُعدَّل بقيد تسوية بالفرق. المعكوس ومستند العكس
 * لا يُعدَّلان (أثرهما ملغى أو هو إلغاء لقيد آخر).
 */
function canEditRow(row: OpeningLogRow): boolean {
  if (row.is_reversal) return false;
  return row.status === "DRAFT" || row.status === "POSTED";
}

/** عمود القيمة الخاص بكل نوع قيد — يظهر تلقائياً عند الفلترة بذلك النوع. */
const SECTION_COLUMN_BY_KIND: Partial<Record<OpeningKindFilter, string>> = {
  STOCK: "stock_amount",
  RECEIVABLE: "receivable_amount",
  PAYABLE: "payable_amount",
  CASH: "cash_amount",
  BANK: "bank_amount",
  ASSET: "asset_amount",
  LIABILITY: "liability_amount",
  CAPITAL: "capital_amount",
};

/** وصف مختصر لمحتوى القيد في السجل والبطاقات. */
function rowCategoryLabel(row: OpeningLogRow): string {
  const parts: string[] = [];
  if (row.stock_amount > 0) parts.push("المخزون");
  if (row.receivable_amount > 0) parts.push("العملاء");
  if (row.payable_amount > 0) parts.push("الموردين");
  if (row.cash_amount > 0 || row.bank_amount > 0) parts.push("الصناديق والبنوك");
  if (parts.length > 0) return parts.join(" · ");
  if (row.asset_amount > 0 || row.liability_amount > 0 || row.capital_amount > 0) {
    return "أصول والتزامات ورأس مال";
  }
  return "قيد افتتاحي";
}

const SECTION_AMOUNT_COLUMNS: { key: string; header: string }[] = [
  { key: "stock_amount", header: "قيمة المخزون" },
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
  const [viewMode, setViewMode] = usePersistedViewMode("opening-balances", "table");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<OpeningQuickFilter>("all");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  // الفترة الافتراضية المحفوظة في «إعدادات الفلترة» تُطبَّق عند فتح الشاشة (نفس سلوك المبيعات).
  const [filters, setFilters] = useState<FilterValues>(() =>
    defaultDateFilterValues("opening-balances", "effective_date"),
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [targetReverseRow, setTargetReverseRow] = useState<OpeningLogRow | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reversingId, setReversingId] = useState<string | null>(null);
  const [postingId, setPostingId] = useState<string | null>(null);
  const openingColumns = useColumnVisibility("opening-balances-v2", OPENING_BALANCES_COLUMNS);

  // ── اشتراك ريل تايم لتحديث السجلات والقيود فورياً عبر RealtimeManager ────────
  useRealtimeSubscription({
    domain: "opening-balances",
    table: "opening_balance_documents",
    queryKeys: [
      ["opening", "documents"],
      ["opening", "lines"],
    ],
    mode: "invalidate",
    debounceMs: 250,
  });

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
  const stockItems = useQuery({
    queryKey: ["opening", "stock-items"],
    queryFn: fetchStockableItems,
  });
  const warehouses = useQuery({
    queryKey: ["opening", "warehouses"],
    queryFn: fetchStockWarehouses,
  });

  const selectedOpeningId = selectedKey?.startsWith("ob:") ? selectedKey.slice(3) : null;
  const lines = useQuery({
    queryKey: ["opening", "lines", selectedOpeningId],
    queryFn: () => fetchOpeningLines(selectedOpeningId!),
    enabled: Boolean(selectedOpeningId),
  });
  const selected = documents.data?.find((d) => d.id === selectedOpeningId) ?? null;

  /* ------------------------------- الإجراءات ------------------------------- */

  const post = useMutation({
    mutationFn: async (id: string) => {
      setPostingId(id);
      return postOpeningDocument(id);
    },
    onSuccess: () => {
      toast.success("تم ترحيل القيد الافتتاحي بنجاح إلى دفتر الأستاذ");
      setPostingId(null);
      void qc.invalidateQueries({ queryKey: ["opening", "documents"] });
      void qc.invalidateQueries({ queryKey: ["opening", "lines"] });
    },
    onError: (e: Error) => {
      toast.error(e.message || "تعذر ترحيل القيد الافتتاحي");
      setPostingId(null);
    },
  });

  const reverse = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      setReversingId(id);
      return reverseOpeningDocument(id, reason);
    },
    onSuccess: () => {
      toast.success("تم عكس القيد الافتتاحي بنجاح");
      setTargetReverseRow(null);
      setReverseReason("");
      setReversingId(null);
      void qc.invalidateQueries({ queryKey: ["opening", "documents"] });
      void qc.invalidateQueries({ queryKey: ["opening", "lines"] });
    },
    onError: (e: Error) => {
      toast.error(e.message || "تعذر عكس القيد الافتتاحي");
      setReversingId(null);
    },
  });

  /* -------------------------------- البيانات ------------------------------- */

  const isReversalDoc = (doc: OpeningSummary) => isOpeningReversalDoc(doc);

  const unifiedRows = useMemo<OpeningLogRow[]>(
    () =>
      (documents.data ?? []).map((doc) => {
        const isReversal = isReversalDoc(doc);
        return {
          key: `ob:${doc.id}`,
          id: doc.id,
          kind: "ACCOUNTING",
          document_number: doc.document_number,
          effective_date: doc.effective_date,
          created_at: (doc as any).created_at,
          status: doc.status,
          is_reversal: isReversal,
          revision_count: Number(doc.revision_count || 1),
          notes: doc.notes,
          total_debits: Number(doc.total_debits || 0),
          total_credits: Number(doc.total_credits || 0),
          stock_amount: Number(doc.stock_amount || 0),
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
        };
      }),
    [documents.data],
  );

  /** عدّادات شرائح الحالة السريعة — على المجموعة الكاملة لا على المفلترة. */
  const openingCounts = useMemo(
    () => ({
      total: unifiedRows.length,
      posted: unifiedRows.filter((row) => row.status === "POSTED" && !row.is_reversal).length,
      draft: unifiedRows.filter((row) => row.status === "DRAFT").length,
      reversed: unifiedRows.filter((row) => row.status === "REVERSED" || row.is_reversal).length,
      edited: unifiedRows.filter((row) => row.revision_count > 1).length,
    }),
    [unifiedRows],
  );

  const kindCounts = useMemo(() => {
    const counts = {} as Record<OpeningKindFilter, number>;
    for (const filter of KIND_FILTERS) {
      counts[filter.id] =
        filter.id === "all"
          ? unifiedRows.length
          : unifiedRows.filter((row) => rowMatchesKind(row, filter.id)).length;
    }
    return counts;
  }, [unifiedRows]);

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
      {
        key: "status",
        label: "الحالة",
        type: "select",
        options: [
          { value: "DRAFT", label: "مسودة غير مرحلة" },
          { value: "POSTED", label: "مرحَّل" },
          { value: "REVERSED", label: "معكوس" },
          { value: "REVERSAL", label: "قيد عكسي" },
          { value: "EDITED", label: "معدَّل بقيد تسوية" },
        ],
      },
      { key: "effective_date", label: "تاريخ السريان", type: "date-range" },
      { key: "total_debits", label: "إجمالي القيد", type: "number-range" },
    ],
    [],
  );

  const filteredRows = useMemo(() => {
    let list = unifiedRows;
    if (statusFilter !== "all") list = list.filter((row) => rowMatchesQuick(row, statusFilter));
    const kind = typeof filters.kind === "string" ? (filters.kind as OpeningKindFilter) : "";
    if (kind) list = list.filter((row) => rowMatchesKind(row, kind));
    const status = typeof filters.status === "string" ? filters.status : "";
    if (status) list = list.filter((row) => rowMatchesStatusFilter(row, status));
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (row) =>
          row.document_number.toLowerCase().includes(q) ||
          row.effective_date.includes(q) ||
          rowCategoryLabel(row).toLowerCase().includes(q) ||
          String(row.total_debits).includes(q) ||
          (row.notes && row.notes.toLowerCase().includes(q)),
      );
    }
    const { kind: _kind, status: _status, ...rest } = filters;
    return applyFilters(
      list,
      rest,
      { total_debits: (row) => row.total_debits },
      { dateAccessors: { effective_date: (row) => row.effective_date } },
    );
  }, [unifiedRows, statusFilter, searchQuery, filters]);

  const sortedRows = useMemo(() => {
    if (!sort?.key) {
      return [...filteredRows].sort((a, b) => {
        const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
        const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
        if (a.effective_date !== b.effective_date) {
          return b.effective_date.localeCompare(a.effective_date);
        }
        if (aTime !== bTime) {
          return bTime - aTime;
        }
        return b.document_number.localeCompare(a.document_number);
      });
    }
    const dir = sort.direction === "desc" ? -1 : 1;
    const valueOf = (row: OpeningLogRow): string | number => {
      switch (sort.key) {
        case "document_number":
          return `${row.effective_date} ${row.created_at || ""} ${row.document_number}`;
        case "effective_date":
          return `${row.effective_date} ${row.created_at || ""}`;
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
      { value: "effective_date:desc", label: "الأحدث تاريخاً" },
      { value: "effective_date:asc", label: "الأقدم تاريخاً" },
      { value: "total_debits:desc", label: "الأعلى قيمة (الإجمالي)" },
      { value: "total_debits:asc", label: "الأقل قيمة (الإجمالي)" },
      { value: "stock_amount:desc", label: "الأعلى قيمة مخزون" },
      { value: "receivable_amount:desc", label: "الأعلى ذمم عملاء" },
      { value: "payable_amount:desc", label: "الأعلى ذمم موردين" },
      { value: "document_number:asc", label: "رقم السند" },
      { value: "status:asc", label: "الحالة" },
    ],
    [],
  );

  /*
   * المؤشرات تعكس الأرصدة السارية فقط: القيود المرحّلة غير المعكوسة. القيد المعكوس
   * ومستند عكسه (OBR-…) يلغي أحدهما الآخر، فإضافتهما كانت تضاعف الإجماليات.
   */
  const kpiData = useMemo(() => {
    const list = documents.data ?? [];
    const effective = list.filter((doc) => doc.status === "POSTED" && !isOpeningReversalDoc(doc));
    return {
      totalDebits: effective.reduce((acc, doc) => acc + Number(doc.total_debits || 0), 0),
      totalCredits: effective.reduce((acc, doc) => acc + Number(doc.total_credits || 0), 0),
      postedCount: effective.length,
      draftCount: list.filter((doc) => doc.status === "DRAFT").length,
    };
  }, [documents.data]);

  const openEdit = (row: OpeningLogRow) =>
    void navigate({ to: "/opening-balances/create", search: { edit: row.id } } as never);

  /* -------------------------- الانتقال إلى الإنشاء -------------------------- */

  const handlePrintOpeningVoucher = () => {
    if (!selected) return;
    const lineRows = (lines.data ?? []).map((line) => {
      const isDebit = line.side === "DEBIT";
      const product = stockItems.data?.find((x) => x.id === line.product_id);
      const warehouse = warehouses.data?.find((x) => x.id === line.warehouse_id);
      const customer = customers.data?.find((x) => x.id === line.customer_id);
      const supplier = suppliers.data?.find((x) => x.id === line.supplier_id);
      const cashbox = cashboxes.data?.find((x) => x.id === line.cashbox_id || x.id === line.ref_id);
      const bank = bankAccounts.data?.find(
        (x) => x.id === line.bank_account_id || x.id === line.ref_id,
      );
      const account = accounts.data?.find((x) => x.code === line.ledger_account_code);

      const entity = product
        ? `صنف: ${product.name_ar || product.name}${warehouse ? ` (${warehouse.name_ar || warehouse.name})` : ""}`
        : customer
          ? `عميل: ${customer.name}`
          : supplier
            ? `مورد: ${supplier.name}`
            : cashbox
              ? `صندوق: ${cashbox.name_ar} (${cashbox.code})`
              : bank
                ? `${bank.kind === "WALLET" ? "محفظة" : "بنك"}: ${bank.bank_name} — ${bank.name_ar}`
                : "—";

      const qtyNote =
        line.section === "STOCK" && line.quantity
          ? ` (${line.quantity} × ${yer(Number(line.unit_cost || 0))})`
          : "";

      return {
        section: OPENING_SECTIONS.find((sec) => sec.value === line.section)?.label ?? line.section,
        side: isDebit ? "مدين" : "دائن",
        account: `${line.ledger_account_code || (line.section === "STOCK" ? "تلقائي" : "—")}${account ? ` — ${account.name_ar}` : ""}`,
        party: entity,
        desc: `${line.description || ""}${qtyNote}`,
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
      header: <span>رقم السند</span>,
      sortable: true,
      cell: (row) => {
        const dateTime = row.created_at
          ? formatFormalDateTime(row.created_at, { isRtl: true })
          : { date: row.effective_date, time: "" };
        return (
          <div className="flex flex-col gap-0.5 py-0.5">
            <span className="font-mono text-xs font-bold text-foreground">
              {row.document_number}
            </span>
            <div className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
              <span>{row.effective_date}</span>
              {dateTime.time && (
                <>
                  <span className="text-muted-foreground/50">•</span>
                  <span>{dateTime.time}</span>
                </>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: "kind",
      header: "نوع القيد",
      sortable: true,
      cell: (row) => <Pill tone="sky">{rowCategoryLabel(row)}</Pill>,
    },
    {
      key: "status",
      header: "الحالة",
      sortable: true,
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-1">
          <Pill
            tone={
              row.is_reversal
                ? "rose"
                : row.status === "POSTED"
                  ? "emerald"
                  : row.status === "REVERSED"
                    ? "rose"
                    : "amber"
            }
          >
            {row.is_reversal
              ? "قيد عكسي"
              : row.status === "POSTED"
                ? "مرحَّل نهائياً"
                : row.status === "REVERSED"
                  ? "معكوس"
                  : "مسودة غير مرحلة"}
          </Pill>
          {row.revision_count > 1 && (
            <span
              className="rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300"
              title={row.opening?.last_edit_reason ?? undefined}
            >
              معدَّل ×{row.revision_count - 1}
            </span>
          )}
        </div>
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
      width: "w-[120px]",
      cell: (row) => (
        <div
          className="inline-flex items-center justify-center gap-1.5"
          onClick={(event) => event.stopPropagation()}
        >
          {canEditRow(row) && (
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              round
              ariaLabel={
                row.status === "POSTED" ? "تعديل القيد (قيد تسوية بالفرق)" : "تعديل المسودة"
              }
              icon={<Pencil />}
              onClick={(event) => {
                event.stopPropagation();
                openEdit(row);
              }}
            />
          )}
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            round
            ariaLabel="عرض التفاصيل"
            icon={<Eye />}
            onClick={(event) => {
              event.stopPropagation();
              setSelectedKey(row.key);
            }}
          />
        </div>
      ),
    },
  ];

  /*
   * الأعمدة حسب نوع السجل: عند فلترة نوع قيد (مخزون، عملاء…) يظهر عمود قيمته
   * تلقائياً حتى لو أخفاه المستخدم من قائمة الأعمدة.
   */
  const forcedKindColumn =
    typeof filters.kind === "string" && filters.kind
      ? SECTION_COLUMN_BY_KIND[filters.kind as OpeningKindFilter]
      : undefined;
  const documentColumns = useMemo(
    () =>
      allColumns.filter(
        (column) =>
          column.key === forcedKindColumn || openingColumns.visibility[column.key] !== false,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openingColumns.visibility, forcedKindColumn],
  );

  /* --------------------------------- العرض --------------------------------- */

  // الحارس (ModuleGuard) في الـ layout الأعلى، فلا يُكرَّر هنا.
  return (
    <div className="w-full space-y-3" dir="rtl">
      {/* شريط العنوان — الإنشاء يتم من قائمة الأرصدة الافتتاحية الجانبية */}
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <div>
          <h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">
            سجل الأرصدة الافتتاحية
          </h1>
          <p className="text-[11px] font-medium text-muted-foreground">
            كل القيود المحاسبية الافتتاحية وتفاصيلها وحالة ترحيلها
          </p>
        </div>
      </div>

      <QueryErrorGuard
        error={documents.error ?? customers.error ?? suppliers.error ?? accounts.error}
      />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <VortexMetricCard
          title="إجمالي الأصول المدينة (السارية)"
          value={yer(kpiData.totalDebits)}
          type="currency"
          currency={false}
          icon={<TrendingUp className="size-4 text-emerald-500" />}
        />
        <VortexMetricCard
          title="إجمالي الالتزامات الدائنة (السارية)"
          value={yer(kpiData.totalCredits)}
          type="currency"
          currency={false}
          icon={<TrendingDown className="size-4 text-rose-500" />}
        />
        <VortexMetricCard
          title="القيود المرحَّلة السارية"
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

      <RecordsView
        toolbar={
          <>
            <TableToolbar
              lang="ar"
              search={{
                value: searchQuery,
                onValueChange: setSearchQuery,
                placeholder: "بحث برقم السند أو التاريخ أو النوع أو المبلغ أو الملاحظات…",
                dir: "rtl",
                resultCount: sortedRows.length,
              }}
              filters={{
                definitions: openingFilterDefinitions,
                values: filters,
                onValueChange: setFilters,
                settingsScope: "opening-balances",
              }}
              sort={{
                options: sortOptions,
                value: sort?.key ? `${sort.key}:${sort.direction}` : "",
                onValueChange: (value) => {
                  if (!value) return setSort(null);
                  const [key, direction] = value.split(":");
                  setSort({ key, direction: direction === "desc" ? "desc" : "asc" });
                },
              }}
              viewToggle={
                <div className="flex items-center gap-1.5">
                  {viewMode === "table" && (
                    <RecordsColumnPicker
                      columns={openingColumns.available}
                      visibility={openingColumns.visibility}
                      onToggle={openingColumns.toggle}
                      onReset={openingColumns.reset}
                    />
                  )}
                  <RecordsViewToggle
                    value={viewMode}
                    onChange={setViewMode}
                    modes={["table", "cards"]}
                  />
                </div>
              }
            >
              <QuickFilterBar
                value={statusFilter}
                onChange={(id) => setStatusFilter(id as OpeningQuickFilter)}
                ariaLabel="فلترة أرصدة الافتتاح السريعة"
                items={[
                  { id: "all", label: "الكل", count: openingCounts.total, tone: "primary" },
                  {
                    id: "POSTED",
                    label: "المرحَّلة",
                    count: openingCounts.posted,
                    tone: "success",
                  },
                  { id: "DRAFT", label: "المسودات", count: openingCounts.draft, tone: "warning" },
                  {
                    id: "EDITED",
                    label: "المعدَّلة",
                    count: openingCounts.edited,
                    tone: "info",
                  },
                  {
                    id: "REVERSED",
                    label: "المعكوسة",
                    count: openingCounts.reversed,
                    tone: "danger",
                  },
                ]}
              />
              <QuickFilterBar
                value={typeof filters.kind === "string" && filters.kind ? filters.kind : "all"}
                onChange={(id) =>
                  setFilters((prev) => {
                    const next = { ...prev };
                    if (id === "all") delete next.kind;
                    else next.kind = id;
                    return next;
                  })
                }
                ariaLabel="فلترة سريعة حسب نوع القيد"
                items={KIND_FILTERS.map((filter) => ({
                  id: filter.id,
                  label: filter.label,
                  count: kindCounts[filter.id],
                  tone: filter.id === "all" ? "primary" : "info",
                }))}
              />
            </TableToolbar>
          </>
        }
        rows={sortedRows}
        getRowId={(row) => row.key}
        viewMode={viewMode}
        loading={documents.isLoading}
        columns={documentColumns}
        sort={sort}
        onSortChange={setSort}
        onRowClick={(row) => setSelectedKey(row.key)}
        minWidth={1150}
        horizontalScroll={true}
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
                  row.status === "POSTED" ? "emerald" : row.status === "REVERSED" ? "rose" : "amber"
                }
              >
                {row.status === "POSTED" ? "مرحَّل" : row.status === "REVERSED" ? "معكوس" : "مسودة"}
              </Pill>
            </div>

            <div className="py-2">
              <Pill tone="sky">{rowCategoryLabel(row)}</Pill>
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
            "أنشئ قيداً افتتاحياً من قائمة «الأرصدة الافتتاحية» لتسجيل أرصدة المخزون أو العملاء أو الموردين أو الصناديق والبنوك.",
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

              {(selected.status === "DRAFT" ||
                (selected.status === "POSTED" && !isReversalDoc(selected))) && (
                <button
                  type="button"
                  onClick={() =>
                    void navigate({
                      to: "/opening-balances/create",
                      search: { edit: selected.id },
                    } as never)
                  }
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2 text-xs font-bold text-primary transition hover:bg-primary/15"
                  title={
                    selected.status === "POSTED"
                      ? "يُرحَّل الفرق فقط بقيد تسوية ويُحفظ القيد قبل وبعد التعديل"
                      : "تعديل المسودة"
                  }
                >
                  <Pencil className="size-3.5" />
                  <span>
                    {selected.status === "POSTED" ? "تعديل (قيد تسوية)" : "تعديل المسودة"}
                  </span>
                </button>
              )}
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
              {selected.status === "POSTED" && !isReversalDoc(selected) && (
                <button
                  type="button"
                  onClick={() => {
                    setTargetReverseRow(unifiedRows.find((row) => row.id === selected.id) ?? null);
                    setReverseReason("");
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <Undo2 className="size-3.5" />
                  <span>عكس القيد</span>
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
                    const product = stockItems.data?.find((x) => x.id === line.product_id);
                    const warehouse = warehouses.data?.find((x) => x.id === line.warehouse_id);
                    const customer = customers.data?.find((x) => x.id === line.customer_id);
                    const supplier = suppliers.data?.find((x) => x.id === line.supplier_id);
                    const cashbox = cashboxes.data?.find(
                      (x) => x.id === line.cashbox_id || x.id === line.ref_id,
                    );
                    const bank = bankAccounts.data?.find(
                      (x) => x.id === line.bank_account_id || x.id === line.ref_id,
                    );
                    const account = accounts.data?.find((x) => x.code === line.ledger_account_code);
                    const entity = product
                      ? `${product.name_ar || product.name}${warehouse ? ` (${warehouse.name_ar || warehouse.name})` : ""}`
                      : customer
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
                          {line.section === "STOCK" && line.quantity != null && (
                            <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">
                              {line.quantity} × {yer(Number(line.unit_cost || 0))}
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          <Pill tone={isDebit ? "emerald" : "rose"}>
                            {isDebit ? "مدين (أصل)" : "دائن (التزام/ملكية)"}
                          </Pill>
                        </td>
                        <td className="p-3 font-mono text-muted-foreground">
                          <div>
                            {line.ledger_account_code ||
                              (line.section === "STOCK" ? "حسب الصنف" : "—")}
                          </div>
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

      <Dialog
        open={Boolean(targetReverseRow)}
        onOpenChange={(open) => {
          if (!open) {
            setTargetReverseRow(null);
            setReverseReason("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-rose-600 dark:text-rose-400">
              <Undo2 className="size-5" />
              <span>عكس القيد الافتتاحي ({targetReverseRow?.document_number})</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              سيتم إنشاء قيد محاسبي عكسي آلياً في الأستاذ العام وتعديل كشوف حسابات العملاء
              والموردين. هذا الإجراء نهائي ولا يمكن التراجع عنه.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <label className="text-xs font-bold text-foreground">سبب العكس *</label>
            <textarea
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="اكتب سبب عكس القيد الافتتاحي بالتفصيل..."
              rows={3}
              className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-foreground outline-none transition focus:border-rose-500 focus:ring-1 focus:ring-rose-500"
            />
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <button
              type="button"
              onClick={() => {
                setTargetReverseRow(null);
                setReverseReason("");
              }}
              disabled={reverse.isPending}
              className="rounded-xl border border-border px-3 py-1.5 text-xs font-bold text-foreground hover:bg-muted"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => {
                if (!targetReverseRow || !reverseReason.trim()) return;
                reverse.mutate({ id: targetReverseRow.id, reason: reverseReason.trim() });
              }}
              disabled={!reverseReason.trim() || reverse.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {reverse.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Undo2 className="size-3.5" />
              )}
              <span>{reverse.isPending ? "جاري العكس..." : "تأكيد العكس"}</span>
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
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
