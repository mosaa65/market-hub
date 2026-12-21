/**
 * /treasury — الصناديق والخزينة: الأوعية المالية (صناديق، حسابات بنكية، محافظ)
 * وسجل ما دخل وخرج من كل وعاء، مع اختصارات السندات المعتمدة في النظام:
 * سند قبض عميل، سند صرف مورد، مصروف، وسند تحويل مالي بين الأوعية.
 */

import { createFileRoute, useNavigate, useRouterState, Outlet } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Wallet,
  Building2,
  CreditCard,
  RefreshCw,
  FileSpreadsheet,
  Eye,
  SlidersHorizontal,
  Layers,
  ArrowLeftRight,
  ArrowDownToLine,
  ArrowUpFromLine,
  Receipt,
  HandCoins,
  Scale,
} from "lucide-react";

import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
import { PartyPicker } from "@/components/commerce/party-picker";
import { VortexCollectionSheet } from "@/components/vortex-ui/finance/vortex-collection-sheet";
import { SupplierPaymentVoucherDialog } from "@/components/suppliers/supplier-payment-voucher-dialog";
import { isSystemCashSupplierName } from "@/components/contacts/supplier-form-dialog";
import { TreasuryTransferDialog } from "@/components/treasury/treasury-transfer-dialog";
import type { VoucherVesselPreset } from "@/components/vouchers/party-voucher-form";
import { supabase } from "@/integrations/supabase/client";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { VortexMetricCard } from "@/components/vortex-ui";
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

