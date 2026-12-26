/**
 * شاشة الأوعية المالية — واحدة لكل نوع: الصناديق، البنوك، المحافظ.
 *
 * نفس لغة شاشات النظام الرئيسية (المستودعات، المنتجات): بطاقات إجماليات،
 * شريط بحث وفلاتر وفرز، فلاتر سريعة، وعرض جدول/شبكة/قائمة محفوظ.
 * الرصيد يُقرأ من دفتر الأستاذ لحساب الوعاء في الدليل (المصدر الوحيد
 * للحقيقة)، والنموذج الخاص بكل نوع مستقل تمامًا.
 */
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { BookOpenText, CircleCheck, CirclePause, Coins, Pencil, Plus, Star } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { CurrencyFlag } from "@/components/currency/currency-flag";
import { VortexMetricCard } from "@/components/vortex-ui";
import { IconButton } from "@/components/ui/icon-button";
import { RecordsView } from "@/components/ui/records-view";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { PrimaryAction } from "@/components/ui/primary-action";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { toast } from "@/components/ui/sonner";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useBreakpoint } from "@/design/breakpoints";
import { useI18n } from "@/lib/i18n";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { useCashboxes, useUpdateCashbox } from "@/hooks/use-cashboxes";
import {
  useCompanyBankAccounts,
  useUpdateCompanyBankAccount,
} from "@/hooks/use-company-bank-accounts";
import { useChartAccountsWithBalances } from "@/hooks/use-treasury-vessels";
import { useCanManageTreasury } from "@/hooks/use-can-manage-treasury";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import type { Cashbox, CompanyBankAccount } from "@/lib/payments/treasury-types";
import {
  TREASURY_VESSEL_KINDS,
  formatIban,
  type TreasuryVesselKind,
} from "@/lib/treasury/vessel-kinds";
import { KIND_BAR, VesselAvatar, VesselKindIcon } from "./vessel-avatar";
import { CashboxFormDialog } from "./forms/cashbox-form-dialog";
import { BankAccountFormDialog } from "./forms/bank-account-form-dialog";
import { WalletFormDialog } from "./forms/wallet-form-dialog";

export interface VesselRow {
  id: string;
  kind: TreasuryVesselKind;
  name: string;
  secondary: string | null;
  code: string | null;
  number: string | null;
  iban: string | null;
  provider: string | null;
  brandKey: string | null;
  currency: string | null;
  accountCode: string | null;
  accountName: string | null;
  balance: number;
  hasMovement: boolean;
  isDefault: boolean;
  isActive: boolean;
  raw: Cashbox | CompanyBankAccount;
}

type QuickFilter = "all" | "active" | "inactive" | "default";

const SORTS = ["default_first", "name", "account_code", "currency"] as const;

