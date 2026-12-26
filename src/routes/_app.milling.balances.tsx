/**
 * /milling/balances — كشف أرصدة الحبوب والنواتج الذكي.
 *
 * واجهة تحليلية موحدة تعتمد على (custody_customer_statement) وتوفر:
 *   1. ثلاث منظورات ذكية عبر SegmentedTabs:
 *      - حسب الصنف (إجمالي الصنف في المطحنة وتوزيعه على العملاء والمستودعات)
 *      - حسب العميل (رصيد كل عميل من الحبوب الخام، النواتج، والأرصدة السالبة)
 *      - كشف تفصيلي (العميل × الصنف × المستودع مع اختصارات مباشرة للطحن والتسليم)
 *   2. فلترة فورية للأرصدة السالبة عبر كل المنظورات لتنبيه المشغّل فوراً لأي عجز.
 *   3. تحميل تدريجي بالدفعات (50 سجل لكل دفعة بعد الترتيب والفلترة) + تحديث لحظي عبر Supabase Realtime.
 *   4. نافذة تفاصيل ذكية تعرض تركيبة رصيد كل صنف (كم لكل عميل) وحركاته والطباعة والمشاركة.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  Cog,
  Eye,
  Layers,
  MessageCircle,
  Printer,
  PackageCheck,
  Scale,
  User,
  Wheat,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ModuleGuard } from "@/lib/modules";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
} from "@/components/ui/table-toolbar";
import { PrimaryAction } from "@/components/ui/primary-action";
import { IconButton } from "@/components/ui/icon-button";
import { buildMillingBalancesReport } from "@/lib/milling/balances-report";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar, type QuickFilterItem } from "@/components/ui/quick-filter-bar";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { RecordsView } from "@/components/ui/records-view";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import { VortexMetricCard } from "@/components/vortex-ui";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { DocumentShareDialog } from "@/components/communication/document-share-dialog";
import {
  MillingBalanceDetailsSheet,
  type BalanceInspectorTarget,
  type CustomerBalanceAggregate,
  type ItemBalanceAggregate,
} from "@/components/milling/milling-balance-details-sheet";
import { fmtNum } from "@/components/milling/milling-ui";
import { useMillingRealtime } from "@/domains/milling/realtime/milling-realtime";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { supabase } from "@/integrations/supabase/client";
import { withoutCashCustomers } from "@/lib/milling/customers";
import { formatFormalDate } from "@/lib/format-preferences";
import { fetchCustodyStatement, type CustodyStatementRow } from "@/lib/milling";
import type { UnifiedDocumentData } from "@/lib/templates/types";
import { cn } from "@/lib/utils";
import { buildWhatsAppLink } from "@/lib/communication/phone";

export const Route = createFileRoute("/_app/milling/balances")({
  head: () => ({ meta: [{ title: "كشف أرصدة الحبوب والنواتج — فورتكس ERP" }] }),
  component: MillingBalancesPage,
});

type ScopeMode = "items" | "customers" | "detailed";
type BalanceFilter = "ALL" | "ACTIVE" | "RAW" | "OUTPUT" | "NEGATIVE" | "ZERO";

const PAGE_SIZE = 50;

const BALANCE_FILTER_LABELS: Record<BalanceFilter, string> = {
  ALL: "الكل",
  ACTIVE: "الأرصدة القائمة",
  RAW: "الحبوب الخام",
  OUTPUT: "النواتج",
  NEGATIVE: "الأرصدة السالبة",
  ZERO: "الأرصدة المصفّرة",
};
const EPS = 0.0005;

function isRowNegative(r: CustodyStatementRow) {
  return Number(r.remaining_bags ?? 0) < -EPS || Number(r.remaining_kg ?? 0) < -EPS;
}

function isRowPositive(r: CustodyStatementRow) {
  return Number(r.remaining_bags ?? 0) > EPS || Number(r.remaining_kg ?? 0) > EPS;
}

function isRowZero(r: CustodyStatementRow) {
  return (
    Math.abs(Number(r.remaining_bags ?? 0)) <= EPS && Math.abs(Number(r.remaining_kg ?? 0)) <= EPS
  );
}

function MillingBalancesPage() {
  const navigate = useNavigate();
  const [viewMode, setViewMode] = usePersistedViewMode("milling-balances", "table");

  // التحديث اللحظي التلقائي عبر Supabase Realtime
  useMillingRealtime({ queryKey: ["milling", "custody-statement"] });

  const [scope, setScope] = useState<ScopeMode>("items");
  const [balanceFilter, setBalanceFilter] = useState<BalanceFilter>("ACTIVE");
  const [searchTerm, setSearchTerm] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState("");
  const [tableSort, setTableSort] = useState<DataTableSort | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // نوافذ التفاصيل والطباعة والمشاركة
  const [inspectorTarget, setInspectorTarget] = useState<BalanceInspectorTarget | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [printDoc, setPrintDoc] = useState<UnifiedDocumentData | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [sharePayload, setSharePayload] = useState<{
    customerId?: string;
    customerName: string;
    phone?: string | null;
    docNumber?: string;
  } | null>(null);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setTableSort(null);
  }, [scope]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [balanceFilter, searchTerm, filters, sortKey, tableSort]);

  const statementQuery = useQuery({
    queryKey: ["milling", "custody-statement"],
    queryFn: () => fetchCustodyStatement(),
  });

  const warehousesQuery = useQuery({
    queryKey: ["milling", "warehouses"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("warehouses")
        .select("id, name, name_ar")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const customersQuery = useQuery({
    queryKey: ["milling", "customers-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("id, name, phone, balance, is_system")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      // العميل النقدي مستبعد من المطحنة.
      return withoutCashCustomers(data ?? []);
    },
  });

  const customerPhoneMap = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const c of customersQuery.data ?? []) {
      map.set(c.id, c.phone ?? null);
    }
    return map;
  }, [customersQuery.data]);

  const rawRows = useMemo(() => statementQuery.data ?? [], [statementQuery.data]);

  // فلترة السجلات الأساسية بالعميل والمستودع والبحث
  const baseScopedRows = useMemo(() => {
    let list = rawRows;
    const wh = (filters.warehouse_id as string) || "ALL";
    if (wh && wh !== "ALL") {
      list = list.filter((r) => r.warehouse_id === wh);
    }
    const cust = (filters.customer_id as string) || "ALL";
    if (cust && cust !== "ALL") {
      list = list.filter((r) => r.customer_id === cust);
    }
    const cls = (filters.item_class as string) || "ALL";
    if (cls === "RAW_MATERIAL") {
      list = list.filter((r) => r.item_class === "RAW_MATERIAL");
    } else if (cls === "OUTPUT") {
      list = list.filter((r) => r.item_class !== "RAW_MATERIAL");
    }
    return list;
  }, [rawRows, filters]);

  // إحصائيات البطاقات العلوية
  const kpiStats = useMemo(() => {
    let rawBags = 0;
    let rawKg = 0;
    let outputBags = 0;
    let outputKg = 0;
    let negativeCount = 0;
    let negativeBagsAbs = 0;
    let negativeKgAbs = 0;
    const activeCustomers = new Set<string>();
    const negativeCustomers = new Set<string>();
    const activeWarehouses = new Set<string>();

    for (const r of baseScopedRows) {
      const remB = Number(r.remaining_bags ?? 0);
      const remK = Number(r.remaining_kg ?? 0);
      if (isRowPositive(r)) {
        activeCustomers.add(r.customer_id);
        activeWarehouses.add(r.warehouse_id);
        if (r.item_class === "RAW_MATERIAL") {
          rawBags += remB;
          rawKg += remK;
        } else {
          outputBags += remB;
          outputKg += remK;
        }
      } else if (isRowNegative(r)) {
        negativeCount++;
        negativeCustomers.add(r.customer_id);
        negativeBagsAbs += Math.abs(remB);
        negativeKgAbs += Math.abs(remK);
      }
    }

    return {
      rawBags,
      rawKg,
      outputBags,
      outputKg,
      negativeCount,
      negativeCustomersCount: negativeCustomers.size,
      negativeBagsAbs,
      negativeKgAbs,
      activeCustomersCount: activeCustomers.size,
      activeWarehousesCount: activeWarehouses.size,
    };
  }, [baseScopedRows]);

  // 1) تجميع ذكي حسب الصنف (مع معرفة كم لكل عميل)
  const itemAggregates = useMemo<ItemBalanceAggregate[]>(() => {
    const byItem = new Map<string, CustodyStatementRow[]>();
    for (const r of baseScopedRows) {
      const list = byItem.get(r.item_id) ?? [];
      list.push(r);
      byItem.set(r.item_id, list);
    }

    const result: ItemBalanceAggregate[] = [];
    for (const [itemId, rows] of byItem.entries()) {
      const first = rows[0];
      const isRaw = first.item_class === "RAW_MATERIAL";

      let totalReceivedBags = 0;
      let totalReceivedKg = 0;
      let totalIssuedBags = 0;
      let totalIssuedKg = 0;
      let netRemainingBags = 0;
      let netRemainingKg = 0;
      let positiveBags = 0;
      let positiveKg = 0;
      let negativeBags = 0;
      let negativeKg = 0;
      let negativeCount = 0;
      let lastMovementAt = "";

      const whMap = new Map<
        string,
        {
          warehouseId: string;
          warehouseName: string;
          remainingBags: number;
          remainingKg: number;
          customers: Set<string>;
          negativeCount: number;
        }
      >();
      const customerIds = new Set<string>();

      for (const r of rows) {
        const recB = Number(r.received_bags ?? 0);
        const recK = Number(r.received_kg ?? 0);
        const issB = Number(r.issued_bags ?? 0);
        const issK = Number(r.issued_kg ?? 0);
        const remB = Number(r.remaining_bags ?? 0);
        const remK = Number(r.remaining_kg ?? 0);

        totalReceivedBags += recB;
        totalReceivedKg += recK;
        totalIssuedBags += issB;
        totalIssuedKg += issK;
        netRemainingBags += remB;
        netRemainingKg += remK;

        const neg = isRowNegative(r);
        const pos = isRowPositive(r);
        if (pos) {
          positiveBags += remB;
          positiveKg += remK;
          customerIds.add(r.customer_id);
        } else if (neg) {
          negativeCount++;
          negativeBags += remB;
          negativeKg += remK;
          customerIds.add(r.customer_id);
        }

        if (r.last_movement_at && r.last_movement_at > lastMovementAt) {
          lastMovementAt = r.last_movement_at;
        }

        const wEntry = whMap.get(r.warehouse_id) ?? {
          warehouseId: r.warehouse_id,
          warehouseName: r.warehouse_name_ar || "—",
          remainingBags: 0,
          remainingKg: 0,
          customers: new Set<string>(),
          negativeCount: 0,
        };
        wEntry.remainingBags += remB;
        wEntry.remainingKg += remK;
        if (pos || neg) wEntry.customers.add(r.customer_id);
        if (neg) wEntry.negativeCount++;
        whMap.set(r.warehouse_id, wEntry);
      }

      const denomWeight = positiveKg > EPS ? positiveKg : positiveBags;
      const customers = rows
        .filter((r) => !isRowZero(r))
        .map((r) => {
          const remB = Number(r.remaining_bags ?? 0);
          const remK = Number(r.remaining_kg ?? 0);
          const neg = isRowNegative(r);
          const num = positiveKg > EPS ? remK : remB;
          const sharePct = !neg && denomWeight > EPS ? (num / denomWeight) * 100 : 0;
          return {
            customerId: r.customer_id,
            customerName: r.customer_name_ar || "—",
            warehouseId: r.warehouse_id,
            warehouseName: r.warehouse_name_ar || "—",
            receivedBags: Number(r.received_bags ?? 0),
            receivedKg: Number(r.received_kg ?? 0),
            issuedBags: Number(r.issued_bags ?? 0),
            issuedKg: Number(r.issued_kg ?? 0),
            remainingBags: remB,
            remainingKg: remK,
            lastMovementAt: r.last_movement_at,
            isNegative: neg,
            sharePct,
          };
        })
        .sort((a, b) => {
          if (a.isNegative !== b.isNegative) return a.isNegative ? -1 : 1;
          return Math.abs(b.remainingKg) - Math.abs(a.remainingKg);
        });

      const warehouses = Array.from(whMap.values())
        .map((w) => ({
          warehouseId: w.warehouseId,
          warehouseName: w.warehouseName,
          remainingBags: w.remainingBags,
          remainingKg: w.remainingKg,
          customerCount: w.customers.size,
          negativeCount: w.negativeCount,
        }))
        .sort((a, b) => Math.abs(b.remainingKg) - Math.abs(a.remainingKg));

      result.push({
        itemId,
        itemName: first.item_name_ar || "—",
        sku: first.sku || "",
        itemClass: first.item_class,
        isRaw,
        totalReceivedBags,
        totalReceivedKg,
        totalIssuedBags,
        totalIssuedKg,
        netRemainingBags,
        netRemainingKg,
        positiveBags,
        positiveKg,
        negativeBags,
        negativeKg,
        customerCount: customerIds.size,
        negativeCount,
        warehouseCount: warehouses.length,
        lastMovementAt,
        customers,
        warehouses,
        rows,
      });
    }

    return result;
  }, [baseScopedRows]);

  // 2) تجميع ذكي حسب العميل
  const customerAggregates = useMemo<CustomerBalanceAggregate[]>(() => {
    const byCustomer = new Map<string, CustodyStatementRow[]>();
    for (const r of baseScopedRows) {
      const list = byCustomer.get(r.customer_id) ?? [];
      list.push(r);
      byCustomer.set(r.customer_id, list);
    }

    const result: CustomerBalanceAggregate[] = [];
    for (const [customerId, rows] of byCustomer.entries()) {
      const first = rows[0];
      let rawBags = 0;
      let rawKg = 0;
      let outputBags = 0;
      let outputKg = 0;
      let netRemainingBags = 0;
      let netRemainingKg = 0;
      let negativeBags = 0;
      let negativeKg = 0;
      let negativeCount = 0;
      let lastMovementAt = "";
      const warehouseIds = new Set<string>();
      const nonZeroItems: CustodyStatementRow[] = [];

      for (const r of rows) {
        const remB = Number(r.remaining_bags ?? 0);
        const remK = Number(r.remaining_kg ?? 0);
        netRemainingBags += remB;
        netRemainingKg += remK;

        if (r.item_class === "RAW_MATERIAL") {
          rawBags += remB;
          rawKg += remK;
        } else {
          outputBags += remB;
          outputKg += remK;
        }

        if (isRowNegative(r)) {
          negativeCount++;
          negativeBags += remB;
          negativeKg += remK;
        }
        if (!isRowZero(r)) {
          nonZeroItems.push(r);
          warehouseIds.add(r.warehouse_id);
        }
        if (r.last_movement_at && r.last_movement_at > lastMovementAt) {
          lastMovementAt = r.last_movement_at;
        }
      }

      const sortedItems = [...(nonZeroItems.length > 0 ? nonZeroItems : rows)].sort((a, b) => {
        const aNeg = isRowNegative(a) ? 0 : 1;
        const bNeg = isRowNegative(b) ? 0 : 1;
        if (aNeg !== bNeg) return aNeg - bNeg;
        return Math.abs(Number(b.remaining_kg)) - Math.abs(Number(a.remaining_kg));
      });

      result.push({
        customerId,
        customerName: first.customer_name_ar || "—",
        customerPhone: customerPhoneMap.get(customerId) ?? null,
        rawBags,
        rawKg,
        outputBags,
        outputKg,
        netRemainingBags,
        netRemainingKg,
        negativeBags,
        negativeKg,
        itemCount: sortedItems.length,
        negativeCount,
        warehouseCount: Math.max(warehouseIds.size, 1),
        lastMovementAt,
        items: sortedItems,
      });
    }

    return result;
  }, [baseScopedRows, customerPhoneMap]);

  // عدادات الفلاتر السريعة حسب المنظور المختار
  const quickCounts = useMemo(() => {
    if (scope === "items") {
      let active = 0;
      let raw = 0;
      let output = 0;
      let negative = 0;
      let zero = 0;
      for (const item of itemAggregates) {
        const isZero =
          Math.abs(item.netRemainingBags) <= EPS &&
          Math.abs(item.netRemainingKg) <= EPS &&
          item.negativeCount === 0 &&
          item.customerCount === 0;
        if (item.negativeCount > 0) negative++;
        if (isZero) {
          zero++;
          continue;
        }
        active++;
        if (item.isRaw) raw++;
        else output++;
      }
      return { total: itemAggregates.length, active, raw, output, negative, zero };
    }

    if (scope === "customers") {
      let active = 0;
      let raw = 0;
      let output = 0;
      let negative = 0;
      let zero = 0;
      for (const c of customerAggregates) {
        const hasRaw = c.rawBags > EPS || c.rawKg > EPS;
        const hasOutput = c.outputBags > EPS || c.outputKg > EPS;
        const isZero = !hasRaw && !hasOutput && c.negativeCount === 0;
        if (c.negativeCount > 0) negative++;
        if (isZero) {
          zero++;
          continue;
        }
        active++;
        if (hasRaw) raw++;
        if (hasOutput) output++;
      }
      return { total: customerAggregates.length, active, raw, output, negative, zero };
    }

    let active = 0;
    let raw = 0;
    let output = 0;
    let negative = 0;
    let zero = 0;
    for (const r of baseScopedRows) {
      if (isRowNegative(r)) {
        negative++;
        continue;
      }
      if (isRowZero(r)) {
        zero++;
        continue;
      }
      active++;
      if (r.item_class === "RAW_MATERIAL") raw++;
      else output++;
    }
    return { total: baseScopedRows.length, active, raw, output, negative, zero };
  }, [scope, itemAggregates, customerAggregates, baseScopedRows]);

  // السجلات المصنفة والمفلترة والمرتبة قبل التقطيع بالدفعات
  const filteredItems = useMemo(() => {
    let list = itemAggregates;
    if (balanceFilter === "NEGATIVE") {
      list = list.filter((i) => i.negativeCount > 0);
    } else if (balanceFilter === "RAW") {
      list = list.filter((i) => i.isRaw && (i.positiveBags > EPS || i.positiveKg > EPS));
    } else if (balanceFilter === "OUTPUT") {
      list = list.filter((i) => !i.isRaw && (i.positiveBags > EPS || i.positiveKg > EPS));
    } else if (balanceFilter === "ACTIVE") {
      list = list.filter((i) => i.positiveBags > EPS || i.positiveKg > EPS || i.negativeCount > 0);
    } else if (balanceFilter === "ZERO") {
      list = list.filter(
        (i) =>
          Math.abs(i.netRemainingBags) <= EPS &&
          Math.abs(i.netRemainingKg) <= EPS &&
          i.negativeCount === 0 &&
          i.customerCount === 0,
      );
    }

    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      list = list.filter(
        (i) =>
          i.itemName.toLowerCase().includes(q) ||
          i.sku.toLowerCase().includes(q) ||
          i.customers.some((c) => c.customerName.toLowerCase().includes(q)),
      );
    }

    const activeSort = tableSort
      ? { key: tableSort.key, direction: tableSort.direction }
      : sortKey
        ? {
            key:
              sortKey === "name_asc" || sortKey === "name_desc"
                ? "itemName"
                : sortKey === "remaining_desc" || sortKey === "remaining_asc"
                  ? "netRemainingBags"
                  : "lastMovementAt",
            direction: (sortKey.endsWith("_asc") ? "asc" : "desc") as "asc" | "desc",
          }
        : { key: "netRemainingKg", direction: "desc" as const };

    const dir = activeSort.direction === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (activeSort.key) {
        case "itemName":
          return a.itemName.localeCompare(b.itemName, "ar") * dir;
        case "customerCount":
          return (a.customerCount - b.customerCount) * dir;
        case "netRemainingBags":
        case "netRemainingKg":
          return (
            (a.netRemainingBags * 50 +
              a.netRemainingKg -
              (b.netRemainingBags * 50 + b.netRemainingKg)) *
            dir
          );
        case "lastMovementAt":
          return (
            (new Date(a.lastMovementAt || 0).getTime() -
              new Date(b.lastMovementAt || 0).getTime()) *
            dir
          );
        default:
          return 0;
      }
    });
  }, [itemAggregates, balanceFilter, searchTerm, sortKey, tableSort]);

  const filteredCustomers = useMemo(() => {
    let list = customerAggregates;
    if (balanceFilter === "NEGATIVE") {
      list = list.filter((c) => c.negativeCount > 0);
    } else if (balanceFilter === "RAW") {
      list = list.filter((c) => c.rawBags > EPS || c.rawKg > EPS);
    } else if (balanceFilter === "OUTPUT") {
      list = list.filter((c) => c.outputBags > EPS || c.outputKg > EPS);
    } else if (balanceFilter === "ACTIVE") {
      list = list.filter(
        (c) =>
          c.rawBags > EPS ||
          c.rawKg > EPS ||
          c.outputBags > EPS ||
          c.outputKg > EPS ||
          c.negativeCount > 0,
      );
    } else if (balanceFilter === "ZERO") {
      list = list.filter(
        (c) =>
          Math.abs(c.rawBags) <= EPS &&
          Math.abs(c.rawKg) <= EPS &&
          Math.abs(c.outputBags) <= EPS &&
          Math.abs(c.outputKg) <= EPS &&
          c.negativeCount === 0,
      );
    }

    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.customerName.toLowerCase().includes(q) ||
          (c.customerPhone || "").toLowerCase().includes(q) ||
          c.items.some((r) => (r.item_name_ar || "").toLowerCase().includes(q)),
      );
    }

    const activeSort = tableSort
      ? { key: tableSort.key, direction: tableSort.direction }
      : sortKey
        ? {
            key:
              sortKey === "name_asc" || sortKey === "name_desc"
                ? "customerName"
                : sortKey === "remaining_desc" || sortKey === "remaining_asc"
                  ? "netRemainingBags"
                  : "lastMovementAt",
            direction: (sortKey.endsWith("_asc") ? "asc" : "desc") as "asc" | "desc",
          }
        : { key: "netRemainingKg", direction: "desc" as const };

    const dir = activeSort.direction === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (activeSort.key) {
        case "customerName":
          return a.customerName.localeCompare(b.customerName, "ar") * dir;
        case "rawBags":
          return (a.rawBags * 50 + a.rawKg - (b.rawBags * 50 + b.rawKg)) * dir;
        case "outputBags":
          return (a.outputBags * 50 + a.outputKg - (b.outputBags * 50 + b.outputKg)) * dir;
        case "netRemainingBags":
        case "netRemainingKg":
          return (
            (a.netRemainingBags * 50 +
              a.netRemainingKg -
              (b.netRemainingBags * 50 + b.netRemainingKg)) *
            dir
          );
        case "lastMovementAt":
          return (
            (new Date(a.lastMovementAt || 0).getTime() -
              new Date(b.lastMovementAt || 0).getTime()) *
            dir
          );
        default:
          return 0;
      }
    });
  }, [customerAggregates, balanceFilter, searchTerm, sortKey, tableSort]);

  const filteredDetailed = useMemo(() => {
    let list = baseScopedRows;
    if (balanceFilter === "NEGATIVE") {
      list = list.filter(isRowNegative);
    } else if (balanceFilter === "RAW") {
      list = list.filter((r) => r.item_class === "RAW_MATERIAL" && isRowPositive(r));
    } else if (balanceFilter === "OUTPUT") {
      list = list.filter((r) => r.item_class !== "RAW_MATERIAL" && isRowPositive(r));
    } else if (balanceFilter === "ACTIVE") {
      list = list.filter((r) => isRowPositive(r) || isRowNegative(r));
    } else if (balanceFilter === "ZERO") {
      list = list.filter(isRowZero);
    }

    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      list = list.filter(
        (r) =>
          (r.customer_name_ar || "").toLowerCase().includes(q) ||
          (r.item_name_ar || "").toLowerCase().includes(q) ||
          (r.sku || "").toLowerCase().includes(q) ||
          (r.warehouse_name_ar || "").toLowerCase().includes(q),
      );
    }

    const activeSort = tableSort
      ? { key: tableSort.key, direction: tableSort.direction }
      : sortKey
        ? {
            key:
              sortKey === "name_asc" || sortKey === "name_desc"
                ? "customer_name_ar"
                : sortKey === "remaining_desc" || sortKey === "remaining_asc"
                  ? "remaining_bags"
                  : "last_movement_at",
            direction: (sortKey.endsWith("_asc") ? "asc" : "desc") as "asc" | "desc",
          }
        : { key: "remaining_bags", direction: "desc" as const };

    const dir = activeSort.direction === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (activeSort.key) {
        case "customer_name_ar":
          return (a.customer_name_ar || "").localeCompare(b.customer_name_ar || "", "ar") * dir;
        case "item_name_ar":
          return (a.item_name_ar || "").localeCompare(b.item_name_ar || "", "ar") * dir;
        case "remaining_bags":
          return (
            (Number(a.remaining_bags) * 50 +
              Number(a.remaining_kg) -
              (Number(b.remaining_bags) * 50 + Number(b.remaining_kg))) *
            dir
          );
        case "last_movement_at":
          return (
            (new Date(a.last_movement_at || 0).getTime() -
              new Date(b.last_movement_at || 0).getTime()) *
            dir
          );
        default:
          return 0;
      }
    });
  }, [baseScopedRows, balanceFilter, searchTerm, sortKey, tableSort]);

  const activeTotalCount =
    scope === "items"
      ? filteredItems.length
      : scope === "customers"
        ? filteredCustomers.length
        : filteredDetailed.length;

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );
  const visibleCustomers = useMemo(
    () => filteredCustomers.slice(0, visibleCount),
    [filteredCustomers, visibleCount],
  );
  const visibleDetailed = useMemo(
    () => filteredDetailed.slice(0, visibleCount),
    [filteredDetailed, visibleCount],
  );

  const handleLoadMore = useCallback(() => {
    setVisibleCount((prev) => Math.min(prev + PAGE_SIZE, activeTotalCount));
  }, [activeTotalCount]);

  // توجيه مباشر لصفحتي الطحن والتسليم مع تعبئة البيانات
  const goToMilling = useCallback(
    (params?: { customerId?: string; warehouseId?: string; itemId?: string }) => {
      void navigate({
        to: "/milling/milling",
        search: params,
      });
    },
    [navigate],
  );

  const goToDelivery = useCallback(
    (params?: { customerId?: string; warehouseId?: string; itemId?: string }) => {
      void navigate({
        to: "/milling/delivery",
        search: params,
      });
    },
    [navigate],
  );

  // تعريفات الفلاتر الموحدة
  const filterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "item_class",
        label: "التصنيف",
        type: "select" as const,
        options: [
          { value: "ALL", label: "الكل (حبوب ونواتج)" },
          { value: "RAW_MATERIAL", label: "حبوب خام فقط" },
          { value: "OUTPUT", label: "نواتج طحن فقط" },
        ],
      },
      {
        key: "warehouse_id",
        label: "المستودع",
        type: "select" as const,
        options: [
          { value: "ALL", label: "كل المستودعات" },
          ...(warehousesQuery.data ?? []).map((w) => ({
            value: w.id,
            label: w.name_ar || w.name,
          })),
        ],
      },
      {
        key: "customer_id",
        label: "العميل",
        type: "select" as const,
        options: [
          { value: "ALL", label: "كل العملاء" },
          ...(customersQuery.data ?? []).map((c) => ({
            value: c.id,
            label: c.name,
          })),
        ],
      },
    ],
    [warehousesQuery.data, customersQuery.data],
  );

  const sortOptions = useMemo(
    () => [
      { value: "", label: "الأعلى رصيداً أولاً" },
      { value: "name_asc", label: "الاسم (أ - ي)" },
      { value: "name_desc", label: "الاسم (ي - أ)" },
      { value: "remaining_desc", label: "الأعلى رصيداً" },
      { value: "remaining_asc", label: "الأقل رصيداً" },
      { value: "recent_desc", label: "الأحدث حركة" },
    ],
    [],
  );

  /* ------------------------- أعمدة جدول: حسب الصنف ------------------------- */
  const itemColumns: DataTableColumn<ItemBalanceAggregate>[] = [
    {
      key: "itemName",
      header: "الصنف",
      align: "start",
      sortable: true,
      cell: (item) => (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-foreground">{item.itemName}</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                item.isRaw
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
              )}
            >
              {item.isRaw ? "حبوب خام" : "ناتج طحن"}
            </span>
          </div>
          {item.sku && (
            <span className="font-mono text-[10px] text-muted-foreground">{item.sku}</span>
          )}
        </div>
      ),
    },
    {
      key: "netRemainingBags",
      header: "الإجمالي الصافي",
      align: "center",
      sortable: true,
      width: "w-44",
      cell: (item) => {
        const neg = item.netRemainingBags < -EPS || item.netRemainingKg < -EPS;
        return (
          <div className="tabular-nums">
            <div
              className={cn(
                "text-sm font-black",
                neg ? "text-rose-600 dark:text-rose-400" : "text-primary",
              )}
            >
              {fmtNum(item.netRemainingBags)}
            </div>
            <div className="text-[11px] font-semibold text-foreground">
              {fmtNum(item.netRemainingKg)} كجم
            </div>
          </div>
        );
      },
    },
    {
      key: "customerCount",
      header: "توزيع العملاء (كيف يتكوّن الرصيد)",
      align: "start",
      sortable: true,
      hideBelow: "md",
      cell: (item) => {
        const preview = item.customers.slice(0, 3);
        const rest = Math.max(0, item.customers.length - 3);
        return (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {preview.length === 0 ? (
                <span className="text-muted-foreground">مصفّى</span>
              ) : (
                preview.map((c) => (
                  <span
                    key={`${c.customerId}-${c.warehouseId}`}
                    className={cn(
                      "rounded-md border px-2 py-0.5 font-semibold tabular-nums",
                      c.isNegative
                        ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                        : "border-border/70 bg-muted/40 text-foreground",
                    )}
                  >
                    {c.customerName}: {fmtNum(c.remainingBags)}
                  </span>
                ))
              )}
              {rest > 0 && (
                <span className="text-[10px] font-bold text-muted-foreground">+{rest} آخرون</span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: "negativeCount",
      header: "الأرصدة السالبة",
      align: "center",
      hideBelow: "lg",
      width: "w-36",
      cell: (item) =>
        item.negativeCount > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-400">
            <AlertTriangle className="size-3" />
            {item.negativeCount} عميل ({fmtNum(item.negativeBags)})
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: "actions",
      header: "التفاصيل",
      align: "end",
      width: "w-28",
      cell: (item) => (
        <IconButton
          size="sm"
          variant="ghost"
          tooltip
          ariaLabel="عرض التفاصيل"
          icon={<Eye />}
          round
          onClick={(e) => {
            e.stopPropagation();
            setInspectorTarget({ kind: "item", data: item });
            setInspectorOpen(true);
          }}
        />
      ),
    },
  ];

  /* ------------------------- أعمدة جدول: حسب العميل ------------------------- */
  const customerColumns: DataTableColumn<CustomerBalanceAggregate>[] = [
    {
      key: "customerName",
      header: "العميل",
      align: "start",
      sortable: true,
      cell: (c) => (
        <div>
          <div className="font-bold text-foreground">{c.customerName}</div>
          <div className="text-[11px] text-muted-foreground">
            {c.itemCount} صنف · {c.warehouseCount} مستودع
          </div>
        </div>
      ),
    },
    {
      key: "rawBags",
      header: "حبوب خام (للطحن)",
      align: "center",
      sortable: true,
      width: "w-40",
      cell: (c) => (
        <div className="tabular-nums">
          <div className="font-black text-amber-700 dark:text-amber-300">{fmtNum(c.rawBags)}</div>
          <div className="text-[11px] text-muted-foreground">{fmtNum(c.rawKg)} كجم</div>
        </div>
      ),
    },
    {
      key: "outputBags",
      header: "نواتج (جاهزة للتسليم)",
      align: "center",
      sortable: true,
      width: "w-40",
      cell: (c) => (
        <div className="tabular-nums">
          <div className="font-black text-emerald-700 dark:text-emerald-300">
            {fmtNum(c.outputBags)}
          </div>
          <div className="text-[11px] text-muted-foreground">{fmtNum(c.outputKg)} كجم</div>
        </div>
      ),
    },
    {
      key: "negativeCount",
      header: "تنبيه السالب",
      align: "center",
      hideBelow: "md",
      width: "w-36",
      cell: (c) =>
        c.negativeCount > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-400">
            <AlertTriangle className="size-3" />
            {c.negativeCount} صنف ({fmtNum(c.negativeBags)})
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">منتظم</span>
        ),
    },
    {
      key: "lastMovementAt",
      header: "آخر حركة",
      align: "center",
      hideBelow: "lg",
      sortable: true,
      cell: (c) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {formatFormalDate(c.lastMovementAt)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "اختصارات سريعة",
      align: "end",
      width: "w-44",
      cell: (c) => (
        <div className="inline-flex items-center gap-1.5">
          {(c.rawBags > EPS || c.rawKg > EPS) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goToMilling({ customerId: c.customerId });
              }}
              title="الانتقال لطحن حبوب هذا العميل"
              className="grid size-8 place-items-center rounded-full bg-amber-500/15 text-amber-700 transition hover:bg-amber-500/30 dark:text-amber-300"
            >
              <Cog className="size-4" />
            </button>
          )}
          {(c.outputBags > EPS || c.outputKg > EPS) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goToDelivery({ customerId: c.customerId });
              }}
              title="الانتقال لتسليم نواتج هذا العميل"
              className="grid size-8 place-items-center rounded-full bg-emerald-500/15 text-emerald-700 transition hover:bg-emerald-500/30 dark:text-emerald-300"
            >
              <PackageCheck className="size-4" />
            </button>
          )}
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            ariaLabel="كشف العميل التفصيلي"
            icon={<Eye />}
            round
            onClick={(e) => {
              e.stopPropagation();
              setInspectorTarget({ kind: "customer", data: c });
              setInspectorOpen(true);
            }}
          />
        </div>
      ),
    },
  ];

  /* ------------------------- أعمدة جدول: كشف تفصيلي ------------------------- */
  const detailedColumns: DataTableColumn<CustodyStatementRow>[] = [
    {
      key: "customer_name_ar",
      header: "العميل",
      align: "start",
      sortable: true,
      cell: (r) => <span className="font-bold text-foreground">{r.customer_name_ar || "—"}</span>,
    },
    {
      key: "item_name_ar",
      header: "الصنف",
      align: "start",
      sortable: true,
      cell: (r) => {
        const isRaw = r.item_class === "RAW_MATERIAL";
        return (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-foreground">{r.item_name_ar}</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                isRaw
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
              )}
            >
              {isRaw ? "حبوب خام" : "ناتج طحن"}
            </span>
          </div>
        );
      },
    },
    {
      key: "warehouse_name_ar",
      header: "المستودع",
      align: "start",
      hideBelow: "md",
      cell: (r) => <span className="text-muted-foreground">{r.warehouse_name_ar || "—"}</span>,
    },
    {
      key: "remaining_bags",
      header: "الرصيد الحالي",
      align: "center",
      sortable: true,
      width: "w-40",
      cell: (r) => {
        const neg = isRowNegative(r);
        const zero = isRowZero(r);
        if (zero) {
          return (
            <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
              مصفّى
            </span>
          );
        }
        return (
          <div className="tabular-nums">
            <span
              className={cn(
                "text-sm font-black",
                neg ? "text-rose-600 dark:text-rose-400" : "text-primary",
              )}
            >
              {fmtNum(r.remaining_bags)}
            </span>
            <div className="text-[11px] text-foreground">{fmtNum(r.remaining_kg)} كجم</div>
            {neg && (
              <span className="mt-0.5 inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                <AlertTriangle className="size-2.5" />
                رصيد سالب
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "actions",
      header: "الإجراءات",
      align: "end",
      width: "w-40",
      cell: (r) => {
        const isRaw = r.item_class === "RAW_MATERIAL";
        const positive = isRowPositive(r);
        return (
          <div className="inline-flex items-center gap-1.5">
            {isRaw && positive && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goToMilling({
                    customerId: r.customer_id,
                    warehouseId: r.warehouse_id,
                    itemId: r.item_id,
                  });
                }}
                title="طحن هذا الصنف للعميل"
                className="grid size-8 place-items-center rounded-full bg-amber-500/15 text-amber-700 transition hover:bg-amber-500/30 dark:text-amber-300"
              >
                <Cog className="size-4" />
              </button>
            )}
            {!isRaw && positive && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goToDelivery({
                    customerId: r.customer_id,
                    warehouseId: r.warehouse_id,
                    itemId: r.item_id,
                  });
                }}
                title="تسليم هذا الصنف للعميل"
                className="grid size-8 place-items-center rounded-full bg-emerald-500/15 text-emerald-700 transition hover:bg-emerald-500/30 dark:text-emerald-300"
              >
                <PackageCheck className="size-4" />
              </button>
            )}
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel="كشف الحركات"
              icon={<Eye />}
              round
              onClick={(e) => {
                e.stopPropagation();
                setInspectorTarget({ kind: "detailed", data: r });
                setInspectorOpen(true);
              }}
            />
          </div>
        );
      },
    },
  ];

  const quickFilterItems = useMemo<QuickFilterItem[]>(
    () => [
      { id: "ALL", label: "الكل", count: quickCounts.total },
      { id: "ACTIVE", label: "أرصدة نشطة", count: quickCounts.active, tone: "success" },
      { id: "RAW", label: "حبوب خام", count: quickCounts.raw, tone: "warning" },
      { id: "OUTPUT", label: "نواتج طحن", count: quickCounts.output, tone: "info" },
      {
        id: "NEGATIVE",
        label: "أرصدة بالسالب",
        count: quickCounts.negative,
        tone: "danger",
      },
      { id: "ZERO", label: "مصفّاة", count: quickCounts.zero },
    ],
    [quickCounts],
  );

  const sharedToolbar = (
    <TableToolbar
      sticky={false}
      search={{
        value: searchTerm,
        onValueChange: setSearchTerm,
        placeholder:
          scope === "items"
            ? "ابحث باسم الصنف، الكود، أو اسم العميل…"
            : scope === "customers"
              ? "ابحث باسم العميل، الهاتف، أو الصنف…"
              : "ابحث بالعميل، الصنف، الكود، أو المستودع…",
        resultCount: activeTotalCount,
      }}
      filters={{
        definitions: filterDefinitions,
        values: filters,
        onValueChange: setFilters,
      }}
      sort={{
        options: sortOptions,
        value: sortKey,
        onValueChange: setSortKey,
      }}
      viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
      action={<PrimaryAction label="عملية طحن" icon={<Cog />} onClick={() => goToMilling()} />}
    >
      <QuickFilterBar
        items={quickFilterItems}
        value={balanceFilter}
        onChange={(id) => setBalanceFilter(id as BalanceFilter)}
      />
    </TableToolbar>
  );

  /* ------------------------- تصدير الكشف: تقرير + واتساب ------------------------- */
  const exportCount =
    scope === "items"
      ? filteredItems.length
      : scope === "customers"
        ? filteredCustomers.length
        : filteredDetailed.length;

  const buildReport = () =>
    buildMillingBalancesReport({
      scope,
      filterLabel: BALANCE_FILTER_LABELS[balanceFilter],
      searchTerm,
      items: filteredItems,
      customers: filteredCustomers,
      rows: filteredDetailed,
    });

  const handleExportReport = () => {
    const report = buildReport();
    setPrintDoc(report.doc);
    setPrintOpen(true);
  };

  const handleShareWhatsApp = () => {
    const report = buildReport();
    // عميل واحد في النطاق: نرسل له مباشرة؛ وإلا يختار المستخدم جهة الاتصال داخل واتساب.
    const single =
      scope === "customers" && filteredCustomers.length === 1 ? filteredCustomers[0] : null;
    const direct = single?.customerPhone
      ? buildWhatsAppLink(single.customerPhone, report.whatsappText)
      : null;
    const url =
      direct ?? `https://api.whatsapp.com/send?text=${encodeURIComponent(report.whatsappText)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <ModuleGuard moduleId="milling_operations">
      <div className="min-w-0 flex-1 space-y-6 pb-12">
        <PageHeader
          title="كشف أرصدة الحبوب والنواتج"
          subtitle="متابعة ذكية لإجمالي كل صنف وتوزيعه على العملاء والمستودعات، ورصد الأرصدة السالبة لحظياً."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-card p-1 shadow-xs">
                <IconButton
                  size="sm"
                  variant="ghost"
                  tooltip
                  ariaLabel="تصدير الكشف كتقرير (طباعة / PDF)"
                  icon={<Printer />}
                  disabled={exportCount === 0}
                  onClick={handleExportReport}
                />
                <IconButton
                  size="sm"
                  variant="ghost"
                  tooltip
                  ariaLabel="إرسال الكشف عبر واتساب"
                  icon={<MessageCircle className="text-emerald-600" />}
                  disabled={exportCount === 0}
                  onClick={handleShareWhatsApp}
                />
              </div>
              <button
                type="button"
                onClick={() => goToMilling()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-amber-600 active:scale-95"
              >
                <Cog className="size-4" />
                طحن الحبوب
              </button>
              <button
                type="button"
                onClick={() => goToDelivery()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 active:scale-95"
              >
                <PackageCheck className="size-4" />
                تسليم النواتج
              </button>
            </div>
          }
        />

        {/* بطاقات المؤشرات الذكية (VortexMetricCard الموحدة) */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
          <VortexMetricCard
            title="إجمالي الحبوب الخام"
            value={fmtNum(kpiStats.rawBags)}
            type="quantity"
            currency={false}
            subtitle={`الوزن: ${fmtNum(kpiStats.rawKg)} كجم بانتظار الطحن`}
            icon={<Wheat className="size-5" />}
            iconClassName="bg-amber-500/10 text-amber-500 border border-amber-500/20"
            badge="خام"
            highlight={balanceFilter === "RAW"}
            onClick={() => setBalanceFilter("RAW")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="نواتج جاهزة للتسليم"
            value={fmtNum(kpiStats.outputBags)}
            type="quantity"
            currency={false}
            subtitle={`الوزن: ${fmtNum(kpiStats.outputKg)} كجم دقيق ونخالة`}
            icon={<Boxes className="size-5" />}
            iconClassName="bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
            badge="نواتج"
            highlight={balanceFilter === "OUTPUT"}
            onClick={() => setBalanceFilter("OUTPUT")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="الأرصدة بالسالب (العجز)"
            value={fmtNum(kpiStats.negativeCount)}
            type="count"
            currency={false}
            subtitle={
              kpiStats.negativeCount > 0
                ? `${kpiStats.negativeCustomersCount} عميل · عجز ${fmtNum(kpiStats.negativeBagsAbs)} (${fmtNum(kpiStats.negativeKgAbs)} كجم)`
                : "لا توجد أرصدة سالبة حالياً"
            }
            icon={<AlertTriangle className="size-5" />}
            iconClassName="bg-rose-500/10 text-rose-500 border border-rose-500/20"
            badge="سالب"
            highlight={balanceFilter === "NEGATIVE"}
            onClick={() => setBalanceFilter("NEGATIVE")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="العملاء النشطون"
            value={fmtNum(kpiStats.activeCustomersCount)}
            type="count"
            currency={false}
            subtitle={`موزعة على ${kpiStats.activeWarehousesCount} مستودعات`}
            icon={<User className="size-5" />}
            iconClassName="bg-sky-500/10 text-sky-500 border border-sky-500/20"
            badge="العملاء"
            highlight={scope === "customers"}
            onClick={() => {
              setScope("customers");
              setBalanceFilter("ACTIVE");
            }}
            className="cursor-pointer"
          />
        </div>

        {/* شريط التبديل بين المنظورات الثلاثة */}
        <SegmentedTabs<ScopeMode>
          value={scope}
          onChange={setScope}
          ariaLabel="منظور عرض كشف الأرصدة"
          className="max-w-2xl"
          items={[
            {
              value: "items",
              label: "حسب الصنف (الإجمالي وتوزيعه)",
              icon: <Layers />,
              badge: (
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-bold">
                  {itemAggregates.length}
                </span>
              ),
            },
            {
              value: "customers",
              label: "حسب العميل",
              icon: <User />,
              badge: (
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-bold">
                  {customerAggregates.length}
                </span>
              ),
            },
            {
              value: "detailed",
              label: "كشف تفصيلي (عميل × صنف)",
              icon: <Scale />,
              badge: (
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-bold">
                  {baseScopedRows.length}
                </span>
              ),
            },
          ]}
        />

        {/* جدول / بطاقات / قائمة العرض الموحد حسب المنظور */}
        {scope === "items" && (
          <RecordsView<ItemBalanceAggregate>
            toolbar={sharedToolbar}
            rows={visibleItems}
            getRowId={(i) => i.itemId}
            viewMode={viewMode}
            loading={statementQuery.isLoading}
            refreshing={statementQuery.isFetching && !statementQuery.isLoading}
            error={statementQuery.error}
            onRetry={() => void statementQuery.refetch()}
            columns={itemColumns}
            sort={tableSort}
            onSortChange={setTableSort}
            onRowClick={(item) => {
              setInspectorTarget({ kind: "item", data: item });
              setInspectorOpen(true);
            }}
            minWidth={980}
            horizontalScroll
            infinite
            cardsInfinite
            hasMore={visibleItems.length < filteredItems.length}
            onLoadMore={handleLoadMore}
            pageSize={PAGE_SIZE}
            totalCount={filteredItems.length}
            renderCard={(item) => {
              const neg = item.netRemainingBags < -EPS || item.netRemainingKg < -EPS;
              return (
                <div className="flex h-full flex-col justify-between gap-3 rounded-2xl border border-border/80 bg-surface-1/90 p-4 shadow-sm transition hover:border-primary/40 hover:shadow-md">
                  <div>
                    <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2.5">
                      <div>
                        <h4 className="text-sm font-black text-foreground">{item.itemName}</h4>
                        <span className="text-[11px] text-muted-foreground">
                          {item.customerCount} عميل · {item.warehouseCount} مستودع
                        </span>
                      </div>
                      <span
                        className={cn(
                          "rounded-lg px-2 py-0.5 text-[10px] font-bold",
                          item.isRaw
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                        )}
                      >
                        {item.isRaw ? "حبوب خام" : "ناتج طحن"}
                      </span>
                    </div>

                    <div className="mt-3 flex items-baseline justify-between">
                      <span className="text-xs text-muted-foreground">
                        الإجمالي الصافي بالمطحنة:
                      </span>
                      <div className="text-end tabular-nums">
                        <span
                          className={cn(
                            "text-xl font-black",
                            neg ? "text-rose-600 dark:text-rose-400" : "text-primary",
                          )}
                        >
                          {fmtNum(item.netRemainingBags)}
                        </span>
                        <div className="text-xs font-bold text-foreground">
                          {fmtNum(item.netRemainingKg)} كجم
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 space-y-1.5 rounded-xl bg-muted/40 p-2.5 text-[11px]">
                      <div className="font-bold text-muted-foreground">توزيع أبرز العملاء:</div>
                      {item.customers.slice(0, 3).map((c) => (
                        <div
                          key={`${c.customerId}-${c.warehouseId}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="truncate text-foreground">{c.customerName}</span>
                          <span
                            className={cn(
                              "font-bold tabular-nums",
                              c.isNegative ? "text-rose-600 dark:text-rose-400" : "text-foreground",
                            )}
                          >
                            {fmtNum(c.remainingBags)} ({fmtNum(c.remainingKg)} كجم)
                          </span>
                        </div>
                      ))}
                      {item.customers.length > 3 && (
                        <div className="text-[10px] text-primary font-semibold">
                          + {item.customers.length - 3} عملاء آخرون…
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-border/60 pt-2 text-xs">
                    {item.negativeCount > 0 ? (
                      <span className="inline-flex items-center gap-1 font-bold text-rose-600 dark:text-rose-400">
                        <AlertTriangle className="size-3.5" />
                        {item.negativeCount} رصيد سالب
                      </span>
                    ) : (
                      <span className="text-muted-foreground">الأرصدة منتظمة</span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInspectorTarget({ kind: "item", data: item });
                        setInspectorOpen(true);
                      }}
                      className="font-bold text-primary hover:underline"
                    >
                      عرض التفصيل الكامل
                    </button>
                  </div>
                </div>
              );
            }}
            renderListRow={(item) => (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-muted/40">
                <div className="flex min-w-56 items-center gap-2.5">
                  <span className="font-bold text-foreground">{item.itemName}</span>
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px] font-bold",
                      item.isRaw
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                    )}
                  >
                    {item.isRaw ? "خام" : "ناتج"}
                  </span>
                  <span className="text-muted-foreground">({item.customerCount} عميل)</span>
                </div>
                <div className="flex items-center gap-4 tabular-nums">
                  {item.negativeCount > 0 && (
                    <span className="font-bold text-rose-600 dark:text-rose-400">
                      {item.negativeCount} سالب
                    </span>
                  )}
                  <strong className="font-black text-primary">
                    {fmtNum(item.netRemainingBags)} ({fmtNum(item.netRemainingKg)} كجم)
                  </strong>
                </div>
              </div>
            )}
            empty={{
              icon: <Wheat />,
              title: "لا توجد أصناف مطابقة للفلترة الحالية",
              description: "جرّب تغيير شريط الفلترة أو البحث لعرض الأرصدة المتوفرة.",
            }}
          />
        )}

        {scope === "customers" && (
          <RecordsView<CustomerBalanceAggregate>
            toolbar={sharedToolbar}
            rows={visibleCustomers}
            getRowId={(c) => c.customerId}
            viewMode={viewMode}
            loading={statementQuery.isLoading}
            refreshing={statementQuery.isFetching && !statementQuery.isLoading}
            error={statementQuery.error}
            onRetry={() => void statementQuery.refetch()}
            columns={customerColumns}
            sort={tableSort}
            onSortChange={setTableSort}
            onRowClick={(c) => {
              setInspectorTarget({ kind: "customer", data: c });
              setInspectorOpen(true);
            }}
            minWidth={980}
            horizontalScroll
            infinite
            cardsInfinite
            hasMore={visibleCustomers.length < filteredCustomers.length}
            onLoadMore={handleLoadMore}
            pageSize={PAGE_SIZE}
            totalCount={filteredCustomers.length}
            renderCard={(c) => (
              <div className="flex h-full flex-col justify-between gap-3 rounded-2xl border border-border/80 bg-surface-1/90 p-4 shadow-sm transition hover:border-primary/40 hover:shadow-md">
                <div>
                  <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2.5">
                    <div>
                      <h4 className="text-sm font-black text-foreground">{c.customerName}</h4>
                      <span className="text-[11px] text-muted-foreground">
                        {c.itemCount} صنف · {c.warehouseCount} مستودع
                      </span>
                    </div>
                    {c.negativeCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                        <AlertTriangle className="size-3" />
                        {c.negativeCount} سالب
                      </span>
                    )}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2.5 text-center text-xs">
                    <div className="rounded-xl bg-amber-500/10 p-2.5">
                      <span className="text-[11px] text-amber-700 dark:text-amber-300">
                        حبوب خام
                      </span>
                      <div className="mt-0.5 text-base font-black text-foreground tabular-nums">
                        {fmtNum(c.rawBags)}
                      </div>
                      <div className="text-[10px] text-muted-foreground tabular-nums">
                        {fmtNum(c.rawKg)} كجم
                      </div>
                    </div>
                    <div className="rounded-xl bg-emerald-500/10 p-2.5">
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                        نواتج جاهزة
                      </span>
                      <div className="mt-0.5 text-base font-black text-foreground tabular-nums">
                        {fmtNum(c.outputBags)}
                      </div>
                      <div className="text-[10px] text-muted-foreground tabular-nums">
                        {fmtNum(c.outputKg)} كجم
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setInspectorTarget({ kind: "customer", data: c });
                      setInspectorOpen(true);
                    }}
                    className="text-xs font-bold text-primary hover:underline"
                  >
                    كشف العميل
                  </button>
                  <div className="flex items-center gap-1.5">
                    {(c.rawBags > EPS || c.rawKg > EPS) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          goToMilling({ customerId: c.customerId });
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 text-[11px] font-bold text-amber-700 dark:text-amber-300"
                      >
                        <Cog className="size-3" />
                        طحن
                      </button>
                    )}
                    {(c.outputBags > EPS || c.outputKg > EPS) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          goToDelivery({ customerId: c.customerId });
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white"
                      >
                        <PackageCheck className="size-3" />
                        تسليم
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            renderListRow={(c) => (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-muted/40">
                <div className="flex min-w-56 items-center gap-2.5">
                  <span className="font-bold text-foreground">{c.customerName}</span>
                  <span className="text-muted-foreground">({c.itemCount} صنف)</span>
                </div>
                <div className="flex items-center gap-4 tabular-nums">
                  <span className="text-amber-700 dark:text-amber-300">
                    خام: {fmtNum(c.rawBags)}
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-300">
                    نواتج: {fmtNum(c.outputBags)}
                  </span>
                  {c.negativeCount > 0 && (
                    <span className="font-bold text-rose-600 dark:text-rose-400">
                      سالب: {fmtNum(c.negativeBags)}
                    </span>
                  )}
                </div>
              </div>
            )}
            empty={{
              icon: <User />,
              title: "لا يوجد عملاء مطابقون لمعايير البحث",
              description: "عدّل الفلتر السريع أو نص البحث لاستعراض أرصدة العملاء.",
            }}
          />
        )}

        {scope === "detailed" && (
          <RecordsView<CustodyStatementRow>
            toolbar={sharedToolbar}
            rows={visibleDetailed}
            getRowId={(r) => `${r.customer_id}-${r.item_id}-${r.warehouse_id}`}
            viewMode={viewMode}
            loading={statementQuery.isLoading}
            refreshing={statementQuery.isFetching && !statementQuery.isLoading}
            error={statementQuery.error}
            onRetry={() => void statementQuery.refetch()}
            columns={detailedColumns}
            sort={tableSort}
            onSortChange={setTableSort}
            onRowClick={(r) => {
              setInspectorTarget({ kind: "detailed", data: r });
              setInspectorOpen(true);
            }}
            minWidth={980}
            horizontalScroll
            infinite
            cardsInfinite
            hasMore={visibleDetailed.length < filteredDetailed.length}
            onLoadMore={handleLoadMore}
            pageSize={PAGE_SIZE}
            totalCount={filteredDetailed.length}
            renderCard={(r) => {
              const neg = isRowNegative(r);
              const isRaw = r.item_class === "RAW_MATERIAL";
              const positive = isRowPositive(r);
              return (
                <div className="flex h-full flex-col justify-between gap-3 rounded-2xl border border-border/80 bg-surface-1/90 p-4 shadow-sm transition hover:border-primary/40 hover:shadow-md">
                  <div>
                    <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2">
                      <div>
                        <h4 className="text-sm font-bold text-foreground">{r.customer_name_ar}</h4>
                        <span className="text-[11px] text-muted-foreground">
                          {r.warehouse_name_ar}
                        </span>
                      </div>
                      <span
                        className={cn(
                          "rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                          isRaw
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                        )}
                      >
                        {isRaw ? "حبوب خام" : "ناتج طحن"}
                      </span>
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      <span className="font-bold text-foreground">{r.item_name_ar}</span>
                      <div className="text-end tabular-nums">
                        <div
                          className={cn(
                            "text-lg font-black",
                            neg ? "text-rose-600 dark:text-rose-400" : "text-primary",
                          )}
                        >
                          {fmtNum(r.remaining_bags)}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {fmtNum(r.remaining_kg)} كجم
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-border/60 pt-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInspectorTarget({ kind: "detailed", data: r });
                        setInspectorOpen(true);
                      }}
                      className="text-xs font-bold text-primary hover:underline"
                    >
                      الحركات
                    </button>
                    {isRaw && positive && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          goToMilling({
                            customerId: r.customer_id,
                            warehouseId: r.warehouse_id,
                            itemId: r.item_id,
                          });
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 text-[11px] font-bold text-amber-700 dark:text-amber-300"
                      >
                        <Cog className="size-3" />
                        طحن
                      </button>
                    )}
                    {!isRaw && positive && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          goToDelivery({
                            customerId: r.customer_id,
                            warehouseId: r.warehouse_id,
                            itemId: r.item_id,
                          });
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white"
                      >
                        <PackageCheck className="size-3" />
                        تسليم
                      </button>
                    )}
                  </div>
                </div>
              );
            }}
            renderListRow={(r) => (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-muted/40">
                <div className="flex min-w-56 items-center gap-2">
                  <span className="font-bold text-foreground">{r.customer_name_ar}</span>
                  <span className="text-muted-foreground">•</span>
                  <span className="text-muted-foreground">{r.item_name_ar}</span>
                </div>
                <div className="flex items-center gap-3 tabular-nums">
                  <span className="text-muted-foreground">{r.warehouse_name_ar}</span>
                  <strong
                    className={cn(
                      "font-black",
                      isRowNegative(r) ? "text-rose-600 dark:text-rose-400" : "text-primary",
                    )}
                  >
                    {fmtNum(r.remaining_bags)} ({fmtNum(r.remaining_kg)} كجم)
                  </strong>
                </div>
              </div>
            )}
            empty={{
              icon: <Scale />,
              title: "لا توجد سجلات أرصدة مطابقة",
              description: "عدّل الفلاتر أو أضف عمليات استلام وطحن لعرضها هنا.",
            }}
          />
        )}

        {/* نافذة تفاصيل وتحليل الصنف / العميل / السجل */}
        <MillingBalanceDetailsSheet
          open={inspectorOpen}
          onOpenChange={setInspectorOpen}
          target={inspectorTarget}
          onGoToMilling={(p) => goToMilling(p)}
          onGoToDelivery={(p) => goToDelivery(p)}
          onPrint={(doc) => {
            setPrintDoc(doc);
            setPrintOpen(true);
          }}
          onShare={(payload) => {
            setSharePayload(payload);
            setShareOpen(true);
          }}
        />

        {/* نافذة الطباعة الموحدة */}
        {printDoc && (
          <LuxuryPrintPreviewModal
            open={printOpen}
            onClose={() => {
              setPrintOpen(false);
              setPrintDoc(null);
            }}
            doc={printDoc}
            documentType="mill_document"
            title={printDoc.title}
            customerName={printDoc.partyName || undefined}
            customerPhone={printDoc.partyPhone || undefined}
          />
        )}

        {/* نافذة المشاركة عبر واتساب */}
        <DocumentShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          title="مشاركة كشف أرصدة الحبوب والنواتج"
          documentType="milling_document"
          millingDocumentNumber={sharePayload?.docNumber || ""}
          customer={
            sharePayload
              ? {
                  id: sharePayload.customerId || "",
                  name: sharePayload.customerName,
                  phone: sharePayload.phone || undefined,
                  balance: 0,
                }
              : undefined
          }
        />
      </div>
    </ModuleGuard>
  );
}
