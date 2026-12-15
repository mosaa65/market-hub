import { cn } from "@/lib/utils";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import type { RecordsViewMode } from "@/components/ui/records-view";
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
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
  History,
  Cog,
  RotateCcw,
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
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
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
  reverseMillingOperation,
} from "@/lib/milling/custody";
import type { UnifiedDocumentData } from "@/lib/templates/types";
import { buildUnifiedContext, isValidWhatsAppPhone, renderMessage } from "@/lib/communication";

export const Route = createFileRoute("/_app/milling/records")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    customerId?: string;
    type?: "all" | "intake" | "milling" | "delivery";
  } => ({
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
    type:
      search.type === "intake" || search.type === "milling" || search.type === "delivery"
        ? search.type
        : undefined,
  }),
  head: () => ({ meta: [{ title: "سجلات الاستلام والتسليم — فورتكس ERP" }] }),
  component: MillingRecordsPage,
});

type StatusTab = "all" | "intake" | "milling" | "delivery" | "unpaid" | "paid";

const MILLING_RECORDS_QUERY_KEY = ["milling-records-list"] as const;

export function MillingRecordsPage() {
  const { customerId: searchCustomerId, type: searchType } = useSearch({
    from: "/_app/milling/records",
  });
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
  const [statusTab, setStatusTab] = useState<StatusTab>(
    searchType === "intake"
      ? "intake"
      : searchType === "milling"
        ? "milling"
        : searchType === "delivery"
          ? "delivery"
          : "all",
  );
  const [viewMode, setViewMode] = usePersistedViewMode("milling-records", "table");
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
    data: records = [],
    isLoading,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: MILLING_RECORDS_QUERY_KEY,
    queryFn: async (): Promise<UnifiedMillingRecord[]> => {
      // 1. Fetch milling service documents & standalone milling operations
      const [{ data: serviceDocs, error: sErr }, { data: millingOps, error: opErr }] =
        await Promise.all([
          (supabase as any)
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
            .limit(200),
          (supabase as any)
            .from("milling_operations")
            .select(
              `
              id, reference_number, customer_id, warehouse_id, operation_date,
              total_grains_bags, total_grains_kg, total_outputs_bags, total_outputs_kg, loss_kg,
              consumables_total_cost, direct_costs_total, status, reversal_reason, notes, created_at,
              customers(id, name, phone, balance),
              warehouses(id, name, name_ar)
            `,
            )
            .order("created_at", { ascending: false })
            .limit(200),
        ]);

      if (sErr) {
        console.error("Error fetching milling service documents:", sErr);
        toast.error(isRtl ? "تعذر تحميل مستندات المطحنة" : "Failed to load milling documents");
        throw sErr;
      }
      if (opErr) {
        console.warn("Could not fetch milling operations:", opErr);
      }

      // 2. Fetch custody ledger lines for detail items (Intake, Milling, & Delivery)
      const { data: rawLines, error: cErr } = await (supabase as any)
        .from("custody_ledger")
        .select(
          `
          id, customer_id, warehouse_id, entry_type, item_id, doc_number,
          bags_in, bags_out, kg_in, kg_out, milling_document_id, milling_operation_id, notes, created_at,
          revision_count, last_edited_at, last_edit_reason,
          products(id, name, name_ar, sku),
          customers(id, name, phone, balance, is_system),
          warehouses(id, name, name_ar)
        `,
        )
        .in("entry_type", ["INTAKE", "MILLING", "DELIVERY"])
        .order("created_at", { ascending: false })
        .limit(1200);

      if (cErr) {
        console.warn("Could not fetch custody ledger details:", cErr);
      }

      const allCustodyLines = (rawLines ?? []) as any[];

      const docNumberByDocId = new Map<string, string>();
      for (const doc of (serviceDocs ?? []) as any[]) {
        if (doc.id && doc.document_number) {
          docNumberByDocId.set(doc.id, doc.document_number);
        }
      }

      // Group custody lines by milling_document_id and by milling_operation_id
      const linesByDocId = new Map<string, MillingRecordDetailLine[]>();
      const linesByOpId = new Map<string, MillingRecordDetailLine[]>();
      // Collect every delivery voucher (both linked to a milling document and unlinked)
      const deliveriesByDocKey = new Map<string, any[]>();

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
        if (line.milling_operation_id) {
          const existingOp = linesByOpId.get(line.milling_operation_id) ?? [];
          existingOp.push(detailLine);
          linesByOpId.set(line.milling_operation_id, existingOp);
        }
        if (line.entry_type === "DELIVERY") {
          const docKey = line.doc_number || line.id;
          const existing = deliveriesByDocKey.get(docKey) ?? [];
          existing.push(line);
          deliveriesByDocKey.set(docKey, existing);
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

      // Process standalone milling operations (batches from /milling/milling)
      for (const op of (millingOps ?? []) as any[]) {
        const opLines = linesByOpId.get(op.id) ?? [];
        const inputNames = Array.from(
          new Set(
            opLines
              .filter((l) => l.entry_type === "MILLING" && (l.bags_out > 0 || l.kg_out > 0))
              .map((l) => l.item_name),
          ),
        ).join("، ");
        const outputNames = Array.from(
          new Set(
            opLines
              .filter((l) => l.entry_type === "MILLING" && (l.bags_in > 0 || l.kg_in > 0))
              .map((l) => l.item_name),
          ),
        ).join("، ");

        const grainsBags = Number(op.total_grains_bags || 0);
        const grainsKg = Number(op.total_grains_kg || 0);
        const outputsBags = Number(op.total_outputs_bags || 0);
        const outputsKg = Number(op.total_outputs_kg || 0);

        result.push({
          id: `milling-op-${op.id}`,
          document_number: op.reference_number || `ML-${op.id.slice(0, 8)}`,
          record_type: "MILLING",
          status: op.status === "REVERSED" ? "REVERSED" : "PROCESSED",
          created_at: op.created_at,
          customer_id: op.customer_id,
          customer_name: op.customers?.name || (isRtl ? "عميل" : "Customer"),
          customer_phone: op.customers?.phone || null,
          customer_balance: op.customers?.balance ?? undefined,
          warehouse_id: op.warehouse_id,
          warehouse_name: isRtl
            ? op.warehouses?.name_ar || op.warehouses?.name || "المستودع الرئيسي"
            : op.warehouses?.name || op.warehouses?.name_ar || "Main Warehouse",
          total_intake_bags: grainsBags,
          total_intake_kg: grainsKg,
          total_delivered_bags: outputsBags,
          total_delivered_kg: outputsKg,
          intake_summary: inputNames ? `${inputNames} (${grainsBags})` : "",
          delivery_summary: outputNames ? `${outputNames} (${outputsBags})` : "",
          operation_id: op.id,
          operation_status: op.status,
          consumables_total_cost: Number(op.consumables_total_cost || 0),
          direct_costs_total: Number(op.direct_costs_total || 0),
          loss_kg: Number(op.loss_kg || 0),
          reversal_reason: op.reversal_reason || null,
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
          note: op.notes || null,
          can_edit: false,
          lines: opLines,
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

  // Centralized Milling & Custody Realtime subscription via RealtimeManager
  useMillingRealtime({
    queryKey: MILLING_RECORDS_QUERY_KEY,
    onDocumentChange: () => {
      void refetch();
    },
  });

  // Overall Statistics / Metrics
  const metrics = useMemo(() => {
    let totalRevenue = 0;
    let totalPaid = 0;
    let totalPending = 0;
    let paidCount = 0;
    let unpaidCount = 0;
    let intakeCount = 0;
    let millingCount = 0;
    let deliveryCount = 0;
    let totalIntakeBags = 0;
    let totalIntakeKg = 0;
    let totalDeliveredBags = 0;
    let totalDeliveredKg = 0;

    for (const r of records) {
      if (r.invoice_status !== "cancelled") {
        totalRevenue += r.total;
        totalPaid += r.paid;
        totalPending += r.remaining;
      }

      if (r.total > 0) {
        if (r.remaining <= 0) paidCount++;
        else unpaidCount++;
      }

      if (r.record_type === "INTAKE" || r.record_type === "INTAKE_DELIVERY") {
        intakeCount++;
        totalIntakeBags += r.total_intake_bags;
        totalIntakeKg += r.total_intake_kg;
      }
      if (r.record_type === "MILLING") {
        millingCount++;
      }
      if (r.record_type === "DELIVERY") {
        deliveryCount++;
        totalDeliveredBags += r.total_delivered_bags;
        totalDeliveredKg += r.total_delivered_kg;
      }
    }

    return {
      totalRevenue,
      totalPaid,
      totalPending,
      paidCount,
      unpaidCount,
      intakeCount,
      millingCount,
      deliveryCount,
      totalCount: records.length,
      totalIntakeBags,
      totalIntakeKg,
      totalDeliveredBags,
      totalDeliveredKg,
    };
  }, [records]);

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

  /**
   * فلترة نوع السند داخل شريط السندات السريع — لم تكن مقصورة على السندات
   * فحسب، بل كانت تعتمد على نتيجة الخصم المالي، وهو تعريفان مختلفان في شريط واحد.
   */
  const rowMatchesStatusTab = (r: UnifiedMillingRecord, tab: StatusTab) => {
    if (tab === "intake") return r.record_type === "INTAKE" || r.record_type === "INTAKE_DELIVERY";
    if (tab === "milling") return r.record_type === "MILLING";
    if (tab === "delivery") return r.record_type === "DELIVERY";
    if (tab === "unpaid") return r.remaining > 0;
    if (tab === "paid") return r.total > 0 && r.remaining <= 0;
    return true;
  };

  /** القيم النصية لتعريفات الفلترة المتقدمة — نفس عقد `applyFilters`. */
  const recordKindOf = (r: UnifiedMillingRecord) =>
    r.record_type === "INTAKE_DELIVERY" ? "intake_delivery" : r.record_type.toLowerCase();
  const recordPaymentStateOf = (r: UnifiedMillingRecord) => {
    if (r.total <= 0) return "no_invoice";
    return r.remaining > 0 ? "unpaid" : "paid";
  };

  const millingFilterDefinitions: FilterDefinition[] = useMemo(() => {
    const definitions: FilterDefinition[] = [
      {
        key: "kind",
        label: isRtl ? "نوع السند" : "Voucher type",
        type: "select",
        options: [
          { value: "intake", label: isRtl ? "استلام حبوب" : "Intake" },
          { value: "milling", label: isRtl ? "عملية طحن" : "Milling" },
          { value: "delivery", label: isRtl ? "تسليم نواتج" : "Delivery" },
          { value: "intake_delivery", label: isRtl ? "استلام وتسليم" : "Intake & delivery" },
        ],
      },
      {
        key: "payment_state",
        label: isRtl ? "حالة السداد" : "Payment state",
        type: "select",
        options: [
          { value: "paid", label: isRtl ? "مسدد بالكامل" : "Fully paid" },
          { value: "unpaid", label: isRtl ? "بانتظار التحصيل" : "Pending" },
          { value: "no_invoice", label: isRtl ? "بدون فاتورة أجور" : "No fee invoice" },
        ],
      },
    ];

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
  }, [isRtl, availableWarehouses]);

  const millingSortOptions: SortOption[] = useMemo(
    () => [
      { value: "", label: isRtl ? "الافتراضي (الأحدث)" : "Default (newest)" },
      { value: "created_at", label: isRtl ? "تاريخ السند" : "Voucher date" },
      { value: "document_number", label: isRtl ? "رقم السند" : "Voucher #" },
      { value: "customer", label: isRtl ? "اسم العميل" : "Customer" },
      { value: "total", label: isRtl ? "قيمة الأجور" : "Fee amount" },
      { value: "remaining", label: isRtl ? "المتبقي" : "Balance due" },
    ],
    [isRtl],
  );

  // Filtered Rows
  const filteredRows = useMemo(() => {
    const base = records.filter((r) => {
      if (statusTab !== "all" && !rowMatchesStatusTab(r, statusTab)) return false;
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
        kind: (r) => recordKindOf(r),
        payment_state: (r) => recordPaymentStateOf(r),
        warehouse: (r) => r.warehouse_id,
      },
      { dateAccessors: { date: (r) => r.created_at } },
    );
  }, [records, statusTab, searchCustomerId, search, filters]);

  // Sorted Rows (لوحة الترتيب الموحّدة)
  const sortedRows = useMemo(() => {
    if (!sortKey) return filteredRows;

    const numeric = sortKey === "total" || sortKey === "remaining";
    const direction = numeric || sortKey === "created_at" ? -1 : 1;
    const valueOf = (r: UnifiedMillingRecord): string | number => {
      switch (sortKey) {
        case "created_at":
          return new Date(r.created_at).getTime();
        case "customer":
          return r.customer_name;
        case "total":
          return r.total;
        case "remaining":
          return r.remaining;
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
  }, [filteredRows, sortKey, isRtl]);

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
        balance: Number(record.customer_balance ?? 0),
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

      // Fallback unified document (strictly customer-facing; never prints internal consumables/labor)
      const fallbackDoc: UnifiedDocumentData = {
        docType: "mill_document",
        title:
          record.record_type === "MILLING"
            ? "سند تشغيل وطحن حبوب"
            : record.record_type === "INTAKE"
              ? "سند استلام حبوب وفاتورة أجور"
              : "سند تسليم حبوب ونواتج",
        number: record.document_number,
        relatedRef: record.invoice_number ? `فاتورة رقم ${record.invoice_number}` : undefined,
        date: record.created_at,
        partyLabel: isRtl ? "العميل:" : "Customer:",
        partyName: record.customer_name,
        partyPhone: record.customer_phone || undefined,
        warehouse: record.warehouse_name,
        movementType:
          record.record_type === "MILLING"
            ? "طحن وتجهيز حبوب العميل"
            : record.record_type === "INTAKE"
              ? "استلام حبوب"
              : "تسليم نواتج وحبوب",
        status:
          record.status === "REVERSED"
            ? "معكوسة"
            : record.status === "DELIVERED"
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
          note:
            l.entry_type === "MILLING"
              ? l.bags_out > 0 || l.kg_out > 0
                ? `حبوب مطحونة (${l.kg_out} كجم)`
                : `ناتج مستخرج (${l.kg_in} كجم)`
              : l.kg_in > 0
                ? `${l.kg_in} كجم`
                : l.kg_out > 0
                  ? `${l.kg_out} كجم`
                  : undefined,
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
    if (r.status === "REVERSED" || r.operation_status === "REVERSED") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-start text-xs font-semibold leading-snug text-rose-600 dark:text-rose-400">
          <RotateCcw className="size-3" />
          <span>{isRtl ? "معكوسة" : "Reversed"}</span>
        </span>
      );
    }
    if (r.record_type === "MILLING") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-start text-xs font-semibold leading-snug text-sky-600 dark:text-sky-400">
          <Cog className="size-3" />
          <span>{isRtl ? "عملية طحن معتمدة" : "Milled"}</span>
        </span>
      );
    }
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
            <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-foreground">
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
          <div className="min-w-0">
            <div className="font-bold text-xs text-foreground truncate">{r.customer_name}</div>
            {r.customer_phone && (
              <div className="font-mono text-[10px] text-muted-foreground" dir="ltr">
                {toSystemDigits(r.customer_phone)}
              </div>
            )}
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
                r.record_type === "MILLING"
                  ? "bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20"
                  : r.record_type === "INTAKE"
                    ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                    : r.record_type === "DELIVERY"
                      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                      : "bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20",
              )}
            >
              {r.record_type === "MILLING" ? (
                <>
                  <Cog className="size-3" />
                  <span>{isRtl ? "طحن" : "Milling"}</span>
                </>
              ) : r.record_type === "INTAKE" ? (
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
                {isRtl
                  ? `مستند #${r.linked_milling_doc_number}`
                  : `#${r.linked_milling_doc_number}`}
              </span>
            )}
          </div>
        ),
      },
      {
        key: "quantities",
        header: isRtl ? "تفاصيل الكميات" : "Quantities",
        cell: (r) => {
          if (r.record_type === "MILLING") {
            return (
              <div className="text-xs space-y-0.5">
                <div>
                  <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                    {isRtl ? "مطحون" : "In"} {r.total_intake_bags} ({r.total_intake_kg} كجم)
                  </span>
                  {" → "}
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    {isRtl ? "ناتج" : "Out"} {r.total_delivered_bags} ({r.total_delivered_kg} كجم)
                  </span>
                </div>
                {((r.consumables_total_cost ?? 0) > 0 || (r.direct_costs_total ?? 0) > 0) && (
                  <div className="text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                    {isRtl ? "تكلفة تشغيل داخلية:" : "Internal cost:"}{" "}
                    {toSystemDigits(
                      money((r.consumables_total_cost ?? 0) + (r.direct_costs_total ?? 0)),
                    )}
                  </div>
                )}
              </div>
            );
          }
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
        key: "financials",
        header: isRtl ? "قيمة الأجور / السداد" : "Fees / Payment",
        width: "w-[150px]",
        cell: (r) => {
          if (r.total <= 0) {
            return <span className="text-muted-foreground/60 text-[11px]">—</span>;
          }
          return (
            <div className="flex flex-col items-start gap-0.5">
              <span className="font-mono text-xs font-bold tabular-nums text-foreground">
                {toSystemDigits(money(r.total))}
              </span>
              {r.remaining > 0 ? (
                <span className="font-mono text-[10px] font-semibold text-rose-500">
                  {isRtl ? "متبقي: " : "Due: "}
                  {toSystemDigits(money(r.remaining))}
                </span>
              ) : (
                <span className="text-[10px] font-semibold text-emerald-500">
                  {isRtl ? "خالص ومسدد" : "Fully paid"}
                </span>
              )}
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
            {r.remaining > 0 && (
              <IconButton
                size="sm"
                variant="outline"
                tooltip
                ariaLabel={isRtl ? "تحصيل سريع" : "Quick Collect"}
                icon={<Wallet className="text-amber-500" />}
                round
                onClick={() => triggerQuickCollect(r)}
              />
            )}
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
            {(r.revision_count ?? 1) > 1 && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isRtl ? "سجل التعديلات" : "Revision History"}
                icon={<History className="text-amber-500" />}
                round
                onClick={() => handleOpenRevisions(r)}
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
  }, [isRtl, copiedDocId, canEditMilling]);

  return (
    <div className="min-w-0 flex-1 space-y-6 pb-12">
      {/* Page Header */}
      <PageHeader
        title={isRtl ? "سجلات ومستندات المطحنة" : "Intake & Delivery Records"}
        subtitle={
          isRtl
            ? "أرشيف وسجلات مستندات استلام الحبوب وتسليم النواتج وفواتير الأجور المرتبطة مع الفلترة، التحصيل، ومشاركة واتساب وإعادة الطباعة"
            : "Archive and records of grain intake, output delivery, and associated fee invoices with reprinting, collection, and WhatsApp"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/milling/intake"
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-primary px-3.5 text-xs font-bold text-primary-foreground shadow-xs transition hover:bg-primary/90"
            >
              <Plus className="size-4" />
              <span>{isRtl ? "سند استلام جديد" : "New Intake"}</span>
            </Link>

            <Link
              to="/milling/delivery"
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-xs font-bold text-foreground shadow-xs transition hover:bg-muted"
            >
              <Truck className="size-4 text-emerald-500" />
              <span>{isRtl ? "سند تسليم جديد" : "New Delivery"}</span>
            </Link>
          </div>
        }
      />

      {/* Metric Cards Banner (Exact styling as Sales) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <VortexMetricCard
          title={isRtl ? "إيراد أجور الطحن" : "Milling Fee Revenue"}
          value={toSystemDigits(money(metrics.totalRevenue))}
          subtitle={
            isRtl ? `من ${metrics.totalCount} سند ومستند` : `From ${metrics.totalCount} docs`
          }
          icon={<Receipt className="size-4" />}
          tone="default"
        />

        <VortexMetricCard
          title={isRtl ? "المحصّل الفعلي" : "Collected Amount"}
          value={toSystemDigits(money(metrics.totalPaid))}
          subtitle={
            isRtl ? `${metrics.paidCount} سند مسدد بالكامل` : `${metrics.paidCount} fully paid`
          }
          icon={<Wallet className="size-4 text-emerald-500" />}
          tone="success"
        />

        <VortexMetricCard
          title={isRtl ? "المتبقي والآجل" : "Pending / Due"}
          value={toSystemDigits(money(metrics.totalPending))}
          subtitle={
            isRtl
              ? `${metrics.unpaidCount} سند بانتظار التحصيل`
              : `${metrics.unpaidCount} pending collection`
          }
          icon={<AlertCircle className="size-4 text-rose-500" />}
          tone={metrics.totalPending > 0 ? "danger" : "default"}
        />

        <VortexMetricCard
          currency={false}
          title={isRtl ? "الحبوب المستلمة" : "Grains Received"}
          value={metrics.totalIntakeBags.toLocaleString()}
          subtitle={
            isRtl
              ? `إجمالي ${metrics.totalIntakeKg.toLocaleString()} كجم`
              : `Total ${metrics.totalIntakeKg.toLocaleString()} kg`
          }
          icon={<Wheat className="size-4 text-amber-500" />}
          tone="warning"
        />

        <VortexMetricCard
          currency={false}
          title={isRtl ? "النواتج المسلّمة" : "Outputs Delivered"}
          value={metrics.totalDeliveredBags.toLocaleString()}
          subtitle={
            isRtl
              ? `إجمالي ${metrics.totalDeliveredKg.toLocaleString()} كجم`
              : `Total ${metrics.totalDeliveredKg.toLocaleString()} kg`
          }
          icon={<Truck className="size-4 text-teal-500" />}
          tone="info"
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
            >
              <QuickFilterBar
                value={statusTab}
                onChange={(id) => setStatusTab(id as StatusTab)}
                ariaLabel={isRtl ? "فلترة سندات المطحنة السريعة" : "Milling voucher quick filters"}
                items={[
                  {
                    id: "all",
                    label: isRtl ? "الكل" : "All",
                    count: metrics.totalCount,
                    tone: "primary",
                  },
                  {
                    id: "intake",
                    label: isRtl ? "سندات الاستلام" : "Intakes",
                    count: metrics.intakeCount,
                    tone: "warning",
                  },
                  {
                    id: "milling",
                    label: isRtl ? "عمليات الطحن" : "Milling",
                    count: metrics.millingCount,
                    tone: "info",
                  },
                  {
                    id: "delivery",
                    label: isRtl ? "سندات التسليم" : "Deliveries",
                    count: metrics.deliveryCount,
                    tone: "success",
                  },
                  {
                    id: "unpaid",
                    label: isRtl ? "بانتظار التحصيل (آجل)" : "Pending Due",
                    count: metrics.unpaidCount,
                    tone: "danger",
                  },
                  {
                    id: "paid",
                    label: isRtl ? "مسدد بالكامل" : "Paid",
                    count: metrics.paidCount,
                    tone: "info",
                  },
                ]}
              />
            </RecordsToolbar>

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
          const isMillingOp = r.record_type === "MILLING";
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
                        isMillingOp
                          ? "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400"
                          : isIntakeDoc
                            ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                            : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                      )}
                    >
                      {isMillingOp ? (
                        <Cog className="size-4" />
                      ) : isIntakeDoc ? (
                        <Wheat className="size-4" />
                      ) : (
                        <Truck className="size-4" />
                      )}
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
                        {isMillingOp
                          ? isRtl
                            ? "عملية طحن ومعالجة"
                            : "Milling Operation"
                          : r.record_type === "INTAKE"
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
                              ? `مستند #${r.linked_milling_doc_number}`
                              : `#${r.linked_milling_doc_number}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex min-w-0 justify-start">{renderRecordStatusBadge(r)}</div>
                </div>

                {/* Customer Details */}
                <div className="space-y-1 mb-3">
                  <div className="font-bold text-sm text-foreground truncate">
                    {r.customer_name}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    {r.customer_phone && (
                      <span className="font-mono text-[11px]" dir="ltr">
                        {toSystemDigits(r.customer_phone)}
                      </span>
                    )}
                    <span className="text-[11px] text-muted-foreground/80">
                      📍 {r.warehouse_name}
                    </span>
                  </div>
                </div>

                {/* Quantities Strip */}
                <div className="rounded-xl border border-border/60 bg-muted/30 p-2.5 text-xs space-y-1 mb-3">
                  {(isIntakeDoc || isMillingOp) && (
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <Wheat className="size-3 text-amber-500" />
                        <span>
                          {isMillingOp
                            ? isRtl
                              ? "الحبوب المطحونة:"
                              : "Milled:"
                            : isRtl
                              ? "الحبوب المستلمة:"
                              : "Intake:"}
                        </span>
                      </span>
                      <span className="font-mono font-bold text-foreground">
                        {r.total_intake_bags}
                        {r.total_intake_kg > 0 && ` (${r.total_intake_kg.toLocaleString()} كجم)`}
                      </span>
                    </div>
                  )}

                  {(isDeliveredDoc || isMillingOp) && (
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <Truck className="size-3 text-emerald-500" />
                        <span>
                          {isMillingOp
                            ? isRtl
                              ? "النواتج المستخرجة:"
                              : "Outputs:"
                            : isRtl
                              ? "النواتج المسلمة:"
                              : "Delivered:"}
                        </span>
                      </span>
                      <span className="font-mono font-bold text-foreground">
                        {r.total_delivered_bags}
                        {r.total_delivered_kg > 0 &&
                          ` (${r.total_delivered_kg.toLocaleString()} كجم)`}
                      </span>
                    </div>
                  )}

                  {isMillingOp &&
                    ((r.consumables_total_cost ?? 0) > 0 || (r.direct_costs_total ?? 0) > 0) && (
                      <div className="flex items-center justify-between border-t border-border/50 pt-1 text-[11px] text-sky-700 dark:text-sky-300 font-semibold">
                        <span>{isRtl ? "تكلفة تشغيل داخلية:" : "Internal op cost:"}</span>
                        <span className="font-mono font-bold">
                          {toSystemDigits(
                            money((r.consumables_total_cost ?? 0) + (r.direct_costs_total ?? 0)),
                          )}
                        </span>
                      </div>
                    )}
                </div>

                {/* Financial Overview (if linked invoice exists) */}
                {r.total > 0 && (
                  <div className="flex items-center justify-between border-t border-border/50 pt-2.5 mb-3 text-xs">
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {isRtl ? "قيمة الأجور:" : "Fee Total:"}
                      </div>
                      <div className="font-mono font-bold text-sm text-foreground">
                        {toSystemDigits(money(r.total))}
                      </div>
                    </div>

                    <div className="text-end">
                      {r.remaining > 0 ? (
                        <div>
                          <div className="text-[10px] text-rose-500 font-bold">
                            {isRtl ? "المتبقي (آجل):" : "Balance Due:"}
                          </div>
                          <div className="font-mono font-bold text-sm text-rose-500">
                            {toSystemDigits(money(r.remaining))}
                          </div>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-500">
                          <CheckCircle2 className="size-3.5" />
                          <span>{isRtl ? "مسدد بالكامل" : "Fully Paid"}</span>
                        </span>
                      )}
                    </div>
                  </div>
                )}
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

                  {(r.revision_count ?? 1) > 1 && (
                    <button
                      type="button"
                      onClick={() => handleOpenRevisions(r)}
                      className="grid size-8 place-items-center rounded-lg border border-border bg-card text-amber-600 dark:text-amber-400 hover:bg-muted transition"
                      title={isRtl ? "سجل التعديلات" : "Revision History"}
                    >
                      <History className="size-3.5" />
                    </button>
                  )}
                </div>

                {r.remaining > 0 && (
                  <button
                    type="button"
                    onClick={() => triggerQuickCollect(r)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-500 px-3 text-xs font-bold text-white hover:bg-amber-600 transition shadow-xs"
                  >
                    <Wallet className="size-3.5" />
                    <span>{isRtl ? "تحصيل" : "Collect"}</span>
                  </button>
                )}
              </div>
            </div>
          );
        }}
        renderListRow={(r) => {
          const isMillingOp = r.record_type === "MILLING";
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
                    isMillingOp
                      ? "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400"
                      : isIntakeDoc
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {isMillingOp ? (
                    <Cog className="size-5" />
                  ) : isIntakeDoc ? (
                    <Wheat className="size-5" />
                  ) : (
                    <Truck className="size-5" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-sm font-bold text-foreground group-hover:text-primary transition-colors">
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
                    <span className="text-xs font-bold text-foreground truncate">
                      {r.customer_name}
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                    <span>
                      {isMillingOp
                        ? `مطحون: ${r.total_intake_bags} → ناتج: ${r.total_delivered_bags}`
                        : isIntakeDoc
                          ? `وارد: ${r.total_intake_bags}`
                          : `منصرف: ${r.total_delivered_bags}`}
                    </span>
                    {isMillingOp &&
                      ((r.consumables_total_cost ?? 0) > 0 || (r.direct_costs_total ?? 0) > 0) && (
                        <span className="font-semibold text-sky-700 dark:text-sky-300">
                          {isRtl ? "تكلفة داخلية:" : "Internal:"}{" "}
                          {toSystemDigits(
                            money((r.consumables_total_cost ?? 0) + (r.direct_costs_total ?? 0)),
                          )}
                        </span>
                      )}
                    {r.linked_milling_doc_number && (
                      <span className="font-mono text-sky-600 dark:text-sky-400">
                        {isRtl
                          ? `مستند #${r.linked_milling_doc_number}`
                          : `#${r.linked_milling_doc_number}`}
                      </span>
                    )}
                    <span>📍 {r.warehouse_name}</span>
                    <VortexDateBadge date={r.created_at} variant="subtle" size="sm" />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
                {r.total > 0 && (
                  <div className="text-start sm:text-end min-w-[110px]">
                    <div className="text-[10px] text-muted-foreground">
                      {isRtl ? "الأجور:" : "Fee:"}
                    </div>
                    <div className="font-mono text-sm font-bold text-foreground">
                      {toSystemDigits(money(r.total))}
                    </div>
                    {r.remaining > 0 ? (
                      <div className="font-mono text-[10px] font-semibold text-rose-500">
                        {isRtl ? "متبقي: " : "Due: "}
                        {toSystemDigits(money(r.remaining))}
                      </div>
                    ) : (
                      <div className="text-[10px] font-bold text-emerald-500">
                        {isRtl ? "خالص ومسدد" : "Settled"}
                      </div>
                    )}
                  </div>
                )}

                <div
                  className="flex items-center gap-1.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  {r.remaining > 0 && (
                    <button
                      type="button"
                      onClick={() => triggerQuickCollect(r)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-500 px-2.5 text-xs font-bold text-white hover:bg-amber-600 transition"
                      title={isRtl ? "تحصيل سريع" : "Quick Collect"}
                    >
                      <Wallet className="size-3.5" />
                      <span className="hidden md:inline">{isRtl ? "تحصيل" : "Collect"}</span>
                    </button>
                  )}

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

                  {(r.revision_count ?? 1) > 1 && (
                    <button
                      type="button"
                      onClick={() => handleOpenRevisions(r)}
                      className="grid size-8 place-items-center rounded-lg border border-border bg-card text-amber-600 dark:text-amber-400 hover:bg-muted transition"
                      title={isRtl ? "سجل التعديلات" : "Revision History"}
                    >
                      <History className="size-3.5" />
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
        onCollect={(r) => triggerQuickCollect(r)}
        canEdit={canEditMilling}
        onEdit={(r) => {
          setSelectedRecord(null);
          handleEditRecord(r);
        }}
        onViewRevisions={(r) => handleOpenRevisions(r)}
        canReverse={canEditMilling}
        onReverse={async (operationId, reason) => {
          await reverseMillingOperation(operationId, reason);
          toast.success(
            isRtl ? "تم عكس عملية الطحن وإرجاع الأرصدة بنجاح" : "Milling operation reversed",
          );
          setSelectedRecord(null);
          void qc.invalidateQueries({ queryKey: ["milling"] });
          void qc.invalidateQueries({ queryKey: ["inventory"] });
          void qc.invalidateQueries({ queryKey: ["daily-journal"] });
          void qc.invalidateQueries({ queryKey: ["expenses"] });
          void refetch();
        }}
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