export function TreasuryVesselsPage({ kind }: { kind: TreasuryVesselKind }) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const meta = TREASURY_VESSEL_KINDS[kind];
  const canManage = useCanManageTreasury();
  const { currency: baseCurrency } = useCompanyCurrency();
  const breakpoint = useBreakpoint();
  const horizontalScroll = breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const cash = useCashboxes();
  const banks = useCompanyBankAccounts(kind === "CASH" ? undefined : kind);
  const chart = useChartAccountsWithBalances();
  const updateCashbox = useUpdateCashbox();
  const updateBank = useUpdateCompanyBankAccount();

  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("default_first");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [viewMode, setViewMode] = usePersistedViewMode(`treasury-${kind.toLowerCase()}`, "cards");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<VesselRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const balances = useMemo(() => {
    const map = new Map<string, { balance: number; moved: boolean }>();
    for (const a of chart.data ?? []) {
      map.set(a.id, { balance: a.current_balance, moved: a.total_debit > 0 || a.total_credit > 0 });
    }
    return map;
  }, [chart.data]);

  const rows = useMemo<VesselRow[]>(() => {
    if (kind === "CASH") {
      return cash.cashboxes.map((c) => {
        const b = balances.get(c.account_id);
        return {
          id: c.id,
          kind,
          name: isAr ? c.name_ar : c.name_en || c.name_ar,
          secondary: isAr ? (c.name_en ?? null) : c.name_ar,
          code: c.code,
          number: null,
          iban: null,
          provider: null,
          brandKey: null,
          currency: c.currency_code ?? null,
          accountCode: c.account?.code ?? null,
          accountName: c.account?.name_ar ?? null,
          balance: b?.balance ?? 0,
          hasMovement: Boolean(b?.moved),
          isDefault: c.is_default,
          isActive: c.is_active,
          raw: c,
        };
      });
    }
    return banks.accounts
      .filter((a) => a.kind === kind)
      .map((a) => {
        const b = balances.get(a.account_id);
        return {
          id: a.id,
          kind,
          name: isAr ? a.name_ar : a.name_en || a.name_ar,
          secondary:
            kind === "WALLET" ? (a.name_en ?? null) : isAr ? (a.name_en ?? null) : a.name_ar,
          code: null,
          number: a.account_number ?? null,
          iban: a.iban ?? null,
          provider: a.bank_name ?? null,
          brandKey: a.brand_key ?? null,
          currency: a.currency_code ?? a.currency ?? null,
          accountCode: a.account?.code ?? null,
          accountName: a.account?.name_ar ?? null,
          balance: b?.balance ?? 0,
          hasMovement: Boolean(b?.moved),
          isDefault: a.is_default,
          isActive: a.is_active,
          raw: a,
        };
      });
  }, [kind, cash.cashboxes, banks.accounts, balances, isAr]);

  const activeRows = rows.filter((r) => r.isActive);
  const inactiveCount = rows.length - activeRows.length;
  const defaultRow = rows.find((r) => r.isDefault && r.isActive);
  const currencies = useMemo(
    () => [...new Set(rows.map((r) => r.currency).filter(Boolean) as string[])].sort(),
    [rows],
  );
  /**
   * توزيع الأوعية حسب العملة (عدد فقط). شاشة الإعداد هذه للإضافة والتعديل؛
   * الأرصدة والمبالغ تبقى في «الصناديق والخزينة» حيث تُعرض لكل عملة على حدة.
   */
  const currencyMix = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of activeRows) {
      const c = r.currency ?? baseCurrency;
      map.set(c, (map.get(c) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [activeRows, baseCurrency]);

  const filterDefinitions = useMemo<FilterDefinition[]>(
    () => [
      {
        key: "currency",
        label: isAr ? "العملة" : "Currency",
        type: "select",
        options: currencies.map((c) => ({ value: c, label: c })),
      },
    ],
    [currencies, isAr],
  );

  const sortOptions = useMemo<SortOption[]>(() => {
    const labels: Record<(typeof SORTS)[number], [string, string]> = {
      default_first: ["الافتراضي أولًا", "Default first"],
      name: ["الاسم", "Name"],
      account_code: ["رقم الحساب", "Account code"],
      currency: ["العملة", "Currency"],
    };
    return SORTS.map((value) => ({ value, label: isAr ? labels[value][0] : labels[value][1] }));
  }, [isAr]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (quickFilter === "active" && !r.isActive) return false;
      if (quickFilter === "inactive" && r.isActive) return false;
      if (quickFilter === "default" && !r.isDefault) return false;
      const cur = filters.currency;
      if (typeof cur === "string" && cur && r.currency !== cur) return false;
      if (!needle) return true;
      return [
        r.name,
        r.secondary,
        r.code,
        r.number,
        r.iban,
        r.provider,
        r.accountCode,
        r.accountName,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(needle));
    });
  }, [rows, q, quickFilter, filters]);

  const sortedRows = useMemo(() => {
    if (sort) return filtered; // ترتيب رأس الجدول يتولاه الجدول نفسه
    const list = [...filtered];
    const byName = (a: VesselRow, b: VesselRow) => a.name.localeCompare(b.name, isAr ? "ar" : "en");
    list.sort((a, b) => {
      switch (sortKey) {
        case "currency":
          return (a.currency ?? "").localeCompare(b.currency ?? "", "en") || byName(a, b);
        case "name":
          return byName(a, b);
        case "account_code":
          return (a.accountCode ?? "").localeCompare(b.accountCode ?? "", "en", { numeric: true });
        default:
          return (
            Number(b.isDefault) - Number(a.isDefault) ||
            Number(b.isActive) - Number(a.isActive) ||
            byName(a, b)
          );
      }
    });
    return list;
  }, [filtered, sort, sortKey, isAr]);

  const openNew = useCallback(() => {
    setEditing(null);
    setFormOpen(true);
  }, []);
  const openEdit = useCallback(
    (row: VesselRow) => {
      if (!canManage) return;
      setEditing(row);
      setFormOpen(true);
    },
    [canManage],
  );

  const patch = useCallback(
    async (row: VesselRow, change: { is_default?: boolean; is_active?: boolean }) => {
      setBusyId(row.id);
      try {
        if (kind === "CASH") await updateCashbox.mutateAsync({ id: row.id, ...change });
        else await updateBank.mutateAsync({ id: row.id, kind, ...change });
        toast.success(isAr ? "تم التحديث" : "Updated");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyId(null);
      }
    },
    [kind, updateCashbox, updateBank, isAr],
  );

  const title = isAr ? meta.titleAr : meta.titleEn;
  const newLabel = isAr ? `إضافة ${meta.singularAr}` : `New ${meta.singularEn.toLowerCase()}`;
  const loading = (kind === "CASH" ? cash.isLoading : banks.isLoading) || false;

  const actions = (r: VesselRow) => (
    <VesselActions
      row={r}
      isAr={isAr}
      canManage={canManage}
      busy={busyId === r.id}
      onEdit={() => openEdit(r)}
      onDefault={() => void patch(r, { is_default: true, is_active: true })}
      onToggle={() => void patch(r, { is_active: !r.isActive })}
    />
  );

  const columns = useMemo<DataTableColumn<VesselRow>[]>(
    () => [
      {
        key: "name",
        header: isAr ? `اسم ${meta.singularAr}` : meta.singularEn,
        sortable: true,
        width: "w-[300px]",
        sortValue: (r) => r.name,
        cell: (r) => (
          <div className="flex items-center gap-2.5 py-0.5">
            <VesselAvatar
              kind={kind}
              brandKey={r.brandKey}
              names={[r.name, r.provider]}
              size="sm"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-semibold text-foreground">{r.name}</span>
                {r.isDefault ? <DefaultBadge isAr={isAr} /> : null}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">
                {kind === "CASH" ? r.code : r.provider}
              </div>
            </div>
          </div>
        ),
      },
      ...(kind === "CASH"
        ? []
        : [
            {
              key: "number",
              header:
                kind === "BANK"
                  ? isAr
                    ? "رقم الحساب / IBAN"
                    : "Number / IBAN"
                  : isAr
                    ? "رقم المحفظة"
                    : "Wallet no.",
              width: "w-[220px]",
              cell: (r: VesselRow) => (
                <div className="font-mono text-xs" dir="ltr">
                  <div className="text-foreground">{r.number ? toSystemDigits(r.number) : "—"}</div>
                  {r.iban ? (
                    <div className="text-[10px] text-muted-foreground">{formatIban(r.iban)}</div>
                  ) : null}
                </div>
              ),
            } satisfies DataTableColumn<VesselRow>,
          ]),
      {
        key: "account",
        header: isAr ? "الحساب في الدليل" : "Ledger account",
        sortable: true,
        width: "w-[220px]",
        sortValue: (r) => r.accountCode ?? "",
        cell: (r) => <AccountChip row={r} />,
      },
      {
        key: "currency",
        header: isAr ? "العملة" : "Currency",
        width: "w-[90px]",
        cell: (r) => <CurrencyPill code={r.currency ?? baseCurrency} />,
      },
      {
        key: "status",
        header: isAr ? "الحالة" : "Status",
        width: "w-[100px]",
        sortable: true,
        sortValue: (r) => Number(r.isActive),
        cell: (r) => <StatusBadge active={r.isActive} isAr={isAr} />,
      },
      {
        key: "actions",
        header: isAr ? "إجراءات" : "Actions",
        align: "end",
        width: "w-[150px]",
        cell: actions,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isAr, kind, meta, busyId, canManage, baseCurrency],
  );

  const hasCriteria = Boolean(q.trim()) || Object.keys(filters).length > 0 || quickFilter !== "all";

  return (
    <div className="space-y-4 pb-12">
      <PageHeader title={title} subtitle={isAr ? meta.subtitleAr : meta.subtitleEn} />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={isAr ? "العملات" : "Currencies"}
          value={currencyMix.length}
          type="count"
          currency={false}
          loading={loading}
          subtitle={
            currencyMix.length
              ? currencyMix.map(([c, n]) => `${c} ${toSystemDigits(n)}`).join(" · ")
              : isAr
                ? "لا عملات بعد"
                : "No currencies yet"
          }
          icon={<Coins className="size-5" />}
          tone="success"
          tinted
        />
        <VortexMetricCard
          title={isAr ? `عدد ${meta.pluralAr}` : `Total ${meta.pluralEn.toLowerCase()}`}
          value={rows.length}
          type="count"
          currency={false}
          loading={loading}
          subtitle={
            isAr ? `${toSystemDigits(activeRows.length)} نشط` : `${activeRows.length} active`
          }
          icon={<VesselKindIcon kind={kind} className="size-5" />}
          tone="info"
          highlight={quickFilter === "all"}
          onClick={() => setQuickFilter("all")}
        />
        <VortexMetricCard
          title={isAr ? "الافتراضي" : "Default"}
          value={defaultRow?.name ?? (isAr ? "غير محدد" : "Not set")}
          type="text"
          currency={false}
          loading={loading}
          subtitle={
            defaultRow
              ? (defaultRow.currency ?? baseCurrency)
              : isAr
                ? "حدد افتراضيًا للبيع والسندات"
                : "Pick one for payments"
          }
          icon={<Star className="size-5" />}
          tone="default"
          highlight={quickFilter === "default"}
          onClick={() => setQuickFilter("default")}
        />
        <VortexMetricCard
          title={isAr ? "موقوف" : "Inactive"}
          value={inactiveCount}
          type="count"
          currency={false}
          loading={loading}
          subtitle={isAr ? "لا يظهر في شاشات الدفع" : "Hidden from payments"}
          icon={<CirclePause className="size-5" />}
          tone="warning"
          highlight={quickFilter === "inactive"}
          onClick={() => setQuickFilter("inactive")}
        />
      </div>

      {currencyMix.length > 1 ? (
        <div
          role="radiogroup"
          aria-label={isAr ? "حسب العملة" : "By currency"}
          className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]"
        >
          {currencyMix.map(([code, count]) => {
            const active = filters.currency === code;
            return (
              <button
                key={code}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() =>
                  setFilters((prev) => {
                    const next = { ...prev };
                    if (active) delete next.currency;
                    else next.currency = code;
                    return next;
                  })
                }
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-2 rounded-full border ps-1 pe-3 text-xs font-bold transition",
                  active
                    ? "border-primary/50 bg-primary/10 text-primary shadow-xs"
                    : "border-border/70 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground",
                )}
              >
                <CurrencyFlag code={code} size="sm" />
                <span className="font-mono">{code}</span>
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10px] tabular-nums",
                    active ? "bg-primary/15" : "bg-muted",
                  )}
                >
                  {toSystemDigits(count)}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <RecordsView<VesselRow>
        rows={sortedRows}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        toolbar={
          <TableToolbar
            sticky={false}
            lang={lang}
            search={{
              value: q,
              onValueChange: setQ,
              placeholder: isAr ? meta.searchPlaceholderAr : meta.searchPlaceholderEn,
              resultCount: filtered.length,
            }}
            filters={{ definitions: filterDefinitions, values: filters, onValueChange: setFilters }}
            sort={{
              options: sortOptions,
              value: sortKey,
              onValueChange: (value) => {
                setSortKey(value);
                setSort(null);
              },
              label: isAr ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
            action={
              canManage ? (
                <PrimaryAction label={newLabel} icon={<Plus />} onClick={openNew} />
              ) : undefined
            }
          >
            <QuickFilterBar
              ariaLabel={isAr ? "فلاتر سريعة" : "Quick filters"}
              value={quickFilter}
              onChange={(id) => setQuickFilter(id as QuickFilter)}
              items={[
                { id: "all", label: isAr ? "الكل" : "All", count: rows.length, tone: "primary" },
                {
                  id: "active",
                  label: isAr ? "النشطة" : "Active",
                  count: activeRows.length,
                  tone: "success",
                },
                {
                  id: "inactive",
                  label: isAr ? "الموقوفة" : "Inactive",
                  count: inactiveCount,
                  tone: "warning",
                },
                {
                  id: "default",
                  label: isAr ? "الافتراضي" : "Default",
                  count: defaultRow ? 1 : 0,
                  tone: "info",
                },
              ]}
            />
          </TableToolbar>
        }
        loading={loading}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        minWidth={kind === "CASH" ? 900 : 1100}
        horizontalScroll={horizontalScroll}
        onRowClick={canManage ? openEdit : undefined}
        renderCard={(r) => (
          <VesselCard row={r} isAr={isAr} baseCurrency={baseCurrency} actions={actions(r)} />
        )}
        renderListRow={(r) => (
          <VesselListRow row={r} isAr={isAr} baseCurrency={baseCurrency} actions={actions(r)} />
        )}
        empty={{
          icon: <VesselKindIcon kind={kind} />,
          title: hasCriteria
            ? isAr
              ? "لا توجد سجلات مطابقة"
              : "No matching records"
            : isAr
              ? `لا توجد ${meta.pluralAr} بعد`
              : `No ${meta.pluralEn.toLowerCase()} yet`,
          description: hasCriteria
            ? isAr
              ? "جرّب تعديل البحث أو الفلاتر."
              : "Try adjusting search or filters."
            : isAr
              ? meta.emptyHintAr
              : meta.emptyHintEn,
          action:
            canManage && !hasCriteria ? (
              <button
                type="button"
                onClick={openNew}
                className="mt-2 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-95"
              >
                <Plus className="size-4" />
                <span>{newLabel}</span>
              </button>
            ) : undefined,
        }}
      />

      {kind === "CASH" ? (
        <CashboxFormDialog
          open={formOpen}
          onClose={() => setFormOpen(false)}
          initial={(editing?.raw as Cashbox | undefined) ?? null}
          isOnlyDefault
        />
      ) : kind === "BANK" ? (
        <BankAccountFormDialog
          open={formOpen}
          onClose={() => setFormOpen(false)}
          initial={(editing?.raw as CompanyBankAccount | undefined) ?? null}
        />
      ) : (
        <WalletFormDialog
          open={formOpen}
          onClose={() => setFormOpen(false)}
          initial={(editing?.raw as CompanyBankAccount | undefined) ?? null}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function DefaultBadge({ isAr }: { isAr: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
      <Star className="size-2.5" />
      {isAr ? "افتراضي" : "Default"}
    </span>
  );
}

function StatusBadge({ active, isAr }: { active: boolean; isAr: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9px] font-bold",
        active
          ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          : "border-border bg-muted text-muted-foreground",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          active ? "bg-emerald-500" : "bg-muted-foreground/50",
        )}
      />
      {active ? (isAr ? "نشط" : "Active") : isAr ? "موقوف" : "Inactive"}
    </span>
  );
}

function AccountChip({ row }: { row: VesselRow }) {
  if (!row.accountCode) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <Link
      to="/general-ledger"
      search={{ accountCode: row.accountCode }}
      onClick={(e) => e.stopPropagation()}
      className="group/acc inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/60 bg-surface/60 px-2 py-1 text-[11px] transition hover:border-primary/40"
      title={row.accountName ?? undefined}
    >
      <span className="font-mono font-bold text-primary">{toSystemDigits(row.accountCode)}</span>
      <span className="truncate text-muted-foreground group-hover/acc:text-foreground">
        {row.accountName}
      </span>
    </Link>
  );
}

function VesselActions({
  row,
  isAr,
  canManage,
  busy,
  onEdit,
  onDefault,
  onToggle,
}: {
  row: VesselRow;
  isAr: boolean;
  canManage: boolean;
  busy: boolean;
  onEdit: () => void;
  onDefault: () => void;
  onToggle: () => void;
}) {
  return (
    <div
      className="flex shrink-0 items-center justify-end gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      {row.accountCode ? (
        <Link
          to="/general-ledger"
          search={{ accountCode: row.accountCode }}
          aria-label={isAr ? "كشف الحركات" : "Statement"}
          title={isAr ? "كشف الحركات" : "Statement"}
          className="grid size-8 place-items-center rounded-full border border-border/70 bg-background text-muted-foreground transition hover:border-primary/40 hover:text-primary"
        >
          <BookOpenText className="size-3.5" />
        </Link>
      ) : null}
      {canManage && !row.isDefault ? (
        <IconButton
          size="sm"
          variant="outline"
          tooltip
          round
          loading={busy}
          ariaLabel={isAr ? "تعيين افتراضي" : "Set default"}
          icon={<Star className="size-3.5" />}
          onClick={onDefault}
        />
      ) : null}
      {canManage && !row.isDefault ? (
        <IconButton
          size="sm"
          variant="outline"
          tooltip
          round
          ariaLabel={row.isActive ? (isAr ? "إيقاف" : "Deactivate") : isAr ? "تفعيل" : "Activate"}
          icon={
            row.isActive ? (
              <CirclePause className="size-3.5" />
            ) : (
              <CircleCheck className="size-3.5" />
            )
          }
          onClick={onToggle}
        />
      ) : null}
      {canManage ? (
        <IconButton
          size="sm"
          variant="outline"
          tooltip
          round
          ariaLabel={isAr ? "تعديل" : "Edit"}
          icon={<Pencil className="size-3.5" />}
          onClick={onEdit}
        />
      ) : null}
    </div>
  );
}

