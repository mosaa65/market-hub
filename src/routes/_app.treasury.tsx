/**
 * /treasury — الصناديق والخزينة.
 *
 * ثلاثة تبويبات فوق شريط الأرصدة الرسمية:
 *   - السجل: كل ما دخل وخرج من الأوعية من دفتر الأستاذ، يُجلب من الخادم
 *     بصفحات من 50 سطراً مع بحث وفلاتر (الوعاء، نوعه، العملة، المصدر،
 *     الاتجاه، الفترة). الإجماليات من ملخص خادمي على كامل السطور المطابقة.
 *   - الأوعية: رصيد كل صندوق/بنك/محفظة بكل عملة يحملها (Y11) ونشاطه.
 *   - العملات: رصيد كل عملة وتوزيعه على الأوعية.
 *
 * تحديث لحظي: أي قيد جديد أو معدّل (قبض، صرف، تحويل، بيع نقدي…) من أي
 * جهاز يبطل الكاش فيعاد الجلب بهدوء مع إبقاء البيانات الظاهرة.
 */

import { createFileRoute, useNavigate, useRouterState, Outlet } from "@tanstack/react-router";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Coins,
  Eye,
  FileSpreadsheet,
  ListOrdered,
  Vault,
} from "lucide-react";

import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
import { PartyPicker } from "@/components/commerce/party-picker";
import { VortexCollectionSheet } from "@/components/vortex-ui/finance/vortex-collection-sheet";
import { SupplierPaymentVoucherDialog } from "@/components/suppliers/supplier-payment-voucher-dialog";
import { isSystemCashSupplierName } from "@/components/contacts/supplier-form-dialog";
import { TreasuryTransferDialog } from "@/components/treasury/treasury-transfer-dialog";
import type { VoucherVesselPreset } from "@/components/vouchers/party-voucher-form";
import { supabase } from "@/integrations/supabase/client";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useCurrencies } from "@/hooks/use-currencies";
import {
  TreasuryOverview,
  type TreasuryCurrencyBalance,
} from "@/components/treasury/treasury-overview";
import {
  TreasuryCurrenciesBoard,
  TreasuryVesselsBoard,
  vesselTypeLabel,
  type TreasuryBoardVessel,
} from "@/components/treasury/treasury-boards";
import { CurrencyBadge, SourceGroupIcon, VesselDot } from "@/components/treasury/treasury-visuals";
import { RecordsView } from "@/components/ui/records-view";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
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
import { treasuryEntityId } from "@/lib/statements/adapters/cash";
import { money } from "@/lib/format";
import { journalSourceLabel } from "@/lib/accounting/journal-source-labels";
import { decodeMultiValue, encodeMultiValue } from "@/lib/records/multi-value";
import {
  groupLedgerByVessel,
  ledgerCurrencyTotals,
  vesselInBranch,
  type LedgerVesselSummary,
} from "@/lib/treasury/ledger-reconciliation";
import {
  useVesselLedgerBalances,
  VESSEL_LEDGER_BALANCES_KEY,
} from "@/hooks/use-vessel-ledger-balances";
import {
  fetchTreasuryRegisterPage,
  fetchTreasuryRegisterSummary,
  rawVesselId,
  registerRowEntityId,
  sourceGroupLabel,
  TREASURY_REGISTER_KEY,
  TREASURY_REGISTER_PAGE_SIZE,
  TREASURY_SOURCE_GROUPS,
  type TreasuryDirection,
  type TreasuryRegisterParams,
  type TreasuryRegisterRow,
  type TreasurySort,
  type TreasurySourceGroup,
  type TreasuryVesselFlow,
  type TreasuryVesselType,
} from "@/lib/treasury/register-api";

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

type TreasuryTab = "register" | "vessels" | "currencies";

/** يؤخر قيمة البحث حتى يتوقف المستخدم عن الكتابة (لا طلب لكل حرف). */
function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

const REALTIME_TABLES = [
  "journal_entries",
  "journal_lines",
  "cashboxes",
  "company_bank_accounts",
] as const;

