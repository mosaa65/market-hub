/**
 * /opening-balances — إدارة وترحيل الأرصدة الافتتاحية للمنشأة.
 *
 * تصميم مطور وهوية بصرية موحدة طبقا للمواصفات:
 * 1. تقسيم الشاشة إلى تبويبين:
 * 2. الموازنة التلقائية مع رأس المال (حـ/ 3111) مع إظهار ملاحظة توضيحية.
 * 3. دعم الدائن والمدين للعملاء والموردين (للتعامل مع الدفعات المقدمة).
 * 4. ربط الصناديق والبنوك المسجلة في النظام.
 * 5. تفاصيل كاملة وغنية باللغة العربية الخالصة دون مصطلحات إنجليزية.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, useEffect } from "react";
import {
  BookOpen,
  CheckCircle2,
  Scale,
  TriangleAlert,
  Undo2,
  Trash2,
  Plus,
  Pencil,
  Sparkles,
  Layers,
  Landmark,
  Building2,
  Wallet,
  Coins,
  ShieldCheck,
  FileCheck,
  ArrowRight,
  RotateCcw,
  Eye,
  Check,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  HelpCircle,
  X,
  ArrowDownUp,
  Filter as FilterIcon,
  Users,
  Truck,
  ChevronDown,
  Printer,
} from "lucide-react";

import { printReport } from "@/lib/pdf";
import { ModuleGuard } from "@/lib/modules";
import {
  OPENING_SECTIONS,
  createOpeningDocument,
  updateOpeningDocument,
  fetchOpeningDocuments,
  fetchOpeningLines,
  fetchStockableItems,
  fetchCustomers,
  fetchSuppliers,
  fetchWarehouses,
  fetchAccounts,
  fetchCashboxes,
  fetchBankAccounts,
  postOpeningDocument,
  reverseOpeningDocument,
  yer,
  type OpeningLineDraft,
  type OpeningSection,
  type OpeningSummary,
  type StockableItem,
  type CustomerParty,
  type SupplierParty,
  type CashboxItem,
  type BankAccountItem,
} from "@/lib/opening-balances";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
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
import { PartyPicker, type PartyOption } from "@/components/commerce/party-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import { VortexMetricCard } from "@/components/vortex-ui";
import { MillingEmpty, Mono, Pill, QueryErrorGuard } from "@/components/milling/milling-ui";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/opening-balances")({
  component: OpeningBalancesPage,
});

export function OpeningBalancesPage() {
  const qc = useQueryClient();

  // Navigation tab: 'records' | 'compose'
  const [activeTab, setActiveTab] = useState<"records" | "compose">("records");

  // Records View states
  const [viewMode, setViewMode] = useState<RecordsViewMode>("table");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "DRAFT" | "POSTED" | "REVERSED">("all");
  /** فلتر نوع القيد: كل القيود / عملاء / موردين / صندوق / بنك / أصول / التزامات / رأس مال. */
  const [kindFilter, setKindFilter] = useState<OpeningKindFilter>("all");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  /** لوحة الفلترة المتقدمة الموحدة (RecordsFilterPanel). */
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<FilterValues>({});
  /** المفتاح المختار في السجل الموحد: "ob:<id>" للقيود المحاسبية. */
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const openingColumns = useColumnVisibility("opening-balances", OPENING_BALANCES_COLUMNS);

  // Composer Form states
  const [draft, setDraft] = useState<OpeningLineDraft[]>([]);
  const [editingDocumentId, setEditingDocumentId] = useState<string | null>(null);
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [documentNotes, setDocumentNotes] = useState("");

  // Line Input states
  const [section, setSection] = useState<OpeningSection>("RECEIVABLE");
  const [side, setSide] = useState<"DEBIT" | "CREDIT">("DEBIT");
  const [amount, setAmount] = useState("");
  const [refId, setRefId] = useState("");
  const [cashboxId, setCashboxId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [selectedAccountCode, setSelectedAccountCode] = useState("");
  const [assetName, setAssetName] = useState("");
  const [accumulatedDepreciation, setAccumulatedDepreciation] = useState("");

  // Notice & Error
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Queries
  const documents = useQuery({
    queryKey: ["opening", "documents"],
    queryFn: fetchOpeningDocuments,
  });
  const items = useQuery({ queryKey: ["opening", "items"], queryFn: fetchStockableItems });
  const customers = useQuery({ queryKey: ["opening", "customers"], queryFn: fetchCustomers });
  const suppliers = useQuery({ queryKey: ["opening", "suppliers"], queryFn: fetchSuppliers });
  const warehouses = useQuery({ queryKey: ["opening", "warehouses"], queryFn: fetchWarehouses });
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
  const meta = OPENING_SECTIONS.find((s) => s.value === section)!;

  // Selected item object for legacy stock-line badges
  const selectedItem = useMemo(() => {
    return items.data?.find((i) => i.id === refId);
  }, [items.data, refId]);

  // Pre-fill default cashbox
  useEffect(() => {
    if (!cashboxId && cashboxes.data?.length) {
      const def = cashboxes.data.find((c) => c.is_default) ?? cashboxes.data[0];
      setCashboxId(def.id);
    }
  }, [cashboxes.data, cashboxId]);

  // Pre-fill default bank account
  useEffect(() => {
    if (!bankAccountId && bankAccounts.data?.length) {
      const def = bankAccounts.data.find((b) => b.is_default) ?? bankAccounts.data[0];
      setBankAccountId(def.id);
    }
  }, [bankAccounts.data, bankAccountId]);

  /**
   * الحساب المحاسبي المختار لقسم البنوك والمحافظ.
   * `selectedAccountCode` مشترك بين BANK وASSET وLIABILITY؛ داخل BANK نأخذ منه
   * الحساب المختار وإلا نرجع إلى 1111 (البنوك) وهو افتراضي القسم.
   */
  const bankAccountCode = useMemo(() => {
    if (section === "BANK" && selectedAccountCode) return selectedAccountCode;
    return "1111";
  }, [selectedAccountCode, section]);

  /**
   * الحساب الذي سيُرحَّل إليه السطر فعلاً.
   *
   * قبل ذلك كان كل بند BANK يُرسل `"1111"` ثابتاً حتى لو اختار المستخدم 1131،
   * فتذهب أرصدة المحافظ الإلكترونية إلى حساب البنوك وتختل فروق الدليل.
   */
  const accountCodeForLine =
    section === "BANK" ? bankAccountCode : selectedAccountCode || meta.defaultAccountCode;

  // When section changes, set natural side default
  useEffect(() => {
    if (section === "PAYABLE" || section === "LIABILITY" || section === "CAPITAL") {
      setSide("CREDIT");
    } else {
      setSide("DEBIT");
    }
  }, [section]);

  // Draft Totals & Balance Calculation
  const draftTotals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const l of draft) {
      const isDebit =
        l.side === "DEBIT" ||
        (!l.side && ["RECEIVABLE", "CASH", "BANK", "ASSET"].includes(l.section));
      if (isDebit) {
        debit += Number(l.amount) || 0;
      } else {
        credit += Number(l.amount) || 0;
      }
    }
    const diff = roundNum(debit - credit);
    return { debit, credit, diff };
  }, [draft]);

  // إجماليات المسودة تُحسب في draftTotals أعلاه.

  // Mutations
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

  const save = useMutation(
    runMutation<string, { postImmediate?: boolean }>(
      async ({ postImmediate }) => {
        if (draft.length === 0) {
          throw new Error("يرجى إضافة بند واحد على الأقل إلى القيد الافتتاحي");
        }

        // Automatic Capital balancing if difference exists and user wants to save
        const finalLines = [...draft];
        if (draftTotals.diff > 0) {
          finalLines.push({
            section: "CAPITAL",
            side: "CREDIT",
            description: "رأس المال الافتتاحي الموازن للقيد (حـ/ 3111)",
            amount: draftTotals.diff,
            ledger_account_code: "3111",
          });
        } else if (draftTotals.diff < 0) {
          finalLines.push({
            section: "CAPITAL",
            side: "DEBIT",
            description: "رأس المال الافتتاحي الموازن للقيد (حـ/ 3111)",
            amount: Math.abs(draftTotals.diff),
            ledger_account_code: "3111",
          });
        }

        let docId: string;
        if (editingDocumentId) {
          docId = await updateOpeningDocument({
            documentId: editingDocumentId,
            effectiveDate,
            lines: finalLines,
            notes: documentNotes || null,
          });
        } else {
          docId = await createOpeningDocument({
            effectiveDate,
            lines: finalLines,
            notes: documentNotes || null,
          });
        }

        if (postImmediate) {
          await postOpeningDocument(docId);
        }

        return docId;
      },
      editingDocumentId ? "تم حفظ تعديلات القيد الافتتاحي بنجاح" : "تم حفظ القيد الافتتاحي بنجاح",
      () => {
        setDraft([]);
        setEditingDocumentId(null);
        setAmount("");
        setRefId("");
        setSelectedAccountCode("");
        setSelectedKey(null);
        setActiveTab("records");
      },
    ),
  );

  const post = useMutation(
    runMutation<void, string>(
      async (id) => postOpeningDocument(id),
      "تم ترحيل القيد الافتتاحي بنجاح إلى دفتر الأستاذ والمخازن",
    ),
  );

  const reverse = useMutation(
    runMutation<void, { id: string; reason: string }>(
      async (v) => reverseOpeningDocument(v.id, v.reason),
      "تم عكس القيد الافتتاحي بنجاح",
    ),
  );

  // Add line to draft
  const addLine = () => {
    const val = Number(amount);
    if (!val || val <= 0) {
      setError("المبلغ يجب أن يكون أكبر من صفر");
      return;
    }
    if (section === "RECEIVABLE" && !refId) {
      setError("بند ذمم العملاء يتطلب اختيار العميل");
      return;
    }
    if (section === "PAYABLE" && !refId) {
      setError("بند ذمم الموردين يتطلب اختيار المورد");
      return;
    }

    let desc = meta.label;
    if (section === "RECEIVABLE") {
      const c = customers.data?.find((x) => x.id === refId);
      desc =
        side === "DEBIT"
          ? `رصيد مدين مستحق على العميل: ${c?.name ?? ""}`
          : `دفعة مقدمة / رصيد دائن للعميل: ${c?.name ?? ""}`;
    } else if (section === "PAYABLE") {
      const s = suppliers.data?.find((x) => x.id === refId);
      desc =
        side === "CREDIT"
          ? `رصيد دائن مستحق للمورد: ${s?.name ?? ""}`
          : `دفعة مقدمة / رصيد مدين للمورد: ${s?.name ?? ""}`;
    } else if (section === "CASH") {
      const cb = cashboxes.data?.find((c) => c.id === cashboxId);
      desc = `نقدية بالصندوق: ${cb ? cb.name_ar : "الصندوق الرئيسي"} (حـ/ 1101)`;
    } else if (section === "BANK") {
      /*
       * الوصف يُبنى من الحساب المحاسبي المختار (1111 البنوك أو 1131 المحافظ)
       * لأن هو الترحيل الفعلي؛ الربط التشغيلي بالبنك اختياري ولا يغيّر الحساب.
       */
      const acct = accounts.data?.find((a) => a.code === bankAccountCode);
      const ba = bankAccounts.data?.find((b) => b.id === bankAccountId);
      const kindLabel = bankAccountCode.startsWith("113") ? "محفظة إلكترونية" : "بنك";
      const entity = ba ? ` — ${ba.bank_name} ${ba.name_ar}` : "";
      desc = `رصيد ${kindLabel}: ${acct ? `${acct.name_ar} (${acct.code})` : `حـ/ ${bankAccountCode}`}${entity}`;
    } else if (section === "ASSET") {
      const acct = accounts.data?.find((a) => a.code === selectedAccountCode);
      const acctLabel = acct ? `${acct.name_ar} (${acct.code})` : "حـ/ 1411";
      desc = assetName.trim()
        ? `أصل ثابت: ${assetName.trim()} (${acctLabel})`
        : `أصول ثابتة: ${acctLabel}`;
    } else if (section === "LIABILITY") {
      const acct = accounts.data?.find((a) => a.code === selectedAccountCode);
      desc = `التزامات وقروض: ${acct ? `${acct.name_ar} (${acct.code})` : "حـ/ 2111"}`;
    } else if (section === "CAPITAL") {
      desc = "رأس المال الافتتاحي للمنشأة (حـ/ 3111)";
    }

    const newItems: OpeningLineDraft[] = [
      {
        section,
        side,
        description: desc,
        amount: val,
        quantity: null,
        unit_cost: null,
        product_id: null,
        warehouse_id: null,
        customer_id: section === "RECEIVABLE" ? refId : null,
        supplier_id: section === "PAYABLE" ? refId : null,
        cashbox_id: section === "CASH" ? cashboxId : null,
        bank_account_id: section === "BANK" ? bankAccountId || null : null,
        ref_type: section === "CASH" ? "cashbox" : section === "BANK" ? "bank_account" : null,
        ref_id: section === "CASH" ? cashboxId : section === "BANK" ? bankAccountId || null : null,
        ledger_account_code: accountCodeForLine,
        update_cost_price: false,
      },
    ];

    if (section === "ASSET" && Number(accumulatedDepreciation) > 0) {
      newItems.push({
        section: "ASSET",
        side: "CREDIT",
        description: `مجمع إهلاك سابق للأصل: ${assetName.trim() || desc} (حـ/ 1491)`,
        amount: Number(accumulatedDepreciation),
        ledger_account_code: "1491",
      });
    }

    setDraft((d) => [...d, ...newItems]);

    setError(null);
    setAmount("");
    setRefId("");
    setSelectedAccountCode("");
    setAssetName("");
    setAccumulatedDepreciation("");
  };

  // Instant one-click auto-balance to capital
  const handleAutoBalanceCapital = () => {
    if (draftTotals.diff === 0) return;
    const isCredit = draftTotals.diff > 0;
    const balanceAmount = Math.abs(draftTotals.diff);

    setDraft((d) => [
      ...d,
      {
        section: "CAPITAL",
        side: isCredit ? "CREDIT" : "DEBIT",
        description: "رأس المال الافتتاحي الموازن للقيد (حـ/ 3111)",
        amount: balanceAmount,
        ledger_account_code: "3111",
      },
    ]);
    setNotice("تمت موازنة القيد الافتتاحي برأس المال بنجاح");
  };

  const handlePrintOpeningVoucher = () => {
    if (!selected) return;
    const lineRows = (lines.data ?? []).map((l) => {
      const isDebit = l.side === "DEBIT";
      const p = items.data?.find((x: any) => x.id === l.product_id);
      const w = warehouses.data?.find((x) => x.id === l.warehouse_id);
      const c = customers.data?.find((x) => x.id === l.customer_id);
      const s = suppliers.data?.find((x) => x.id === l.supplier_id);
      const cb = cashboxes.data?.find((x) => x.id === l.cashbox_id || x.id === l.ref_id);
      const ba = bankAccounts.data?.find((x) => x.id === l.bank_account_id || x.id === l.ref_id);
      const acct = accounts.data?.find((x) => x.code === l.ledger_account_code);

      const entityBadge = p
        ? `صنف: ${p.name_ar || p.name}${w ? ` (${w.name_ar || w.name})` : ""}`
        : c
          ? `عميل: ${c.name}`
          : s
            ? `مورد: ${s.name}`
            : cb
              ? `صندوق: ${cb.name_ar} (${cb.code})`
              : ba
                ? `${ba.kind === "WALLET" ? "محفظة" : "بنك"}: ${ba.bank_name} — ${ba.name_ar}`
                : "—";

      const qtyInfo =
        Number(l.quantity) > 0
          ? ` (الكمية: ${l.quantity} × التكلفة: ${yer(Number(l.unit_cost) || 0)})`
          : "";

      return {
        section: OPENING_SECTIONS.find((sec) => sec.value === l.section)?.label ?? l.section,
        side: isDebit ? "مدين" : "دائن",
        account: `${l.ledger_account_code || "—"}${acct ? ` — ${acct.name_ar}` : ""}`,
        party: entityBadge,
        desc: `${l.description || ""}${qtyInfo}`,
        debit: isDebit ? yer(Number(l.amount)) : "—",
        credit: !isDebit ? yer(Number(l.amount)) : "—",
      };
    });

    printReport({
      title: "سند قيد افتتاحي للمنشأة",
      subtitle: `مستند رقم: ${selected.document_number} ${selected.notes ? `— ${selected.notes}` : ""}`,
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
        { key: "party", header: "الطرف / المستودع" },
        { key: "desc", header: "البيان والشرح" },
        { key: "debit", header: "المدين (ر.ي)", align: "right" },
        { key: "credit", header: "الدائن (ر.ي)", align: "right" },
      ],
      rows: lineRows,
    });
  };

  const removeDraftLine = (index: number) => {
    setDraft((d) => d.filter((_, i) => i !== index));
  };

  // Load draft document into composer tab
  const handleEditDraft = async (document: OpeningSummary) => {
    try {
      setError(null);
      const savedLines = await fetchOpeningLines(document.id);
      setDraft(
        savedLines.map((line) => ({
          section: line.section,
          side: line.side,
          description: line.description,
          amount: Number(line.amount),
          product_id: line.product_id,
          warehouse_id: line.warehouse_id,
          customer_id: line.customer_id,
          supplier_id: line.supplier_id,
          cashbox_id: line.cashbox_id,
          bank_account_id: line.bank_account_id,
          ref_type: line.ref_type,
          ref_id: line.ref_id,
          quantity: line.quantity,
          unit_cost: line.unit_cost,
          ledger_account_code: line.ledger_account_code,
        })),
      );
      setEffectiveDate(document.effective_date);
      setDocumentNotes(document.notes || "");
      setEditingDocumentId(document.id);
      setActiveTab("compose");
      setNotice(`جاري تعديل مسودة ${document.document_number}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذّر تحميل المسودة للتعديل");
    }
  };

  /* ─── السجل الموحد: القيود المحاسبية الافتتاحية ─── */
  const unifiedRows = useMemo<OpeningLogRow[]>(() => {
    const accounting: OpeningLogRow[] = (documents.data ?? []).map((doc) => ({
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
    }));

    return accounting;
  }, [documents.data]);

  /**
   * البادئة النصية لكل صف في فلتر «نوع المستند» — قيمة واحدة لكل سطر،
   * مأخوذة من `rowMatchesKind` نفسها حتى لا يفترق تعريفان للمعنى نفسه.
   */
  const rowKindIdOf = (row: OpeningLogRow): string => {
    if (row.kind === "CUSTODY") return "CUSTODY";
    const first = OPENING_KIND_FILTERS.find(
      (filter) => filter.id !== "all" && filter.id !== "CUSTODY" && rowMatchesKind(row, filter.id),
    );
    return first?.id ?? "ACCOUNTING";
  };

  /** تعريفات لوحة الفلترة المتقدمة الموحدة. */
  const openingFilterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "entry_kind",
        label: "طبيعة المستند",
        type: "select",
        options: [
          { value: "ACCOUNTING", label: "قيد محاسبي" },
          { value: "CUSTODY", label: "أمانات مطحنة" },
        ],
      },
      {
        key: "kind",
        label: "نوع القيد",
        type: "select",
        options: OPENING_KIND_FILTERS.filter((filter) => filter.id !== "all").map((filter) => ({
          value: filter.id,
          label: filter.label,
        })),
      },
      {
        key: "effective_date",
        label: "تاريخ السريان",
        type: "date-range",
      },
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

  /** عدّادات شرائح الحالة السريعة — على المجموعة الكاملة لا على المفلترة. */
  const openingCounts = useMemo(() => {
    const posted = unifiedRows.filter((row) => row.status === "POSTED").length;
    const draft = unifiedRows.filter((row) => row.status === "DRAFT").length;
    const reversed = unifiedRows.filter((row) => row.status === "REVERSED").length;
    return { total: unifiedRows.length, posted, draft, reversed };
  }, [unifiedRows]);

  // Filtered rows for Records View (status + advanced filters + search)
  const filteredRows = useMemo(() => {
    let list = unifiedRows;
    if (statusFilter !== "all") {
      list = list.filter((d) => d.status === statusFilter);
    }
    if (kindFilter !== "all") {
      list = list.filter((d) => rowMatchesKind(d, kindFilter));
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (d) =>
          d.document_number.toLowerCase().includes(q) ||
          d.effective_date.includes(q) ||
          (d.notes && d.notes.toLowerCase().includes(q)),
      );
    }
    return applyFilters(
      list,
      filters,
      {
        entry_kind: (row) => row.kind,
        kind: (row) => rowKindIdOf(row),
      },
      { dateAccessors: { effective_date: (row) => row.effective_date } },
    );
  }, [unifiedRows, statusFilter, kindFilter, searchQuery, filters]);

  // Sorted rows (sort panel + table header sort share the same state)
  const sortedRows = useMemo(() => {
    if (!sort?.key) return filteredRows;
    const dir = sort.direction === "desc" ? -1 : 1;
    const valueOf = (row: OpeningLogRow): string | number => {
      switch (sort.key) {
        case "document_number":
          return row.document_number;
        case "kind":
          return row.kind;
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
      { value: "kind", label: "نوع القيد" },
      { value: "status", label: "الحالة" },
      { value: "total_debits", label: "إجمالي المدين" },
      { value: "total_credits", label: "إجمالي الدائن" },
    ],
    [],
  );

  // Total KPIs
  const kpiData = useMemo(() => {
    const list = documents.data ?? [];
    const totalDebits = list.reduce((acc, d) => acc + Number(d.total_debits || 0), 0);
    const totalCredits = list.reduce((acc, d) => acc + Number(d.total_credits || 0), 0);
    const postedCount = list.filter((d) => d.status === "POSTED").length;
    const draftCount = list.filter((d) => d.status === "DRAFT").length;
    return { totalDebits, totalCredits, postedCount, draftCount };
  }, [documents.data]);

  // Unified Columns Definition — القيود المحاسبية الافتتاحية
  const allColumns: DataTableColumn<OpeningLogRow>[] = [
    {
      /*
       * التاريخ لم يعد عمودًا مستقلًا: صار سطرًا تحت رقم المستند داخل عمود
       * «رقم السند». قراءة السند تبدأ برقمه وتاريخه معًا، وعمودين منفصلين
       * كانا يستهلكان عرضًا في جدول يضم أصلاً تفصيل الأقسام المالية.
       */
      key: "document_number",
      header: "رقم السند",
      sortable: true,
      cell: (row) => (
        <div className="flex flex-col gap-0.5 py-0.5">
          <span className="font-mono font-bold text-foreground text-xs">{row.document_number}</span>
          <span className="font-mono text-[10px] text-muted-foreground">{row.effective_date}</span>
        </div>
      ),
    },
    {
      key: "kind",
      header: "نوع القيد",
      sortable: true,
      cell: (row) => <KindPill kind={row.kind} />,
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
        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-xs">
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
        <span className="font-mono font-bold text-foreground text-xs">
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
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setSelectedKey(row.key)}
            className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground cursor-pointer"
            title="عرض التفاصيل"
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">تفاصيل</span>
          </button>

          {row.opening && row.status === "DRAFT" && (
            <>
              <button
                type="button"
                onClick={() => void handleEditDraft(row.opening!)}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-semibold text-foreground transition hover:bg-muted cursor-pointer"
                title="تعديل المسودة"
              >
                <Pencil className="h-3 w-3" />
                <span>تعديل</span>
              </button>
              <button
                type="button"
                onClick={() => post.mutate(row.id)}
                disabled={!row.is_balanced || post.isPending}
                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-30 cursor-pointer"
                title={row.is_balanced ? "ترحيل إلى الأستاذ والمخازن" : "القيد غير متوازن بعد"}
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
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300 transition hover:bg-rose-500/20 cursor-pointer"
              title="عكس القيد الافتتاحي"
            >
              <Undo2 className="h-3 w-3" />
              <span>عكس</span>
            </button>
          )}
        </div>
      ),
    },
  ];

  // الأعمدة الظاهرة حسب اختيار المستخدم (مكون اختيار الأعمدة)
  const documentColumns = useMemo(
    () => allColumns.filter((column) => openingColumns.visibility[column.key] !== false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openingColumns.visibility],
  );

  // Options for PartyPicker (Customers & Suppliers)
  const customerOptions: PartyOption[] = useMemo(() => {
    return (customers.data ?? [])
      .filter((c) => !c.is_system) // Guard: exclude system cash customer from credit opening balances
      .map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        balance: c.balance,
        is_system: c.is_system,
      }));
  }, [customers.data]);

  const supplierOptions: PartyOption[] = useMemo(() => {
    return (suppliers.data ?? [])
      .filter((s) => !s.is_system) // المورد النقدي تجميعي ولا يحمل رصيداً افتتاحياً.
      .map((s) => ({
        id: s.id,
        name: s.name,
        phone: s.phone,
        balance: s.balance,
        is_system: s.is_system,
      }));
  }, [suppliers.data]);

  // Filter Chart of Accounts
  const relevantAccounts = useMemo(() => {
    if (!accounts.data) return [];
    if (section === "BANK") {
      return accounts.data.filter(
        (a) => a.code.startsWith("111") || a.code.startsWith("112") || a.code.startsWith("113"),
      );
    }
    if (section === "ASSET") {
      return accounts.data.filter((a) => a.code.startsWith("14"));
    }
    if (section === "LIABILITY") {
      return accounts.data.filter((a) => a.code.startsWith("21") || a.code.startsWith("22"));
    }
    return [];
  }, [accounts.data, section]);

  /**
   * الحسابات **المحاسبية** المتاحة لقسم البنوك والمحافظ — بغض النظر عن القسم
   * المختار حالياً، لأن قسم BANK يعرضها داخل نموذجه مباشرة.
   *
   * المنشأة تُمسك حساباً واحداً للبنوك (1111) وحساباً واحداً للمحافظ (1131)،
   * ولا تُنشئ حساباً لكل بنك أو محفظة. لذلك الاختيار هنا على مستوى الحساب
   * المحاسبي وليس على مستوى الحساب البنكي التشغيلي.
   */
  const bankChartAccounts = useMemo(() => {
    if (!accounts.data) return [];
    return accounts.data.filter(
      (a) => a.code.startsWith("111") || a.code.startsWith("113") || a.code === "1101",
    );
  }, [accounts.data]);

  return (
    <ModuleGuard moduleId="expenses">
      <div className="w-full space-y-3 px-2 sm:px-5 py-1.5 sm:py-3" dir="rtl">
        {/* شريط العنوان المرفوع لأعلى بدون هوامش وبدون نص الشرح المحذوف */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-foreground">
            الأرصدة الافتتاحية للمنشأة
          </h1>

          {activeTab === "records" && (
            <button
              type="button"
              onClick={() => {
                setDraft([]);
                setEditingDocumentId(null);
                setActiveTab("compose");
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95 transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>قيد افتتاحي جديد</span>
            </button>
          )}
        </div>

        {/* Global Errors / Notices */}
        <QueryErrorGuard
          error={
            documents.error ?? items.error ?? customers.error ?? suppliers.error ?? warehouses.error
          }
        />

        {error && (
          <div className="flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs font-bold text-rose-700 dark:text-rose-300 animate-in fade-in">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
            <p>{error}</p>
          </div>
        )}

        {notice && !error && (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 animate-in fade-in">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            <p>{notice}</p>
          </div>
        )}

        {/* ─── Top Tabs Switcher (سجل القيود / إعداد قيد جديد) ─── */}
        <div className="flex items-center gap-2 border-b border-border/60 pb-2.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab("records")}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition cursor-pointer shrink-0 ${
              activeTab === "records"
                ? "bg-primary text-primary-foreground shadow-md shadow-primary/20"
                : "bg-surface-2 text-muted-foreground hover:bg-surface-3 hover:text-foreground"
            }`}
          >
            <Scale className="h-4 w-4" />
            <span>سجل القيود والمستندات</span>
            <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px]">
              {documents.data?.length ?? 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("compose")}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition cursor-pointer shrink-0 ${
              activeTab === "compose"
                ? "bg-primary text-primary-foreground shadow-md shadow-primary/20"
                : "bg-surface-2 text-muted-foreground hover:bg-surface-3 hover:text-foreground"
            }`}
          >
            <Plus className="h-4 w-4" />
            <span>{editingDocumentId ? "تعديل مسودة القيد" : "إعداد وإضافة قيد افتتاحي"}</span>
            {draft.length > 0 && (
              <span className="rounded-full bg-amber-500 text-white px-2 py-0.5 text-[10px] font-mono">
                {draft.length}
              </span>
            )}
          </button>
        </div>

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* التبويب الأول: سجل القيود والمستندات (Records View & Audit)          */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === "records" && (
          <div className="space-y-5 animate-in fade-in duration-150">
            {/* بطاقات الملخص والمؤشرات العلوية */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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

            {/*
              شريط الأدوات الموحد + الفلترة السريعة الموحدة بنفس ترتيب شاشة المنتجات:
              بحث → فلترة → ترتيب → تبديل العرض → اختيار الأعمدة، ثم شرائح الحالة.
            */}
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
                  {
                    id: "all",
                    label: "الكل",
                    count: openingCounts.total,
                    tone: "primary",
                  },
                  {
                    id: "POSTED",
                    label: "المرحَّلة",
                    count: openingCounts.posted,
                    tone: "success",
                  },
                  {
                    id: "DRAFT",
                    label: "المسودات",
                    count: openingCounts.draft,
                    tone: "warning",
                  },
                  {
                    id: "REVERSED",
                    label: "المعكوسة",
                    count: openingCounts.reversed,
                    tone: "danger",
                  },
                ]}
              />
            </RecordsToolbar>

            {/* لوحة الفلترة المتقدمة الموحدة: نوع القيد + نوع المستند */}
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

            {/* السجل الموحد (RecordsView) */}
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
                  className={`group relative flex flex-col justify-between rounded-2xl border p-4 transition-all cursor-pointer ${
                    row.key === selectedKey
                      ? "border-primary bg-primary/5 shadow-md shadow-primary/10"
                      : "border-border/80 bg-surface/80 hover:border-primary/40 hover:bg-surface"
                  }`}
                >
                  <div className="flex items-start justify-between border-b border-border/50 pb-3">
                    <div>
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
                    <KindPill kind={row.kind} />
                  </div>

                  <div className="space-y-2 py-3 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-muted-foreground block text-[11px]">
                          المدين (الأصول):
                        </span>
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {yer(row.total_debits)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[11px]">
                          الدائن (الخصوم):
                        </span>
                        <span className="font-mono font-bold text-foreground">
                          {yer(row.total_credits)}
                        </span>
                      </div>
                    </div>

                    {/* ملخص تفصيلي غني باللغة العربية لبنود القيد */}
                    <div className="flex flex-wrap gap-1 pt-1.5 border-t border-border/40">
                      {row.receivable_amount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-blue-500/10 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300">
                          👥 عملاء: {yer(row.receivable_amount)}
                        </span>
                      )}
                      {row.payable_amount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                          🏢 موردون: {yer(row.payable_amount)}
                        </span>
                      )}
                      {(row.cash_amount > 0 || row.bank_amount > 0) && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                          💵 نقدية وبنوك: {yer(row.cash_amount + row.bank_amount)}
                        </span>
                      )}
                      {row.asset_amount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-700 dark:text-purple-300">
                          🏛️ أصول: {yer(row.asset_amount)}
                        </span>
                      )}
                      {row.capital_amount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                          ⚖️ رأس المال: {yer(row.capital_amount)}
                        </span>
                      )}
                    </div>
                  </div>

                  {row.notes && (
                    <p className="text-[11px] text-muted-foreground truncate border-t border-border/40 pt-2">
                      {row.notes}
                    </p>
                  )}

                  <div className="mt-2 flex items-center justify-between pt-2 border-t border-border/50">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {row.is_balanced ? "✓ قيد متوازن" : "⚠️ غير متوازن"}
                    </span>
                    <button
                      type="button"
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
                  "انقر على زر «قيد افتتاحي جديد» بالأعلى لتسجيل أول قيد محاسبي للمنشأة.",
                icon: <BookOpen className="size-6 text-primary" />,
              }}
            />
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* التبويب الثاني: إعداد وإضافة رصيد افتتاحي (Composer & Entry)         */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === "compose" && (
          <div className="space-y-5 animate-in fade-in duration-150">
            <Card className="overflow-hidden border-primary/20 shadow-lg">
              {/* رأس النموذج وملاحظات المسودة */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 p-4 sm:p-5 bg-surface-2/40">
                <div className="flex items-center gap-3">
                  <div className="grid size-11 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary shadow-xs">
                    <BookOpen className="size-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-foreground">
                      {editingDocumentId ? "تعديل مسودة القيد الافتتاحي" : "إعداد قيد افتتاحي جديد"}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      اختر القسم ثم حدد الطرف أو الصنف وأدخل الرصيد ليتم موازنته وترحيله
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab("records")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3.5 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer transition"
                  >
                    <ArrowRight className="size-3.5" />
                    <span>العودة للسجل</span>
                  </button>
                </div>
              </div>

              <div className="space-y-4 p-3.5 sm:p-5 bg-gradient-to-b from-primary/[0.02] to-transparent">
                {/* الصف الأول: التاريخ والقسم بدون علامة النجمة وبدون مسافات فارغة زائدة */}
                <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2 rounded-2xl border border-border/70 bg-card/70 p-3 sm:p-4">
                  <div className="w-full">
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      تاريخ السريان
                    </label>
                    <PosDatePicker
                      value={effectiveDate}
                      onChange={setEffectiveDate}
                      lang="ar"
                      label="تاريخ السريان"
                      className="h-10 w-full justify-between rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground shadow-xs"
                    />
                  </div>

                  <div className="w-full">
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      قسم الرصيد الافتتاحي
                    </label>
                    <select
                      value={section}
                      onChange={(e) => {
                        const next = e.target.value as OpeningSection;
                        setSection(next);
                        setRefId("");
                        setAmount("");
                        setSelectedAccountCode("");
                      }}
                      className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60 cursor-pointer shadow-xs"
                    >
                      {OPENING_SECTIONS.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label} ({s.defaultAccountCode})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* ─── مدخلات قسم ذمم العملاء (RECEIVABLE) عبر PartyPicker ─── */}
                {section === "RECEIVABLE" && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 sm:p-5 space-y-4">
                    <div className="flex items-center gap-2 border-b border-primary/15 pb-2.5">
                      <UsersIcon className="h-4 w-4 text-primary" />
                      <span className="text-xs font-bold text-foreground">
                        تحديد العميل وطبيعة الرصيد (مدين / دفعة مقدمة)
                      </span>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          العميل المستهدف *
                        </label>
                        <PartyPicker
                          kind="customer"
                          options={customerOptions}
                          value={refId}
                          onChange={setRefId}
                          lang="ar"
                          label="العميل"
                          emptyLabel="اختر العميل بالاسم أو الهاتف…"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          طبيعة الرصيد الافتتاحي *
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSide("DEBIT")}
                            className={`flex-1 rounded-xl p-2.5 text-xs font-bold transition cursor-pointer ${
                              side === "DEBIT"
                                ? "bg-emerald-600 text-white shadow-xs"
                                : "bg-surface border border-border text-muted-foreground hover:bg-muted"
                            }`}
                          >
                            مدين (مستحق على العميل)
                          </button>
                          <button
                            type="button"
                            onClick={() => setSide("CREDIT")}
                            className={`flex-1 rounded-xl p-2.5 text-xs font-bold transition cursor-pointer ${
                              side === "CREDIT"
                                ? "bg-rose-600 text-white shadow-xs"
                                : "bg-surface border border-border text-muted-foreground hover:bg-muted"
                            }`}
                          >
                            دائن (دفعة مقدمة للعميل)
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ─── مدخلات قسم ذمم الموردين (PAYABLE) عبر PartyPicker ─── */}
                {section === "PAYABLE" && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 sm:p-5 space-y-4">
                    <div className="flex items-center gap-2 border-b border-primary/15 pb-2.5">
                      <TruckIcon className="h-4 w-4 text-primary" />
                      <span className="text-xs font-bold text-foreground">
                        تحديد المورد وطبيعة الرصيد (دائن / دفعة مقدمة)
                      </span>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          المورد المستهدف *
                        </label>
                        <PartyPicker
                          kind="supplier"
                          options={supplierOptions}
                          value={refId}
                          onChange={setRefId}
                          lang="ar"
                          label="المورد"
                          emptyLabel="اختر المورد بالاسم أو الهاتف…"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          طبيعة الرصيد الافتتاحي *
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSide("CREDIT")}
                            className={`flex-1 rounded-xl p-2.5 text-xs font-bold transition cursor-pointer ${
                              side === "CREDIT"
                                ? "bg-rose-600 text-white shadow-xs"
                                : "bg-surface border border-border text-muted-foreground hover:bg-muted"
                            }`}
                          >
                            دائن (مستحق للمورد)
                          </button>
                          <button
                            type="button"
                            onClick={() => setSide("DEBIT")}
                            className={`flex-1 rounded-xl p-2.5 text-xs font-bold transition cursor-pointer ${
                              side === "DEBIT"
                                ? "bg-emerald-600 text-white shadow-xs"
                                : "bg-surface border border-border text-muted-foreground hover:bg-muted"
                            }`}
                          >
                            مدين (دفعة مقدمة للمورد)
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ─── مدخلات قسم الصندوق (CASH) ─── */}
                {section === "CASH" && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 sm:p-5 space-y-4">
                    <div className="flex items-center gap-2 border-b border-primary/15 pb-2.5">
                      <Wallet className="h-4 w-4 text-primary" />
                      <span className="text-xs font-bold text-foreground">
                        تحديد الصندوق النقدية المقيد عليه الرصيد الافتتاحي
                      </span>
                    </div>

                    <div className="max-w-md">
                      <label className="mb-1.5 block text-xs font-bold text-foreground">
                        اختر الصندوق المسجل بالنظام *
                      </label>
                      <select
                        value={cashboxId}
                        onChange={(e) => setCashboxId(e.target.value)}
                        className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60 cursor-pointer"
                      >
                        {(cashboxes.data ?? []).map((cb) => (
                          <option key={cb.id} value={cb.id}>
                            {cb.name_ar} ({cb.code}) {cb.is_default ? "— الافتراضي" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* ─── مدخلات قسم البنك والمحافظ (BANK) ─── */}
                {section === "BANK" && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 sm:p-5 space-y-4">
                    <div className="flex items-center gap-2 border-b border-primary/15 pb-2.5">
                      <Landmark className="h-4 w-4 text-primary" />
                      <span className="text-xs font-bold text-foreground">
                        تحديد الحساب المحاسبي للبنك أو المحفظة الإلكترونية
                      </span>
                    </div>

                    <div className="max-w-md">
                      <label className="mb-1.5 block text-xs font-bold text-foreground">
                        اختر الحساب من دليل الحسابات *
                      </label>
                      {/*
                        الاختيار هنا هو **الحساب المحاسبي** (حـ/ 1111 البنوك أو
                        حـ/ 1131 المحافظ الإلكترونية)، لأن المنشأة تُمسك حسابًا
                        واحدًا لكل نوع ولا تنشئ حسابًا لكل بنك أو محفظة.

                        كان الحقل السابق يسرد `company_bank_accounts` — وهي سجلات
                        تشغيلية اختيارية قد تكون فارغة تمامًا، فيظهر صندوق اختيار
                        بلا خيارات ويستحيل إكمال البند. الحساب المحاسبي موجود دومًا
                        في دليل الحسابات، وصلاحيته هي ما يحدد ترحيل القيد فعلاً.
                      */}
                      <select
                        value={selectedAccountCode}
                        onChange={(e) => setSelectedAccountCode(e.target.value)}
                        className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60 cursor-pointer"
                      >
                        <option value="">
                          — الحساب الافتراضي (حـ/ {meta.defaultAccountCode}) —
                        </option>
                        {bankChartAccounts.map((a) => (
                          <option key={a.id} value={a.code}>
                            {a.code} — {a.name_ar}
                          </option>
                        ))}
                      </select>

                      {bankChartAccounts.length === 0 && (
                        <p className="mt-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                          لا يوجد في دليل الحسابات حساب بنكي أو محفظة قابل للترحيل (حـ/ 1111 أو
                          1131). راجع دليل الحسابات أولاً.
                        </p>
                      )}

                      {(bankAccounts.data ?? []).length > 0 && (
                        <div className="mt-3 space-y-1.5">
                          <label className="block text-[11px] font-bold text-muted-foreground">
                            ربط تشغيلي اختياري (اسم البنك/المحفظة ورقم الحساب)
                          </label>
                          <select
                            value={bankAccountId}
                            onChange={(e) => setBankAccountId(e.target.value)}
                            className="h-9 w-full rounded-xl border border-border bg-surface px-3 text-[11px] font-semibold text-foreground outline-none transition focus:border-primary/60 cursor-pointer"
                          >
                            <option value="">— بدون ربط تشغيلي —</option>
                            {(bankAccounts.data ?? []).map((ba) => (
                              <option key={ba.id} value={ba.id}>
                                {ba.bank_name} — {ba.name_ar}{" "}
                                {ba.account_number ? `(${ba.account_number})` : ""}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* ─── الحسابات والمدخلات الخاصة بالأصول الثابتة ─── */}
                {section === "ASSET" && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 sm:p-5 space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          اسم أو مواصفات الأصل الثابت
                        </label>
                        <input
                          type="text"
                          value={assetName}
                          onChange={(e) => setAssetName(e.target.value)}
                          placeholder="مثال: شاحنة نقل دينا 2020 / خط طحن كهربائي"
                          className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          تصنيف حساب الأصل من دليل الحسابات
                        </label>
                        <select
                          value={selectedAccountCode}
                          onChange={(e) => setSelectedAccountCode(e.target.value)}
                          className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60 cursor-pointer"
                        >
                          <option value="">— الحساب الافتراضي ({meta.defaultAccountCode}) —</option>
                          {relevantAccounts.map((a) => (
                            <option key={a.id} value={a.code}>
                              {a.code} — {a.name_ar}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2 pt-2 border-t border-primary/10">
                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          مجمع الإهلاك السابق للأصل (اختياري — دائن حـ/ 1491)
                        </label>
                        <AmountInput
                          min={0}
                          aria-label="مجمع الإهلاك السابق"
                          value={toNumberOrNull(accumulatedDepreciation)}
                          onValueChange={(v) =>
                            setAccumulatedDepreciation(v == null ? "" : String(v))
                          }
                          placeholder="0.00 ر.ي (إذا كان للأصل إهلاك سابق)"
                          wordsClassName="text-[10px]"
                        />
                        <p className="text-[10px] text-muted-foreground mt-1">
                          💡 سيتم تسجيل مجمع الإهلاك تلقائياً بالطرف الدائن (حـ/ 1491) لضبط القيمة
                          الدفترية للأصل.
                        </p>
                      </div>

                      {Number(amount) > 0 && Number(accumulatedDepreciation) > 0 && (
                        <div className="flex flex-col justify-center rounded-xl bg-surface/80 p-3 text-xs border border-border/60">
                          <span className="text-muted-foreground text-[11px]">
                            صافي القيمة الدفترية الافتتاحية:
                          </span>
                          <span className="text-sm font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                            {yer(Math.max(0, Number(amount) - Number(accumulatedDepreciation)))}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* ─── الحساب المالي للالتزامات الأخرى ─── */}
                {section === "LIABILITY" && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 sm:p-5 space-y-4">
                    <div className="max-w-md">
                      <label className="mb-1.5 block text-xs font-bold text-foreground">
                        اختر حساب الالتزام من دليل الحسابات
                      </label>
                      <select
                        value={selectedAccountCode}
                        onChange={(e) => setSelectedAccountCode(e.target.value)}
                        className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60 cursor-pointer"
                      >
                        <option value="">— الحساب الافتراضي ({meta.defaultAccountCode}) —</option>
                        {relevantAccounts.map((a) => (
                          <option key={a.id} value={a.code}>
                            {a.code} — {a.name_ar}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* ─── صف إدخال المبلغ النهائي وزر الإضافة للمسودة ─── */}
                <div className="flex flex-col sm:flex-row items-end justify-between gap-3 pt-2">
                  <div className="w-full sm:w-80">
                    <label className="mb-1 block text-xs font-bold text-foreground">
                      المبلغ المالي للبند (ر.ي) *
                    </label>
                    <AmountInput
                      min={0}
                      aria-label="المبلغ المالي للبند"
                      value={toNumberOrNull(amount)}
                      onValueChange={(v) => setAmount(v == null ? "" : String(v))}
                      placeholder="0.00"
                      wordsClassName="text-xs"
                      containerClassName="[&_input]:h-12 [&_input]:rounded-xl [&_input]:px-4 [&_input]:text-lg [&_input]:font-black"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={addLine}
                    className="w-full sm:w-auto h-12 inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-6 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 transition hover:bg-primary/90 active:scale-95 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>إضافة البند إلى مسودة القيد</span>
                  </button>
                </div>
              </div>

              {/* ─── جدول مسودة البنود الحالية وبطاقة الموازنة الآلية ─── */}
              {draft.length > 0 && (
                <div className="border-t border-border/70 p-3.5 sm:p-5 space-y-4 bg-surface/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                      <Layers className="h-4 w-4 text-primary" />
                      بنود مسودة القيد الحالية ({draft.length})
                    </h4>

                    {draftTotals.diff !== 0 && (
                      <button
                        type="button"
                        onClick={handleAutoBalanceCapital}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition active:scale-95 cursor-pointer"
                        title="إضافة بند رأس المال لموازنة القيد فوراً"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                        <span>
                          ⚡ موازنة القيد آلياً برأس المال (حـ/ 3111:{" "}
                          {yer(Math.abs(draftTotals.diff))})
                        </span>
                      </button>
                    )}
                  </div>

                  {/* ملاحظة توضيحية خفيفة للموازنة التلقائية برأس المال */}
                  <div className="flex items-center gap-2 rounded-xl bg-primary/[0.06] p-2.5 text-[11px] text-muted-foreground border border-primary/15">
                    <HelpCircle className="size-4 shrink-0 text-primary" />
                    <span>
                      <strong>ملاحظة توازن:</strong> تتم موازنة صافي الأصول تلقائياً مقابل رأس المال
                      الافتتاحي (حـ/ 3111) عند الحفظ لضمان توازن القيد المحاسبي فورياً دون أي تعليق.
                    </span>
                  </div>

                  <div className="overflow-x-auto rounded-2xl border border-border/70 bg-surface">
                    <table className="w-full min-w-[550px] text-xs">
                      <thead>
                        <tr className="border-b border-border/70 bg-muted/30 text-start text-muted-foreground">
                          <th className="p-3 text-start font-semibold">القسم</th>
                          <th className="p-3 text-start font-semibold">طرف القيد</th>
                          <th className="p-3 text-start font-semibold">الحساب</th>
                          <th className="p-3 text-start font-semibold">البيان والتفاصيل</th>
                          <th className="p-3 text-end font-semibold">المبلغ (ر.ي)</th>
                          <th className="p-3 text-center w-12">حذف</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {draft.map((l, i) => {
                          const isDebit =
                            l.side === "DEBIT" ||
                            (!l.side &&
                              ["RECEIVABLE", "CASH", "BANK", "ASSET"].includes(l.section));
                          return (
                            <tr key={i} className="hover:bg-muted/30 transition">
                              <td className="p-3 font-semibold text-foreground">
                                {OPENING_SECTIONS.find((s) => s.value === l.section)?.label}
                              </td>
                              <td className="p-3">
                                <span
                                  className={cn(
                                    "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold",
                                    isDebit
                                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                      : "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                                  )}
                                >
                                  {isDebit ? "مدين (أصل)" : "دائن (خصم/ملكية)"}
                                </span>
                              </td>
                              <td className="p-3 font-mono text-muted-foreground">
                                {l.ledger_account_code || "—"}
                              </td>
                              <td className="p-3 text-foreground font-medium">{l.description}</td>
                              <td className="p-3 text-end font-mono font-bold text-foreground">
                                {yer(l.amount)}
                              </td>
                              <td className="p-3 text-center">
                                <button
                                  type="button"
                                  onClick={() => removeDraftLine(i)}
                                  className="grid h-7 w-7 place-items-center rounded-lg text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                                  title="حذف البند"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* ─── مكون ملاحظة وبيان المستند في أسفل الفورم مع بطاقة الموازنة والأزرار ─── */}
              <div className="border-t border-border/70 p-3.5 sm:p-5 bg-card/40 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-foreground">
                    ملاحظات أو بيان المستند العام
                  </label>
                  <input
                    type="text"
                    value={documentNotes}
                    onChange={(e) => setDocumentNotes(e.target.value)}
                    placeholder="اكتب هنا أي ملاحظات أو بيان توضيحي للمستند..."
                    className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-medium text-foreground outline-none transition focus:border-primary/60"
                  />
                </div>

                {draft.length > 0 ? (
                  <div className="grid gap-3 rounded-2xl border border-border/80 bg-surface/80 p-3.5 sm:p-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 items-center">
                    <div>
                      <span className="text-[11px] text-muted-foreground block">
                        إجمالي المدين (الأصول)
                      </span>
                      <Mono className="text-base font-bold text-emerald-600 dark:text-emerald-400">
                        {yer(draftTotals.debit)}
                      </Mono>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground block">
                        إجمالي الدائن (الخصوم)
                      </span>
                      <Mono className="text-base font-bold text-foreground">
                        {yer(draftTotals.credit)}
                      </Mono>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground block">فارق التوازن</span>
                      <Mono
                        className={cn(
                          "text-base font-bold",
                          draftTotals.diff === 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-600",
                        )}
                      >
                        {draftTotals.diff === 0
                          ? "✓ متوازن تماماً"
                          : `يُوازن برأس المال: ${yer(Math.abs(draftTotals.diff))}`}
                      </Mono>
                      <p className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                        * تتم موازنة القيد تلقائياً مع رأس المال (حـ/ 3111) عند الحفظ والترحيل.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row justify-stretch sm:justify-end gap-2 col-span-1 sm:col-span-2 lg:col-span-1">
                      <button
                        type="button"
                        onClick={() => save.mutate({ postImmediate: false })}
                        disabled={save.isPending || draft.length === 0}
                        className="w-full sm:w-auto rounded-xl border border-border px-4 py-2.5 text-xs font-bold text-foreground hover:bg-muted transition disabled:opacity-40 cursor-pointer text-center"
                      >
                        {save.isPending ? "جارٍ الحفظ…" : "حفظ كمسودة"}
                      </button>

                      <button
                        type="button"
                        onClick={() => save.mutate({ postImmediate: true })}
                        disabled={save.isPending || draft.length === 0}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-2.5 text-xs font-bold text-white shadow-md hover:opacity-95 transition disabled:opacity-40 cursor-pointer"
                      >
                        <Check className="h-4 w-4" />
                        <span>حفظ وترحيل فوري</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    💡 أضف بنداً واحداً على الأقل بالضغط على «إضافة البند إلى مسودة القيد» أعلاه
                    لتفعيل الحفظ والترحيل المالي.
                  </p>
                )}
              </div>
            </Card>
          </div>
        )}

        {/* ─── لوحة تفاصيل جانبية (نفس نمط شاشة العملاء/الموردين) ─── */}
        {selected && (
          <OpeningDetailsSheet
            title={`تفاصيل المستند ${selected.document_number}`}
            subtitle="سجل الأطراف المحاسبية والحسابات المقيدة وتوجيه الأستاذ العام"
            icon={<Layers className="size-5" />}
            onClose={() => setSelectedKey(null)}
            extraHeaderActions={
              <button
                type="button"
                onClick={handlePrintOpeningVoucher}
                disabled={!lines.data?.length}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-bold text-foreground hover:bg-muted transition cursor-pointer shadow-xs disabled:opacity-40"
                title="طباعة سند القيد الافتتاحي الرسمي"
              >
                <Printer className="size-3.5 text-primary" />
                <span>طباعة السند</span>
              </button>
            }
            footer={
              <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                <button
                  type="button"
                  onClick={handlePrintOpeningVoucher}
                  disabled={!lines.data?.length}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-4 py-2 text-xs font-bold text-foreground hover:bg-muted transition cursor-pointer disabled:opacity-40"
                >
                  <Printer className="size-3.5 text-primary" />
                  <span>طباعة سند القيد (PDF)</span>
                </button>

                {selected.status === "DRAFT" && (
                  <button
                    type="button"
                    onClick={() => post.mutate(selected.id)}
                    disabled={!selected.is_balanced || post.isPending}
                    className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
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

            <h4 className="mt-5 mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
              بنود القيد
            </h4>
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
                      <th className="p-3 text-start font-semibold">القسم والطرف المحاسبي</th>
                      <th className="p-3 text-start font-semibold">طرف القيد</th>
                      <th className="p-3 text-start font-semibold">رقم واسم الحساب</th>
                      <th className="p-3 text-start font-semibold">البيان والشرح الكامل</th>
                      <th className="p-3 text-end font-semibold">المبلغ (ر.ي)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {lines.data.map((l) => {
                      const isDebit = l.side === "DEBIT";
                      const p = items.data?.find((x: any) => x.id === l.product_id);
                      const w = warehouses.data?.find((x) => x.id === l.warehouse_id);
                      const c = customers.data?.find((x) => x.id === l.customer_id);
                      const s = suppliers.data?.find((x) => x.id === l.supplier_id);
                      const cb = cashboxes.data?.find(
                        (x) => x.id === l.cashbox_id || x.id === l.ref_id,
                      );
                      const ba = bankAccounts.data?.find(
                        (x) => x.id === l.bank_account_id || x.id === l.ref_id,
                      );
                      const acct = accounts.data?.find((x) => x.code === l.ledger_account_code);

                      const entityBadge = p
                        ? `صنف: ${p.name_ar || p.name}${w ? ` — مستودع: ${w.name_ar || w.name}` : ""}`
                        : c
                          ? `عميل: ${c.name}`
                          : s
                            ? `مورد: ${s.name}`
                            : cb
                              ? `صندوق: ${cb.name_ar} (${cb.code})`
                              : ba
                                ? `${ba.kind === "WALLET" ? "محفظة" : "بنك"}: ${ba.bank_name} — ${ba.name_ar}`
                                : null;

                      return (
                        <tr key={l.id} className="hover:bg-muted/30 transition">
                          <td className="p-3">
                            <span className="font-semibold text-foreground block">
                              {OPENING_SECTIONS.find((sec) => sec.value === l.section)?.label ??
                                l.section}
                            </span>
                            {entityBadge && (
                              <span className="block text-[11px] font-medium text-primary/90 mt-0.5">
                                {entityBadge}
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <Pill tone={isDebit ? "emerald" : "rose"}>
                              {isDebit ? "مدين (أصل)" : "دائن (التزام/ملكية)"}
                            </Pill>
                          </td>
                          <td className="p-3 font-mono text-muted-foreground">
                            <div>{l.ledger_account_code || "—"}</div>
                            {acct && (
                              <div className="text-[10px] text-muted-foreground font-sans truncate max-w-[130px]">
                                {acct.name_ar}
                              </div>
                            )}
                          </td>
                          <td className="p-3 text-foreground font-medium">
                            <p>{l.description}</p>
                            {Number(l.quantity) > 0 && (
                              <p className="text-[11px] text-muted-foreground font-mono mt-0.5">
                                الكمية: {l.quantity} × التكلفة: {yer(Number(l.unit_cost) || 0)}
                              </p>
                            )}
                          </td>
                          <td className="p-3 text-end font-mono font-bold text-foreground">
                            {yer(l.amount)}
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

        {/* لوحة الترتيب (نفس شيت الترتيب المستخدم في المنتجات والمخزون) */}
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

/* ─── أنواع ومساعدات السجل الموحد ─── */

type OpeningKindFilter =
  "all" | "RECEIVABLE" | "PAYABLE" | "CASH" | "BANK" | "ASSET" | "LIABILITY" | "CAPITAL";

interface OpeningLogRow {
  /** مفتاح فريد داخل السجل الموحد (ob:<id>). */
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

const OPENING_KIND_FILTERS: { id: OpeningKindFilter; label: string; icon: React.ReactNode }[] = [
  { id: "all", label: "كل القيود", icon: <Layers className="h-3.5 w-3.5" /> },
  { id: "RECEIVABLE", label: "قيود العملاء", icon: <Users className="h-3.5 w-3.5" /> },
  { id: "PAYABLE", label: "قيود الموردين", icon: <Truck className="h-3.5 w-3.5" /> },
  { id: "CASH", label: "قيود الصندوق", icon: <Wallet className="h-3.5 w-3.5" /> },
  { id: "BANK", label: "قيود البنوك والمحافظ", icon: <Landmark className="h-3.5 w-3.5" /> },
  { id: "ASSET", label: "قيود الأصول الثابتة", icon: <Building2 className="h-3.5 w-3.5" /> },
  { id: "LIABILITY", label: "قيود الالتزامات", icon: <Scale className="h-3.5 w-3.5" /> },
  { id: "CAPITAL", label: "قيود رأس المال", icon: <Coins className="h-3.5 w-3.5" /> },
];

/**
 * اختيار نوع القيد نُقل إلى لوحة الفلترة المتقدمة الموحّدة
 * (`RecordsFilterPanel`) بدل القائمة المنسدلة المحلية، حتى يكون الوصول إلى
 * الفلترة من مكان واحد وبنفس الترتيب على كل الشاشات.
 */

/** هل ينتمي المستند إلى نوع القيد المطلوب؟ (المستند قد يحمل أكثر من قسم) */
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

const SECTION_AMOUNT_COLUMNS: { key: string; header: string }[] = [
  { key: "receivable_amount", header: "ذمم العملاء" },
  { key: "payable_amount", header: "ذمم الموردين" },
  { key: "cash_amount", header: "النقدية بالصندوق" },
  { key: "bank_amount", header: "الأرصدة البنكية" },
  { key: "asset_amount", header: "الأصول الثابتة" },
  { key: "liability_amount", header: "التزامات أخرى" },
  { key: "capital_amount", header: "رأس المال" },
];

function KindPill({ kind }: { kind: "ACCOUNTING" }) {
  return <Pill tone="sky">قيد محاسبي</Pill>;
}

/** لوحة تفاصيل جانبية بنفس تنسيق شاشة العملاء/الموردين. */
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
        className="relative h-full w-full max-w-2xl border-s border-border/80 bg-background/95 backdrop-blur-md p-5 sm:p-6 shadow-2xl overflow-y-auto animate-in slide-in-from-left duration-200"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        <div className="absolute -top-10 -right-10 size-40 rounded-full bg-primary/20 blur-3xl pointer-events-none" />

        <div className="flex items-start justify-between pb-4 border-b border-border/60">
          <div className="flex items-center gap-3.5">
            <div className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary border border-primary/20 shadow-sm">
              {icon}
            </div>
            <div>
              <h3 className="text-lg font-bold text-foreground">{title}</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {extraHeaderActions}
            <button
              type="button"
              onClick={onClose}
              className="grid size-9 place-items-center rounded-full bg-surface-2 text-muted-foreground hover:text-foreground transition cursor-pointer"
              title="إغلاق"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="mt-5">{children}</div>

        {footer && <div className="mt-5 border-t border-border/60 pt-4">{footer}</div>}
      </div>
    </div>
  );
}

function SheetStat({ label, value, tone }: { label: string; value: string; tone?: "emerald" }) {
  return (
    <div className="rounded-xl border border-border/70 bg-surface/60 p-3.5">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-1 font-mono text-sm font-bold",
          tone === "emerald" ? "text-emerald-600 dark:text-emerald-400" : "text-foreground",
        )}
      >
        {value}
      </div>
    </div>
  );
}

function roundNum(n: number) {
  return Math.round(n * 100) / 100;
}

function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function UsersIcon(props: React.SVGProps<SVGSVGElement>) {
  return <Building2 {...(props as any)} />;
}

function TruckIcon(props: React.SVGProps<SVGSVGElement>) {
  return <Building2 {...(props as any)} />;
}