function detailLine(row: VesselRow): ReactNode {
  if (row.kind === "CASH") return row.code ? <span className="font-mono">{row.code}</span> : null;
  return (
    <>
      {row.provider ? <span className="truncate">{row.provider}</span> : null}
      {row.number ? (
        <span className="font-mono" dir="ltr">
          {toSystemDigits(row.number)}
        </span>
      ) : null}
    </>
  );
}

function VesselCard({
  row: r,
  isAr,
  baseCurrency,
  actions,
}: {
  row: VesselRow;
  isAr: boolean;
  baseCurrency: string;
  actions: ReactNode;
}) {
  return (
    <div className="card-mullak group relative flex h-full flex-col overflow-hidden rounded-2xl p-3.5 transition-all duration-200 hover:shadow-md sm:p-4.5">
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 start-0 w-1",
          r.isActive ? KIND_BAR[r.kind] : "bg-muted-foreground/30",
        )}
      />
      <div className="flex items-start gap-3">
        <VesselAvatar kind={r.kind} brandKey={r.brandKey} names={[r.name, r.provider]} />
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-sm font-bold text-foreground transition-colors group-hover:text-primary">
            {r.name}
          </h4>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <StatusBadge active={r.isActive} isAr={isAr} />
            {r.isDefault ? <DefaultBadge isAr={isAr} /> : null}
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-surface/70 px-3 py-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold text-muted-foreground">
            {isAr ? "عملة الوعاء" : "Currency"}
          </p>
          <p className="mt-0.5 text-[10.5px] text-muted-foreground">
            {r.hasMovement
              ? isAr
                ? "عليه حركات — الأرصدة في الخزينة"
                : "Has movements — see Treasury"
              : isAr
                ? "لا حركات بعد"
                : "No movements yet"}
          </p>
        </div>
        <CurrencyPill code={r.currency ?? baseCurrency} />
      </div>

      <div className="mt-2.5 flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted-foreground">
        {detailLine(r)}
      </div>
      {r.iban ? (
        <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground" dir="ltr">
          {formatIban(r.iban)}
        </p>
      ) : null}

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 [margin-top:max(0.75rem,auto)]">
        <AccountChip row={r} />
        {actions}
      </div>
    </div>
  );
}