export const Route = createFileRoute("/_app/treasury")({
  head: () => ({ meta: [{ title: "الصناديق والخزينة | فورتيكس ERP" }] }),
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
  const { currencySymbol } = useCompanyCurrency();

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
  const [viewMode, setViewMode] = usePersistedViewMode("treasury-registers", "table");
  const colVis = useColumnVisibility("treasury-registers", TREASURY_REGISTERS_COLUMNS);
  const [selectedMovement, setSelectedMovement] = useState<TreasuryMovementRow | null>(null);

  // استعلام كشف الخزينة الموحد الشامل
  const {
    data: rawTreasuryData,
    isLoading: loadingMovements,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["treasury-registers-full", lang],
    queryFn: () => loadCashStatement(lang, CASH_ENTITY_ID),
    staleTime: 30_000,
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
          (exchangeRate !== 1 || currencyCode !== "YER")
            ? ` — ${money(originalAmount, currencyCode)} × ${formatSystemNumber(exchangeRate)} = ${money(Math.max(Number(entry.debit || 0), Number(entry.credit || 0)), "YER")}`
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
  }, [rawTreasuryData, cashboxes, allBankAndWalletAccounts, lang, isRtl]);

  // تطبيق الفلاتر والبحث والترتيب
  const filteredMovements = useMemo(() => {
    let result = [...movements];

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
  }, [movements, selectedVesselFilter, filters, query, sortKey]);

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

  const currencyBalances = useMemo(() => {
    const balances = new Map<string, number>();
    for (const movement of filteredMovements) {
      const code = movement.currencyCode?.trim().toUpperCase() || "YER";
      const amount = movement.originalAmount ?? movement.debit - movement.credit;
      balances.set(code, (balances.get(code) ?? 0) + amount);
    }
    return [...balances.entries()]
      .filter(([, balance]) => Math.abs(balance) > 0.005)
      .sort(([a], [b]) => a.localeCompare(b));
  }, [filteredMovements]);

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
  const selectedVessel = vessels.find((v) => v.vId === selectedVesselFilter) ?? null;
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

  const vesselIcon = (kind: "cashbox" | "bank" | "wallet") =>
    kind === "bank" ? (
      <Building2 className="size-5" />
    ) : kind === "wallet" ? (
      <CreditCard className="size-5" />
    ) : (
      <Wallet className="size-5" />
    );

  return (
    <div className="min-w-0 space-y-4 pb-12">
      {/* ─── الترويسة الموحدة وأزرار السندات ─── */}
      <div className="flex w-full flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">
              {isRtl ? "الصناديق والخزينة" : "Cashboxes & Treasury"}
            </h1>
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {toSystemDigits(String(vessels.length))}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {selectedVessel
              ? isRtl
                ? `السندات الجديدة ستُسجَّل على: ${selectedVessel.name}`
                : `New vouchers will use: ${selectedVessel.name}`
              : isRtl
                ? "الصناديق والحسابات البنكية والمحافظ، وسجل ما دخل وخرج من كل وعاء"
                : "Cashboxes, bank accounts and wallets with every inflow and outflow"}
          </p>
        </div>

        <div className="flex w-full flex-wrap items-center justify-end gap-2 lg:w-auto">
          <Button size="sm" className="gap-1.5" onClick={() => setReceiptOpen(true)}>
            <Receipt className="size-4" />
            {isRtl ? "سند قبض" : "Receipt"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() => setSupplierPaymentOpen(true)}
          >
            <HandCoins className="size-4" />
            {isRtl ? "سند صرف مورد" : "Supplier payment"}
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={openExpense}>
            <ArrowUpFromLine className="size-4" />
            {isRtl ? "مصروف" : "Expense"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() => setTransferOpen(true)}
          >
            <ArrowLeftRight className="size-4" />
            {isRtl ? "تحويل مالي" : "Transfer"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="size-9 p-0"
            title={isRtl ? "تحديث" : "Refresh"}
            onClick={() => refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={cn("size-4", isFetching && "animate-spin")} />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="size-9 p-0"
            title={isRtl ? "فتح الكشف التفصيلي" : "Open statement"}
            onClick={() => {
              const entityParam =
                selectedVesselFilter !== "all" ? `?entityId=${selectedVesselFilter}` : "";
              navigate({ to: `/statements/cash${entityParam}` as never });
            }}
          >
            <FileSpreadsheet className="size-4" />
          </Button>
        </div>
      </div>

      {/* ─── البطاقات الإجمالية (حسب التصفية الحالية) ─── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي الوارد" : "Total inflow"}
          value={totals.inflow}
          type="currency"
          currency={currencySymbol}
          icon={<ArrowDownToLine className="size-5" />}
          tone="success"
          loading={loadingMovements}
        />
        <VortexMetricCard
          title={isRtl ? "إجمالي الصادر" : "Total outflow"}
          value={totals.outflow}
          type="currency"
          currency={currencySymbol}
          icon={<ArrowUpFromLine className="size-5" />}
          tone="danger"
          loading={loadingMovements}
        />
        <VortexMetricCard
          title={isRtl ? "الصافي حسب السجل" : "Net per register"}
          value={totals.net}
          type="currency"
          currency={currencySymbol}
          icon={<Scale className="size-5" />}
          tone={totals.net >= 0 ? "info" : "warning"}
          loading={loadingMovements}
        />
        <VortexMetricCard
          title={isRtl ? "عدد الحركات" : "Movements"}
          value={totals.count}
          type="count"
          currency={false}
          icon={<Layers className="size-5" />}
          tone="default"
          loading={loadingMovements}
        />
      </div>

      {/* ─── الأوعية المالية: صندوق / حساب بنكي / محفظة ─── */}
      {currencyBalances.length > 0 && (
        <div className="rounded-2xl border border-border/60 bg-card/70 p-3 shadow-sm">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-foreground">
              {isRtl ? "الرصيد حسب العملة" : "Balance by currency"}
            </h2>
            <span className="text-[11px] text-muted-foreground">
              {isRtl ? "حسب الحركات المعروضة" : "Based on displayed movements"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {currencyBalances.map(([code, balance]) => (
              <div
                key={code}
                className="rounded-xl border border-border/60 bg-background px-3 py-2 text-center"
              >
                <div className="text-[11px] font-semibold text-muted-foreground">{code}</div>
                <div
                  className={cn("mt-0.5 text-base font-black", balance < 0 && "text-destructive")}
                >
                  {money(balance, code)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
            <SlidersHorizontal className="size-4 text-primary" />
            {isRtl ? "الأوعية المالية" : "Financial vessels"}
          </h2>
          {selectedVesselFilter !== "all" && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelectedVesselFilter("all")}
              className="h-7 text-xs text-primary"
            >
              {isRtl ? "عرض كل الأوعية" : "Show all"}
            </Button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {vessels.map((v) => {
            const stats = vesselStats.get(v.vId) ?? { inflow: 0, outflow: 0, count: 0 };
            const isSelected = selectedVesselFilter === v.vId;
            const kindText =
              v.kind === "cashbox"
                ? isRtl
                  ? "صندوق"
                  : "Cashbox"
                : v.kind === "bank"
                  ? isRtl
                    ? "حساب بنكي"
                    : "Bank"
                  : isRtl
                    ? "محفظة"
                    : "Wallet";
            return (
              <VortexMetricCard
                key={v.vId}
                title={v.name}
                value={stats.inflow - stats.outflow}
                type="currency"
                currency={currencySymbol}
                subtitle={
                  isRtl
                    ? `وارد ${formatSystemNumber(stats.inflow)} · صادر ${formatSystemNumber(stats.outflow)}`
                    : `In ${formatSystemNumber(stats.inflow)} · Out ${formatSystemNumber(stats.outflow)}`
                }
                badge={
                  v.isDefault
                    ? isRtl
                      ? `${kindText} · افتراضي`
                      : `${kindText} · Default`
                    : kindText
                }
                icon={vesselIcon(v.kind)}
                tone={v.kind === "cashbox" ? "success" : v.kind === "bank" ? "info" : "warning"}
                highlight={isSelected}
                loading={loadingMovements}
                className={cn("cursor-pointer transition", isSelected && "ring-2 ring-primary/60")}
                onClick={() => setSelectedVesselFilter(isSelected ? "all" : v.vId)}
              />
            );
          })}
        </div>
      </div>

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
