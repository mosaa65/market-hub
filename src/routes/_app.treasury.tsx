/**
 * /treasury — الصناديق والخزينة: الأوعية المالية (صناديق، حسابات بنكية، محافظ)
 * وسجل ما دخل وخرج من كل وعاء، مع اختصارات السندات المعتمدة في النظام:
 * سند قبض عميل، سند صرف مورد، مصروف، وسند تحويل مالي بين الأوعية.
 */

import { createFileRoute, useNavigate, useRouterState, Outlet } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Wallet, Building2, CreditCard, FileSpreadsheet, Eye, ArrowLeftRight } from "lucide-react";

import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
import { PartyPicker } from "@/components/commerce/party-picker";
import { VortexCollectionSheet } from "@/components/vortex-ui/finance/vortex-collection-sheet";
import { SupplierPaymentVoucherDialog } from "@/components/suppliers/supplier-payment-voucher-dialog";
import { isSystemCashSupplierName } from "@/components/contacts/supplier-form-dialog";
import { TreasuryTransferDialog } from "@/components/treasury/treasury-transfer-dialog";
import { TreasurySourceWarning } from "@/components/treasury/treasury-source-warning";
import type { VoucherVesselPreset } from "@/components/vouchers/party-voucher-form";
import { supabase } from "@/integrations/supabase/client";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { TreasuryOverview } from "@/components/treasury/treasury-overview";
import { RecordsView } from "@/components/ui/records-view";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { RecordsColumnPicker } from "@/components/ui/records-column-picker";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { type DataTableColumn } from "@/components/ui/data-table";
import { TREASURY_REGISTERS_COLUMNS } from "@/lib/records/registries";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  loadCashStatement,
  CASH_ENTITY_ID,
  treasuryEntityId,
} from "@/lib/statements/adapters/cash";
import { kindLabel } from "@/lib/statements/engine";
import type { StatementEntryKind } from "@/lib/statements/types";
import { formatSystemNumber } from "@/lib/format-preferences";
import { money } from "@/lib/format";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { toDateKey, todayKey } from "@/lib/time/business-date";
import { currencyBalanceEntries } from "@/lib/treasury/currency-balances";
import {
  groupLedgerByVessel,
  ledgerCurrencyTotals,
  reconcileVessel,
  vesselInBranch,
  type LedgerVesselSummary,
  type VesselReconciliation,
} from "@/lib/treasury/ledger-reconciliation";
import {
  useVesselLedgerBalances,
  VESSEL_LEDGER_BALANCES_KEY,
} from "@/hooks/use-vessel-ledger-balances";