function VesselListRow({
  row: r,
  isAr,
  baseCurrency,
  actions,
}: {
  row: VesselRow;
  isAr: boolean;
  baseCurrency: string;
  actions: ReactNode;
}) {
  return (
    <div className="card-mullak group relative flex flex-col gap-3 rounded-2xl border p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:p-4 md:flex-row md:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "h-11 w-1.5 shrink-0 rounded-full",
            r.isActive ? KIND_BAR[r.kind] : "bg-muted-foreground/30",
          )}
        />
        <VesselAvatar kind={r.kind} brandKey={r.brandKey} names={[r.name, r.provider]} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="truncate text-sm font-bold text-foreground">{r.name}</h4>
            <StatusBadge active={r.isActive} isAr={isAr} />
            {r.isDefault ? <DefaultBadge isAr={isAr} /> : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            {detailLine(r)}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 md:justify-end">
        <CurrencyPill code={r.currency ?? baseCurrency} />
        <AccountChip row={r} />
        {actions}
      </div>
    </div>
  );
}

/** شارة العملة بعلم دائري — مطابقة لمنتقي العملات في النظام. */
function CurrencyPill({ code }: { code: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-background/70 py-0.5 ps-0.5 pe-2">
      <CurrencyFlag code={code} size="xs" />
      <span className="font-mono text-[10.5px] font-bold text-foreground">{code}</span>
    </span>
  );
}
