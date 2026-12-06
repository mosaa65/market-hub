/**
 * /treasury — سجل الحركات والكشوفات متعددة الأوعية.
 * الأرصدة والمؤشرات اليومية محجوبة إلى حين اعتماد دفتر الحركات والتحقق من مطابقته.
 */

import { createFileRoute, useNavigate, useRouterState, Outlet } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  Wallet,
  Building2,
  CreditCard,
  RefreshCw,
  FileSpreadsheet,
  Eye,
  SlidersHorizontal,
  Layers,
  FileText,
  ArrowLeftRight,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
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
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { toDateKey, todayKey } from "@/lib/time/business-date";

export const Route = createFileRoute("/_app/treasury")({
  head: () => ({ meta: [{ title: "السجلات والكشوفات — الصناديق والخزينة | فورتيكس ERP" }] }),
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
  reference: string;
  description: string;
  party: string;
  vesselId: string;
  vesselType: "cashbox" | "bank" | "wallet" | "unassigned";
  vesselName: string;
  paymentMethod: string;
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

        return {
          id: entry.id,
          occurredAt: entry.occurredAt,
          dateOnly: /^\d{4}-\d{2}-\d{2}$/.test(entry.occurredAt.trim())
            ? entry.occurredAt.trim()
            : toDateKey(new Date(entry.occurredAt)) || entry.occurredAt.slice(0, 10),
          kind: entry.kind,
          kindText: kindLabel(entry.kind as StatementEntryKind, "cash", lang),
          reference: entry.reference || entry.referenceId || "-",
          description: entry.description || "-",
          party,
          vesselId,
          vesselType,
          vesselName,
          paymentMethod: rawMethod ? paymentMethodLabel(rawMethod, isRtl ? "ar" : "en") : "-",
          debit: Number(entry.debit || 0),
          credit: Number(entry.credit || 0),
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
        { label: isRtl ? "مبيعات" : "Sales", value: "sale" },
        { label: isRtl ? "تحصيل عملاء" : "Customer payments", value: "payment" },
        { label: isRtl ? "سداد موردين" : "Supplier payments", value: "supplier_payment" },
        { label: isRtl ? "مصروفات" : "Expenses", value: "expense" },
        { label: isRtl ? "أرصدة افتتاحية" : "Opening balances", value: "opening_balance" },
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
      key: "occurredAt",
      header: isRtl ? "التاريخ والوقت" : "Date & Time",
      cell: (row) => (
        <div className="flex flex-col text-xs font-mono">
          <span className="font-semibold text-foreground">
            {row.occurredAt ? row.occurredAt.replace("T", " ").slice(0, 16) : "-"}
          </span>
        </div>
      ),
    },
    {
      key: "reference",
      header: isRtl ? "رقم المرجع / السند" : "Reference",
      cell: (row) => (
        <span className="font-mono text-xs font-bold text-primary">{row.reference}</span>
      ),
    },
    {
      key: "kind",
      header: isRtl ? "نوع العملية" : "Type",
      cell: (row) => {
        let badgeColor = "bg-muted text-muted-foreground";
        if (row.kind === "sale" || row.kind === "payment") {
          badgeColor =
            "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/20";
        } else if (row.kind === "expense" || row.kind === "supplier_payment") {
          badgeColor = "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/20";
        } else if (row.kind === "opening_balance") {
          badgeColor = "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/20";
        }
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
          {row.debit > 0 ? `+${formatSystemNumber(row.debit, { decimals: 2 })}` : "-"}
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
          {row.credit > 0 ? `-${formatSystemNumber(row.credit, { decimals: 2 })}` : "-"}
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

  return (
    <div className="flex flex-col gap-6 p-4 md:p-8 max-w-7xl mx-auto w-full">
      {/* ─── الترويسة الرئيسية ─── */}
      <PageHeader
        title={isRtl ? "السجلات والكشوفات — الصناديق والخزينة" : "Cashbox & Treasury Registers"}
        subtitle={
          isRtl
            ? "متابعة أرصدة وحركات الصناديق النقدية والحسابات البنكية والمحافظ الإلكترونية بدقة دمج متكاملة"
            : "Monitor cashbox, bank, and wallet balances with unified multi-vessel running ledger"
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isFetching}
              className="gap-2"
            >
              <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
              {isRtl ? "تحديث" : "Refresh"}
            </Button>

            <Button
              size="sm"
              className="gap-2"
              onClick={() => {
                const entityParam =
                  selectedVesselFilter !== "all" ? `?entityId=${selectedVesselFilter}` : "";
                navigate({ to: `/statements/cash${entityParam}` as never });
              }}
            >
              <FileSpreadsheet className="size-4" />
              {isRtl ? "فتح الكشف التفصيلي" : "Open Statement"}
            </Button>
          </div>
        }
      />

      {/* ─── مجموعة الصناديق والخزينة ─── */}
      <div className="flex items-center gap-2 border-b border-border pb-3 flex-wrap">
        <button
          type="button"
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold bg-primary text-primary-foreground shadow-sm transition-all"
        >
          <Wallet className="size-4" />
          {isRtl ? "السجلات والكشوفات" : "Registers & Statements"}
        </button>

        <button
          type="button"
          onClick={() => navigate({ to: "/treasury/vouchers" as never })}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground transition-all border border-border/50"
        >
          <FileText className="size-4" />
          {isRtl ? "سندات القبض والصرف" : "Receipt & Payment Vouchers"}
        </button>

        <button
          type="button"
          onClick={() => navigate({ to: "/transfers" as never })}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground transition-all border border-border/50"
        >
          <ArrowLeftRight className="size-4" />
          {isRtl ? "التحويلات المالية" : "Transfers"}
        </button>
      </div>

      {/* لا تُعرض أرصدة أو مؤشرات يومية قبل اعتماد دفتر الحركات ومطابقته. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي الحركات" : "Total Movements"}
          value={movements.length}
          subtitle={isRtl ? "حركات مسجلة بالنظام" : "Recorded movements"}
          type="count"
          currency={false}
          icon={<Layers className="size-5" />}
          tone="info"
        />
      </div>

      {/* ─── بطاقات الأوعية النقدية والبنكية (الصناديق والبنوك والمحافظ) ─── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-foreground flex items-center gap-2">
            <SlidersHorizontal className="size-4 text-primary" />
            {isRtl ? "الأوعية المالية" : "Financial Vessels"}
          </h2>
          {selectedVesselFilter !== "all" && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelectedVesselFilter("all")}
              className="text-xs text-primary"
            >
              {isRtl ? "إلغاء التحديد وعرض الكل" : "Reset & Show All"}
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* خيار عرض كل الأوعية */}
          <div
            onClick={() => setSelectedVesselFilter("all")}
            role="button"
            tabIndex={0}
            className={`p-4 rounded-2xl border transition-all cursor-pointer ${
              selectedVesselFilter === "all"
                ? "border-primary bg-primary/5 shadow-md shadow-primary/5"
                : "border-border/70 bg-card hover:border-border"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">
                {isRtl ? "كافة الصناديق والبنوك" : "All vessels"}
              </span>
              <Layers className="size-4 text-primary" />
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {isRtl ? `${movements.length} حركة مسجلة` : `${movements.length} movements`}
            </div>
          </div>

          {/* بطاقات الصناديق النقدية */}
          {activeCashboxes.map((box) => {
            const vId = treasuryEntityId("cashbox", box.id);
            const isSelected = selectedVesselFilter === vId;
            return (
              <div
                key={box.id}
                onClick={() => setSelectedVesselFilter(isSelected ? "all" : vId)}
                role="button"
                tabIndex={0}
                className={`p-4 rounded-2xl border transition-all cursor-pointer ${
                  isSelected
                    ? "border-primary bg-primary/5 shadow-md shadow-primary/5"
                    : "border-border/70 bg-card hover:border-border"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 truncate">
                    <Wallet className="size-4 text-emerald-600 shrink-0" />
                    <span className="text-xs font-bold text-foreground truncate">
                      {isRtl ? box.name_ar : box.name_en || box.name_ar}
                    </span>
                  </div>
                  {box.is_default && (
                    <Badge
                      variant="secondary"
                      className="text-[9px] px-1.5 py-0 font-bold shrink-0"
                    >
                      {isRtl ? "افتراضي" : "Default"}
                    </Badge>
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{box.code}</span>
                  <span className="text-primary font-semibold hover:underline">
                    {isSelected
                      ? isRtl
                        ? "محدد حالياً"
                        : "Selected"
                      : isRtl
                        ? "تصفية السجل"
                        : "Filter"}
                  </span>
                </div>
              </div>
            );
          })}

          {/* بطاقات الحسابات البنكية */}
          {banks.map((acc) => {
            const vId = treasuryEntityId("account", acc.id);
            const isSelected = selectedVesselFilter === vId;
            return (
              <div
                key={acc.id}
                onClick={() => setSelectedVesselFilter(isSelected ? "all" : vId)}
                role="button"
                tabIndex={0}
                className={`p-4 rounded-2xl border transition-all cursor-pointer ${
                  isSelected
                    ? "border-primary bg-primary/5 shadow-md shadow-primary/5"
                    : "border-border/70 bg-card hover:border-border"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 truncate">
                    <Building2 className="size-4 text-sky-600 shrink-0" />
                    <span className="text-xs font-bold text-foreground truncate">
                      {isRtl ? acc.name_ar : acc.name_en || acc.name_ar}
                    </span>
                  </div>
                  <Badge variant="outline" className="text-[9px] px-1.5 py-0 font-medium shrink-0">
                    {isRtl ? "بنك" : "Bank"}
                  </Badge>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{isRtl ? "حساب مصرفي" : "Bank account"}</span>
                  <span className="text-primary font-semibold hover:underline">
                    {isSelected
                      ? isRtl
                        ? "محدد حالياً"
                        : "Selected"
                      : isRtl
                        ? "تصفية السجل"
                        : "Filter"}
                  </span>
                </div>
              </div>
            );
          })}

          {/* بطاقات المحافظ الإلكترونية */}
          {wallets.map((wallet) => {
            const vId = treasuryEntityId("account", wallet.id);
            const isSelected = selectedVesselFilter === vId;
            return (
              <div
                key={wallet.id}
                onClick={() => setSelectedVesselFilter(isSelected ? "all" : vId)}
                role="button"
                tabIndex={0}
                className={`p-4 rounded-2xl border transition-all cursor-pointer ${
                  isSelected
                    ? "border-primary bg-primary/5 shadow-md shadow-primary/5"
                    : "border-border/70 bg-card hover:border-border"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 truncate">
                    <CreditCard className="size-4 text-purple-600 shrink-0" />
                    <span className="text-xs font-bold text-foreground truncate">
                      {isRtl ? wallet.name_ar : wallet.name_en || wallet.name_ar}
                    </span>
                  </div>
                  <Badge
                    variant="outline"
                    className="text-[9px] px-1.5 py-0 font-medium shrink-0 bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/20"
                  >
                    {isRtl ? "محفظة" : "Wallet"}
                  </Badge>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{paymentMethodLabel("wallet", isRtl ? "ar" : "en")}</span>
                  <span className="text-primary font-semibold hover:underline">
                    {isSelected
                      ? isRtl
                        ? "محدد حالياً"
                        : "Selected"
                      : isRtl
                        ? "تصفية السجل"
                        : "Filter"}
                  </span>
                </div>
              </div>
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
            className="p-4 rounded-2xl border border-border/80 bg-card hover:border-primary/50 transition-all cursor-pointer flex flex-col justify-between gap-3 shadow-sm hover:shadow-md"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-mono text-xs font-bold text-primary">{row.reference}</span>
                <span className="text-[11px] font-mono text-muted-foreground">
                  {row.occurredAt.replace("T", " ").slice(0, 16)}
                </span>
              </div>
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
                    +{formatSystemNumber(row.debit, { decimals: 2 })}
                  </span>
                ) : (
                  <span className="text-rose-600 dark:text-rose-400">
                    -{formatSystemNumber(row.credit, { decimals: 2 })}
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
            <DialogDescription>{selectedMovement?.reference}</DialogDescription>
          </DialogHeader>

          {selectedMovement && (
            <div className="space-y-4 py-2 text-xs">
              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-muted/40 border border-border/50">
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    {isRtl ? "التاريخ والوقت:" : "Date:"}
                  </span>
                  <span className="font-mono font-semibold">
                    {selectedMovement.occurredAt.replace("T", " ")}
                  </span>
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
                    {selectedMovement.debit > 0
                      ? formatSystemNumber(selectedMovement.debit, { decimals: 2 })
                      : "-"}
                  </span>
                </div>
                <div className="text-center">
                  <span className="text-[10px] text-muted-foreground block">
                    {isRtl ? "صادر (دائن)" : "Outflow"}
                  </span>
                  <span className="font-mono font-bold text-rose-600 dark:text-rose-400 text-sm">
                    {selectedMovement.credit > 0
                      ? formatSystemNumber(selectedMovement.credit, { decimals: 2 })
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
    </div>
  );
}
