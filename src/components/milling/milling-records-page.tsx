import { cn } from "@/lib/utils";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import type { RecordsViewMode } from "@/components/ui/records-view";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Wheat,
  Truck,
  Receipt,
  FileText,
  Eye,
  Printer,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Plus,
  Clock,
  Copy,
  Check,
  Phone,
  Building2,
  Wallet,
  Scale,
  PackageCheck,
  Inbox,
  ArrowDownLeft,
  ArrowUpRight,
  User,
  ShoppingBag,
  Pencil,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { useMillingRealtime } from "@/domains/milling/realtime/milling-realtime";
import { useModules } from "@/lib/modules";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { VortexMetricCard, VortexDateBadge, VortexCollectionSheet } from "@/components/vortex-ui";
import { toast } from "@/components/ui/sonner";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import { partyFilterOptions, partyPicker } from "@/components/ui/filter-option-presets";
import {
  applyFilters,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { IconButton } from "@/components/ui/icon-button";
import { useBreakpoint } from "@/design/breakpoints";
import { PaymentMethodChip } from "@/components/ui/payment-method";
import {
  MillingRecordDetailsSheet,
  type UnifiedMillingRecord,
  type MillingRecordDetailLine,
} from "@/components/milling/milling-record-details-sheet";
import {
  buildMillingDocumentUnifiedDoc,
  buildCustodyDeliveryDoc,
  fetchCustodyBalances,
  fetchMillingDocumentDetails,
} from "@/lib/milling/custody";
import type { UnifiedDocumentData } from "@/lib/templates/types";
import { buildUnifiedContext, isValidWhatsAppPhone, renderMessage } from "@/lib/communication";

export type MillingRecordsKind = "intake" | "delivery";

const MILLING_RECORDS_QUERY_KEY = ["milling-records-list"] as const;

/**
 * سجلات المطحنة — شاشتان مستقلتان تماماً بنفس المحرك:
 * «سجلات الاستلام» (/milling/intake-records) و«سجلات التسليم» (/milling/delivery-records).
 * لكل واحدة مسارها وعنوانها ومؤشراتها وفلاترها؛ لا شرائح تبديل بين النوعين.
 */
export function MillingRecordsPage({ kind }: { kind: MillingRecordsKind }) {
  const { customerId: searchCustomerId } = useSearch({ strict: false }) as {
    customerId?: string;
  };
  const isIntakeView = kind === "intake";
  const { lang } = useI18n();
  const { hasRole } = useAuth();
  const canEditMilling = hasRole("accountant");
  const navigate = useNavigate();
  const { isModuleEnabled } = useModules();
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const qc = useQueryClient();
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const isRtl = lang === "ar";

  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = usePersistedViewMode(
    isIntakeView ? "milling-intake-records" : "milling-delivery-records",
    "table",
  );
  /**
   * فرز اللوحة الموحّدة `RecordsSortPanel`.
   *
   * `DataTableSort` يحمل مفتاح الحقل واتجاهه، لكن اللوحة المشتركة تعرض خيارًا
   * واحدًا (الحقل) وتغلق عند «تطبيق». لذلك يُختزل الاختيار هنا إلى مفتاح واحد
   * يُطبّق عليه اتجاهامتناسب مع طبيعة الحقل: الأرقام والتواريخ تنازليًا افتراضًا،
   * والأسماء تصاعديًا.
   */
  const [sortKey, setSortKey] = useState<string>("");

  // لوحة الفلترة المتقدمة الموحدة (RecordsFilterPanel)
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [filters, setFilters] = useState<FilterValues>({});

  // Details Sheet State
  const [selectedRecord, setSelectedRecord] = useState<UnifiedMillingRecord | null>(null);
  const [copiedDocId, setCopiedDocId] = useState<string | null>(null);
  const [revisionsTarget, setRevisionsTarget] = useState<{
    type: "milling_intake" | "milling_delivery";
    id: string;
    documentNumber: string;
  } | null>(null);

  // Print Preview Modal State
  const [printDoc, setPrintDoc] = useState<UnifiedDocumentData | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [isGeneratingPrint, setIsGeneratingPrint] = useState(false);

  // Quick Collection Sheet State
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [collectionTarget, setCollectionTarget] = useState<{
    invoiceId: string;
    customerId: string | null;
    customerName: string;
    phone?: string;
    balance: number;
  } | null>(null);

  // Fetch Milling Records Query
  const {
    data: allRecords = [],
    isLoading,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: MILLING_RECORDS_QUERY_KEY,
    queryFn: async (): Promise<UnifiedMillingRecord[]> => {
      // 1. Fetch milling service documents (Intake operations & full cycles)
      const { data: serviceDocs, error: sErr } = await (supabase as any)
        .from("milling_service_documents")
        .select(
          `
          id, document_number, customer_id, warehouse_id, sales_invoice_id, status,
          received_at, processed_at, delivered_at, created_at, billing_basis, fee_per_unit, fee_quantity,
          revision_count, last_edited_at, last_edit_reason,
          customers(id, name, phone, balance, is_system),
          warehouses(id, name, name_ar),
          sales_invoices(id, invoice_number, status, subtotal, discount, tax, total, paid, payment_method, payment_status, note)
        `,
        )
        .order("created_at", { ascending: false })
        .limit(200);

      if (sErr) {
        console.error("Error fetching milling service documents:", sErr);
        toast.error(isRtl ? "تعذر تحميل مستندات المطحنة" : "Failed to load milling documents");
        throw sErr;
      }

      // 2. Fetch custody ledger lines for detail items (Intake & Delivery)
      const { data: rawLines, error: cErr } = await (supabase as any)
        .from("custody_ledger")
        .select(
          `
          id, customer_id, warehouse_id, entry_type, item_id, doc_number,
          bags_in, bags_out, kg_in, kg_out, milling_document_id, notes, created_at,
          revision_count, last_edited_at, last_edit_reason,
          products(id, name, name_ar, sku),
          customers(id, name, phone, balance, is_system),
          warehouses(id, name, name_ar)
        `,
        )
        .in("entry_type", ["INTAKE", "DELIVERY"])
        .order("created_at", { ascending: false })
        .limit(1000);

      if (cErr) {
        console.warn("Could not fetch custody ledger details:", cErr);
      }

      const allCustodyLines = (rawLines ?? []) as any[];

      const docNumberByDocId = new Map<string, string>();
      const serviceDocIds = new Set<string>();
      for (const doc of (serviceDocs ?? []) as any[]) {
        if (doc.id) serviceDocIds.add(doc.id);
        if (doc.id && doc.document_number) {
          docNumberByDocId.set(doc.id, doc.document_number);
        }
      }

      // Group custody lines by milling_document_id (for intake & service cycle details)
      const linesByDocId = new Map<string, MillingRecordDetailLine[]>();
      // Collect every delivery voucher (both linked to a milling document and unlinked)
      const deliveriesByDocKey = new Map<string, any[]>();
      // Older receipt-only entries may exist in the custody ledger without a header.
      const standaloneIntakesByDocKey = new Map<string, any[]>();

      for (const line of allCustodyLines) {
        const detailLine: MillingRecordDetailLine = {
          id: line.id,
          entry_type: line.entry_type,
          item_name:
            line.products?.name_ar ||
            line.products?.name ||
            (isRtl ? "صنف غير مسمى" : "Unnamed item"),
          item_sku: line.products?.sku || null,
          bags_in: Number(line.bags_in || 0),
          bags_out: Number(line.bags_out || 0),
          kg_in: Number(line.kg_in || 0),
          kg_out: Number(line.kg_out || 0),
          notes: line.notes || null,
        };

        if (line.milling_document_id) {
          const existing = linesByDocId.get(line.milling_document_id) ?? [];
          existing.push(detailLine);
          linesByDocId.set(line.milling_document_id, existing);
        }
        if (line.entry_type === "DELIVERY") {
          const docKey = line.doc_number || line.id;
          const existing = deliveriesByDocKey.get(docKey) ?? [];
          existing.push(line);
          deliveriesByDocKey.set(docKey, existing);
        }
        if (
          line.entry_type === "INTAKE" &&
          (!line.milling_document_id || !serviceDocIds.has(line.milling_document_id))
        ) {
          const docKey = [
            line.customer_id || "unknown",
            line.warehouse_id || "unknown",
            line.doc_number || line.id,
          ].join("|");
          const existing = standaloneIntakesByDocKey.get(docKey) ?? [];
          existing.push(line);
          standaloneIntakesByDocKey.set(docKey, existing);
        }
      }

      const result: UnifiedMillingRecord[] = [];

      // Process milling service documents
      for (const doc of (serviceDocs ?? []) as any[]) {
        const docLines = linesByDocId.get(doc.id) ?? [];
        const intakeLines = docLines.filter((l) => l.entry_type === "INTAKE");
        const deliveryLines = docLines.filter((l) => l.entry_type === "DELIVERY");

        const totalIntakeBags = intakeLines.reduce((s, l) => s + l.bags_in, 0);
        const totalIntakeKg = intakeLines.reduce((s, l) => s + l.kg_in, 0);
        const totalDeliveredBags = deliveryLines.reduce((s, l) => s + l.bags_out, 0);
        const totalDeliveredKg = deliveryLines.reduce((s, l) => s + l.kg_out, 0);

        const intakeNames = Array.from(new Set(intakeLines.map((l) => l.item_name))).join("، ");
        const deliveryNames = Array.from(new Set(deliveryLines.map((l) => l.item_name))).join("، ");

        const inv = doc.sales_invoices;
        const subtotal = Number(inv?.subtotal ?? 0);
        const discount = Number(inv?.discount ?? 0);
        const tax = Number(inv?.tax ?? 0);
        const total = Number(inv?.total ?? 0);
        const paid = Number(inv?.paid ?? 0);
        const remaining = Math.max(0, total - paid);

        const isDelivered =
          doc.status === "DELIVERED" || totalDeliveredBags > 0 || totalDeliveredKg > 0;
        const recordType: UnifiedMillingRecord["record_type"] =
          isDelivered && totalIntakeBags > 0 ? "INTAKE_DELIVERY" : "INTAKE";

        result.push({
          id: doc.id,
          document_number: doc.document_number || `MIL-${doc.id.slice(0, 8)}`,
          record_type: recordType,
          status: doc.status as any,
          created_at: doc.received_at || doc.created_at,
          customer_id: doc.customer_id,
          customer_name: doc.customers?.name || (isRtl ? "عميل نقدي" : "Cash Customer"),
          customer_phone: doc.customers?.phone || null,
          customer_balance: doc.customers?.balance ?? undefined,
          warehouse_id: doc.warehouse_id,
          warehouse_name: isRtl
            ? doc.warehouses?.name_ar || doc.warehouses?.name || "المستودع الرئيسي"
            : doc.warehouses?.name || doc.warehouses?.name_ar || "Main Warehouse",
          total_intake_bags: totalIntakeBags,
          total_intake_kg: totalIntakeKg,
          total_delivered_bags: totalDeliveredBags,
          total_delivered_kg: totalDeliveredKg,
          intake_summary: intakeNames ? `${intakeNames} (${totalIntakeBags})` : "",
          delivery_summary: deliveryNames ? `${deliveryNames} (${totalDeliveredBags})` : "",
          invoice_id: inv?.id || doc.sales_invoice_id || null,
          invoice_number: inv?.invoice_number || null,
          invoice_status: inv?.status || null,
          billing_basis: doc.billing_basis || null,
          fee_per_unit: Number(doc.fee_per_unit) || null,
          fee_quantity: Number(doc.fee_quantity) || null,
          subtotal,
          discount,
          tax,
          total,
          paid,
          remaining,
          payment_method: inv?.payment_method || null,
          payment_status: inv?.payment_status || null,
          note: inv?.note || null,
          revision_count: Number(doc.revision_count ?? 1),
          last_edited_at: doc.last_edited_at ?? null,
          last_edit_reason: doc.last_edit_reason ?? null,
          edit_type: "milling_intake",
          edit_target_id: doc.id,
          can_edit: !["cancelled", "draft", "reversed"].includes(inv?.status ?? ""),
          lines: docLines,
          raw_service_doc: doc,
        });
      }

      // Keep legacy ledger-only intake receipts visible even when there is no
      // milling_service_documents header or the linked header is outside the limit.
      for (const [docKey, intakeLines] of standaloneIntakesByDocKey.entries()) {
        const first = intakeLines[0];
        const bags = intakeLines.reduce((sum, line) => sum + Number(line.bags_in || 0), 0);
        const kg = intakeLines.reduce((sum, line) => sum + Number(line.kg_in || 0), 0);
        const names = Array.from(
          new Set(
            intakeLines.map(
              (line) =>
                line.products?.name_ar ||
                line.products?.name ||
                (isRtl ? "صنف غير مسمى" : "Unnamed item"),
            ),
          ),
        ).join("، ");
        const documentNumber = first.doc_number || `INT-${String(first.id).slice(0, 8)}`;
        const linkedDocumentNumber = first.milling_document_id
          ? (docNumberByDocId.get(first.milling_document_id) ?? null)
          : null;
        const lines: MillingRecordDetailLine[] = intakeLines.map((line) => ({
          id: line.id,
          entry_type: "INTAKE",
          item_name:
            line.products?.name_ar ||
            line.products?.name ||
            (isRtl ? "صنف غير مسمى" : "Unnamed item"),
          item_sku: line.products?.sku || null,
          bags_in: Number(line.bags_in || 0),
          bags_out: 0,
          kg_in: Number(line.kg_in || 0),
          kg_out: 0,
          notes: line.notes || null,
        }));

        result.push({
          id: `intake-${docKey}`,
          document_number: documentNumber,
          linked_milling_doc_number: linkedDocumentNumber,
          record_type: "INTAKE",
          status: "RECEIVED",
          created_at: first.created_at,
          customer_id: first.customer_id,
          customer_name: first.customers?.name || (isRtl ? "عميل نقدي" : "Cash Customer"),
          customer_phone: first.customers?.phone || null,
          customer_balance: first.customers?.balance ?? undefined,
          warehouse_id: first.warehouse_id,
          warehouse_name: isRtl
            ? first.warehouses?.name_ar || first.warehouses?.name || "المستودع الرئيسي"
            : first.warehouses?.name || first.warehouses?.name_ar || "Main Warehouse",
          total_intake_bags: bags,
          total_intake_kg: kg,
          total_delivered_bags: 0,
          total_delivered_kg: 0,
          intake_summary: names ? `${names} (${bags})` : "",
          delivery_summary: "",
          invoice_id: null,
          invoice_number: null,
          invoice_status: null,
          billing_basis: null,
          fee_per_unit: null,
          fee_quantity: null,
          subtotal: 0,
          discount: 0,
          tax: 0,
          total: 0,
          paid: 0,
          remaining: 0,
          payment_method: null,
          payment_status: null,
          note: first.notes || null,
          revision_count: Math.max(
            1,
            ...intakeLines.map((line) => Number(line.revision_count ?? 1)),
          ),
          last_edited_at: intakeLines.find((line) => line.last_edited_at)?.last_edited_at ?? null,
          last_edit_reason:
            intakeLines.find((line) => line.last_edit_reason)?.last_edit_reason ?? null,
          edit_type: "milling_intake",
          edit_target_id: first.milling_document_id ?? documentNumber,
          can_edit: Boolean(first.milling_document_id),
          lines,
          raw_service_doc: null,
        });
      }

      // Process standalone delivery vouchers (linked to a milling document or unlinked)
      for (const [docKey, dLines] of deliveriesByDocKey.entries()) {
        const first = dLines[0];
        const maxRev = Math.max(1, ...dLines.map((l) => Number(l.revision_count ?? 1)));
        const editedLine = dLines.find((l) => l.last_edit_reason || l.last_edited_at) ?? first;
        const lines: MillingRecordDetailLine[] = dLines.map((l) => ({
          id: l.id,
          entry_type: "DELIVERY" as const,
          item_name:
            l.products?.name_ar || l.products?.name || (isRtl ? "صنف غير مسمى" : "Unnamed item"),
          item_sku: l.products?.sku || null,
          bags_in: 0,
          bags_out: Number(l.bags_out || 0),
          kg_in: 0,
          kg_out: Number(l.kg_out || 0),
          notes: l.notes || null,
        }));

        const totalBags = lines.reduce((s, l) => s + l.bags_out, 0);
        const totalKg = lines.reduce((s, l) => s + l.kg_out, 0);
        const names = Array.from(new Set(lines.map((l) => l.item_name))).join("، ");
        const docNumber = first.doc_number || `DEL-${first.id.slice(0, 8)}`;
        const linkedMillingDocNumber = first.milling_document_id
          ? (docNumberByDocId.get(first.milling_document_id) ?? null)
          : null;

        result.push({
          id: `delivery-${docKey}`,
          document_number: docNumber,
          linked_milling_doc_number: linkedMillingDocNumber,
          record_type: "DELIVERY",
          status: "DELIVERED",
          created_at: first.created_at,
          customer_id: first.customer_id,
          customer_name: first.customers?.name || (isRtl ? "عميل نقدي" : "Cash Customer"),
          customer_phone: first.customers?.phone || null,
          customer_balance: first.customers?.balance ?? undefined,
          warehouse_id: first.warehouse_id,
          warehouse_name: isRtl
            ? first.warehouses?.name_ar || first.warehouses?.name || "المستودع الرئيسي"
            : first.warehouses?.name || first.warehouses?.name_ar || "Main Warehouse",
          total_intake_bags: 0,
          total_intake_kg: 0,
          total_delivered_bags: totalBags,
          total_delivered_kg: totalKg,
          intake_summary: "",
          delivery_summary: names ? `${names} (${totalBags})` : "",
          invoice_id: null,
          invoice_number: null,
          invoice_status: null,
          billing_basis: null,
          fee_per_unit: null,
          fee_quantity: null,
          subtotal: 0,
          discount: 0,
          tax: 0,
          total: 0,
          paid: 0,
          remaining: 0,
          payment_method: null,
          payment_status: null,
          note: first.notes || null,
          revision_count: maxRev,
          last_edited_at: editedLine.last_edited_at ?? null,
          last_edit_reason: editedLine.last_edit_reason ?? null,
          edit_type: "milling_delivery",
          edit_target_id: first.doc_number || first.id,
          can_edit: true,
          lines,
          raw_service_doc: null,
        });
      }

      // Sort chronological descending
      return result.sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
    },
    staleTime: 30_000,
  });

  // كل شاشة لا ترى إلا نوعها (الاستلام يشمل سندات «استلام وتسليم» القديمة الموحدة).
  const records = useMemo(
    () =>
      allRecords.filter((r) =>
        isIntakeView
          ? r.record_type === "INTAKE" || r.record_type === "INTAKE_DELIVERY"
          : r.record_type === "DELIVERY",
      ),
    [allRecords, isIntakeView],
  );

  // Centralized Milling & Custody Realtime subscription via RealtimeManager
  useMillingRealtime({
    queryKey: MILLING_RECORDS_QUERY_KEY,
    onDocumentChange: () => {
      void refetch();
    },
  });

  // مؤشرات الشاشة — كميات فقط (الأجور انتقلت إلى عمليات الطحن)
  const metrics = useMemo(() => {
    let bags = 0;
    let kg = 0;
    let todayCount = 0;
    const customers = new Set<string>();
    const items = new Set<string>();
    const today = new Date().toDateString();
    for (const r of records) {
      bags += isIntakeView ? r.total_intake_bags : r.total_delivered_bags;
      kg += isIntakeView ? r.total_intake_kg : r.total_delivered_kg;
      if (r.customer_id) customers.add(r.customer_id);
      for (const l of r.lines ?? []) {
        const isMine = isIntakeView ? l.entry_type === "INTAKE" : l.entry_type === "DELIVERY";
        if (isMine && l.item_name) items.add(l.item_name);
      }
      if (new Date(r.created_at).toDateString() === today) todayCount++;
    }
    return {
      totalCount: records.length,
      bags,
      kg,
      customerCount: customers.size,
      itemCount: items.size,
      todayCount,
    };
  }, [records, isIntakeView]);

  // Unique Warehouses for Filter
  const availableWarehouses = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of records) {
      if (r.warehouse_id && r.warehouse_name) {
        map.set(r.warehouse_id, r.warehouse_name);
      }
    }
    return Array.from(map.entries());
  }, [records]);

  /** عملاء السندات المعروضة — لفلتر العميل بالأفاتار الدائري. */
  const filterCustomers = useMemo(() => {
    const map = new Map<string, { id: string; name: string; phone?: string | null }>();
    for (const r of records) {
      if (r.customer_id && !map.has(r.customer_id)) {
        map.set(r.customer_id, {
          id: r.customer_id,
          name: r.customer_name,
          phone: r.customer_phone,
        });
      }
    }
    return Array.from(map.values());
  }, [records]);

  const millingFilterDefinitions: FilterDefinition[] = useMemo(() => {
    const definitions: FilterDefinition[] = [];

    if (filterCustomers.length) {
      definitions.push({
        key: "customer_id",
        label: isRtl ? "العميل" : "Customer",
        type: "select",
        options: partyFilterOptions(filterCustomers, "customer", isRtl),
        picker: partyPicker("customer", isRtl),
      });
    }

    if (availableWarehouses.length) {
      definitions.push({
        key: "warehouse",
        label: isRtl ? "المستودع" : "Warehouse",
        type: "select",
        options: availableWarehouses.map(([id, name]) => ({ value: id, label: name })),
      });
    }

    definitions.push({
      key: "date",
      label: isRtl ? "تاريخ السند" : "Voucher date",
      type: "date-range",
    });

    return definitions;
  }, [isRtl, availableWarehouses, filterCustomers]);

  const millingSortOptions: SortOption[] = useMemo(
    () => [
      { value: "", label: isRtl ? "الافتراضي (الأحدث)" : "Default (newest)" },
      { value: "created_at", label: isRtl ? "تاريخ السند" : "Voucher date" },
      { value: "document_number", label: isRtl ? "رقم السند" : "Voucher #" },
      { value: "customer", label: isRtl ? "اسم العميل" : "Customer" },
      { value: "bags", label: isRtl ? "عدد الأكياس" : "Bags" },
      { value: "kg", label: isRtl ? "الوزن" : "Weight" },
    ],
    [isRtl],
  );

  // Filtered Rows
  const filteredRows = useMemo(() => {
    const base = records.filter((r) => {
      // 1. Customer ID Filter
      if (searchCustomerId && r.customer_id !== searchCustomerId) {
        return false;
      }

      // 2. Search query
      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const docNum = r.document_number.toLowerCase();
        const invNum = (r.invoice_number ?? "").toLowerCase();
        const custName = r.customer_name.toLowerCase();
        const custPhone = (r.customer_phone ?? "").toLowerCase();
        const intSummary = r.intake_summary.toLowerCase();
        const delSummary = r.delivery_summary.toLowerCase();

        if (
          !docNum.includes(q) &&
          !invNum.includes(q) &&
          !custName.includes(q) &&
          !custPhone.includes(q) &&
          !intSummary.includes(q) &&
          !delSummary.includes(q)
        ) {
          return false;
        }
      }

      return true;
    });

    /*
     * الفلترة المتقدمة تُطبّق عبر `applyFilters` المشتركة وليس بحقول حالة
     * منفصلة في هذه الشاشة. السقف المالي (الأدنى/الأقصى) أُزيل لصالح نطاق
     * التاريخ: عدد قليل من المرشحات أولى من جدار حقول لا يقرأه المشغّل، وقيمة
     * الأجور ظاهرة ومحصورة في عمودها.
     */
    return applyFilters(
      base,
      filters,
      {
        customer_id: (r) => r.customer_id,
        warehouse: (r) => r.warehouse_id,
      },
      { dateAccessors: { date: (r) => r.created_at } },
    );
  }, [records, searchCustomerId, search, filters]);

  // Sorted Rows (لوحة الترتيب الموحّدة)
  const sortedRows = useMemo(() => {
    if (!sortKey) return filteredRows;

    const numeric = sortKey === "bags" || sortKey === "kg";
    const direction = numeric || sortKey === "created_at" ? -1 : 1;
    const valueOf = (r: UnifiedMillingRecord): string | number => {
      switch (sortKey) {
        case "created_at":
          return new Date(r.created_at).getTime();
        case "customer":
          return r.customer_name;
        case "bags":
          return isIntakeView ? r.total_intake_bags : r.total_delivered_bags;
        case "kg":
          return isIntakeView ? r.total_intake_kg : r.total_delivered_kg;
        case "document_number":
        default:
          return r.document_number;
      }
    };

    return [...filteredRows].sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * direction;
      return String(av).localeCompare(String(bv), isRtl ? "ar" : "en") * direction;
    });
  }, [filteredRows, sortKey, isRtl, isIntakeView]);

  const activeFilterCount = useMemo(
    () =>
      Object.values(filters).filter((value) => {
        if (value == null) return false;
        if (typeof value === "string") return value !== "";
        return Boolean(value.from || value.to);
      }).length,
    [filters],
  );

  // Copy document number helper
  const copyDocNumber = (docNum: string, id: string) => {
    navigator.clipboard.writeText(docNum);
    setCopiedDocId(id);
    toast.success(isRtl ? `تم نسخ رقم المستند: ${docNum}` : `Copied document number: ${docNum}`);
    setTimeout(() => setCopiedDocId(null), 2000);
  };

  const getEditLabel = (r: UnifiedMillingRecord) => {
    if (r.edit_type === "milling_delivery") {
      return isRtl ? "تعديل سند التسليم" : "Edit Delivery Voucher";
    }
    if (r.status !== "RECEIVED") {
      return isRtl ? "تعديل فاتورة الأجور فقط" : "Edit Fee Invoice Only";
    }
    return isRtl ? "تعديل السند والأجور" : "Edit Intake & Fee";
  };

  const handleEditRecord = (r: UnifiedMillingRecord) => {
    const editType = r.edit_type ?? (r.raw_service_doc ? "milling_intake" : "milling_delivery");
    const targetId = r.edit_target_id ?? (editType === "milling_intake" ? r.id : r.document_number);
    if (editType === "milling_intake") {
      void navigate({
        to: "/milling/intake",
        search: { editId: targetId } as any,
      });
    } else {
      void navigate({
        to: "/milling/delivery",
        search: { editId: targetId } as any,
      });
    }
  };

  const handleOpenRevisions = (r: UnifiedMillingRecord) => {
    const editType = r.edit_type ?? (r.raw_service_doc ? "milling_intake" : "milling_delivery");
    const targetId = r.edit_target_id ?? (editType === "milling_intake" ? r.id : r.document_number);
    setRevisionsTarget({
      type: editType,
      id: targetId,
      documentNumber: r.document_number,
    });
  };

  // Quick Collect trigger
  const triggerQuickCollect = (record: UnifiedMillingRecord) => {
    if (!record.invoice_id) {
      toast.warning(
        isRtl ? "لا توجد فاتورة أجور مربوطة بهذا السند" : "No fee invoice linked to this voucher",
      );
      return;
    }
    setCollectionTarget({
      invoiceId: record.invoice_id,
      customerId: record.customer_id,
      customerName: record.customer_name,
      phone: record.customer_phone || undefined,
      balance: record.remaining,
    });
    setCollectionOpen(true);
  };

  // WhatsApp Share trigger
  const shareWhatsApp = async (record: UnifiedMillingRecord) => {
    if (!record.customer_phone || !isValidWhatsAppPhone(record.customer_phone)) {
      toast.warning(isRtl ? "لا يوجد رقم هاتف صالح للعميل" : "No valid phone number for customer");
      return;
    }

    const whatsappWindow = window.open("about:blank", "_blank");
    if (!whatsappWindow) {
      toast.warning(
        isRtl
          ? "اسمح بفتح النوافذ المنبثقة لمشاركة الرسالة"
          : "Allow pop-ups to share this message",
      );
      return;
    }

    let fullRemainingBalances:
      | Array<{
          name: string;
          remainingBags: number;
          remainingWeightKg: number;
          itemClass?: string;
        }>
      | undefined = undefined;
    if (record.customer_id) {
      try {
        const balances = await fetchCustodyBalances(record.customer_id);
        fullRemainingBalances = balances
          .map((balance) => ({
            name: balance.name_ar,
            remainingBags: Number(balance.bags_balance) || 0,
            remainingWeightKg: Number(balance.kg_balance) || 0,
            itemClass: balance.item_class,
          }))
          .filter(
            (balance) =>
              Math.abs(balance.remainingBags) > 0.000001 ||
              Math.abs(balance.remainingWeightKg) > 0.000001,
          );
      } catch (error) {
        console.warn("Could not fetch current customer grain balance for WhatsApp:", error);
      }
    }

    const isDelivery = record.record_type === "DELIVERY";
    const isIntake = record.record_type === "INTAKE";
    const totalRemainingBags = fullRemainingBalances
      ? fullRemainingBalances.reduce((sum, b) => sum + b.remainingBags, 0)
      : null;

    const items = record.lines.map((l) => ({
      name: l.item_name || (isRtl ? "صنف" : "Item"),
      bags: isDelivery
        ? l.bags_out > 0
          ? l.bags_out
          : l.bags_in
        : l.bags_in > 0
          ? l.bags_in
          : l.bags_out,
      weightKg: isDelivery ? (l.kg_out > 0 ? l.kg_out : l.kg_in) : l.kg_in > 0 ? l.kg_in : l.kg_out,
      remainingBags: totalRemainingBags,
    }));

    const grainLines = isIntake
      ? record.lines.map((l) => ({
          name: l.item_name || (isRtl ? "حبوب" : "Grain"),
          bags: l.bags_in > 0 ? l.bags_in : undefined,
          weightKg: l.kg_in > 0 ? l.kg_in : undefined,
        }))
      : undefined;

    const grainType = isIntake
      ? record.lines
          .map((l) => l.item_name)
          .filter(Boolean)
          .join("، ")
      : undefined;

    const serviceLines =
      isIntake && record.subtotal > 0
        ? [
            {
              name: isRtl ? "أجور الطحن" : "Milling fees",
              quantity: record.fee_quantity ?? null,
              unit:
                record.billing_basis === "PER_KG"
                  ? isRtl
                    ? "كجم"
                    : "kg"
                  : record.billing_basis === "PER_BAG"
                    ? isRtl
                      ? "كيس"
                      : "bag"
                    : null,
              unitPrice: record.fee_per_unit ?? null,
              total: record.subtotal,
            },
          ]
        : undefined;

    const context = buildUnifiedContext({
      event: "milling_document_share",
      moduleKey: "milling_custody",
      language: isRtl ? "ar" : "en",
      customer: {
        id: record.customer_id || "",
        name: record.customer_name || "",
        phone: record.customer_phone,
        balance: record.customer_balance == null ? null : Number(record.customer_balance),
      },
      milling: {
        stage: isDelivery ? "delivery" : isIntake ? "intake" : "milled",
        ticketNumber: record.document_number,
        invoiceNumber: record.invoice_number,
        date: record.created_at,
        status: record.status,
        grainType,
        grainLines,
        serviceLines,
        subtotal: record.subtotal > 0 ? record.subtotal : undefined,
        discount: record.discount > 0 ? record.discount : undefined,
        grandTotal: record.total > 0 ? record.total : undefined,
        paidAmount: record.total > 0 ? record.paid : undefined,
        remainingAmount: record.total > 0 ? record.remaining : undefined,
        paymentMethod: record.payment_method,
        items,
        includeCustodyStatement: fullRemainingBalances !== undefined,
        fullRemainingBalances,
      },
      millingDocumentNumber: record.document_number,
    });

    const rendered = renderMessage(context);
    // لا تجاوز للإعدادات: الرابط الموحد يُبنى فقط عندما تسمح القناة والحدث والرقم.
    const url = rendered.canSendWhatsApp ? rendered.whatsAppUrl : null;

    if (url) {
      whatsappWindow.location.href = url;
    } else {
      whatsappWindow.close();
    }
  };

  // Print Preview trigger
  const handleOpenPrintPreview = async (record: UnifiedMillingRecord) => {
    setIsGeneratingPrint(true);
    try {
      if (record.raw_service_doc) {
        // Detailed milling service document with all lines
        const details = await fetchMillingDocumentDetails(record.id);
        if (details) {
          const uDoc = buildMillingDocumentUnifiedDoc(
            details,
            record.record_type === "DELIVERY" ? "delivery" : "intake",
          );
          setPrintDoc(uDoc);
          setPrintOpen(true);
          return;
        }
      }

      // Standalone delivery or custom built doc
      if (record.record_type === "DELIVERY") {
        const uDoc = buildCustodyDeliveryDoc({
          docNumber: record.document_number,
          customerName: record.customer_name,
          customerPhone: record.customer_phone,
          warehouseName: record.warehouse_name,
          lines: record.lines.map((l) => ({
            itemName: l.item_name,
            previousBags: l.bags_out,
            previousKg: l.kg_out,
            deliveredBags: l.bags_out,
            deliveredKg: l.kg_out,
            remainingBags: 0,
            remainingKg: 0,
          })),
          date: record.created_at,
          notes: record.note || undefined,
        });
        setPrintDoc(uDoc);
        setPrintOpen(true);
        return;
      }

      // Fallback unified document
      const fallbackDoc: UnifiedDocumentData = {
        docType: "mill_document",
        title:
          record.record_type === "INTAKE"
            ? "سند استلام حبوب وفاتورة أجور"
            : "سند تسليم حبوب ونواتج",
        number: record.document_number,
        relatedRef: record.invoice_number ? `فاتورة رقم ${record.invoice_number}` : undefined,
        date: record.created_at,
        partyLabel: isRtl ? "العميل:" : "Customer:",
        partyName: record.customer_name,
        partyPhone: record.customer_phone || undefined,
        warehouse: record.warehouse_name,
        movementType: record.record_type === "INTAKE" ? "استلام حبوب" : "تسليم نواتج وحبوب",
        status:
          record.status === "DELIVERED"
            ? "تم التسليم"
            : record.status === "PROCESSED"
              ? "تم الطحن"
              : "مستلم",
        lines: record.lines.map((l) => ({
          product: l.item_name,
          qty: l.bags_in > 0 ? l.bags_in : l.bags_out > 0 ? l.bags_out : l.kg_in || l.kg_out,
          unit: l.bags_in > 0 || l.bags_out > 0 ? "" : "كجم",
          price: 0,
          total: 0,
          note: l.kg_in > 0 ? `${l.kg_in} كجم` : l.kg_out > 0 ? `${l.kg_out} كجم` : undefined,
        })),
        notes: record.note || undefined,
        options: {
          showFinancialDetails: record.total > 0,
          showPaymentInfo: Boolean(record.payment_method),
          showBarcode: true,
          showSignatures: true,
        },
      };

      setPrintDoc(fallbackDoc);
      setPrintOpen(true);
    } catch (err) {
      console.error("Print generation error:", err);
      toast.error(isRtl ? "تعذر تجهيز مستند الطباعة" : "Failed to prepare print document");
    } finally {
      setIsGeneratingPrint(false);
    }
  };

  // Status Badge Component
  const renderRecordStatusBadge = (r: UnifiedMillingRecord) => {
    if (r.record_type === "DELIVERY" || r.status === "DELIVERED") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-start text-xs font-semibold leading-snug text-emerald-600 dark:text-emerald-400">
          <PackageCheck className="size-3" />
          <span>{isRtl ? "مُسلَّم بالكامل" : "Delivered"}</span>
        </span>
      );
    }
    if (r.status === "PROCESSED") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-start text-xs font-semibold leading-snug text-amber-600 dark:text-amber-400">
          <Clock className="size-3" />
          <span>{isRtl ? "مطحون (بانتظار التسليم)" : "Processed"}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-start text-xs font-semibold leading-snug text-sky-600 dark:text-sky-400">
        <Inbox className="size-3" />
        <span>{isRtl ? "مُستلَم (بانتظار الطحن)" : "Received"}</span>
      </span>
    );
  };

  // Table Columns Definition
  const tableColumns: DataTableColumn<UnifiedMillingRecord>[] = useMemo(() => {
    return [
      {
        /*
         * عمود «رقم السند» يحمل الآن تاريخ السند تحت الرقم، فلم يعد للتاريخ
         * عمود مستقل يشغل مساحةً في جدول عريض أصلاً. الترتيب يبقى على الرقم،
         * لكن الصف يُقرأ كوحدة واحدة: متى صدر السند وبأي رقم.
         */
        key: "document_number",
        header: isRtl ? "رقم السند" : "Doc #",
        sortable: true,
        width: "w-[170px]",
        cell: (r) => (
          <div className="flex min-w-0 flex-col gap-1 py-0.5">
            <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-primary">
              <span className="truncate">{r.document_number}</span>
              {(r.revision_count ?? 1) > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenRevisions(r);
                  }}
                  className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-600 transition hover:bg-amber-500/20 dark:text-amber-400"
                  title={isRtl ? "سجل التعديلات" : "Revision history"}
                >
                  v{toSystemDigits(String(r.revision_count ?? 1))}
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  copyDocNumber(r.document_number, r.id);
                }}
                className="shrink-0 text-muted-foreground/60 transition hover:text-foreground"
              >
                {copiedDocId === r.id ? (
                  <Check className="size-3 text-emerald-500" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            </div>
            <VortexDateBadge date={r.created_at} variant="subtle" size="sm" />
          </div>
        ),
      },
      {
        key: "customer",
        header: isRtl ? "العميل" : "Customer",
        sortable: true,
        width: "w-[180px]",
        cell: (r) => (
          <div className="flex min-w-0 items-center gap-2">
            <PartyAvatar name={r.customer_name} className="size-8" />
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-foreground">{r.customer_name}</div>
              {r.customer_phone ? (
                <div className="font-mono text-[10px] text-muted-foreground" dir="ltr">
                  {toSystemDigits(r.customer_phone)}
                </div>
              ) : (
                <div className="truncate text-[10px] text-muted-foreground">{r.warehouse_name}</div>
              )}
            </div>
          </div>
        ),
      },
      {
        key: "type",
        header: isRtl ? "نوع السند" : "Type",
        width: "w-[120px]",
        cell: (r) => (
          <div className="flex flex-col items-start gap-1">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold",
                r.record_type === "INTAKE"
                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                  : r.record_type === "DELIVERY"
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                    : "bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20",
              )}
            >
              {r.record_type === "INTAKE" ? (
                <>
                  <Wheat className="size-3" />
                  <span>{isRtl ? "استلام" : "Intake"}</span>
                </>
              ) : r.record_type === "DELIVERY" ? (
                <>
                  <Truck className="size-3" />
                  <span>{isRtl ? "تسليم" : "Delivery"}</span>
                </>
              ) : (
                <>
                  <PackageCheck className="size-3" />
                  <span>{isRtl ? "استلام وتسليم" : "Intake & Delivery"}</span>
                </>
              )}
            </span>
            {r.linked_milling_doc_number && (
              <span className="font-mono text-[10px] text-muted-foreground">
                {isRtl ? `مستند ${r.linked_milling_doc_number}` : `${r.linked_milling_doc_number}`}
              </span>
            )}
          </div>
        ),
      },
      {
        key: "quantities",
        header: isRtl ? "تفاصيل الكميات" : "Quantities",
        cell: (r) => {
          if (r.record_type === "INTAKE") {
            return (
              <div className="text-xs">
                <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                  {r.total_intake_bags}
                </span>
                {r.total_intake_kg > 0 && (
                  <span className="text-muted-foreground text-[11px]">
                    {" "}
                    ({r.total_intake_kg.toLocaleString()} كجم)
                  </span>
                )}
                {r.intake_summary && (
                  <div className="text-[10px] text-muted-foreground truncate max-w-[200px]">
                    {r.intake_summary}
                  </div>
                )}
              </div>
            );
          }
          if (r.record_type === "DELIVERY") {
            return (
              <div className="text-xs">
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  {r.total_delivered_bags}
                </span>
                {r.total_delivered_kg > 0 && (
                  <span className="text-muted-foreground text-[11px]">
                    {" "}
                    ({r.total_delivered_kg.toLocaleString()} كجم)
                  </span>
                )}
                {r.delivery_summary && (
                  <div className="text-[10px] text-muted-foreground truncate max-w-[200px]">
                    {r.delivery_summary}
                  </div>
                )}
              </div>
            );
          }
          return (
            <div className="text-xs">
              <span className="font-mono font-bold text-amber-600">وارد {r.total_intake_bags}</span>
              {" · "}
              <span className="font-mono font-bold text-emerald-600">
                منصرف {r.total_delivered_bags}
              </span>
            </div>
          );
        },
      },
      {
        key: "status",
        header: isRtl ? "الحالة" : "Status",
        width: "w-[200px]",
        cell: (r) => renderRecordStatusBadge(r),
      },
      {
        key: "actions",
        header: isRtl ? "الإجراءات" : "Actions",
        align: "end",
        width: "w-[140px]",
        cell: (r) => (
          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isRtl ? "طباعة" : "Print"}
              icon={<Printer />}
              round
              onClick={() => void handleOpenPrintPreview(r)}
            />
            {r.customer_phone && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isRtl ? "واتساب" : "WhatsApp"}
                icon={<WhatsAppIcon className="size-3.5 text-emerald-500" />}
                round
                onClick={() => shareWhatsApp(r)}
              />
            )}
            {canEditMilling && r.can_edit !== false && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={getEditLabel(r)}
                icon={<Pencil className="text-amber-500" />}
                round
                onClick={() => handleEditRecord(r)}
              />
            )}
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isRtl ? "عرض التفاصيل" : "View Details"}
              icon={<Eye />}
              round
              onClick={() => setSelectedRecord(r)}
            />
          </div>
        ),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRtl, copiedDocId, canEditMilling, isIntakeView]);

  return (
    <div className="min-w-0 flex-1 space-y-6 pb-12">
      {/* Page Header */}
      <PageHeader
        title={
          isIntakeView
            ? isRtl
              ? "سجلات الاستلام"
              : "Intake Records"
            : isRtl
              ? "سجلات التسليم"
              : "Delivery Records"
        }
        subtitle={
          isIntakeView
            ? isRtl
              ? "سندات استلام حبوب العملاء (أمانات) مع الطباعة والمشاركة والتعديل"
              : "Customer grain intake vouchers (custody) with print, share and edit"
            : isRtl
              ? "سندات تسليم الحبوب والنواتج للعملاء مع الطباعة والمشاركة والتعديل"
              : "Grain & output delivery vouchers with print, share and edit"
        }
        actions={
          isIntakeView ? (
            <Link
              to="/milling/intake"
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-primary px-3.5 text-xs font-bold text-primary-foreground shadow-xs transition hover:bg-primary/90"
            >
              <Plus className="size-4" />
              <span>{isRtl ? "سند استلام جديد" : "New Intake"}</span>
            </Link>
          ) : (
            <Link
              to="/milling/delivery"
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-primary px-3.5 text-xs font-bold text-primary-foreground shadow-xs transition hover:bg-primary/90"
            >
              <Plus className="size-4" />
              <span>{isRtl ? "سند تسليم جديد" : "New Delivery"}</span>
            </Link>
          )
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          currency={false}
          title={
            isIntakeView
              ? isRtl
                ? "سندات الاستلام"
                : "Intake vouchers"
              : isRtl
                ? "سندات التسليم"
                : "Delivery vouchers"
          }
          value={toSystemDigits(metrics.totalCount.toLocaleString())}
          subtitle={
            isRtl
              ? `${toSystemDigits(String(metrics.todayCount))} اليوم`
              : `${metrics.todayCount} today`
          }
          icon={isIntakeView ? <FileText className="size-4" /> : <FileText className="size-4" />}
          tone="default"
        />
        <VortexMetricCard
          currency={false}
          title={
            isIntakeView
              ? isRtl
                ? "أكياس مستلمة"
                : "Bags received"
              : isRtl
                ? "أكياس مسلّمة"
                : "Bags delivered"
          }
          value={toSystemDigits(metrics.bags.toLocaleString())}
          subtitle={
            isRtl
              ? `${toSystemDigits(String(metrics.itemCount))} صنف`
              : `${metrics.itemCount} items`
          }
          icon={
            isIntakeView ? (
              <Wheat className="size-4 text-amber-500" />
            ) : (
              <Truck className="size-4 text-emerald-500" />
            )
          }
          tone={isIntakeView ? "warning" : "success"}
        />
        <VortexMetricCard
          currency={false}
          title={isRtl ? "إجمالي الوزن" : "Total weight"}
          value={toSystemDigits(metrics.kg.toLocaleString())}
          subtitle={isRtl ? "كيلوجرام" : "kg"}
          icon={<Scale className="size-4 text-sky-500" />}
          tone="info"
        />
        <VortexMetricCard
          currency={false}
          title={isRtl ? "العملاء" : "Customers"}
          value={toSystemDigits(String(metrics.customerCount))}
          subtitle={isRtl ? "عميل في السجل" : "in records"}
          icon={<User className="size-4 text-primary" />}
          tone="default"
        />
      </div>

      {/*
        شريط الأدوات الموحّد + الفلترة السريعة الموحّدة بنفس ترتيب شاشة المنتجات:
        بحث → فلترة → ترتيب → تبديل العرض → تحديث، ثم شرائح الفلترة السريعة تحته.
      */}
      <RecordsView<UnifiedMillingRecord>
        toolbar={
          <div className="pt-2 sm:pt-3.5">
            <RecordsToolbar
              sticky={false}
              searchValue={search}
              onSearchChange={setSearch}
              searchPlaceholder={
                isRtl
                  ? "بحث برقم السند / العميل / الهاتف / الصنف…"
                  : "Search doc #, customer, phone, item…"
              }
              resultCount={sortedRows.length}
              searchLoading={isRefetching && !isLoading}
              filterLabel={isRtl ? "فلترة" : "Filter"}
              activeFilterCount={activeFilterCount}
              onFilterOpen={() => setFiltersOpen(true)}
              onClearFilters={() => setFilters({})}
              sortActive={Boolean(sortKey)}
              sortLabel={isRtl ? "ترتيب" : "Sort"}
              onSortOpen={() => setSortOpen(true)}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
            ></RecordsToolbar>

            <RecordsFilterPanel
              open={filtersOpen}
              onClose={() => setFiltersOpen(false)}
              definitions={millingFilterDefinitions}
              values={filters}
              onSubmit={(next) => {
                setFilters(next);
                setFiltersOpen(false);
              }}
            />
            <RecordsSortPanel
              open={sortOpen}
              onClose={() => setSortOpen(false)}
              options={millingSortOptions}
              value={sortKey}
              onSubmit={(value) => {
                setSortKey(value);
                setSortOpen(false);
              }}
            />
          </div>
        }
        viewMode={viewMode}
        cardsGridClassName="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2 sm:gap-4 lg:grid-cols-3 2xl:grid-cols-4"
        rows={sortedRows}
        loading={isLoading}
        columns={tableColumns}
        minWidth={1120}
        horizontalScroll={tableUsesHorizontalScroll}
        getRowId={(r) => r.id}
        onRowClick={(record) => setSelectedRecord(record)}
        renderCard={(r) => {
          const isIntakeDoc = r.record_type === "INTAKE" || r.record_type === "INTAKE_DELIVERY";
          const isDeliveredDoc =
            r.record_type === "DELIVERY" || r.record_type === "INTAKE_DELIVERY";

          return (
            <div
              key={r.id}
              onClick={() => setSelectedRecord(r)}
              className="card-mullak group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-border/80 bg-card p-5 transition-all duration-200 hover:border-primary/50 hover:shadow-md cursor-pointer"
            >
              <div>
                {/* Top Strip */}
                <div className="flex flex-col items-stretch gap-2 border-b border-border/60 pb-3 mb-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-xl border shadow-2xs",
                        isIntakeDoc
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                      )}
                    >
                      {isIntakeDoc ? <Wheat className="size-4" /> : <Truck className="size-4" />}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate font-mono text-xs font-black text-foreground">
                          {r.document_number}
                        </span>
                        {(r.revision_count ?? 1) > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenRevisions(r);
                            }}
                            className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-600 transition hover:bg-amber-500/20 dark:text-amber-400"
                            title={isRtl ? "سجل التعديلات" : "Revision history"}
                          >
                            v{toSystemDigits(String(r.revision_count ?? 1))}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            copyDocNumber(r.document_number, r.id);
                          }}
                          className="shrink-0 text-muted-foreground/50 transition hover:text-foreground"
                        >
                          {copiedDocId === r.id ? (
                            <Check className="size-3 text-emerald-500" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </button>
                      </div>
                      <VortexDateBadge date={r.created_at} variant="subtle" size="sm" />
                      <div className="text-[10px] text-muted-foreground">
                        {r.record_type === "INTAKE"
                          ? isRtl
                            ? "سند استلام حبوب"
                            : "Grain Intake"
                          : r.record_type === "DELIVERY"
                            ? isRtl
                              ? "سند تسليم حبوب ونواتج"
                              : "Output Delivery"
                            : isRtl
                              ? "استلام وتسليم موحد"
                              : "Intake & Delivery"}
                        {r.linked_milling_doc_number && (
                          <span className="ms-1.5 font-mono text-sky-600 dark:text-sky-400">
                            ·{" "}
                            {isRtl
                              ? `مستند ${r.linked_milling_doc_number}`
                              : `${r.linked_milling_doc_number}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex min-w-0 justify-start">{renderRecordStatusBadge(r)}</div>
                </div>

                {/* Customer Details — نفس أفاتار العميل الموحّد */}
                <div className="mb-3 flex min-w-0 items-center gap-2.5">
                  <PartyAvatar name={r.customer_name} className="size-9" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-foreground">
                      {r.customer_name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      {r.customer_phone && (
                        <span className="font-mono text-[11px]" dir="ltr">
                          {toSystemDigits(r.customer_phone)}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/80">
                        <Building2 className="size-3" />
                        {r.warehouse_name}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Quantities Strip */}
                <div className="rounded-xl border border-border/60 bg-muted/30 p-2.5 text-xs space-y-1 mb-3">
                  {isIntakeDoc && (
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <Wheat className="size-3 text-amber-500" />
                        <span>{isRtl ? "الحبوب المستلمة:" : "Intake:"}</span>
                      </span>
                      <span className="font-mono font-bold text-foreground">
                        {r.total_intake_bags}
                        {r.total_intake_kg > 0 && ` (${r.total_intake_kg.toLocaleString()} كجم)`}
                      </span>
                    </div>
                  )}

                  {isDeliveredDoc && (
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <Truck className="size-3 text-emerald-500" />
                        <span>{isRtl ? "النواتج المسلمة:" : "Delivered:"}</span>
                      </span>
                      <span className="font-mono font-bold text-foreground">
                        {r.total_delivered_bags}
                        {r.total_delivered_kg > 0 &&
                          ` (${r.total_delivered_kg.toLocaleString()} كجم)`}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons Footer */}
              <div
                className="flex items-center justify-between gap-2 border-t border-border/60 pt-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSelectedRecord(r)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-semibold text-foreground hover:bg-muted transition"
                  >
                    <Eye className="size-3.5" />
                    <span>{isRtl ? "تفاصيل" : "Details"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleOpenPrintPreview(r)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-semibold text-foreground hover:bg-muted transition"
                  >
                    <Printer className="size-3.5" />
                    <span>{isRtl ? "طباعة" : "Print"}</span>
                  </button>

                  {r.customer_phone && (
                    <button
                      type="button"
                      onClick={() => shareWhatsApp(r)}
                      className="grid size-8 place-items-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition"
                      title={isRtl ? "مشاركة عبر واتساب" : "WhatsApp"}
                    >
                      <WhatsAppIcon className="size-3.5" />
                    </button>
                  )}

                  {canEditMilling && r.can_edit !== false && (
                    <button
                      type="button"
                      onClick={() => handleEditRecord(r)}
                      className="grid size-8 place-items-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 transition"
                      title={getEditLabel(r)}
                    >
                      <Pencil className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        }}
        renderListRow={(r) => {
          const isIntakeDoc = r.record_type === "INTAKE" || r.record_type === "INTAKE_DELIVERY";

          return (
            <div
              key={r.id}
              onClick={() => setSelectedRecord(r)}
              className="card-mullak group relative flex flex-col justify-between gap-3 rounded-2xl border border-border/80 bg-card p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:flex-row sm:items-center sm:p-4 cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className={cn(
                    "grid size-11 shrink-0 place-items-center rounded-xl border group-hover:scale-105 transition-all",
                    isIntakeDoc
                      ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {isIntakeDoc ? <Wheat className="size-5" /> : <Truck className="size-5" />}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-sm font-bold text-primary">
                      {r.document_number}
                    </span>
                    {(r.revision_count ?? 1) > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenRevisions(r);
                        }}
                        className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-600 transition hover:bg-amber-500/20 dark:text-amber-400"
                        title={isRtl ? "سجل التعديلات" : "Revision history"}
                      >
                        v{toSystemDigits(String(r.revision_count ?? 1))}
                      </button>
                    )}
                    {renderRecordStatusBadge(r)}
                    <span className="text-xs text-muted-foreground">·</span>
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <PartyAvatar name={r.customer_name} className="size-5" />
                      <span className="truncate text-xs font-bold text-foreground">
                        {r.customer_name}
                      </span>
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                    <span>
                      {isIntakeDoc
                        ? `وارد: ${r.total_intake_bags}`
                        : `منصرف: ${r.total_delivered_bags}`}
                    </span>
                    {r.linked_milling_doc_number && (
                      <span className="font-mono text-sky-600 dark:text-sky-400">
                        {isRtl
                          ? `مستند ${r.linked_milling_doc_number}`
                          : `${r.linked_milling_doc_number}`}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="size-3" />
                      {r.warehouse_name}
                    </span>
                    <VortexDateBadge date={r.created_at} variant="subtle" size="sm" />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
                <div
                  className="flex items-center gap-1.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenPrintPreview(r)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-muted transition"
                    title={isRtl ? "طباعة" : "Print"}
                  >
                    <Printer className="size-3.5" />
                    <span className="hidden md:inline">{isRtl ? "طباعة" : "Print"}</span>
                  </button>

                  {r.customer_phone && (
                    <button
                      type="button"
                      onClick={() => shareWhatsApp(r)}
                      className="grid size-8 place-items-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition"
                      title={isRtl ? "واتساب" : "WhatsApp"}
                    >
                      <WhatsAppIcon className="size-3.5" />
                    </button>
                  )}

                  {canEditMilling && r.can_edit !== false && (
                    <button
                      type="button"
                      onClick={() => handleEditRecord(r)}
                      className="grid size-8 place-items-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 transition"
                      title={getEditLabel(r)}
                    >
                      <Pencil className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        }}
      />

      {/* Luxury Details Slide-over Sheet */}
      <MillingRecordDetailsSheet
        open={Boolean(selectedRecord)}
        onOpenChange={(open) => {
          if (!open) setSelectedRecord(null);
        }}
        record={selectedRecord}
        onPrint={(r) => void handleOpenPrintPreview(r)}
        onWhatsApp={(r) => shareWhatsApp(r)}
        canEdit={canEditMilling}
        onEdit={(r) => {
          setSelectedRecord(null);
          handleEditRecord(r);
        }}
        onViewRevisions={(r) => handleOpenRevisions(r)}
        isRtl={isRtl}
      />

      {/* Revision History Drawer */}
      <InvoiceRevisionsDrawer
        open={Boolean(revisionsTarget)}
        onOpenChange={(open) => {
          if (!open) setRevisionsTarget(null);
        }}
        type={revisionsTarget?.type ?? "milling_intake"}
        invoiceId={revisionsTarget?.id ?? null}
        invoiceNumber={revisionsTarget?.documentNumber}
      />

      {/* Print Preview Modal */}
      <LuxuryPrintPreviewModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        doc={printDoc}
        documentType={printDoc?.docType === "delivery_note" ? "delivery" : "mill"}
        title={printDoc?.title}
      />

      {/* Vortex Collection Sheet for Quick Invoice Collection */}
      <VortexCollectionSheet
        open={collectionOpen}
        onOpenChange={setCollectionOpen}
        customer={
          collectionTarget
            ? {
                id: collectionTarget.customerId || "temp",
                name: collectionTarget.customerName,
                phone: collectionTarget.phone,
                balance: collectionTarget.balance,
              }
            : null
        }
        initialInvoiceId={collectionTarget?.invoiceId}
        invoices={
          collectionTarget
            ? [{ id: collectionTarget.invoiceId, total: collectionTarget.balance, paid: 0 }]
            : []
        }
        onSuccess={() => {
          void refetch();
        }}
      />
    </div>
  );
}