export function TreasuryRegistersPage() {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const navigate = useNavigate();
  const { currencyCode: baseCurrencyCode } = useCompanyCurrency();

  const { cashboxes, activeCashboxes, isLoading: loadingCashboxes } = useCashboxes();
  const {
    accounts: allBankAndWalletAccounts,
    banks,
    wallets,
    isLoading: loadingBanks,
  } = useCompanyBankAccounts();
  const { currencies: systemCurrencies } = useCurrencies();

  const [tab, setTab] = useState<TreasuryTab>("register");
  const [query, setQuery] = useState("");
  const search = useDebounced(query.trim(), 300);
  const [filters, setFilters] = useState<FilterValues>({});
  const [direction, setDirection] = useState<TreasuryDirection>("all");
  const [sortKey, setSortKey] = useState<TreasurySort>("date_desc");
  /** الوعاء الذي تُسجَّل عليه السندات الجديدة (اختيار صريح من تبويب الأوعية). */
  const [presetVesselId, setPresetVesselId] = useState<string | null>(null);
  /** E9: فلتر الفرع (بُعد تقارير، D9). الأوعية بلا فرع مشتركة وتظهر دائماً. */
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [viewMode, setViewMode] = usePersistedViewMode("treasury-registers", "table");
  const colVis = useColumnVisibility("treasury-registers", TREASURY_REGISTERS_COLUMNS);
  const [selectedRow, setSelectedRow] = useState<TreasuryRegisterRow | null>(null);

  const base = (baseCurrencyCode || "YER").toUpperCase();

  /* ─── الأوعية (للفلاتر والتبويبات والسندات) ─── */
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
        branchId: box.branch_id ?? null,
        brandKey: null as string | null,
        currencyCode: box.currency_code ?? null,
      })),
      ...banks.map((acc) => ({
        vId: treasuryEntityId("account", acc.id),
        kind: "bank" as const,
        id: acc.id,
        name: isRtl ? acc.name_ar : acc.name_en || acc.name_ar,
        code: acc.account?.code ?? acc.bank_name ?? "",
        accountId: acc.account_id ?? null,
        isDefault: acc.is_default,
        branchId: acc.branch_id ?? null,
        brandKey: acc.brand_key ?? null,
        currencyCode: acc.currency_code ?? acc.currency ?? null,
      })),
      ...wallets.map((w) => ({
        vId: treasuryEntityId("account", w.id),
        kind: "wallet" as const,
        id: w.id,
        name: isRtl ? w.name_ar : w.name_en || w.name_ar,
        code: w.account?.code ?? "",
        accountId: w.account_id ?? null,
        isDefault: w.is_default,
        branchId: w.branch_id ?? null,
        brandKey: w.brand_key ?? null,
        currencyCode: w.currency_code ?? w.currency ?? null,
      })),
    ],
    [activeCashboxes, banks, wallets, isRtl],
  );
  const branchVessels = useMemo(
    () => vessels.filter((v) => vesselInBranch(v.branchId, branchFilter)),
    [vessels, branchFilter],
  );
  const boardVessels: TreasuryBoardVessel[] = useMemo(
    () =>
      branchVessels.map((v) => ({
        vId: v.vId,
        rawId: v.id,
        type: v.kind,
        name: v.name,
        code: v.code,
        isDefault: v.isDefault,
        brandKey: v.brandKey,
        currencyCode: v.currencyCode,
      })),
    [branchVessels],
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

  /* ─── الأرصدة الرسمية (Y11) ─── */
  const ledgerQuery = useVesselLedgerBalances(branchFilter);
  const ledgerByVessel = useMemo(
    () =>
      ledgerQuery.data
        ? groupLedgerByVessel(
            ledgerQuery.data.balances,
            ledgerQuery.data.baseCurrency || base,
            treasuryEntityId,
          )
        : new Map<string, LedgerVesselSummary>(),
    [ledgerQuery.data, base],
  );
  const ledgerBase = (ledgerQuery.data?.baseCurrency || base).toUpperCase();
  const currencyBalances: TreasuryCurrencyBalance[] = useMemo(() => {
    if (!ledgerQuery.data) return [];
    const holders = new Map<string, number>();
    for (const summary of ledgerByVessel.values())
      for (const c of summary.currencies)
        if (Math.abs(c.originalBalance) > 0.005)
          holders.set(c.currencyCode, (holders.get(c.currencyCode) ?? 0) + 1);
    return ledgerCurrencyTotals(ledgerQuery.data.totalsByCurrency, ledgerBase).map((t) => ({
      currencyCode: t.currencyCode,
      originalBalance: Number(t.originalBalance),
      bookValueBase: Number(t.bookValueBase),
      currentValueBase: t.currentValueBase == null ? null : Number(t.currentValueBase),
      vesselCount: holders.get(t.currencyCode) ?? 0,
    }));
  }, [ledgerQuery.data, ledgerByVessel, ledgerBase]);

  /* ─── فلاتر السجل → معاملات الخادم ─── */
  const vesselFilterIds = decodeMultiValue(filters.vessel);
  const typeFilter = decodeMultiValue(filters.vesselType) as TreasuryVesselType[];
  const currencyFilter = decodeMultiValue(filters.currency);
  const sourceFilter = decodeMultiValue(filters.source) as TreasurySourceGroup[];
  const dateFilter =
    filters.date && typeof filters.date === "object"
      ? (filters.date as { from?: string; to?: string })
      : null;

  const baseParams: TreasuryRegisterParams = useMemo(
    () => ({
      vesselIds: vesselFilterIds.map(rawVesselId),
      vesselTypes: typeFilter,
      currencyCodes: currencyFilter,
      sourceGroups: sourceFilter,
      from: dateFilter?.from || null,
      to: dateFilter?.to || null,
      branchId: branchFilter,
      search,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      filters.vessel,
      filters.vesselType,
      filters.currency,
      filters.source,
      dateFilter?.from,
      dateFilter?.to,
      branchFilter,
      search,
    ],
  );
  const pageParams = useMemo(() => ({ ...baseParams, direction }), [baseParams, direction]);

  const registerQuery = useInfiniteQuery({
    queryKey: [TREASURY_REGISTER_KEY, "page", pageParams, sortKey],
    queryFn: ({ pageParam = 0 }) =>
      fetchTreasuryRegisterPage(pageParams, sortKey, pageParam as number),
    getNextPageParam: (lastPage, pages) => (lastPage.hasMore ? pages.length : undefined),
    initialPageParam: 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const rows = useMemo(
    () => registerQuery.data?.pages.flatMap((page) => page.rows) ?? [],
    [registerQuery.data],
  );

  // الملخص بلا فلتر الاتجاه حتى تعرض شرائح «وارد/صادر» عدّاديها معاً.
  const summaryQuery = useQuery({
    queryKey: [TREASURY_REGISTER_KEY, "summary", baseParams],
    queryFn: () => fetchTreasuryRegisterSummary(baseParams),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const summary = summaryQuery.data;

  // نشاط كل وعاء وكل عملة على كامل السجل (للتبويبين) — بلا فلاتر السجل.
  const activityQuery = useQuery({
    queryKey: [TREASURY_REGISTER_KEY, "activity", branchFilter],
    queryFn: () => fetchTreasuryRegisterSummary({ branchId: branchFilter }),
    enabled: tab !== "register",
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  const vesselActivity = useMemo(() => {
    const map = new Map<string, TreasuryVesselFlow>();
    for (const v of activityQuery.data?.by_vessel ?? []) map.set(v.vessel_id, v);
    return map;
  }, [activityQuery.data]);

  useRealtimeInvalidate("treasury", REALTIME_TABLES, [
    [TREASURY_REGISTER_KEY],
    [VESSEL_LEDGER_BALANCES_KEY],
  ]);

  const refetch = useCallback(() => {
    void registerQuery.refetch();
    void summaryQuery.refetch();
    void ledgerQuery.refetch();
    if (tab !== "register") void activityQuery.refetch();
  }, [registerQuery, summaryQuery, ledgerQuery, activityQuery, tab]);

  /* ─── تعيين فلتر واحد من خارج شريط الأدوات ─── */
  const setSingleFilter = (key: "vessel" | "currency", value: string | null) =>
    setFilters((prev) => ({ ...prev, [key]: value ? encodeMultiValue([value]) : undefined }));
  const activeCurrency = currencyFilter.length === 1 ? currencyFilter[0] : null;

  /* ─── الوعاء الذي تُسجَّل عليه السندات ─── */
  const presetId = presetVesselId ?? (vesselFilterIds.length === 1 ? vesselFilterIds[0] : null);
  const selectedVessel = branchVessels.find((v) => v.vId === presetId) ?? null;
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

  const openStatement = (vId?: string | null) =>
    navigate({ to: `/statements/cash${vId ? `?entityId=${vId}` : ""}` as never });

  /* ─── تعريف الفلاتر ─── */
  const currencyOptions = useMemo(() => {
    const codes = new Set<string>();
    for (const c of systemCurrencies) if (c.is_active) codes.add(c.code.toUpperCase());
    for (const b of currencyBalances) codes.add(b.currencyCode);
    const names = new Map(
      systemCurrencies.map((c) => [c.code.toUpperCase(), isRtl ? c.name_ar : c.name_en]),
    );
    const held = new Map(currencyBalances.map((b) => [b.currencyCode, b]));
    return [...codes]
      .sort((a, b) => (a === ledgerBase ? -1 : b === ledgerBase ? 1 : a.localeCompare(b)))
      .map((code) => ({
        value: code,
        label: `${code}${names.get(code) ? ` — ${names.get(code)}` : ""}`,
        description: held.get(code)
          ? `${isRtl ? "الرصيد" : "Balance"} ${money(held.get(code)!.originalBalance, code)}`
          : isRtl
            ? "لا رصيد حالياً"
            : "No balance",
        icon: <CurrencyBadge code={code} size="sm" />,
      }));
  }, [systemCurrencies, currencyBalances, ledgerBase, isRtl]);

  const filterDefinitions: FilterDefinition[] = [
    { key: "date", label: isRtl ? "الفترة (تاريخ القيد)" : "Date range", type: "date-range" },
    {
      key: "vessel",
      label: isRtl ? "الوعاء المالي" : "Vessel",
      type: "multi-select",
      options: branchVessels.map((v) => ({
        value: v.vId,
        label: v.name,
        description: vesselTypeLabel(v.kind, isRtl),
        icon: <VesselDot type={v.kind} name={v.name} brandKey={v.brandKey} className="!size-6" />,
        group: vesselTypeLabel(v.kind, isRtl),
      })),
    },
    {
      key: "vesselType",
      label: isRtl ? "نوع الوعاء" : "Vessel type",
      type: "multi-select",
      options: (["cashbox", "bank", "wallet"] as const).map((t) => ({
        value: t,
        label: vesselTypeLabel(t, isRtl),
        icon: <VesselDot type={t} className="!size-6" />,
      })),
    },
    {
      key: "currency",
      label: isRtl ? "العملة" : "Currency",
      type: "multi-select",
      options: currencyOptions,
    },
    {
      key: "source",
      label: isRtl ? "مصدر الحركة" : "Source",
      type: "multi-select",
      options: TREASURY_SOURCE_GROUPS.map((g) => ({
        value: g,
        label: sourceGroupLabel(g, isRtl),
        icon: <SourceGroupIcon group={g} size="sm" />,
      })),
    },
  ];

  const sortOptions: SortOption[] = [
    { label: isRtl ? "الأحدث أولاً" : "Newest first", value: "date_desc" },
    { label: isRtl ? "الأقدم أولاً" : "Oldest first", value: "date_asc" },
    { label: isRtl ? "الأعلى قيمة" : "Highest amount", value: "amount_desc" },
    { label: isRtl ? "الأقل قيمة" : "Lowest amount", value: "amount_asc" },
  ];

  /* ─── عرض المبلغ بالعملة الأصلية + المعادل الأساسي ─── */
  const amountOf = (row: TreasuryRegisterRow) => {
    const inflow = row.debit > 0 || row.original_debit > 0;
    const original = inflow ? row.original_debit || row.debit : row.original_credit || row.credit;
    const baseAmount = inflow ? row.debit : row.credit;
    return { inflow, original, baseAmount, foreign: row.currency_code !== ledgerBase };
  };

  const AmountCell = ({
    row,
    align = "end",
  }: {
    row: TreasuryRegisterRow;
    align?: "end" | "start";
  }) => {
    const a = amountOf(row);
    return (
      <div className={cn("leading-tight", align === "end" ? "text-end" : "text-start")}>
        <span
          className={cn(
            "inline-flex items-center gap-1 font-mono text-sm font-black tabular-nums",
            a.inflow
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400",
          )}
        >
          {a.inflow ? (
            <ArrowDownLeft className="size-3.5" />
          ) : (
            <ArrowUpRight className="size-3.5" />
          )}
          {formatSystemNumber(a.original)}
          <span className="text-[10px] font-bold text-muted-foreground">{row.currency_code}</span>
        </span>
        {a.foreign && (
          <span className="block font-mono text-[10px] text-muted-foreground tabular-nums">
            ≈ {money(a.baseAmount, ledgerBase)} · {isRtl ? "سعر" : "rate"}{" "}
            {formatSystemNumber(row.exchange_rate)}
          </span>
        )}
      </div>
    );
  };

  const partyOf = (row: TreasuryRegisterRow) => {
    if (row.counter_vessel_name)
      return {
        text: `${row.debit > 0 ? (isRtl ? "من" : "From") : isRtl ? "إلى" : "To"} ${row.counter_vessel_name}`,
        transfer: true,
      };
    return { text: row.party_name || "", transfer: false };
  };

  const statementLabel = (row: TreasuryRegisterRow) =>
    journalSourceLabel(row.source_type, lang, row.memo);

  const columns: DataTableColumn<TreasuryRegisterRow>[] = [
    {
      key: "reference",
      header: isRtl ? "القيد والتاريخ" : "Entry & date",
      cell: (row) => (
        <RecordIdentityCell
          number={row.entry_number || (isRtl ? "غير مرقّم" : "Unnumbered")}
          date={row.entry_date}
          timestamp={row.created_at}
          isRtl={isRtl}
          copyable={Boolean(row.entry_number)}
        />
      ),
    },
    {
      key: "kind",
      header: isRtl ? "العملية والبيان" : "Operation",
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2">
          <SourceGroupIcon group={row.source_group} />
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 truncate text-xs font-bold">
              <span className="truncate">{statementLabel(row)}</span>
              {row.entry_status === "REVERSED" && (
                <Badge
                  variant="outline"
                  className="border-rose-500/30 px-1.5 py-0 text-[9px] text-rose-600"
                >
                  {isRtl ? "معكوس" : "Reversed"}
                </Badge>
              )}
            </p>
            <p
              className="max-w-[16rem] truncate text-[11px] text-muted-foreground"
              title={row.line_memo || row.memo || ""}
            >
              {row.line_memo || row.memo || "—"}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "party",
      header: isRtl ? "الطرف المقابل" : "Counterparty",
      cell: (row) => {
        const p = partyOf(row);
        return p.text ? (
          <span
            className={cn(
              "inline-flex max-w-[11rem] items-center gap-1 truncate text-xs font-medium",
              p.transfer && "text-violet-700 dark:text-violet-300",
            )}
            title={p.text}
          >
            {p.transfer && <ArrowLeftRight className="size-3 shrink-0" />}
            <span className="truncate">{p.text}</span>
          </span>
        ) : (
          <span className="text-xs text-muted-foreground/50">—</span>
        );
      },
    },
    {
      key: "vessel",
      header: isRtl ? "الوعاء" : "Vessel",
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2">
          <VesselDot type={row.vessel_type} name={row.vessel_name} />
          <span className="max-w-[9rem] truncate text-xs font-semibold" title={row.vessel_name}>
            {row.vessel_name}
          </span>
        </div>
      ),
    },
    {
      key: "amount",
      header: isRtl ? "المبلغ" : "Amount",
      cell: (row) => <AmountCell row={row} />,
    },
    {
      key: "actions",
      header: "",
      cell: (row) => (
        <Button
          variant="ghost"
          size="sm"
          className="size-8 rounded-full p-0"
          title={isRtl ? "تفاصيل الحركة" : "Movement details"}
          aria-label={isRtl ? "تفاصيل الحركة" : "Movement details"}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedRow(row);
          }}
        >
          <Eye className="size-4" />
        </Button>
      ),
    },
  ];
  const visibleColumns = columns.filter((c) => colVis.visibility[c.key] !== false);

  /* ─── ملخص السجل (كامل السطور المطابقة) ─── */
  const transfersFlow = summary?.by_group.find((g) => g.group === "transfer");
  const netBase = (summary?.inflow_base ?? 0) - (summary?.outflow_base ?? 0);
  const totalCount = summary
    ? direction === "in"
      ? summary.inflow_count
      : direction === "out"
        ? summary.outflow_count
        : summary.count
    : undefined;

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

  const tabItems = [
    {
      value: "register" as const,
      label: isRtl ? "سجل الحركات" : "Register",
      icon: <ListOrdered className="size-4" />,
      badge: summary ? toSystemDigits(summary.count) : undefined,
    },
    {
      value: "vessels" as const,
      label: isRtl ? "الأوعية" : "Vessels",
      icon: <Vault className="size-4" />,
      badge: toSystemDigits(boardVessels.length),
    },
    {
      value: "currencies" as const,
      label: isRtl ? "العملات" : "Currencies",
      icon: <Coins className="size-4" />,
      badge: toSystemDigits(currencyBalances.length),
    },
  ];

  const vesselsLoading = loadingCashboxes || loadingBanks;

  return (
    <div className="min-w-0 space-y-4 pb-12">
      <TreasuryOverview
        isRtl={isRtl}
        baseCurrency={ledgerBase}
        presetVesselName={selectedVessel?.name ?? null}
        balances={currencyBalances}
        totalBase={ledgerQuery.data ? Number(ledgerQuery.data.totalBookValueBase ?? 0) : null}
        totalCurrentBase={
          ledgerQuery.data?.totalCurrentValueBase == null
            ? null
            : Number(ledgerQuery.data.totalCurrentValueBase)
        }
        asOf={ledgerQuery.data?.asOf ?? null}
        ledgerError={ledgerQuery.isError}
        loading={ledgerQuery.isLoading}
        refreshing={
          (registerQuery.isFetching && !registerQuery.isFetchingNextPage) ||
          summaryQuery.isFetching ||
          ledgerQuery.isFetching
        }
        activeCurrency={activeCurrency}
        onCurrencyClick={(code) =>
          setSingleFilter("currency", activeCurrency === code ? null : code)
        }
        branchOptions={branchOptions}
        branchId={branchFilter}
        onBranchChange={setBranchFilter}
        onReceipt={() => {
          setReceiptCustomerId("");
          setReceiptOpen(true);
        }}
        onSupplierPayment={() => setSupplierPaymentOpen(true)}
        onExpense={openExpense}
        onTransfer={() => setTransferOpen(true)}
        onRefresh={refetch}
        onStatement={() => openStatement(presetId)}
      />

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={tabItems}
        ariaLabel={isRtl ? "أقسام الخزينة" : "Treasury sections"}
      />

      {tab === "register" && (
        <div className="space-y-3">
          {/* ملخص كامل النتائج المطابقة — لا يعتمد على الصفحات المحمّلة */}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[
              {
                label: isRtl ? "إجمالي الوارد" : "Total inflow",
                value: summary ? money(summary.inflow_base, ledgerBase) : null,
                hint: summary
                  ? `${toSystemDigits(summary.inflow_count)} ${isRtl ? "حركة" : "moves"}`
                  : "",
                tone: "text-emerald-600 dark:text-emerald-400",
                icon: <ArrowDownLeft className="size-4" />,
              },
              {
                label: isRtl ? "إجمالي الصادر" : "Total outflow",
                value: summary ? money(summary.outflow_base, ledgerBase) : null,
                hint: summary
                  ? `${toSystemDigits(summary.outflow_count)} ${isRtl ? "حركة" : "moves"}`
                  : "",
                tone: "text-rose-600 dark:text-rose-400",
                icon: <ArrowUpRight className="size-4" />,
              },
              {
                label: isRtl ? "صافي الحركة" : "Net movement",
                value: summary ? money(netBase, ledgerBase) : null,
                hint:
                  summary?.first_date && summary.last_date
                    ? `${toSystemDigits(summary.first_date)} ← ${toSystemDigits(summary.last_date)}`
                    : "",
                tone: netBase >= 0 ? "text-foreground" : "text-rose-600 dark:text-rose-400",
                icon: <ListOrdered className="size-4" />,
              },
              {
                label: isRtl ? "تحويلات بين الأوعية" : "Internal transfers",
                value: summary ? toSystemDigits(transfersFlow?.count ?? 0) : null,
                hint: transfersFlow
                  ? isRtl
                    ? "لا تغيّر إجمالي الخزينة"
                    : "Do not change the treasury total"
                  : "",
                tone: "text-violet-600 dark:text-violet-400",
                icon: <ArrowLeftRight className="size-4" />,
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-2xl border border-border/70 bg-card px-3 py-2.5 shadow-2xs"
              >
                <p className={cn("flex items-center gap-1.5 text-[11px] font-medium", kpi.tone)}>
                  {kpi.icon}
                  <span className="text-muted-foreground">{kpi.label}</span>
                </p>
                {kpi.value == null ? (
                  <div className="mt-1.5 h-5 w-24 animate-pulse rounded bg-muted" />
                ) : (
                  <p
                    className={cn(
                      "mt-0.5 truncate font-mono text-base font-black tabular-nums",
                      kpi.tone,
                    )}
                  >
                    {kpi.value}
                  </p>
                )}
                <p className="truncate text-[10px] text-muted-foreground">{kpi.hint || "\u00a0"}</p>
              </div>
            ))}
          </div>

          {summary && summary.by_currency.length > 1 && (
            <div
              className="flex flex-wrap gap-1.5"
              aria-label={isRtl ? "الحركة حسب العملة" : "Flow by currency"}
            >
              {summary.by_currency.map((c) => (
                <span
                  key={c.currency_code}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card py-0.5 pe-2.5 ps-0.5 text-[11px]"
                >
                  <CurrencyBadge code={c.currency_code} size="sm" />
                  <span className="font-mono font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                    +{formatSystemNumber(c.inflow)}
                  </span>
                  <span className="font-mono font-bold text-rose-600 tabular-nums dark:text-rose-400">
                    −{formatSystemNumber(c.outflow)}
                  </span>
                </span>
              ))}
            </div>
          )}

          <QuickFilterBar
            value={direction}
            onChange={(v) => setDirection(v as TreasuryDirection)}
            ariaLabel={isRtl ? "اتجاه الحركة" : "Direction"}
            items={[
              { id: "all", label: isRtl ? "الكل" : "All", count: summary?.count, tone: "primary" },
              {
                id: "in",
                label: isRtl ? "وارد" : "Inflow",
                count: summary?.inflow_count,
                tone: "success",
              },
              {
                id: "out",
                label: isRtl ? "صادر" : "Outflow",
                count: summary?.outflow_count,
                tone: "danger",
              },
            ]}
          />

          <RecordsView<TreasuryRegisterRow>
            toolbar={
              <TableToolbar
                sticky={false}
                lang={lang}
                search={{
                  value: query,
                  onValueChange: setQuery,
                  placeholder: isRtl
                    ? "بحث برقم القيد، البيان، الطرف المقابل أو الوعاء…"
                    : "Search entry number, memo, party or vessel…",
                }}
                filters={{
                  definitions: filterDefinitions,
                  values: filters,
                  onValueChange: setFilters,
                }}
                sort={{
                  options: sortOptions,
                  value: sortKey,
                  onValueChange: (v) => setSortKey(v as TreasurySort),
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
            rows={rows}
            columns={visibleColumns}
            getRowId={(row) => row.line_id}
            loading={registerQuery.isLoading}
            refreshing={
              registerQuery.isFetching &&
              !registerQuery.isFetchingNextPage &&
              !registerQuery.isLoading
            }
            error={registerQuery.isError ? registerQuery.error : null}
            onRetry={() => void registerQuery.refetch()}
            infinite
            cardsInfinite
            pageSize={TREASURY_REGISTER_PAGE_SIZE}
            totalCount={totalCount}
            hasMore={Boolean(registerQuery.hasNextPage)}
            loadingMore={registerQuery.isFetchingNextPage}
            onLoadMore={() => void registerQuery.fetchNextPage()}
            empty={{
              title: isRtl ? "لا توجد حركات مطابقة" : "No matching movements",
              description: isRtl
                ? "غيّر الفلاتر أو البحث، أو سجّل سند قبض أو صرف جديد."
                : "Change filters or search, or record a new voucher.",
            }}
            onRowClick={(row) => setSelectedRow(row)}
            renderCard={(row) => {
              const p = partyOf(row);
              return (
                <button
                  type="button"
                  key={row.line_id}
                  onClick={() => setSelectedRow(row)}
                  className="flex w-full flex-col gap-2 rounded-2xl border border-border/80 bg-card p-3 text-start shadow-2xs transition hover:border-primary/50"
                >
                  <div className="flex items-start gap-2.5">
                    <SourceGroupIcon group={row.source_group} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold">{statementLabel(row)}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {toSystemDigits(row.entry_number || "—")} · {toSystemDigits(row.entry_date)}
                      </p>
                    </div>
                    <AmountCell row={row} />
                  </div>
                  {(p.text || row.line_memo || row.memo) && (
                    <p className="line-clamp-1 text-[11px] text-muted-foreground">
                      {p.text || row.line_memo || row.memo}
                    </p>
                  )}
                  <div className="flex items-center gap-1.5 border-t border-border/50 pt-2 text-[11px] text-muted-foreground">
                    <VesselDot type={row.vessel_type} name={row.vessel_name} className="!size-5" />
                    <span className="truncate">{row.vessel_name}</span>
                  </div>
                </button>
              );
            }}
          />
        </div>
      )}

      {tab === "vessels" && (
        <TreasuryVesselsBoard
          isRtl={isRtl}
          baseCurrency={ledgerBase}
          vessels={boardVessels}
          ledger={ledgerByVessel}
          activity={vesselActivity}
          activeCurrency={activeCurrency}
          selectedVesselId={presetVesselId}
          loading={vesselsLoading || ledgerQuery.isLoading}
          onShowMovements={(vId) => {
            setSingleFilter("vessel", vId);
            setTab("register");
          }}
          onStatement={openStatement}
          onSelectPreset={setPresetVesselId}
        />
      )}

      {tab === "currencies" && (
        <TreasuryCurrenciesBoard
          isRtl={isRtl}
          baseCurrency={ledgerBase}
          balances={currencyBalances}
          totalBase={ledgerQuery.data ? Number(ledgerQuery.data.totalBookValueBase ?? 0) : null}
          vessels={boardVessels}
          ledger={ledgerByVessel}
          flows={activityQuery.data?.by_currency ?? []}
          loading={ledgerQuery.isLoading}
          onShowCurrency={(code) => {
            setSingleFilter("currency", code);
            setTab("register");
          }}
        />
      )}

      {/* ─── تفاصيل الحركة ─── */}
      <Dialog open={Boolean(selectedRow)} onOpenChange={(open) => !open && setSelectedRow(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {selectedRow && <SourceGroupIcon group={selectedRow.source_group} />}
              {selectedRow ? statementLabel(selectedRow) : ""}
            </DialogTitle>
            <DialogDescription>
              {selectedRow?.entry_number
                ? `${isRtl ? "قيد" : "Entry"} ${toSystemDigits(selectedRow.entry_number)}`
                : isRtl
                  ? "قيد غير مرقّم"
                  : "Unnumbered entry"}
            </DialogDescription>
          </DialogHeader>
          {selectedRow && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-2xl border border-border bg-muted/30 p-3">
                <span className="text-muted-foreground">
                  {amountOf(selectedRow).inflow
                    ? isRtl
                      ? "وارد إلى"
                      : "Into"
                    : isRtl
                      ? "صادر من"
                      : "Out of"}{" "}
                  <b className="text-foreground">{selectedRow.vessel_name}</b>
                </span>
                <AmountCell row={selectedRow} />
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-2xl border border-border p-3">
                {[
                  [isRtl ? "تاريخ القيد" : "Entry date", toSystemDigits(selectedRow.entry_date)],
                  [
                    isRtl ? "نوع الوعاء" : "Vessel type",
                    vesselTypeLabel(selectedRow.vessel_type, isRtl),
                  ],
                  [isRtl ? "الطرف المقابل" : "Counterparty", partyOf(selectedRow).text || "—"],
                  [isRtl ? "المصدر" : "Source", sourceGroupLabel(selectedRow.source_group, isRtl)],
                  [
                    isRtl ? "حساب الأستاذ" : "Ledger account",
                    selectedRow.account_code ? toSystemDigits(selectedRow.account_code) : "—",
                  ],
                  [
                    isRtl ? "الحالة" : "Status",
                    selectedRow.entry_status === "REVERSED"
                      ? isRtl
                        ? "معكوس"
                        : "Reversed"
                      : isRtl
                        ? "مُرحّل"
                        : "Posted",
                  ],
                ].map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">{k}</dt>
                    <dd className="truncate font-semibold" title={v}>
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
              {(selectedRow.line_memo || selectedRow.memo) && (
                <p className="rounded-xl border border-border bg-card p-2.5 font-medium">
                  {selectedRow.line_memo || selectedRow.memo}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  onClick={() => openStatement(registerRowEntityId(selectedRow))}
                >
                  <FileSpreadsheet className="size-4" />
                  {isRtl ? "كشف الوعاء" : "Vessel statement"}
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