export const Route = createFileRoute("/_app/treasury")({
  head: () => ({
    meta: [
      { title: "الصناديق والخزينة | فورتيكس ERP" },
      {
        name: "description",
        content: "إدارة الأوعية المالية وسندات القبض والصرف ومتابعة حركات الخزينة.",
      },
      { property: "og:title", content: "الصناديق والخزينة | فورتيكس ERP" },
      {
        property: "og:description",
        content: "إدارة الأوعية المالية وسندات القبض والصرف ومتابعة حركات الخزينة.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TreasuryRouteWrapper,
});

function TreasuryRouteWrapper() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/treasury") {
    return <Outlet />;
  }
  return <TreasuryRegistersPage />;
}

/** حركة نقدية مع بيانات الوعاء الفعلي للعرض والبحث. */
export interface TreasuryMovementRow {
  id: string;
  occurredAt: string;
  dateOnly: string;
  kind: string;
  kindText: string;
  /** رقم المستند الموحد (RCV-/SPV-/TRF-...). فارغ إن لم يُرقَّم المصدر. */
  reference: string;
  /** نوع المستند المصدر (customer_payment, treasury_transfer...). */
  referenceType: string;
  description: string;
  party: string;
  vesselId: string;
  vesselType: "cashbox" | "bank" | "wallet" | "unassigned";
  vesselName: string;
  paymentMethod: string;
  currencyCode: string | null;
  exchangeRate: number | null;
  originalAmount: number | null;
  debit: number;
  credit: number;
}

export function TreasuryRegistersPage() {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const navigate = useNavigate();
  const { currencySymbol, currencyCode: baseCurrencyCode } = useCompanyCurrency();

  // جلب الصناديق والحسابات البنكية والمحافظ
  const { cashboxes, activeCashboxes, isLoading: loadingCashboxes } = useCashboxes();
  const {
    accounts: allBankAndWalletAccounts,
    banks,
    wallets,
    isLoading: loadingBanks,
  } = useCompanyBankAccounts();

  // فلاتر وبحث وسجلات
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [selectedVesselFilter, setSelectedVesselFilter] = useState<string>("all");
  /** E9: فلتر الفرع (بُعد تقارير، D9). الأوعية بلا فرع مشتركة وتظهر دائماً. */
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [viewMode, setViewMode] = usePersistedViewMode("treasury-registers", "table");
  const colVis = useColumnVisibility("treasury-registers", TREASURY_REGISTERS_COLUMNS);
  const [selectedMovement, setSelectedMovement] = useState<TreasuryMovementRow | null>(null);

  // استعلام كشف الخزينة الموحد الشامل
  const {
    data: rawTreasuryData,
    isLoading: loadingMovements,
    isFetching,
    error: treasuryLoadError,
    refetch,
  } = useQuery({
    queryKey: ["treasury-registers-full", lang],
    queryFn: () => loadCashStatement(lang, CASH_ENTITY_ID),
    staleTime: 30_000,
  });

  // تحديث لحظي لسجل الخزينة: أي قبض أو صرف أو تحويل أو مصروف أو فاتورة
  // نقدية أو مسحوبات من أي جهاز تُعيد قراءة الكشف الموحد.
  useRealtimeInvalidate(
    "treasury",
    [
      "customer_payments",
      "supplier_payments",
      "supplier_ledger",
      "treasury_vouchers",
      "expense_entries",
      "owner_drawings",
      "sales_invoices",
      "purchase_invoices",
      "cashboxes",
      "company_bank_accounts",
    ],
    [["treasury-registers-full"], [VESSEL_LEDGER_BALANCES_KEY]],
  );

  // E2(ب): الرصيد الرسمي لكل وعاء من دفتر الأستاذ (Y11)؛ الكشف أعلاه للتفاصيل فقط.
  const ledgerQuery = useVesselLedgerBalances(branchFilter);
  const ledgerAvailable = Boolean(ledgerQuery.data) && !ledgerQuery.isError;
  const ledgerByVessel = useMemo(
    () =>
      ledgerQuery.data
        ? groupLedgerByVessel(
            ledgerQuery.data.balances,
            ledgerQuery.data.baseCurrency || baseCurrencyCode,
            treasuryEntityId,
          )
        : new Map<string, LedgerVesselSummary>(),
    [ledgerQuery.data, baseCurrencyCode],
  );

  // الفروع التي تتبعها الأوعية فعلاً (لا تظهر القائمة إن لم يُسند أي وعاء لفرع).
  const branchIds = useMemo(() => {
    const ids = new Set<string>();
    for (const box of cashboxes) if (box.branch_id) ids.add(box.branch_id);
    for (const acc of allBankAndWalletAccounts) if (acc.branch_id) ids.add(acc.branch_id);
    return [...ids].sort();
  }, [cashboxes, allBankAndWalletAccounts]);
  const { data: branchOptions = [] } = useQuery({
    queryKey: ["treasury-branch-options", branchIds],
    enabled: branchIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("warehouses")
        .select("id, name")
        .in("id", branchIds);
      if (error) throw error;
      return ((data ?? []) as Array<{ id: string; name: string }>).sort((a, b) =>
        a.name.localeCompare(b.name, "ar"),
      );
    },
  });

  // بناء سجل الحركات الخام دون اشتقاق أو عرض أرصدة غير معتمدة
  const { movements } = useMemo(() => {
    if (!rawTreasuryData?.entries) return { movements: [] as TreasuryMovementRow[] };

    const cashboxNames = new Map<string, string>();
    for (const box of cashboxes) {
      cashboxNames.set(box.id, isRtl ? box.name_ar : box.name_en || box.name_ar);
    }

    const bankNames = new Map<string, { name: string; kind: string }>();
    for (const account of allBankAndWalletAccounts) {
      bankNames.set(account.id, {
        name: isRtl ? account.name_ar : account.name_en || account.name_ar,
        kind: account.kind || "BANK",
      });
    }

    const rows: TreasuryMovementRow[] = [...rawTreasuryData.entries]
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id))
      .map((entry) => {
        const meta = entry.meta || {};
        const cashboxId = (meta.cashboxId as string | null) ?? null;
        const bankAccountId = (meta.bankAccountId as string | null) ?? null;

        let vesselId = "unassigned";
        let vesselType: TreasuryMovementRow["vesselType"] = "unassigned";
        let vesselName = isRtl ? "غير مسند لوعاء" : "Unassigned";

        if (cashboxId) {
          vesselId = treasuryEntityId("cashbox", cashboxId);
          vesselType = "cashbox";
          vesselName = cashboxNames.get(cashboxId) || (isRtl ? "صندوق نقدي" : "Cashbox");
        } else if (bankAccountId) {
          vesselId = treasuryEntityId("account", bankAccountId);
          const account = bankNames.get(bankAccountId);
          vesselType = account?.kind === "WALLET" ? "wallet" : "bank";
          vesselName = account?.name || (isRtl ? "حساب بنكي / محفظة" : "Bank / Wallet");
        }

        const party =
          (meta.counterparty as string) ||
          (meta.customerName as string) ||
          (meta.supplierName as string) ||
          (meta.category as string) ||
          "-";

        const rawMethod = (meta.paymentMethod as string) || "";
        const documentDate = typeof meta.documentDate === "string" ? meta.documentDate : null;

        const currencyCode = entry.currencyCode?.trim().toUpperCase() || null;
        const exchangeRate = entry.exchangeRate != null ? Number(entry.exchangeRate) : null;
        const originalAmount = entry.originalAmount != null ? Number(entry.originalAmount) : null;
        const currencyNote =
          currencyCode &&
          originalAmount != null &&
          exchangeRate != null &&
          (exchangeRate !== 1 || currencyCode !== baseCurrencyCode)
            ? ` — ${money(originalAmount, currencyCode)} × ${formatSystemNumber(exchangeRate)} = ${money(Math.max(Number(entry.debit || 0), Number(entry.credit || 0)), baseCurrencyCode)}`
            : "";

        return {
          id: entry.id,
          occurredAt: entry.occurredAt,
          dateOnly:
            documentDate ??
            (/^\d{4}-\d{2}-\d{2}$/.test(entry.occurredAt.trim())
              ? entry.occurredAt.trim()
              : toDateKey(new Date(entry.occurredAt)) || entry.occurredAt.slice(0, 10)),
          kind: entry.kind,
          kindText: kindLabel(entry.kind as StatementEntryKind, "cash", lang),
          // لا يُعرض معرّف UUID أبدًا: رقم المستند الموحد أو لا شيء.
          reference: entry.reference?.trim() || "",
          referenceType: entry.referenceType ?? "",
          description: `${entry.description || "-"}${currencyNote}`,
          party,
          vesselId,
          vesselType,
          vesselName,
          paymentMethod: rawMethod ? paymentMethodLabel(rawMethod, isRtl ? "ar" : "en") : "-",
          debit: Number(entry.debit || 0),
          credit: Number(entry.credit || 0),
          currencyCode,
          exchangeRate,
          originalAmount,
        };
      });

    return { movements: rows };
  }, [rawTreasuryData, cashboxes, allBankAndWalletAccounts, lang, isRtl, baseCurrencyCode]);

  /** معرّفات أوعية الفرع المختار (مع الأوعية المشتركة بلا فرع). */
  const branchVesselIds = useMemo(() => {
    const ids = new Set<string>();
    for (const box of cashboxes)
      if (vesselInBranch(box.branch_id, branchFilter)) ids.add(treasuryEntityId("cashbox", box.id));
    for (const acc of allBankAndWalletAccounts)
      if (vesselInBranch(acc.branch_id, branchFilter)) ids.add(treasuryEntityId("account", acc.id));
    return ids;
  }, [cashboxes, allBankAndWalletAccounts, branchFilter]);

  // تطبيق الفلاتر والبحث والترتيب
  const filteredMovements = useMemo(() => {
    let result = [...movements];

    // فلترة بالفرع: حركات أوعية الفرع والأوعية المشتركة فقط
    if (branchFilter !== "all") {
      result = result.filter((m) => branchVesselIds.has(m.vesselId));
    }

    // فلترة بالوعاء المختار
    if (selectedVesselFilter !== "all") {
      result = result.filter((m) => m.vesselId === selectedVesselFilter);
    }

    // فلترة بنوع الوعاء من قائمة الفلاتر
    if (filters.vesselType && filters.vesselType !== "all") {
      result = result.filter((m) => m.vesselType === filters.vesselType);
    }

    // فلترة بنوع العملية
    if (filters.kind && filters.kind !== "all") {
      result = result.filter((m) => m.kind === filters.kind);
    }

    // فلترة باتجاه الحركة
    if (filters.direction === "in") result = result.filter((m) => m.debit > 0);
    else if (filters.direction === "out") result = result.filter((m) => m.credit > 0);

    // فلترة بالتاريخ
    if (filters.dateRange === "today") {
      const today = todayKey();
      result = result.filter((m) => m.dateOnly === today);
    } else if (filters.dateRange === "week") {
      const weekAgo = toDateKey(new Date(Date.now() - 7 * 86400000));
      result = result.filter((m) => m.dateOnly >= weekAgo);
    } else if (filters.dateRange === "month") {
      const monthAgo = toDateKey(new Date(Date.now() - 30 * 86400000));
      result = result.filter((m) => m.dateOnly >= monthAgo);
    }

    // بحث نصي
    if (query.trim()) {
      const q = query.toLowerCase();
      result = result.filter(
        (m) =>
          m.reference.toLowerCase().includes(q) ||
          m.description.toLowerCase().includes(q) ||
          m.party.toLowerCase().includes(q) ||
          m.vesselName.toLowerCase().includes(q) ||
          m.paymentMethod.toLowerCase().includes(q) ||
          m.kindText.toLowerCase().includes(q),
      );
    }

    // فرز
    if (sortKey === "date_asc") {
      result.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    } else if (sortKey === "amount_desc") {
      result.sort((a, b) => Math.max(b.debit, b.credit) - Math.max(a.debit, a.credit));
    } else {
      // date_desc افتراضي
      result.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    }

    return result;
  }, [movements, selectedVesselFilter, filters, query, sortKey, branchFilter, branchVesselIds]);

  // تعريف خيارات الفلاتر
  const filterDefinitions: FilterDefinition[] = [
    {
      key: "vesselType",
      label: isRtl ? "تصنيف الوعاء" : "Vessel Type",
      type: "select",
      options: [
        { label: isRtl ? "كل الأوعية" : "All vessels", value: "all" },
        { label: isRtl ? "صناديق نقدية" : "Cashboxes", value: "cashbox" },
        { label: isRtl ? "حسابات بنكية" : "Bank accounts", value: "bank" },
        { label: isRtl ? "محافظ إلكترونية" : "E-wallets", value: "wallet" },
        { label: isRtl ? "حركات غير مسندة" : "Unassigned", value: "unassigned" },
      ],
    },
    {
      key: "kind",
      label: isRtl ? "نوع الحركة" : "Movement Type",
      type: "select",
      options: [
        { label: isRtl ? "كل العمليات" : "All kinds", value: "all" },
        { label: isRtl ? "فواتير مبيعات / مشتريات" : "Invoices", value: "sale" },
        { label: isRtl ? "سندات قبض وصرف" : "Vouchers", value: "payment" },
        { label: isRtl ? "مصروفات" : "Expenses", value: "expense" },
        { label: isRtl ? "تحويلات مالية" : "Transfers", value: "transfer" },
        { label: isRtl ? "مرتجعات" : "Returns", value: "return" },
      ],
    },
    {
      key: "direction",
      label: isRtl ? "اتجاه الحركة" : "Direction",
      type: "select",
      options: [
        { label: isRtl ? "الوارد والصادر" : "In & out", value: "all" },
        { label: isRtl ? "وارد فقط" : "Inflow only", value: "in" },
        { label: isRtl ? "صادر فقط" : "Outflow only", value: "out" },
      ],
    },
    {
      key: "dateRange",
      label: isRtl ? "الفترة الزمنية" : "Time Range",
      type: "select",
      options: [
        { label: isRtl ? "كامل السجل" : "All time", value: "all" },
        { label: isRtl ? "اليوم" : "Today", value: "today" },
        { label: isRtl ? "آخر 7 أيام" : "Last 7 days", value: "week" },
        { label: isRtl ? "آخر 30 يوماً" : "Last 30 days", value: "month" },
      ],
    },
  ];

  // خيارات الفرز
  const sortOptions: SortOption[] = [
    { label: isRtl ? "الأحدث أولاً" : "Newest first", value: "date_desc" },
    { label: isRtl ? "الأقدم أولاً" : "Oldest first", value: "date_asc" },
    { label: isRtl ? "الأعلى قيمة" : "Highest amount", value: "amount_desc" },
  ];

  // أعمدة جدول السجل
  const columns: DataTableColumn<TreasuryMovementRow>[] = [
    {
      key: "reference",
      header: isRtl ? "رقم السند والتاريخ" : "Document & Date",
      cell: (row) =>
        row.reference ? (
          <RecordIdentityCell
            number={row.reference}
            date={row.dateOnly}
            timestamp={row.occurredAt}
            isRtl={isRtl}
          />
        ) : (
          <RecordIdentityCell
            number={isRtl ? "غير مرقّم" : "Unnumbered"}
            date={row.dateOnly}
            timestamp={row.occurredAt}
            isRtl={isRtl}
            copyable={false}
          />
        ),
    },
    {
      key: "kind",
      header: isRtl ? "نوع العملية" : "Type",
      cell: (row) => {
        const badgeColor =
          row.kind === "transfer"
            ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/20"
            : row.debit > 0
              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/20"
              : "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/20";
        return (
          <Badge variant="outline" className={`text-[11px] font-medium border ${badgeColor}`}>
            {row.kindText}
          </Badge>
        );
      },
    },
    {
      key: "description",
      header: isRtl ? "البيان / الملاحظات" : "Description",
      cell: (row) => (
        <span
          className="text-xs text-foreground line-clamp-1 max-w-[200px]"
          title={row.description}
        >
          {row.description}
        </span>
      ),
    },
    {
      key: "party",
      header: isRtl ? "الطرف المقابل" : "Party",
      cell: (row) => (
        <span
          className="text-xs font-medium text-foreground truncate max-w-[140px]"
          title={row.party}
        >
          {row.party}
        </span>
      ),
    },
    {
      key: "vessel",
      header: isRtl ? "وعاء التسوية" : "Vessel",
      cell: (row) => {
        let Icon = Wallet;
        if (row.vesselType === "bank") Icon = Building2;
        if (row.vesselType === "wallet") Icon = CreditCard;
        return (
          <div className="flex items-center gap-1.5 text-xs">
            <Icon className="size-3.5 text-muted-foreground shrink-0" />
            <span className="font-semibold text-foreground truncate max-w-[130px]">
              {row.vesselName}
            </span>
          </div>
        );
      },
    },
    {
      key: "paymentMethod",
      header: isRtl ? "طريقة الدفع" : "Payment Method",
      cell: (row) => <span className="text-xs text-muted-foreground">{row.paymentMethod}</span>,
    },
    {
      key: "debit",
      header: isRtl ? "وارد (مدين)" : "Inflow (Debit)",
      cell: (row) => (
        <span
          className={`font-mono text-xs font-bold ${
            row.debit > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground/40"
          }`}
        >
          {row.debit > 0 ? `+${formatSystemNumber(row.debit)}` : "-"}
        </span>
      ),
    },
    {
      key: "credit",
      header: isRtl ? "صادر (دائن)" : "Outflow (Credit)",
      cell: (row) => (
        <span
          className={`font-mono text-xs font-bold ${
            row.credit > 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground/40"
          }`}
        >
          {row.credit > 0 ? `-${formatSystemNumber(row.credit)}` : "-"}
        </span>
      ),
    },
    {
      key: "actions",
      header: isRtl ? "إجراءات" : "Actions",
      cell: (row) => (
        <Button
          variant="ghost"
          size="sm"
          className="size-8 p-0"
          title={isRtl ? "تفاصيل الحركة" : "Movement details"}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedMovement(row);
          }}
        >
          <Eye className="size-4" />
        </Button>
      ),
    },
  ];

  /* ─── أرصدة وحركات كل وعاء من السجل (وارد − صادر) ─── */
  const vesselStats = useMemo(() => {
    const map = new Map<string, { inflow: number; outflow: number; count: number }>();
    for (const m of movements) {
      const cur = map.get(m.vesselId) ?? { inflow: 0, outflow: 0, count: 0 };
      cur.inflow += m.debit;
      cur.outflow += m.credit;
      cur.count += 1;
      map.set(m.vesselId, cur);
    }
    return map;
  }, [movements]);

  const totals = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    for (const m of filteredMovements) {
      inflow += m.debit;
      outflow += m.credit;
    }
    return { inflow, outflow, net: inflow - outflow, count: filteredMovements.length };
  }, [filteredMovements]);

  // E9: الرصيد حسب العملة من الأستاذ (رسمي)؛ عند تعذّره يُعرض صافي الحركات المعروضة
  // مع توضيح أنه تشغيلي. لا يُجمع مبلغان أصليان من عملتين؛ الإجمالي بالأساسي فقط.
  const registerCurrencyBalances = useMemo(
    () => currencyBalanceEntries(filteredMovements, baseCurrencyCode),
    [filteredMovements, baseCurrencyCode],
  );
  const ledgerTotals = useMemo(() => {
    if (!ledgerAvailable || !ledgerQuery.data) return null;
    const data = ledgerQuery.data;
    const base = data.baseCurrency || baseCurrencyCode;
    // وعاء محدد: أرصدته فقط؛ وإلا إجماليات الخادم (الحساب المشترك يُعدّ مرة).
    if (selectedVesselFilter !== "all") {
      const vessel = ledgerByVessel.get(selectedVesselFilter);
      const currencies = vessel?.currencies ?? [];
      return {
        rows: currencies.map((c) => [c.currencyCode, c.originalBalance] as const),
        totalBase: vessel?.bookValueBase ?? 0,
        totalCurrentBase: currencies.some((c) => c.currentValueBase == null)
          ? null
          : currencies.reduce((sum, c) => sum + (c.currentValueBase ?? 0), 0),
      };
    }
    return {
      rows: ledgerCurrencyTotals(data.totalsByCurrency, base).map(
        (t) => [t.currencyCode, t.originalBalance] as const,
      ),
      totalBase: data.totalBookValueBase,
      totalCurrentBase: data.totalCurrentValueBase,
    };
  }, [ledgerAvailable, ledgerQuery.data, ledgerByVessel, selectedVesselFilter, baseCurrencyCode]);
  const currencyBalances = ledgerTotals?.rows ?? registerCurrencyBalances;

  /* ─── مطابقة الكشف التشغيلي مع الأستاذ لكل وعاء (E2-ب) ─── */
  const reconciliation = useMemo(() => {
    const map = new Map<string, VesselReconciliation>();
    if (loadingMovements || ledgerQuery.isLoading) return map;
    for (const vId of branchVesselIds) {
      const stats = vesselStats.get(vId);
      map.set(
        vId,
        reconcileVessel(
          stats ? stats.inflow - stats.outflow : 0,
          ledgerByVessel.get(vId),
          ledgerAvailable && !rawTreasuryData?.balancesIncomplete,
        ),
      );
    }
    return map;
  }, [
    branchVesselIds,
    vesselStats,
    ledgerByVessel,
    ledgerAvailable,
    loadingMovements,
    ledgerQuery.isLoading,
    rawTreasuryData?.balancesIncomplete,
  ]);

  /* ─── الوعاء المحدد → يُمرَّر للسندات فيُختار تلقائيًا ─── */
  const vessels = useMemo(
    () => [
      ...activeCashboxes.map((box) => ({
        vId: treasuryEntityId("cashbox", box.id),
        kind: "cashbox" as const,
        id: box.id,
        name: isRtl ? box.name_ar : box.name_en || box.name_ar,
        code: box.code,
        accountId: box.account_id ?? null,
        isDefault: box.is_default,
      })),
      ...banks.map((acc) => ({
        vId: treasuryEntityId("account", acc.id),
        kind: "bank" as const,
        id: acc.id,
        name: isRtl ? acc.name_ar : acc.name_en || acc.name_ar,
        code: acc.account?.code ?? acc.bank_name ?? "",
        accountId: acc.account_id ?? null,
        isDefault: acc.is_default,
      })),
      ...wallets.map((w) => ({
        vId: treasuryEntityId("account", w.id),
        kind: "wallet" as const,
        id: w.id,
        name: isRtl ? w.name_ar : w.name_en || w.name_ar,
        code: w.account?.code ?? "",
        accountId: w.account_id ?? null,
        isDefault: w.is_default,
      })),
    ],
    [activeCashboxes, banks, wallets, isRtl],
  );
  const branchVessels = useMemo(
    () => vessels.filter((v) => branchVesselIds.has(v.vId)),
    [vessels, branchVesselIds],
  );
  const selectedVessel = branchVessels.find((v) => v.vId === selectedVesselFilter) ?? null;
  const vesselPreset: VoucherVesselPreset | null = selectedVessel
    ? {
        kind:
          selectedVessel.kind === "cashbox"
            ? "CASH"
            : selectedVessel.kind === "wallet"
              ? "WALLET"
              : "BANK",
        cashboxId: selectedVessel.kind === "cashbox" ? selectedVessel.id : null,
        bankAccountId: selectedVessel.kind === "cashbox" ? null : selectedVessel.id,
        name: selectedVessel.name,
        accountId: selectedVessel.accountId,
      }
    : null;

  /* ─── السندات المعتمدة (بدون مغادرة الشاشة) ─── */
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [supplierPaymentOpen, setSupplierPaymentOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [receiptCustomerId, setReceiptCustomerId] = useState("");
  const [customers, setCustomers] = useState<
    Array<{ id: string; name: string; phone: string | null; balance: number }>
  >([]);
  const [suppliers, setSuppliers] = useState<
    Array<{ id: string; name: string; phone: string | null; balance: number }>
  >([]);

  const loadParties = useCallback(async () => {
    const [cRes, sRes] = await Promise.all([
      (supabase as any)
        .from("customers")
        .select("id, name, phone, balance, is_active")
        .order("name"),
      (supabase as any)
        .from("suppliers")
        .select("id, name, phone, balance, is_active, is_system, system_key")
        .order("name"),
    ]);
    setCustomers(
      ((cRes.data ?? []) as any[])
        .filter((c) => c.is_active !== false)
        .map((c) => ({ id: c.id, name: c.name, phone: c.phone, balance: Number(c.balance || 0) })),
    );
    setSuppliers(
      ((sRes.data ?? []) as any[])
        .filter(
          (x) =>
            x.is_active !== false &&
            !x.is_system &&
            x.system_key !== "CASH_SUPPLIER" &&
            !isSystemCashSupplierName(x.name),
        )
        .map((x) => ({ id: x.id, name: x.name, phone: x.phone, balance: Number(x.balance || 0) })),
    );
  }, []);

  useEffect(() => {
    if (receiptOpen || supplierPaymentOpen) void loadParties();
  }, [receiptOpen, supplierPaymentOpen, loadParties]);

  const receiptCustomer = customers.find((c) => c.id === receiptCustomerId) ?? null;

  const afterVoucher = () => {
    void refetch();
    void ledgerQuery.refetch();
  };

  const openExpense = () => {
    navigate({
      to: "/expenses/new",
      search: {
        returnTo: "treasury",
        ...(vesselPreset
          ? {
              vesselKind: vesselPreset.kind,
              cashboxId: vesselPreset.cashboxId ?? undefined,
              bankAccountId: vesselPreset.bankAccountId ?? undefined,
            }
          : {}),
      } as never,
    });
  };

  return (
    <div className="min-w-0 space-y-4 pb-12">
      <TreasurySourceWarning
        isRtl={isRtl}
        loadError={treasuryLoadError}
        failedSources={rawTreasuryData?.failedSources}
        balancesIncomplete={rawTreasuryData?.balancesIncomplete}
        retrying={isFetching}
        onRetry={() => {
          void refetch();
        }}
      />
      <TreasuryOverview
        isRtl={isRtl}
        currencySymbol={currencySymbol}
        totals={totals}
        currencyBalances={currencyBalances}
        balanceSource={ledgerTotals ? "ledger" : "register"}
        ledgerTotalBase={ledgerTotals?.totalBase ?? null}
        ledgerTotalCurrentBase={ledgerTotals?.totalCurrentBase ?? null}
        ledgerError={ledgerQuery.isError}
        ledgerAsOf={ledgerQuery.data?.asOf ?? null}
        vessels={branchVessels}
        vesselStats={vesselStats}
        vesselLedger={ledgerByVessel}
        reconciliation={reconciliation}
        branchOptions={branchOptions}
        branchId={branchFilter}
        onBranchChange={(id) => {
          setBranchFilter(id);
          setSelectedVesselFilter("all");
        }}
        selectedVesselId={selectedVesselFilter}
        loading={loadingMovements}
        loadingVessels={loadingCashboxes || loadingBanks}
        refreshing={isFetching || ledgerQuery.isFetching}
        onSelectVessel={setSelectedVesselFilter}
        onReceipt={() => setReceiptOpen(true)}
        onSupplierPayment={() => setSupplierPaymentOpen(true)}
        onExpense={openExpense}
        onTransfer={() => setTransferOpen(true)}
        onRefresh={() => {
          void refetch();
          void ledgerQuery.refetch();
        }}
        onStatement={() => {
          const entityParam =
            selectedVesselFilter !== "all" ? `?entityId=${selectedVesselFilter}` : "";
          navigate({ to: `/statements/cash${entityParam}` as never });
        }}
      />

      {/* ─── شريط أدوات الجدول والفلاتر والبحث ─── */}
      <RecordsView<TreasuryMovementRow>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={lang}
            search={{
              value: query,
              onValueChange: setQuery,
              placeholder: isRtl
                ? "بحث في السند، البيان، الطرف المقابل، أو الوعاء..."
                : "Search reference, description, party or vessel...",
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
            end={
              <div className="flex items-center gap-2">
                <RecordsColumnPicker
                  columns={TREASURY_REGISTERS_COLUMNS.columns}
                  visibility={colVis.visibility}
                  onToggle={colVis.toggle}
                  onReset={colVis.reset}
                />
                <RecordsViewToggle
                  value={viewMode}
                  onChange={setViewMode}
                  modes={["table", "cards"]}
                />
              </div>
            }
          />
        }
        viewMode={viewMode}
        rows={filteredMovements}
        columns={columns}
        getRowId={(row) => row.id}
        loading={loadingMovements || loadingCashboxes || loadingBanks}
        empty={{
          title: isRtl ? "لا توجد حركات نقدية مطابقة" : "No matching treasury movements",
          description: isRtl
            ? "لم يتم العثور على أي حركات مسجلة تطابق شروط التصفية أو البحث المحددة."
            : "No recorded movements match the selected filters or search criteria.",
        }}
        onRowClick={(row) => setSelectedMovement(row)}
        renderCard={(row) => (
          <div
            key={row.id}
            onClick={() => setSelectedMovement(row)}
            className="p-3 rounded-2xl border border-border/80 bg-card hover:border-primary/50 transition-all cursor-pointer flex flex-col justify-between gap-2 shadow-sm hover:shadow-md"
          >
            <div className="flex items-start justify-between gap-2">
              <RecordIdentityCell
                number={row.reference || (isRtl ? "غير مرقّم" : "Unnumbered")}
                date={row.dateOnly}
                timestamp={row.occurredAt}
                isRtl={isRtl}
                copyable={Boolean(row.reference)}
              />
              <Badge variant="outline" className="text-[10px]">
                {row.kindText}
              </Badge>
            </div>

            <p className="text-xs text-foreground font-medium line-clamp-2" title={row.description}>
              {row.description}
            </p>

            <div className="flex items-center justify-between text-xs pt-2 border-t border-border/50">
              <div className="flex items-center gap-1.5 text-muted-foreground truncate max-w-[140px]">
                {row.vesselType === "bank" ? (
                  <Building2 className="size-3.5 shrink-0" />
                ) : row.vesselType === "wallet" ? (
                  <CreditCard className="size-3.5 shrink-0" />
                ) : (
                  <Wallet className="size-3.5 shrink-0" />
                )}
                <span className="truncate">{row.vesselName}</span>
              </div>

              <div className="flex items-baseline gap-1 font-mono font-black">
                {row.debit > 0 ? (
                  <span className="text-emerald-600 dark:text-emerald-400">
                    +{formatSystemNumber(row.debit)}
                  </span>
                ) : (
                  <span className="text-rose-600 dark:text-rose-400">
                    -{formatSystemNumber(row.credit)}
                  </span>
                )}
                <span className="text-[10px] text-muted-foreground font-normal">
                  {currencySymbol}
                </span>
              </div>
            </div>
          </div>
        )}
      />

      {/* ─── نافذة تفاصيل الحركة المحددة ─── */}
      <Dialog
        open={Boolean(selectedMovement)}
        onOpenChange={(open) => !open && setSelectedMovement(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Eye className="size-5 text-primary" />
              {isRtl ? "تفاصيل حركة الخزينة" : "Movement Details"}
            </DialogTitle>
            <DialogDescription>
              {selectedMovement?.reference || (isRtl ? "حركة غير مرقّمة" : "Unnumbered movement")}
            </DialogDescription>
          </DialogHeader>

          {selectedMovement && (
            <div className="space-y-4 py-2 text-xs">
              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-muted/40 border border-border/50">
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    {isRtl ? "التاريخ والوقت:" : "Date:"}
                  </span>
                  <RecordIdentityCell
                    number={selectedMovement.reference || "—"}
                    date={selectedMovement.dateOnly}
                    timestamp={selectedMovement.occurredAt}
                    isRtl={isRtl}
                    copyable={Boolean(selectedMovement.reference)}
                  />
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    {isRtl ? "نوع الحركة:" : "Type:"}
                  </span>
                  <span className="font-semibold">{selectedMovement.kindText}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    {isRtl ? "وعاء التسوية:" : "Vessel:"}
                  </span>
                  <span className="font-semibold">{selectedMovement.vesselName}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    {isRtl ? "طريقة الدفع:" : "Method:"}
                  </span>
                  <span className="font-semibold">{selectedMovement.paymentMethod}</span>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-muted-foreground block text-[11px]">
                  {isRtl ? "البيان / الملاحظات:" : "Description:"}
                </span>
                <p className="p-2.5 rounded-lg bg-card border border-border text-foreground font-medium">
                  {selectedMovement.description}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-card border border-border">
                <div className="text-center">
                  <span className="text-[10px] text-muted-foreground block">
                    {isRtl ? "وارد (مدين)" : "Inflow"}
                  </span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-sm">
                    {selectedMovement.debit > 0 ? formatSystemNumber(selectedMovement.debit) : "-"}
                  </span>
                </div>
                <div className="text-center">
                  <span className="text-[10px] text-muted-foreground block">
                    {isRtl ? "صادر (دائن)" : "Outflow"}
                  </span>
                  <span className="font-mono font-bold text-rose-600 dark:text-rose-400 text-sm">
                    {selectedMovement.credit > 0
                      ? formatSystemNumber(selectedMovement.credit)
                      : "-"}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setSelectedMovement(null)}>
                  {isRtl ? "إغلاق" : "Close"}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const vId =
                      selectedMovement.vesselId !== "unassigned"
                        ? `?entityId=${selectedMovement.vesselId}`
                        : "";
                    navigate({ to: `/statements/cash${vId}` as never });
                  }}
                  className="gap-1.5"
                >
                  <FileSpreadsheet className="size-4" />
                  {isRtl ? "فتح في الكشف المالي" : "Open in Statement"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ─── سند قبض عميل (النموذج الموحد) ─── */}
      <VortexCollectionSheet
        open={receiptOpen}
        onOpenChange={(open) => {
          setReceiptOpen(open);
          if (!open) setReceiptCustomerId("");
        }}
        customer={receiptCustomer}
        presetVessel={vesselPreset}
        onSuccess={afterVoucher}
        partySelection={
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isRtl ? "العميل *" : "Customer *"}
            </label>
            <PartyPicker
              kind="customer"
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "اختر العميل" : "Select customer"}
              value={receiptCustomerId}
              onChange={setReceiptCustomerId}
              options={customers}
              className="w-full"
            />
          </div>
        }
      />

      {/* ─── سند صرف مورد (النموذج الموحد) ─── */}
      <SupplierPaymentVoucherDialog
        open={supplierPaymentOpen}
        onOpenChange={setSupplierPaymentOpen}
        supplier={null}
        suppliers={suppliers}
        presetVessel={vesselPreset}
        onSuccess={afterVoucher}
      />

      {/* ─── سند تحويل مالي بين الأوعية ─── */}
      <TreasuryTransferDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        initialFrom={
          selectedVessel
            ? selectedVessel.kind === "cashbox"
              ? `cashbox:${selectedVessel.id}`
              : `account:${selectedVessel.id}`
            : null
        }
        onSuccess={afterVoucher}
      />
    </div>
  );
}
