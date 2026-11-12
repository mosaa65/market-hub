/**
 * /opening-balances — إدارة وترحيل الأرصدة الافتتاحية للمنشأة.
 *
 * تصميم مطور وهوية بصرية موحدة طبقا للمواصفات:
 * 1. تقسيم الشاشة إلى تبويبين:
 *    - التبويب 1: سجل القيود والمستندات (RecordsView الموحد، فلاتر، بحث، فرز، ترحيل وعكس).
 *    - التبويب 2: إعداد وإضافة رصيد افتتاحي (مكونات الاختيار الموحدة: PartyPicker، ProductPicker، WarehousePicker، AmountInput).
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
  Package,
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
  Warehouse as WarehouseIcon,
  HelpCircle,
  Wheat,
} from "lucide-react";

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
  createCustodyOpeningDocument,
  postCustodyOpeningDocument,
  reverseCustodyOpeningDocument,
  fetchCustodyOpeningDocuments,
  yer,
  type OpeningLineDraft,
  type OpeningSection,
  type OpeningSummary,
  type StockableItem,
  type CustomerParty,
  type SupplierParty,
  type CashboxItem,
  type BankAccountItem,
  type CustodyOpeningLineDraft,
  type CustodyOpeningStage,
} from "@/lib/opening-balances";
import { fetchGrainItems, fetchOutputItems } from "@/lib/milling";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { RecordsView, type RecordsViewMode } from "@/components/ui/records-view";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { type DataTableColumn } from "@/components/ui/data-table";
import { ProductPicker, type ProductPickerItem } from "@/components/products/product-picker";
import { PartyPicker, type PartyOption } from "@/components/commerce/party-picker";
import { WarehousePicker, type WarehouseOption } from "@/components/warehouse/warehouse-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { VortexMetricCard } from "@/components/vortex-ui";
import { MillingEmpty, Mono, Pill, QueryErrorGuard } from "@/components/milling/milling-ui";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/opening-balances")({
  component: OpeningBalancesPage,
});

export function OpeningBalancesPage() {
  const qc = useQueryClient();

  // Navigation tab: 'records' | 'compose'
  const [activeTab, setActiveTab] = useState<"records" | "compose" | "custody">("records");

  // Records View states
  const [viewMode, setViewMode] = useState<RecordsViewMode>("table");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "DRAFT" | "POSTED" | "REVERSED">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Composer Form states
  const [draft, setDraft] = useState<OpeningLineDraft[]>([]);
  const [editingDocumentId, setEditingDocumentId] = useState<string | null>(null);
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [documentNotes, setDocumentNotes] = useState("");

  // Line Input states
  const [section, setSection] = useState<OpeningSection>("STOCK");
  const [side, setSide] = useState<"DEBIT" | "CREDIT">("DEBIT");
  const [amount, setAmount] = useState("");
  const [qty, setQty] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [refId, setRefId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [cashboxId, setCashboxId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [selectedAccountCode, setSelectedAccountCode] = useState("");
  const [updateProductCostPrice, setUpdateProductCostPrice] = useState(true);

  // تبويب أمانات المطحنة: مستقل عن القيد المحاسبي، لكنه في الصفحة ذاتها.
  const [custodyDraft, setCustodyDraft] = useState<CustodyOpeningLineDraft[]>([]);
  const [custodyDate, setCustodyDate] = useState(new Date().toISOString().slice(0, 10));
  const [custodyNotes, setCustodyNotes] = useState("");
  const [custodyCustomerId, setCustodyCustomerId] = useState("");
  const [custodyWarehouseId, setCustodyWarehouseId] = useState("");
  const [custodyItemId, setCustodyItemId] = useState("");
  const [custodyStage, setCustodyStage] = useState<CustodyOpeningStage>("RAW_PENDING");
  const [custodyBags, setCustodyBags] = useState("");
  const [custodyKg, setCustodyKg] = useState("");
  const [custodyLegacyReference, setCustodyLegacyReference] = useState("");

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
  const custodyDocuments = useQuery({
    queryKey: ["opening", "custody-documents"],
    queryFn: fetchCustodyOpeningDocuments,
  });
  const custodyGrains = useQuery({
    queryKey: ["opening", "custody-grains"],
    queryFn: fetchGrainItems,
  });
  const custodyOutputs = useQuery({
    queryKey: ["opening", "custody-outputs"],
    queryFn: fetchOutputItems,
  });

  const lines = useQuery({
    queryKey: ["opening", "lines", selectedId],
    queryFn: () => fetchOpeningLines(selectedId!),
    enabled: Boolean(selectedId),
  });

  const selected = documents.data?.find((d) => d.id === selectedId) ?? null;
  const meta = OPENING_SECTIONS.find((s) => s.value === section)!;

  // Selected item object for stock
  const selectedItem = useMemo(() => {
    return items.data?.find((i) => i.id === refId);
  }, [items.data, refId]);

  const itemUnit =
    selectedItem?.unit?.name_ar ||
    selectedItem?.unit?.short_name ||
    selectedItem?.unit?.name ||
    "وحدة";

  // Pre-fill default warehouse
  useEffect(() => {
    if (!warehouseId && warehouses.data?.length) {
      setWarehouseId(warehouses.data[0].id);
    }
  }, [warehouses.data, warehouseId]);

  useEffect(() => {
    if (!custodyWarehouseId && warehouses.data?.length)
      setCustodyWarehouseId(warehouses.data[0].id);
  }, [warehouses.data, custodyWarehouseId]);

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

  // When section changes, set natural side default
  useEffect(() => {
    if (section === "PAYABLE" || section === "LIABILITY" || section === "CAPITAL") {
      setSide("CREDIT");
    } else {
      setSide("DEBIT");
    }
  }, [section]);

  // Auto-populate registered cost price when product is selected
  const handleProductSelect = (p: ProductPickerItem) => {
    setRefId(p.id);
    const existingCost = (p as any).cost_price ?? (p as any).price;
    if (existingCost && existingCost > 0) {
      setUnitCost(String(existingCost));
      const q = Number(qty) || 0;
      if (q > 0) {
        setAmount(String(roundNum(q * existingCost)));
      }
    }
  };

  // Auto-calc amount on Qty or UnitCost change
  const handleQtyOrCostChange = (newQty: string, newCost: string) => {
    setQty(newQty);
    setUnitCost(newCost);
    const q = Number(newQty) || 0;
    const c = Number(newCost) || 0;
    if (q > 0 && c > 0) {
      setAmount(String(roundNum(q * c)));
    }
  };

  // Draft Totals & Balance Calculation
  const draftTotals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const l of draft) {
      const isDebit =
        l.side === "DEBIT" ||
        (!l.side && ["STOCK", "RECEIVABLE", "CASH", "BANK", "ASSET"].includes(l.section));
      if (isDebit) {
        debit += Number(l.amount) || 0;
      } else {
        credit += Number(l.amount) || 0;
      }
    }
    const diff = roundNum(debit - credit);
    return { debit, credit, diff };
  }, [draft]);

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
        setQty("");
        setUnitCost("");
        setRefId("");
        setSelectedAccountCode("");
        setSelectedId(null);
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

  const saveCustody = useMutation(
    runMutation<{ documentId: string; documentNumber: string }, { postImmediate?: boolean }>(
      async ({ postImmediate }) => {
        if (custodyDraft.length === 0) throw new Error("أضف بند أمانة واحداً على الأقل");
        const created = await createCustodyOpeningDocument({
          effectiveDate: custodyDate,
          notes: custodyNotes || null,
          lines: custodyDraft,
        });
        if (postImmediate) await postCustodyOpeningDocument(created.documentId);
        return created;
      },
      "تم حفظ رصيد أمانات العملاء الافتتاحي",
      () => {
        setCustodyDraft([]);
        setCustodyNotes("");
        setCustodyBags("");
        setCustodyKg("");
        setCustodyLegacyReference("");
        void qc.invalidateQueries({ queryKey: ["milling", "custody-statement"] });
      },
    ),
  );

  const postCustody = useMutation(
    runMutation<void, string>(
      postCustodyOpeningDocument,
      "تم ترحيل رصيد الأمانات الافتتاحي إلى كشف أمانات العملاء دون أثر على مخزون الشركة",
      () => void qc.invalidateQueries({ queryKey: ["milling", "custody-statement"] }),
    ),
  );

  const reverseCustody = useMutation(
    runMutation<void, { id: string; reason: string }>(
      ({ id, reason }) => reverseCustodyOpeningDocument(id, reason),
      "تم عكس رصيد الأمانات الافتتاحي",
      () => void qc.invalidateQueries({ queryKey: ["milling", "custody-statement"] }),
    ),
  );

  const custodyItems =
    custodyStage === "OUTPUT_READY" ? (custodyOutputs.data ?? []) : (custodyGrains.data ?? []);
  const addCustodyLine = () => {
    const bags = Number(custodyBags) || 0;
    const kg = Number(custodyKg) || 0;
    if (!custodyCustomerId || !custodyWarehouseId || !custodyItemId) {
      setError("اختر العميل والمستودع والصنف لسطر الأمانة");
      return;
    }
    if (bags <= 0 && kg <= 0) {
      setError("أدخل عدد الأكياس أو الوزن لسطر الأمانة");
      return;
    }
    setCustodyDraft((lines) => [
      ...lines,
      {
        customerId: custodyCustomerId,
        warehouseId: custodyWarehouseId,
        itemId: custodyItemId,
        stage: custodyStage,
        bags,
        kg,
        legacyReference: custodyLegacyReference || null,
      },
    ]);
    setError(null);
    setCustodyItemId("");
    setCustodyBags("");
    setCustodyKg("");
    setCustodyLegacyReference("");
  };

  // Add line to draft
  const addLine = () => {
    const val = Number(amount);
    if (!val || val <= 0) {
      setError("المبلغ يجب أن يكون أكبر من صفر");
      return;
    }
    if (section === "STOCK" && (!refId || !warehouseId)) {
      setError("بند المخزون يتطلب تحديد الصنف والمستودع");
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

    const q = Number(qty) || null;
    const uc = Number(unitCost) || null;

    let desc = meta.label;
    if (section === "STOCK" && selectedItem) {
      const itemTitle = selectedItem.name_ar || selectedItem.name || selectedItem.sku;
      const whName = warehouses.data?.find((w) => w.id === warehouseId)?.name_ar || "المستودع";
      desc = `مخزون افتتاحي: ${q} ${itemUnit} — ${itemTitle} (${whName})`;
    } else if (section === "RECEIVABLE") {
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
      const ba = bankAccounts.data?.find((b) => b.id === bankAccountId);
      desc = `رصيد بنك / محفظة: ${ba ? `${ba.bank_name} — ${ba.name_ar}` : "الحساب البنكي"} (حـ/ 1111)`;
    } else if (section === "ASSET") {
      const acct = accounts.data?.find((a) => a.code === selectedAccountCode);
      desc = `أصول ثابتة: ${acct ? `${acct.name_ar} (${acct.code})` : "حـ/ 1411"}`;
    } else if (section === "LIABILITY") {
      const acct = accounts.data?.find((a) => a.code === selectedAccountCode);
      desc = `التزامات وقروض: ${acct ? `${acct.name_ar} (${acct.code})` : "حـ/ 2111"}`;
    } else if (section === "CAPITAL") {
      desc = "رأس المال الافتتاحي للمنشأة (حـ/ 3111)";
    }

    setDraft((d) => [
      ...d,
      {
        section,
        side,
        description: desc,
        amount: val,
        quantity: q,
        unit_cost: uc,
        product_id: section === "STOCK" ? refId : null,
        warehouse_id: section === "STOCK" ? warehouseId : null,
        customer_id: section === "RECEIVABLE" ? refId : null,
        supplier_id: section === "PAYABLE" ? refId : null,
        ledger_account_code: selectedAccountCode || meta.defaultAccountCode,
        update_cost_price: section === "STOCK" ? updateProductCostPrice : false,
      },
    ]);

    setError(null);
    setAmount("");
    setQty("");
    setUnitCost("");
    setRefId("");
    setSelectedAccountCode("");
  };

  // Instant one-click auto-balance to capital
  const handleAutoBalanceCapital = () => {
    if (draftTotals.diff <= 0) return;
    const balanceAmount = draftTotals.diff;

    setDraft((d) => [
      ...d,
      {
        section: "CAPITAL",
        side: "CREDIT",
        description: "رأس المال الافتتاحي الموازن للقيد (حـ/ 3111)",
        amount: balanceAmount,
        ledger_account_code: "3111",
      },
    ]);
    setNotice("تمت موازنة القيد الافتتاحي برأس المال بنجاح");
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

  // Filtered documents for Records View
  const filteredDocuments = useMemo(() => {
    let list = documents.data ?? [];
    if (statusFilter !== "all") {
      list = list.filter((d) => d.status === statusFilter);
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
    return list;
  }, [documents.data, statusFilter, searchQuery]);

  // Total KPIs
  const kpiData = useMemo(() => {
    const list = documents.data ?? [];
    const totalDebits = list.reduce((acc, d) => acc + Number(d.total_debits || 0), 0);
    const totalCredits = list.reduce((acc, d) => acc + Number(d.total_credits || 0), 0);
    const postedCount = list.filter((d) => d.status === "POSTED").length;
    const draftCount = list.filter((d) => d.status === "DRAFT").length;
    return { totalDebits, totalCredits, postedCount, draftCount };
  }, [documents.data]);

  // Unified Columns Definition
  const documentColumns: DataTableColumn<OpeningSummary>[] = [
    {
      key: "document_number",
      header: "رقم المستند",
      sortable: true,
      cell: (doc) => (
        <span className="font-mono font-bold text-foreground text-xs">{doc.document_number}</span>
      ),
    },
    {
      key: "effective_date",
      header: "تاريخ السريان",
      sortable: true,
      cell: (doc) => <span className="text-muted-foreground text-xs">{doc.effective_date}</span>,
    },
    {
      key: "status",
      header: "الحالة",
      sortable: true,
      cell: (doc) => (
        <Pill
          tone={doc.status === "POSTED" ? "emerald" : doc.status === "REVERSED" ? "rose" : "amber"}
        >
          {doc.status === "POSTED"
            ? "مرحَّل نهائياً"
            : doc.status === "REVERSED"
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
      cell: (doc) => (
        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-xs">
          {yer(doc.total_debits)}
        </span>
      ),
    },
    {
      key: "total_credits",
      header: "إجمالي الدائن (الخصوم)",
      align: "end",
      sortable: true,
      cell: (doc) => (
        <span className="font-mono font-bold text-foreground text-xs">
          {yer(doc.total_credits)}
        </span>
      ),
    },
    {
      key: "balance",
      header: "حالة التوازن",
      align: "center",
      cell: (doc) =>
        doc.status === "DRAFT" ? (
          <Pill tone={doc.is_balanced ? "emerald" : "rose"}>
            {doc.is_balanced ? "✓ متوازن تماماً" : `ناقص ${yer(doc.capital_required_now)}`}
          </Pill>
        ) : (
          <span className="text-muted-foreground text-xs">—</span>
        ),
    },
    {
      key: "actions",
      header: "الإجراءات المتاحة",
      align: "center",
      width: "w-44",
      cell: (doc) => (
        <div
          className="flex items-center justify-center gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setSelectedId(doc.id === selectedId ? null : doc.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground cursor-pointer"
            title="عرض التفاصيل"
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">تفاصيل</span>
          </button>

          {doc.status === "DRAFT" && (
            <>
              <button
                type="button"
                onClick={() => void handleEditDraft(doc)}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-semibold text-foreground transition hover:bg-muted cursor-pointer"
                title="تعديل المسودة"
              >
                <Pencil className="h-3 w-3" />
                <span>تعديل</span>
              </button>
              <button
                type="button"
                onClick={() => post.mutate(doc.id)}
                disabled={!doc.is_balanced || post.isPending}
                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-30 cursor-pointer"
                title={doc.is_balanced ? "ترحيل إلى الأستاذ والمخازن" : "القيد غير متوازن بعد"}
              >
                ترحيل
              </button>
            </>
          )}

          {doc.status === "POSTED" && (
            <button
              type="button"
              onClick={() => {
                const reason = window.prompt("ما هو سبب عكس القيد الافتتاحي؟");
                if (reason?.trim()) reverse.mutate({ id: doc.id, reason: reason.trim() });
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

  // Options for ProductPicker
  const productPickerItems: ProductPickerItem[] = useMemo(() => {
    return (items.data ?? []).map((i) => ({
      id: i.id,
      nameAr: i.name_ar || i.name,
      name: i.name,
      sku: i.sku,
      item_class: i.item_class,
      price: i.cost_price ?? 0,
    }));
  }, [items.data]);

  // Options for WarehousePicker
  const warehouseOptions: WarehouseOption[] = useMemo(() => {
    return (warehouses.data ?? []).map((w) => ({
      id: w.id,
      name: w.name_ar || w.name,
      name_ar: w.name_ar,
    }));
  }, [warehouses.data]);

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

          <button
            type="button"
            onClick={() => setActiveTab("custody")}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition cursor-pointer shrink-0 ${
              activeTab === "custody"
                ? "bg-amber-600 text-white shadow-md shadow-amber-500/20"
                : "bg-surface-2 text-muted-foreground hover:bg-surface-3 hover:text-foreground"
            }`}
          >
            <Wheat className="h-4 w-4" />
            <span>أمانات عملاء المطحنة</span>
            <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px]">
              {custodyDocuments.data?.length ?? 0}
            </span>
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

            {/* شريط الأدوات الموحد: بحث وتصفية وتبديل عرض */}
            <RecordsToolbar
              searchValue={searchQuery}
              onSearchChange={setSearchQuery}
              searchPlaceholder="بحث في رقم المستند أو التاريخ أو الملاحظات..."
              resultCount={filteredDocuments.length}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
            >
              {/* شريط فلاتر الحالة السريعة */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {[
                  { id: "all", label: "كافة القيود" },
                  { id: "POSTED", label: "المرحَّلة فقط" },
                  { id: "DRAFT", label: "المسودات فقط" },
                  { id: "REVERSED", label: "المعكوسة" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id as any)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                      statusFilter === f.id
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "bg-surface-2 text-muted-foreground hover:bg-surface-3 hover:text-foreground"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </RecordsToolbar>

            {/* السجل الموحد (RecordsView) */}
            <RecordsView
              rows={filteredDocuments}
              getRowId={(doc) => doc.id}
              viewMode={viewMode}
              loading={documents.isLoading}
              columns={documentColumns}
              onRowClick={(doc) => setSelectedId(doc.id === selectedId ? null : doc.id)}
              renderCard={(doc) => (
                <div
                  key={doc.id}
                  onClick={() => setSelectedId(doc.id === selectedId ? null : doc.id)}
                  className={`group relative flex flex-col justify-between rounded-2xl border p-4 transition-all cursor-pointer ${
                    doc.id === selectedId
                      ? "border-primary bg-primary/5 shadow-md shadow-primary/10"
                      : "border-border/80 bg-surface/80 hover:border-primary/40 hover:bg-surface"
                  }`}
                >
                  <div className="flex items-start justify-between border-b border-border/50 pb-3">
                    <div>
                      <span className="font-mono text-sm font-bold text-foreground">
                        {doc.document_number}
                      </span>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        تاريخ السريان: {doc.effective_date}
                      </p>
                    </div>
                    <Pill
                      tone={
                        doc.status === "POSTED"
                          ? "emerald"
                          : doc.status === "REVERSED"
                            ? "rose"
                            : "amber"
                      }
                    >
                      {doc.status === "POSTED"
                        ? "مرحَّل"
                        : doc.status === "REVERSED"
                          ? "معكوس"
                          : "مسودة"}
                    </Pill>
                  </div>

                  <div className="grid grid-cols-2 gap-2 py-3 text-xs">
                    <div>
                      <span className="text-muted-foreground block text-[11px]">
                        المدين (الأصول):
                      </span>
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {yer(doc.total_debits)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[11px]">
                        الدائن (الخصوم):
                      </span>
                      <span className="font-mono font-bold text-foreground">
                        {yer(doc.total_credits)}
                      </span>
                    </div>
                  </div>

                  {doc.notes && (
                    <p className="text-[11px] text-muted-foreground truncate border-t border-border/40 pt-2">
                      {doc.notes}
                    </p>
                  )}

                  <div className="mt-2 flex items-center justify-between pt-2 border-t border-border/50">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {doc.is_balanced ? "✓ قيد متوازن" : "⚠️ غير متوازن"}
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

            {/* تفاصيل بنود المستند المختار */}
            {selected && (
              <Card className="overflow-hidden border-primary/30 shadow-lg animate-in slide-in-from-bottom-2">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 p-4 sm:p-5 bg-surface-2/40">
                  <div className="flex items-center gap-3">
                    <div className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
                      <Layers className="size-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-foreground">
                        تفاصيل بنود المستند {selected.document_number}
                      </h4>
                      <p className="text-xs text-muted-foreground">
                        سجل الأطراف المحاسبية والحسابات المقيدة وتوجيه الأستاذ العام
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {selected.status === "DRAFT" && (
                      <button
                        type="button"
                        onClick={() => post.mutate(selected.id)}
                        disabled={!selected.is_balanced || post.isPending}
                        className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                      >
                        ترحيل المستند الآن
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted"
                    >
                      إغلاق التفاصيل
                    </button>
                  </div>
                </div>

                {lines.isLoading ? (
                  <p className="p-8 text-center text-xs text-muted-foreground">
                    جارٍ تحميل تفاصيل البنود…
                  </p>
                ) : !lines.data?.length ? (
                  <MillingEmpty title="لا توجد بنود مسجلة لهذا المستند" hint="" />
                ) : (
                  <div className="overflow-x-auto p-4">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/70 bg-muted/30 text-start text-muted-foreground">
                          <th className="p-3 text-start font-semibold">القسم المحاسبي</th>
                          <th className="p-3 text-start font-semibold">طرف القيد</th>
                          <th className="p-3 text-start font-semibold">رقم الحساب</th>
                          <th className="p-3 text-start font-semibold">البيان والشرح الكامل</th>
                          <th className="p-3 text-end font-semibold">المبلغ (ر.ي)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {lines.data.map((l) => (
                          <tr key={l.id} className="hover:bg-muted/30 transition">
                            <td className="p-3 font-semibold text-foreground">
                              {OPENING_SECTIONS.find((s) => s.value === l.section)?.label ??
                                l.section}
                            </td>
                            <td className="p-3">
                              <Pill tone={l.side === "DEBIT" ? "emerald" : "rose"}>
                                {l.side === "DEBIT" ? "مدين (أصل)" : "دائن (التزام/ملكية)"}
                              </Pill>
                            </td>
                            <td className="p-3 font-mono text-muted-foreground">
                              {l.ledger_account_code || "—"}
                            </td>
                            <td className="p-3 text-foreground font-medium">{l.description}</td>
                            <td className="p-3 text-end font-mono font-bold text-foreground">
                              {yer(l.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}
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
                        setQty("");
                        setUnitCost("");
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

                {/* ─── مدخلات قسم المخزون (STOCK) عبر ProductPicker و WarehousePicker ─── */}
                {section === "STOCK" && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 sm:p-5 space-y-4">
                    <div className="flex items-center gap-2 border-b border-primary/15 pb-2.5">
                      <Package className="h-4 w-4 text-primary" />
                      <span className="text-xs font-bold text-foreground">
                        تحديد صنف المخزون والمستودع والكمية والتكلفة
                      </span>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          صنف المخزون (حبوب، مواد خام، أو منتجات) *
                        </label>
                        <ProductPicker
                          value={refId}
                          onChange={handleProductSelect}
                          items={productPickerItems}
                          placeholder="ابحث بالاسم أو الكود أو الباركود…"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-bold text-foreground">
                          المستودع المستلم للبضاعة *
                        </label>
                        <WarehousePicker
                          options={warehouseOptions}
                          value={warehouseId}
                          onChange={setWarehouseId}
                          label="المستودع المستلم"
                          emptyLabel="اختر المستودع المستلم…"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-xs font-bold text-foreground">
                          الكمية الإجمالية ({itemUnit}) *
                        </label>
                        <QuantityInput
                          min={0}
                          decimals={3}
                          placeholder="مثال: 500"
                          aria-label={`الكمية الإجمالية (${itemUnit})`}
                          value={toNumberOrNull(qty)}
                          onValueChange={(v) =>
                            handleQtyOrCostChange(v == null ? "" : String(v), unitCost)
                          }
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-bold text-foreground">
                          سعر تكلفة {itemUnit} الواحد *
                        </label>
                        <AmountInput
                          min={0}
                          placeholder="مثال: 450"
                          aria-label={`تكلفة ${itemUnit} الواحد`}
                          value={toNumberOrNull(unitCost)}
                          onValueChange={(v) =>
                            handleQtyOrCostChange(qty, v == null ? "" : String(v))
                          }
                          wordsClassName="text-[10px] leading-3"
                        />
                      </div>
                    </div>

                    {/* خيار تحديث سعر التكلفة لبطاقة المنتج */}
                    <div className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        id="updateCostCheck"
                        checked={updateProductCostPrice}
                        onChange={(e) => setUpdateProductCostPrice(e.target.checked)}
                        className="rounded border-border text-primary focus:ring-primary size-4 cursor-pointer"
                      />
                      <label htmlFor="updateCostCheck" className="cursor-pointer select-none">
                        تحديث سعر التكلفة لبطاقة الصنف تلقائياً بسعر الرصيد الافتتاحي (إذا كان غير
                        مسجل)
                      </label>
                    </div>

                    {/* شريط الإيضاح اللحظي لحساب المخزون */}
                    {Number(qty) > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/90 p-3 text-xs text-muted-foreground border border-border/70">
                        <span>
                          إجمالي الكمية:{" "}
                          <strong className="text-foreground">
                            <Mono>{qty}</Mono> {itemUnit}
                          </strong>
                          {unitCost && (
                            <span>
                              {" "}
                              × تكلفة الوحدة:{" "}
                              <strong className="text-foreground">
                                <Mono>{unitCost}</Mono> ر.ي
                              </strong>
                            </span>
                          )}
                        </span>
                        <span>
                          القيمة الإجمالية للبند:{" "}
                          <strong className="text-primary font-mono text-sm font-bold">
                            {yer(Number(amount))}
                          </strong>
                        </span>
                      </div>
                    )}
                  </div>
                )}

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
                        تحديد الحساب البنكي أو المحفظة الإلكترونية
                      </span>
                    </div>

                    <div className="max-w-md">
                      <label className="mb-1.5 block text-xs font-bold text-foreground">
                        اختر الحساب البنكي / المحفظة *
                      </label>
                      <select
                        value={bankAccountId}
                        onChange={(e) => setBankAccountId(e.target.value)}
                        className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60 cursor-pointer"
                      >
                        {(bankAccounts.data ?? []).map((ba) => (
                          <option key={ba.id} value={ba.id}>
                            {ba.bank_name} — {ba.name_ar}{" "}
                            {ba.account_number ? `(${ba.account_number})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* ─── الحسابات المالية الإضافية للأصول والالتزامات ─── */}
                {(section === "ASSET" || section === "LIABILITY") && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 sm:p-5 space-y-4">
                    <div className="max-w-md">
                      <label className="mb-1.5 block text-xs font-bold text-foreground">
                        اختر الحساب المالي المحدد من دليل الحسابات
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

                    {draftTotals.diff > 0 && (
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
                              ["STOCK", "RECEIVABLE", "CASH", "BANK", "ASSET"].includes(l.section));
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
                          : `يُوازن برأس المال: ${yer(draftTotals.diff)}`}
                      </Mono>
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

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* التبويب الثالث: أمانات عملاء المطحنة — عيني فقط، خارج مخزون الشركة */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === "custody" && (
          <div className="space-y-5 animate-in fade-in duration-150">
            <Card className="overflow-hidden border-amber-500/25 shadow-lg">
              <div className="flex flex-wrap items-center gap-3 border-b border-amber-500/20 bg-amber-500/[0.06] p-4 sm:p-5">
                <div className="grid size-11 place-items-center rounded-2xl border border-amber-500/25 bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <Wheat className="size-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    رصيد افتتاحي لأمانات عملاء المطحنة
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    يسجل ما هو موجود فعلياً لدى المطحنة للعميل، ولا ينشئ مخزون شركة أو قيمة أو قيد
                    رأس مال.
                  </p>
                </div>
              </div>

              <div className="space-y-4 p-4 sm:p-5">
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      تاريخ بداية الرصيد
                    </label>
                    <PosDatePicker
                      value={custodyDate}
                      onChange={setCustodyDate}
                      lang="ar"
                      label="تاريخ بداية الرصيد"
                      className="h-10 w-full justify-between rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground shadow-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">العميل</label>
                    <select
                      value={custodyCustomerId}
                      onChange={(e) => setCustodyCustomerId(e.target.value)}
                      className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-medium"
                    >
                      <option value="">— اختر العميل —</option>
                      {(customers.data ?? [])
                        .filter((c) => !c.is_system)
                        .map((customer) => (
                          <option key={customer.id} value={customer.id}>
                            {customer.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      المستودع / موقع الأمانة
                    </label>
                    <select
                      value={custodyWarehouseId}
                      onChange={(e) => setCustodyWarehouseId(e.target.value)}
                      className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-medium"
                    >
                      <option value="">— اختر المستودع —</option>
                      {(warehouses.data ?? []).map((warehouse) => (
                        <option key={warehouse.id} value={warehouse.id}>
                          {warehouse.name_ar || warehouse.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      حالة الأمانة عند بداية النظام
                    </label>
                    <select
                      value={custodyStage}
                      onChange={(e) => {
                        setCustodyStage(e.target.value as CustodyOpeningStage);
                        setCustodyItemId("");
                      }}
                      className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-medium"
                    >
                      <option value="RAW_PENDING">حبوب غير مطحونة</option>
                      <option value="IN_PROCESS">حبوب قيد الطحن</option>
                      <option value="OUTPUT_READY">نواتج مطحونة جاهزة للتسليم</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
                  <div className="xl:col-span-2">
                    <label className="mb-1.5 block text-xs font-bold text-foreground">الصنف</label>
                    <select
                      value={custodyItemId}
                      onChange={(e) => setCustodyItemId(e.target.value)}
                      className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-medium"
                    >
                      <option value="">
                        — اختر {custodyStage === "OUTPUT_READY" ? "ناتج الطحن" : "الحبوب"} —
                      </option>
                      {custodyItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name_ar || item.name} {item.sku ? `(${item.sku})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      عدد الأكياس
                    </label>
                    <QuantityInput
                      value={toNumberOrNull(custodyBags)}
                      onValueChange={(v) => setCustodyBags(v == null ? "" : String(v))}
                      min={0}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      الوزن (كجم)
                    </label>
                    <QuantityInput
                      value={toNumberOrNull(custodyKg)}
                      onValueChange={(v) => setCustodyKg(v == null ? "" : String(v))}
                      min={0}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      مرجع السند القديم
                    </label>
                    <input
                      value={custodyLegacyReference}
                      onChange={(e) => setCustodyLegacyReference(e.target.value)}
                      placeholder="اختياري"
                      className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-medium"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={addCustodyLine}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-amber-600 px-4 text-xs font-bold text-white shadow-sm hover:bg-amber-700"
                  >
                    <Plus className="h-4 w-4" /> إضافة سطر أمانة
                  </button>
                </div>

                {custodyDraft.length > 0 && (
                  <div className="overflow-x-auto rounded-2xl border border-border/70">
                    <table className="w-full min-w-[720px] text-xs">
                      <thead>
                        <tr className="border-b border-border/70 bg-muted/30 text-start text-muted-foreground">
                          <th className="p-3 text-start">العميل</th>
                          <th className="p-3 text-start">المستودع</th>
                          <th className="p-3 text-start">الحالة</th>
                          <th className="p-3 text-start">الصنف</th>
                          <th className="p-3 text-end">أكياس</th>
                          <th className="p-3 text-end">كجم</th>
                          <th className="p-3 text-start">مرجع</th>
                          <th className="p-3" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {custodyDraft.map((line, index) => {
                          const customer = customers.data?.find((x) => x.id === line.customerId);
                          const warehouse = warehouses.data?.find((x) => x.id === line.warehouseId);
                          const item = [
                            ...(custodyGrains.data ?? []),
                            ...(custodyOutputs.data ?? []),
                          ].find((x) => x.id === line.itemId);
                          const stageLabel =
                            line.stage === "RAW_PENDING"
                              ? "غير مطحون"
                              : line.stage === "IN_PROCESS"
                                ? "قيد الطحن"
                                : "جاهز للتسليم";
                          return (
                            <tr key={`${line.itemId}-${index}`}>
                              <td className="p-3 font-medium">{customer?.name}</td>
                              <td className="p-3">{warehouse?.name_ar || warehouse?.name}</td>
                              <td className="p-3">
                                <Pill tone="amber">{stageLabel}</Pill>
                              </td>
                              <td className="p-3">{item?.name_ar || item?.name}</td>
                              <td className="p-3 text-end font-mono">{line.bags}</td>
                              <td className="p-3 text-end font-mono">{line.kg}</td>
                              <td className="p-3">{line.legacyReference || "—"}</td>
                              <td className="p-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCustodyDraft((lines) => lines.filter((_, i) => i !== index))
                                  }
                                  className="text-rose-600 hover:text-rose-700"
                                  title="حذف"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-foreground">
                    ملاحظات المستند
                  </label>
                  <input
                    value={custodyNotes}
                    onChange={(e) => setCustodyNotes(e.target.value)}
                    placeholder="مثال: جرد فعلي عند التحول للنظام"
                    className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-medium"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => saveCustody.mutate({ postImmediate: false })}
                    disabled={saveCustody.isPending || custodyDraft.length === 0}
                    className="rounded-xl border border-border px-4 py-2.5 text-xs font-bold hover:bg-muted disabled:opacity-40"
                  >
                    حفظ كمسودة
                  </button>
                  <button
                    type="button"
                    onClick={() => saveCustody.mutate({ postImmediate: true })}
                    disabled={saveCustody.isPending || custodyDraft.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    <Check className="h-4 w-4" /> حفظ وترحيل الأمانات
                  </button>
                </div>
              </div>
            </Card>

            <Card className="overflow-hidden border-border/80">
              <div className="border-b border-border/70 p-4">
                <h3 className="text-sm font-bold">سجل أرصدة أمانات المطحنة الافتتاحية</h3>
              </div>
              {!custodyDocuments.data?.length ? (
                <MillingEmpty
                  title="لا توجد أرصدة أمانات افتتاحية"
                  hint="أضف لقطة الجرد العيني للعملاء من النموذج أعلاه."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[650px] text-xs">
                    <thead>
                      <tr className="border-b border-border/70 bg-muted/30 text-start text-muted-foreground">
                        <th className="p-3 text-start">المستند</th>
                        <th className="p-3 text-start">التاريخ</th>
                        <th className="p-3 text-start">الحالة</th>
                        <th className="p-3 text-start">ملاحظات</th>
                        <th className="p-3 text-end">إجراء</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {custodyDocuments.data.map((doc) => (
                        <tr key={doc.id}>
                          <td className="p-3 font-mono font-bold">{doc.document_number}</td>
                          <td className="p-3">{doc.effective_date}</td>
                          <td className="p-3">
                            <Pill
                              tone={
                                doc.status === "POSTED"
                                  ? "emerald"
                                  : doc.status === "REVERSED"
                                    ? "rose"
                                    : "amber"
                              }
                            >
                              {doc.status === "POSTED"
                                ? "مُرحّل"
                                : doc.status === "REVERSED"
                                  ? "معكوس"
                                  : "مسودة"}
                            </Pill>
                          </td>
                          <td className="p-3 text-muted-foreground">{doc.notes || "—"}</td>
                          <td className="p-3 text-end">
                            {doc.status === "DRAFT" ? (
                              <button
                                type="button"
                                onClick={() => postCustody.mutate(doc.id)}
                                disabled={postCustody.isPending}
                                className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white"
                              >
                                ترحيل
                              </button>
                            ) : doc.status === "POSTED" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const reason = window.prompt(
                                    "سبب عكس الرصيد الافتتاحي للأمانات:",
                                  );
                                  if (reason) reverseCustody.mutate({ id: doc.id, reason });
                                }}
                                disabled={reverseCustody.isPending}
                                className="rounded-lg border border-rose-500/40 px-3 py-1.5 font-bold text-rose-700"
                              >
                                عكس
                              </button>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )}
      </div>
    </ModuleGuard>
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
