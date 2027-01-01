import { useMemo, useState } from "react";
import {
  CreditCard,
  DollarSign,
  Edit3,
  Eye,
  HandCoins,
  Pencil,
  Phone,
  Plus,
  Receipt,
  UserRound,
  UserRoundX,
  Users,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { Ltr } from "@/components/ltr-value";
import { IconButton } from "@/components/ui/icon-button";
import { PrimaryAction } from "@/components/ui/primary-action";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import {
  PersonalLedgerVoucherDialog,
  type PersonalVoucherDialogType,
} from "./personal-ledger-voucher-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CurrencySelect } from "@/components/currency/currency-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import { RecordsView } from "@/components/ui/records-view";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  TableToolbar,
  VortexMetricCard,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/vortex-ui";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import {
  usePersonalLedgerMutations,
  usePersonalLedgerParties,
  usePersonalLedgerVouchers,
} from "@/hooks/use-personal-ledger";
import { useCurrencies } from "@/hooks/use-currencies";
import { useI18n } from "@/lib/i18n";
import {
  computePersonalPartyMetrics,
  personalBalanceFor,
  personalLastMovementDate,
  personalMoney,
  personalMovementLabel,
  personalVoucherTypeLabel,
} from "./personal-ledger-utils";
import type { PersonalLedgerParty } from "@/lib/personal-ledger/types";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import { toast } from "@/components/ui/sonner";
import { todayKey } from "@/lib/time/business-date";
import { buildSearchIndex, fuzzySearch } from "@/design/fuzzy";

const inputClass = "h-10 rounded-xl";

type FilterType = "all" | "debt" | "credit" | "active";

export function PersonalLedgerPartiesPage() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const partiesQuery = usePersonalLedgerParties();
  const parties = useMemo(() => partiesQuery.data ?? [], [partiesQuery.data]);
  const { activeCurrencies, baseCurrency } = useCurrencies();

  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState<FilterType>("all");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("name_asc");
  const [viewMode, setViewMode] = usePersistedViewMode("personal-ledger-parties", "table");
  const [sort, setSort] = useState<DataTableSort | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PersonalLedgerParty | null>(null);
  const [selected, setSelected] = useState<PersonalLedgerParty | null>(null);
  const [voucher, setVoucher] = useState<{
    type: PersonalVoucherDialogType;
    partyId: string;
  } | null>(null);
  const openVoucher = (type: PersonalVoucherDialogType, party: PersonalLedgerParty) =>
    setVoucher({ type, partyId: party.id });

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [openingEnabled, setOpeningEnabled] = useState(false);
  const [openingAmount, setOpeningAmount] = useState<number | null>(null);
  const [openingSide, setOpeningSide] = useState<"RECEIVABLE" | "PAYABLE">("RECEIVABLE");
  const [openingCurrency, setOpeningCurrency] = useState(baseCurrency);
  const [openingDate, setOpeningDate] = useState(todayKey());

  const { createParty, updateParty } = usePersonalLedgerMutations();
  const statementQuery = usePersonalLedgerVouchers(
    selected ? { partyId: selected.id, limit: 5000 } : { limit: 1 },
  );

  // العملة المختارة من داخل نموذج الفلترة، وتعود للعملة الأساسية عند المسح.
  const selectedCurrencyFilter =
    typeof filters.currency === "string" && filters.currency ? filters.currency : "";
  const currencyCode = activeCurrencies.some((c) => c.code === selectedCurrencyFilter)
    ? selectedCurrencyFilter
    : baseCurrency;
  const currency = activeCurrencies.find((item) => item.code === currencyCode);
  const symbol = currency?.symbol || currencyCode;

  const filterDefinitions: FilterDefinition[] = useMemo(() => {
    const defs: FilterDefinition[] = [
      {
        key: "created_at",
        label: ar ? "تاريخ التسجيل" : "Registration Date",
        type: "date-range",
      },
      {
        key: "is_active",
        label: ar ? "حالة النشاط" : "Status",
        type: "select",
        options: [
          { value: "true", label: ar ? "نشط فقط" : "Active only" },
          { value: "false", label: ar ? "موقوف فقط" : "Inactive only" },
        ],
      },
      {
        key: "debt_type",
        label: ar ? "حالة الرصيد" : "Balance Type",
        type: "select",
        options: [
          { value: "debt", label: ar ? "عليهم مبالغ (لك عندهم)" : "Owes you" },
          { value: "credit", label: ar ? "لهم رصيد (عليك لهم)" : "You owe" },
          { value: "zero", label: ar ? "خالص (صفر)" : "Settled (zero)" },
        ],
      },
    ];
    if (activeCurrencies.length > 1) {
      defs.unshift({
        key: "currency",
        label: ar ? "العملة" : "Currency",
        type: "select",
        options: activeCurrencies.map((c) => ({
          value: c.code,
          label: `${ar ? c.name_ar : c.name_en} (${c.symbol || c.code})`,
        })),
      });
    }
    return defs;
  }, [ar, activeCurrencies]);

  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "name_asc", label: ar ? "الاسم (أ - ي)" : "Name (A - Z)" },
      { value: "name_desc", label: ar ? "الاسم (ي - أ)" : "Name (Z - A)" },
      { value: "debt_desc", label: ar ? "الأعلى مديونية (عليهم)" : "Highest Owed" },
      { value: "credit_desc", label: ar ? "الأعلى رصيداً (لهم)" : "Highest Credit" },
      { value: "date_desc", label: ar ? "الأحدث تسجيلاً" : "Newest Registered" },
      { value: "date_asc", label: ar ? "الأقدم تسجيلاً" : "Oldest Registered" },
    ],
    [ar],
  );

  const metrics = useMemo(
    () => computePersonalPartyMetrics(parties, currencyCode),
    [parties, currencyCode],
  );

  const searchIndex = useMemo(
    () => buildSearchIndex(parties, (p) => [p.name, p.phone, p.notes]),
    [parties],
  );

  const searched = useMemo(() => {
    const q = search.trim();
    if (!q) return parties;
    return fuzzySearch(searchIndex, q, { threshold: 0.5, requireAll: true }).map((m) => m.item);
  }, [parties, search, searchIndex]);

  const visibleRows = useMemo(() => {
    let list = searched.filter((party) => {
      const bal = personalBalanceFor(party, currencyCode).net;
      if (filterType === "debt" && bal <= 0.005) return false;
      if (filterType === "credit" && bal >= -0.005) return false;
      if (filterType === "active" && !party.is_active) return false;

      if (filters.is_active && String(party.is_active) !== filters.is_active) return false;
      if (filters.debt_type) {
        if (filters.debt_type === "debt" && bal <= 0.005) return false;
        if (filters.debt_type === "credit" && bal >= -0.005) return false;
        if (filters.debt_type === "zero" && Math.abs(bal) > 0.005) return false;
      }
      if (filters.created_at && typeof filters.created_at === "object") {
        const rowTime = new Date(party.created_at).getTime();
        if (filters.created_at.from && rowTime < new Date(filters.created_at.from).getTime()) {
          return false;
        }
        if (filters.created_at.to) {
          const toDate = new Date(filters.created_at.to);
          toDate.setHours(23, 59, 59, 999);
          if (rowTime > toDate.getTime()) return false;
        }
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      const aBal = personalBalanceFor(a, currencyCode);
      const bBal = personalBalanceFor(b, currencyCode);
      if (sort) {
        const dir = sort.direction === "asc" ? 1 : -1;
        switch (sort.key) {
          case "name":
            return a.name.localeCompare(b.name, "ar") * dir;
          case "phone":
            return (a.phone ?? "").localeCompare(b.phone ?? "") * dir;
          case "receivable":
            return (aBal.receivable - bBal.receivable) * dir;
          case "payable":
            return (aBal.payable - bBal.payable) * dir;
          case "net":
            return (aBal.net - bBal.net) * dir;
          case "status":
            return (Number(a.is_active) - Number(b.is_active)) * dir;
          case "lastMovement": {
            const ad = personalLastMovementDate(a, currencyCode) ?? "";
            const bd = personalLastMovementDate(b, currencyCode) ?? "";
            return ad.localeCompare(bd) * dir;
          }
          default:
            return a.created_at.localeCompare(b.created_at) * dir;
        }
      }
      switch (sortKey) {
        case "name_desc":
          return b.name.localeCompare(a.name, "ar");
        case "debt_desc":
          return bBal.receivable - aBal.receivable || bBal.net - aBal.net;
        case "credit_desc":
          return bBal.payable - aBal.payable || aBal.net - bBal.net;
        case "date_desc":
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        case "date_asc":
          return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        default:
          return a.name.localeCompare(b.name, "ar");
      }
    });
    return list;
  }, [searched, filterType, filters, sortKey, sort, currencyCode]);

  const getRecordIndicator = (party: PersonalLedgerParty) => {
    const bal = personalBalanceFor(party, currencyCode).net;
    if (!party.is_active) {
      return {
        barClass: "bg-muted-foreground/40",
        label: ar ? "موقوف" : "Inactive",
        toneClass: "bg-muted text-muted-foreground border-border",
      };
    }
    if (bal > 0.005) {
      return {
        barClass: "bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.3)]",
        label: ar ? "عليه" : "Owes you",
        toneClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
      };
    }
    if (bal < -0.005) {
      return {
        barClass: "bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.3)]",
        label: ar ? "له" : "You owe",
        toneClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
      };
    }
    return {
      barClass: "bg-primary shadow-[0_0_10px_rgba(59,130,246,0.3)]",
      label: ar ? "خالص" : "Settled",
      toneClass: "bg-primary/10 text-primary border-primary/20",
    };
  };

  const columns: DataTableColumn<PersonalLedgerParty>[] = useMemo(
    () => [
      {
        key: "name",
        header: ar ? "الشخص" : "Person",
        sortable: true,
        sortValue: (p) => p.name,
        cell: (party) => {
          const meta = getRecordIndicator(party);
          return (
            <div className="flex items-center gap-2.5 py-0.5 min-w-0">
              <span className={cn("h-7 w-1 shrink-0 rounded-full", meta.barClass)} aria-hidden />
              <PartyAvatar name={party.name} className="size-8 shrink-0 text-xs" />
              <div className="min-w-0">
                <span className="block truncate text-xs font-bold text-foreground">
                  {party.name}
                </span>
                {party.notes ? (
                  <span className="block max-w-[200px] truncate text-[10px] text-muted-foreground">
                    {party.notes}
                  </span>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        key: "phone",
        header: ar ? "رقم الهاتف" : "Phone",
        sortable: true,
        hideBelow: "md",
        sortValue: (p) => p.phone ?? "",
        cell: (party) =>
          party.phone ? (
            <span className="font-mono text-xs text-muted-foreground" dir="ltr">
              {toSystemDigits(party.phone)}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        key: "receivable",
        header: ar ? "عليه (لك عنده)" : "Owes you",
        align: "end",
        sortable: true,
        sortValue: (p) => personalBalanceFor(p, currencyCode).receivable,
        cell: (party) => {
          const val = personalBalanceFor(party, currencyCode).receivable;
          return (
            <span
              className={cn(
                "font-mono text-xs font-bold tabular-nums",
                val > 0.005 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground",
              )}
            >
              <Ltr>{personalMoney(val, currencyCode)}</Ltr>
            </span>
          );
        },
      },
      {
        key: "payable",
        header: ar ? "له (عليك له)" : "You owe",
        align: "end",
        sortable: true,
        sortValue: (p) => personalBalanceFor(p, currencyCode).payable,
        cell: (party) => {
          const val = personalBalanceFor(party, currencyCode).payable;
          return (
            <span
              className={cn(
                "font-mono text-xs font-bold tabular-nums",
                val > 0.005 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
              )}
            >
              <Ltr>{personalMoney(val, currencyCode)}</Ltr>
            </span>
          );
        },
      },
      {
        key: "net",
        header: ar ? "صافي الرصيد" : "Net balance",
        align: "end",
        sortable: true,
        hideBelow: "lg",
        sortValue: (p) => personalBalanceFor(p, currencyCode).net,
        cell: (party) => {
          const net = personalBalanceFor(party, currencyCode).net;
          return (
            <span
              className={cn(
                "font-mono text-xs font-black tabular-nums",
                net > 0.005
                  ? "text-amber-600 dark:text-amber-400"
                  : net < -0.005
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-foreground",
              )}
            >
              <Ltr>{personalMoney(Math.abs(net), currencyCode)}</Ltr>
            </span>
          );
        },
      },
      {
        key: "lastMovement",
        header: ar ? "آخر حركة" : "Last movement",
        sortable: true,
        hideBelow: "xl",
        sortValue: (p) => personalLastMovementDate(p, currencyCode) ?? "",
        cell: (party) => {
          const d = personalLastMovementDate(party, currencyCode);
          return d ? (
            <span className="font-mono text-[11px] text-muted-foreground">
              <Ltr>{toSystemDigits(d)}</Ltr>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          );
        },
      },
      {
        key: "status",
        header: ar ? "الحالة" : "Status",
        sortable: true,
        sortValue: (p) => Number(p.is_active),
        cell: (party) => {
          const meta = getRecordIndicator(party);
          return (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold",
                meta.toneClass,
              )}
            >
              <span className={cn("size-1.5 rounded-full", meta.barClass)} />
              {meta.label}
            </span>
          );
        },
      },
      {
        key: "actions",
        header: ar ? "الإجراءات" : "Actions",
        align: "end",
        cell: (party) => (
          <div className="inline-flex items-center gap-1 pe-1" onClick={(e) => e.stopPropagation()}>
            <PartyActions
              party={party}
              ar={ar}
              onStatement={() => setSelected(party)}
              onEdit={() => openEdit(party)}
              onVoucher={(type) => openVoucher(type, party)}
            />
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ar, currencyCode],
  );

  function resetForm() {
    setEditing(null);
    setName("");
    setPhone("");
    setNotes("");
    setIsActive(true);
    setOpeningEnabled(false);
    setOpeningAmount(null);
    setOpeningSide("RECEIVABLE");
    setOpeningCurrency(baseCurrency);
    setOpeningDate(todayKey());
  }

  function openCreate() {
    resetForm();
    setFormOpen(true);
  }

  function openEdit(party: PersonalLedgerParty) {
    setEditing(party);
    setName(party.name);
    setPhone(party.phone ?? "");
    setNotes(party.notes ?? "");
    setIsActive(party.is_active);
    setFormOpen(true);
  }

  async function saveParty() {
    if (!name.trim()) {
      toast.error(ar ? "اكتب اسم الشخص" : "Enter a name");
      return;
    }
    if (!editing && openingEnabled && !(openingAmount && openingAmount > 0)) {
      toast.error(
        ar
          ? "أدخل رصيدًا افتتاحيًا أو أوقف خيار الرصيد الافتتاحي"
          : "Enter an opening amount or turn off the opening balance option",
      );
      return;
    }
    try {
      if (editing) {
        await updateParty.mutateAsync({
          partyId: editing.id,
          name: name.trim(),
          phone: phone.trim() || null,
          notes: notes.trim() || null,
          isActive,
        });
        toast.success(ar ? "تم تحديث بيانات الشخص" : "Person updated");
      } else {
        const opening =
          openingEnabled && (openingAmount ?? 0) > 0
            ? {
                amount: openingAmount!,
                currencyCode: openingCurrency,
                side: openingSide,
                date: openingDate,
              }
            : null;
        await createParty.mutateAsync({
          name: name.trim(),
          phone: phone.trim() || null,
          notes: notes.trim() || null,
          requestKey: crypto.randomUUID(),
          openingBalance: opening,
        });
        toast.success(
          ar ? "تمت إضافة الطرف إلى الدفتر الشخصي" : "Party added to the personal ledger",
        );
      }
      setFormOpen(false);
      resetForm();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : ar ? "تعذر حفظ الشخص" : "Could not save person",
      );
    }
  }

  return (
    <div className="space-y-5 pb-8" dir={ar ? "rtl" : "ltr"}>
      <PageHeader
        title={ar ? "الأشخاص" : "People"}
        subtitle={
          ar
            ? "إدارة أشخاص الدفتر الشخصي ومتابعة ما لك عندهم وما لهم عندك"
            : "Manage personal ledger people and track receivables and payables"
        }
      />

      {/* ─── Standard VORTEX KPI Metric Cards (same design as Customers: 2 on Mobile, 4 on Desktop) ─── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <VortexMetricCard
          title={ar ? "إجمالي الأشخاص" : "Total People"}
          value={metrics.total}
          type="count"
          currency=""
          subtitle={`${toSystemDigits(metrics.activeCount.toString())} ${ar ? "شخص نشط" : "active"}`}
          icon={<Users className="size-4 text-primary" />}
          tone="default"
        />
        <VortexMetricCard
          title={ar ? "إجمالي المبالغ عليهم" : "Total Owed to You"}
          value={metrics.receivable}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.receivableCount.toString())} ${ar ? "شخص عليه مبالغ" : "with debt"}`}
          icon={<Wallet className="size-4 text-amber-500" />}
          tone="warning"
        />
        <VortexMetricCard
          title={ar ? "إجمالي المبالغ لهم" : "Total You Owe"}
          value={metrics.payable}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(metrics.payableCount.toString())} ${ar ? "شخص له مبالغ" : "owed"}`}
          icon={<CreditCard className="size-4 text-emerald-500" />}
          tone="success"
        />
        <VortexMetricCard
          title={ar ? "صافي المستحقات" : "Net Balance"}
          value={metrics.net}
          type="currency"
          currency={symbol}
          subtitle={
            metrics.net > 0.005
              ? ar
                ? "الصافي لك عندهم"
                : "Net owed to you"
              : metrics.net < -0.005
                ? ar
                  ? "الصافي لهم عندك"
                  : "Net you owe"
                : ar
                  ? `${toSystemDigits(metrics.settledCount.toString())} حساب خالص`
                  : "Balanced ledger"
          }
          icon={<DollarSign className="size-4 text-sky-500" />}
          tone={metrics.net >= 0 ? "warning" : "success"}
        />
      </div>

      {/* ─── Standard VORTEX TableToolbar (matching Customers screen) ─── */}
      <RecordsView<PersonalLedgerParty>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={ar ? "ar" : "en"}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder: ar
                ? "ابحث بالاسم، رقم الهاتف أو الملاحظات..."
                : "Search by name, phone or notes...",
              resultCount: visibleRows.length,
            }}
            filters={{
              definitions: filterDefinitions,
              values: filters,
              onValueChange: setFilters,
            }}
            sort={{
              options: sortOptions,
              value: sortKey,
              onValueChange: (value) => {
                setSortKey(value);
                setSort(null);
              },
              label: ar ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={(mode) => setViewMode(mode)} />}
            action={
              <PrimaryAction
                label={ar ? "إضافة شخص" : "Add Person"}
                icon={<Plus />}
                onClick={openCreate}
              />
            }
          >
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-x-none">
              {[
                {
                  id: "all",
                  label: ar ? "الكل" : "All",
                  count: metrics.total,
                  active: "border-primary bg-primary text-primary-foreground",
                  idle: "border-border/70 bg-surface/70 text-muted-foreground hover:bg-primary/10 hover:text-primary",
                  badge: "bg-primary/10 text-primary",
                },
                {
                  id: "debt",
                  label: ar ? "عليهم مبالغ" : "Owes You",
                  count: metrics.receivableCount,
                  active: "border-rose-600 bg-rose-600 text-white",
                  idle: "border-rose-500/25 bg-rose-500/5 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300",
                  badge: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                },
                {
                  id: "credit",
                  label: ar ? "لهم رصيد" : "You Owe",
                  count: metrics.payableCount,
                  active: "border-emerald-600 bg-emerald-600 text-white",
                  idle: "border-emerald-500/25 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300",
                  badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                },
                {
                  id: "active",
                  label: ar ? "النشطين" : "Active",
                  count: metrics.activeCount,
                  active: "border-sky-600 bg-sky-600 text-white",
                  idle: "border-sky-500/25 bg-sky-500/5 text-sky-700 hover:bg-sky-500/10 dark:text-sky-300",
                  badge: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
                },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterType(f.id as FilterType)}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition",
                    filterType === f.id ? `${f.active} shadow-xs` : f.idle,
                  )}
                >
                  <span>{f.label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.2 text-[10px] font-mono",
                      filterType === f.id ? "bg-white/20 text-white" : f.badge,
                    )}
                  >
                    {toSystemDigits(String(f.count))}
                  </span>
                </button>
              ))}
            </div>
          </TableToolbar>
        }
        rows={visibleRows}
        getRowId={(party) => party.id}
        viewMode={viewMode}
        cardsGridClassName="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4"
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        onRowClick={setSelected}
        loading={partiesQuery.isLoading}
        refreshing={partiesQuery.isFetching && !partiesQuery.isLoading}
        error={partiesQuery.error}
        onRetry={() => void partiesQuery.refetch()}
        empty={{
          icon: <Users />,
          title: ar ? "لا توجد سجلات مطابقة" : "No matching people",
          description: search
            ? ar
              ? `لا توجد نتائج تطابق "${search}". جرب البحث بكلمة أخرى.`
              : `No results found for "${search}".`
            : ar
              ? "ابدأ بإضافة أول شخص لمتابعة المبالغ والسندات الشخصية."
              : "Add your first person to track personal balances and vouchers.",
          action: (
            <Button size="sm" icon={<Plus />} onClick={openCreate}>
              {ar ? "إضافة شخص" : "Add Person"}
            </Button>
          ),
        }}
        renderCard={(party, index) => {
          const meta = getRecordIndicator(party);
          const bal = personalBalanceFor(party, currencyCode).net;
          const accentClass = !party.is_active
            ? "border-r-4 border-r-muted-foreground/40 hover:border-border"
            : bal > 0.005
              ? "border-r-4 border-r-amber-500 hover:border-amber-500/50"
              : bal < -0.005
                ? "border-r-4 border-r-emerald-500 hover:border-emerald-500/50"
                : "border-r-4 border-r-primary hover:border-primary/50";

          return (
            <div
              role="button"
              tabIndex={0}
              aria-label={ar ? `عرض تفاصيل ${party.name}` : `View ${party.name} details`}
              onClick={() => setSelected(party)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelected(party);
                }
              }}
              style={{ animationDelay: `${index * 30}ms` }}
              className={cn(
                "card-mullak group relative overflow-hidden rounded-2xl p-3 sm:p-4.5 flex h-full min-w-0 flex-col justify-between cursor-pointer border border-border/80 transition-all duration-200 hover:shadow-md animate-in fade-in slide-in-from-bottom-2",
                accentClass,
              )}
            >
              {/* Top Badges Row */}
              <div className="flex items-center justify-between gap-1.5 mb-2">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] sm:text-[11px] font-bold",
                    meta.toneClass,
                  )}
                >
                  <span className={cn("size-1.5 rounded-full", meta.barClass)} />
                  {meta.label}
                </span>
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    party.is_active
                      ? "bg-emerald-500 ring-2 ring-emerald-500/20"
                      : "bg-muted-foreground/40",
                  )}
                  title={party.is_active ? (ar ? "نشط" : "Active") : ar ? "موقوف" : "Inactive"}
                />
              </div>

              {/* Identity */}
              <div className="mb-2 flex min-w-0 items-center gap-2">
                <PartyAvatar name={party.name} className="size-9 shrink-0 text-xs" />
                <h4
                  className="min-w-0 font-bold text-foreground text-xs sm:text-sm leading-snug line-clamp-2 group-hover:text-primary transition-colors"
                  dir={ar ? "rtl" : "ltr"}
                >
                  {party.name}
                </h4>
              </div>

              {/* Attribute Pills */}
              <div className="flex flex-wrap items-center gap-1 mb-2.5 text-[10px] text-muted-foreground">
                {party.phone ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-md bg-surface-2/70 px-1.5 py-0.5 border border-border/50 font-mono truncate max-w-[130px]"
                    dir="ltr"
                  >
                    <Phone className="size-2 shrink-0" />
                    <span className="truncate">{toSystemDigits(party.phone)}</span>
                  </span>
                ) : null}
                {party.balances.length > 1 ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 text-primary border border-primary/20 px-1.5 py-0.5 font-mono">
                    {toSystemDigits(String(party.balances.length))} {ar ? "عملات" : "curr."}
                  </span>
                ) : null}
              </div>

              {/* Balance & Actions Footer */}
              <div
                className="pt-2 border-t border-border/60 flex items-center justify-between gap-1.5 mt-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="min-w-0">
                  <p className="text-[9px] sm:text-[10px] text-muted-foreground font-medium">
                    {bal > 0.005
                      ? ar
                        ? "عليه"
                        : "Owes you"
                      : bal < -0.005
                        ? ar
                          ? "له"
                          : "You owe"
                        : ar
                          ? "الرصيد"
                          : "Balance"}
                  </p>
                  <p
                    className={cn(
                      "font-mono font-bold text-sm sm:text-base tracking-tight truncate",
                      bal > 0.005
                        ? "text-amber-500"
                        : bal < -0.005
                          ? "text-emerald-500"
                          : "text-foreground",
                    )}
                  >
                    <Ltr>{personalMoney(Math.abs(bal), currencyCode)}</Ltr>
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {party.is_active ? (
                    <>
                      <IconButton
                        size="sm"
                        variant="outline"
                        tooltip
                        ariaLabel={ar ? "سند قبض" : "Receipt"}
                        icon={<Receipt className="size-3.5 text-emerald-600" />}
                        round
                        onClick={() => openVoucher("RECEIPT", party)}
                      />
                      <IconButton
                        size="sm"
                        variant="outline"
                        tooltip
                        ariaLabel={ar ? "سند صرف" : "Payment"}
                        icon={<HandCoins className="size-3.5 text-rose-600" />}
                        round
                        onClick={() => openVoucher("PAYMENT", party)}
                      />
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          );
        }}
        renderListRow={(party) => {
          const meta = getRecordIndicator(party);
          const balance = personalBalanceFor(party, currencyCode);
          return (
            <div
              onClick={() => setSelected(party)}
              className="card-mullak group relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 sm:px-4 sm:py-3 cursor-pointer hover:border-primary/40 transition-all rounded-2xl"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  aria-hidden
                  className={cn(
                    "h-10 w-1.5 shrink-0 rounded-full transition-all duration-300",
                    meta.barClass,
                  )}
                />
                <PartyAvatar name={party.name} className="size-10 text-sm shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-bold text-foreground group-hover:text-primary transition-colors text-sm truncate">
                      {party.name}
                    </h4>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[9px] font-bold border shrink-0",
                        meta.toneClass,
                      )}
                    >
                      {meta.label}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    {party.phone ? (
                      <span
                        className="flex items-center gap-1 truncate font-mono text-[11px]"
                        dir="ltr"
                      >
                        <Phone className="size-3 shrink-0 text-muted-foreground" />
                        <span className="truncate">{toSystemDigits(party.phone)}</span>
                      </span>
                    ) : null}
                    {party.notes ? (
                      <span className="max-w-[200px] truncate text-[11px]">{party.notes}</span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-4 border-t border-border/50 pt-2.5 sm:border-0 sm:pt-0">
                <div className="text-start sm:text-end">
                  <span className="block text-[10px] text-muted-foreground">
                    {balance.net > 0.005
                      ? ar
                        ? "عليه (لك عنده)"
                        : "Owes you"
                      : balance.net < -0.005
                        ? ar
                          ? "له (عليك له)"
                          : "You owe"
                        : ar
                          ? "الرصيد"
                          : "Balance"}
                  </span>
                  <span
                    className={cn(
                      "font-mono text-sm font-black tabular-nums",
                      balance.net > 0.005
                        ? "text-amber-600 dark:text-amber-400"
                        : balance.net < -0.005
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-foreground",
                    )}
                  >
                    <Ltr>{personalMoney(Math.abs(balance.net), currencyCode)}</Ltr>
                  </span>
                </div>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <PartyActions
                    party={party}
                    ar={ar}
                    onStatement={() => setSelected(party)}
                    onEdit={() => openEdit(party)}
                    onVoucher={(type) => openVoucher(type, party)}
                  />
                </div>
              </div>
            </div>
          );
        }}
      />

      <PartyFormSheet
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) resetForm();
        }}
        editing={editing}
        ar={ar}
        currencies={activeCurrencies}
        baseCurrency={baseCurrency}
        name={name}
        setName={setName}
        phone={phone}
        setPhone={setPhone}
        notes={notes}
        setNotes={setNotes}
        isActive={isActive}
        setIsActive={setIsActive}
        openingEnabled={openingEnabled}
        setOpeningEnabled={setOpeningEnabled}
        openingAmount={openingAmount}
        setOpeningAmount={setOpeningAmount}
        openingSide={openingSide}
        setOpeningSide={setOpeningSide}
        openingCurrency={openingCurrency}
        setOpeningCurrency={setOpeningCurrency}
        openingDate={openingDate}
        setOpeningDate={setOpeningDate}
        saving={createParty.isPending || updateParty.isPending}
        onSave={() => void saveParty()}
      />

      <PartyStatementSheet
        party={selected}
        ar={ar}
        currencyCode={currencyCode}
        vouchers={statementQuery.data ?? []}
        loading={statementQuery.isFetching}
        onClose={() => setSelected(null)}
        onEdit={() => {
          if (selected) openEdit(selected);
        }}
        onVoucher={(type) => {
          if (selected) openVoucher(type, selected);
        }}
      />

      <PersonalLedgerVoucherDialog
        open={voucher !== null}
        onOpenChange={(open) => {
          if (!open) setVoucher(null);
        }}
        voucherType={voucher?.type ?? "RECEIPT"}
        partyId={voucher?.partyId ?? null}
      />
    </div>
  );
}

function PartyActions({
  party,
  ar,
  onStatement,
  onEdit,
  onVoucher,
}: {
  party: PersonalLedgerParty;
  ar: boolean;
  onStatement: () => void;
  onEdit: () => void;
  onVoucher: (type: PersonalVoucherDialogType) => void;
}) {
  return (
    <>
      {party.is_active ? (
        <>
          <IconButton
            size="sm"
            variant="outline"
            tooltip
            round
            ariaLabel={ar ? "سند قبض" : "Receipt"}
            icon={<Receipt className="size-3.5 text-emerald-600" />}
            onClick={() => onVoucher("RECEIPT")}
          />
          <IconButton
            size="sm"
            variant="outline"
            tooltip
            round
            ariaLabel={ar ? "سند صرف" : "Payment"}
            icon={<HandCoins className="size-3.5 text-rose-600" />}
            onClick={() => onVoucher("PAYMENT")}
          />
        </>
      ) : null}
      <IconButton
        size="sm"
        variant="outline"
        tooltip
        round
        ariaLabel={ar ? "عرض التفاصيل" : "View details"}
        icon={<Eye className="size-3.5" />}
        onClick={onStatement}
      />
      <IconButton
        size="sm"
        variant="outline"
        tooltip
        round
        ariaLabel={ar ? "تعديل" : "Edit"}
        icon={<Pencil className="size-3.5" />}
        onClick={onEdit}
      />
    </>
  );
}

function PartyFormSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: PersonalLedgerParty | null;
  ar: boolean;
  currencies: Array<{ code: string; name_ar: string; name_en: string; symbol: string }>;
  baseCurrency: string;
  name: string;
  setName: (value: string) => void;
  phone: string;
  setPhone: (value: string) => void;
  notes: string;
  setNotes: (value: string) => void;
  isActive: boolean;
  setIsActive: (value: boolean) => void;
  openingEnabled: boolean;
  setOpeningEnabled: (value: boolean) => void;
  openingAmount: number | null;
  setOpeningAmount: (value: number | null) => void;
  openingSide: "RECEIVABLE" | "PAYABLE";
  setOpeningSide: (value: "RECEIVABLE" | "PAYABLE") => void;
  openingCurrency: string;
  setOpeningCurrency: (value: string) => void;
  openingDate: string;
  setOpeningDate: (value: string) => void;
  saving: boolean;
  onSave: () => void;
}) {
  const p = props;
  const inputLabel = "mb-1.5 block text-xs font-semibold text-foreground";
  return (
    <Sheet open={p.open} onOpenChange={p.onOpenChange}>
      <SheetContent side={p.ar ? "left" : "right"} className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>
            {p.editing
              ? p.ar
                ? "تعديل بيانات الشخص"
                : "Edit person"
              : p.ar
                ? "إضافة شخص"
                : "Add person"}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {p.ar ? "بيانات الشخص" : "Person details"}
          </SheetDescription>
        </SheetHeader>
        <div className="mt-6 space-y-4">
          <label className="block">
            <span className={inputLabel}>{p.ar ? "الاسم *" : "Name *"}</span>
            <Input
              autoFocus
              className={inputClass}
              value={p.name}
              onChange={(event) => p.setName(event.target.value)}
              maxLength={200}
            />
          </label>
          <label className="block">
            <span className={inputLabel}>{p.ar ? "رقم الهاتف" : "Phone"}</span>
            <Input
              className={inputClass}
              dir="ltr"
              value={p.phone}
              onChange={(event) => p.setPhone(event.target.value)}
              maxLength={80}
            />
          </label>
          <label className="block">
            <span className={inputLabel}>{p.ar ? "ملاحظات" : "Notes"}</span>
            <textarea
              className="min-h-20 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              value={p.notes}
              onChange={(event) => p.setNotes(event.target.value)}
              maxLength={2000}
            />
          </label>
          {p.editing ? (
            <label className="flex items-center justify-between rounded-xl border border-border px-3 py-2.5 text-sm">
              <span className="flex items-center gap-2">
                {p.isActive ? (
                  <UserRound className="size-4 text-emerald-600" />
                ) : (
                  <UserRoundX className="size-4 text-muted-foreground" />
                )}
                {p.ar ? "نشط" : "Active"}
              </span>
              <input
                type="checkbox"
                checked={p.isActive}
                onChange={(event) => p.setIsActive(event.target.checked)}
                className="size-4 accent-primary"
              />
            </label>
          ) : (
            <>
              <label className="flex items-center justify-between rounded-xl border border-border px-3 py-2.5 text-sm">
                <span>{p.ar ? "رصيد افتتاحي" : "Opening balance"}</span>
                <input
                  type="checkbox"
                  checked={p.openingEnabled}
                  onChange={(event) => p.setOpeningEnabled(event.target.checked)}
                  className="size-4 accent-primary"
                />
              </label>
              {p.openingEnabled ? (
                <div className="grid gap-3 rounded-2xl border border-primary/15 bg-primary/[0.035] p-3 sm:grid-cols-2">
                  <label className="sm:col-span-2">
                    <span className={inputLabel}>
                      {p.ar ? "اتجاه الرصيد" : "Balance direction"}
                    </span>
                    <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-background p-1">
                      {(["RECEIVABLE", "PAYABLE"] as const).map((side) => (
                        <button
                          key={side}
                          type="button"
                          aria-pressed={p.openingSide === side}
                          onClick={() => p.setOpeningSide(side)}
                          className={cn(
                            "h-8 rounded-lg text-xs font-bold transition",
                            p.openingSide === side
                              ? side === "RECEIVABLE"
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {side === "RECEIVABLE"
                            ? p.ar
                              ? "لي عنده"
                              : "Owes me"
                            : p.ar
                              ? "له عندي"
                              : "I owe"}
                        </button>
                      ))}
                    </div>
                  </label>
                  <label>
                    <span className={inputLabel}>{p.ar ? "المبلغ" : "Amount"}</span>
                    <AmountInput
                      value={p.openingAmount}
                      onValueChange={p.setOpeningAmount}
                      currency={p.openingCurrency}
                      showInWords={false}
                      className="h-10 rounded-xl"
                    />
                  </label>
                  <div>
                    <span className={inputLabel}>{p.ar ? "العملة" : "Currency"}</span>
                    <CurrencySelect
                      value={p.openingCurrency}
                      onChange={(code) => {
                        if (code) p.setOpeningCurrency(code);
                      }}
                      showRate={false}
                      label={p.ar ? "العملة" : "Currency"}
                      className="w-full"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <span className={inputLabel}>
                      {p.ar ? "تاريخ الرصيد الافتتاحي" : "Opening balance date"}
                    </span>
                    <PosDatePicker
                      value={p.openingDate}
                      onChange={p.setOpeningDate}
                      lang={p.ar ? "ar" : "en"}
                      label={p.ar ? "تاريخ الرصيد الافتتاحي" : "Opening balance date"}
                      compactMobile={false}
                      className="w-full"
                    />
                  </div>
                </div>
              ) : null}
            </>
          )}
          <div className="flex gap-2 border-t border-border/60 pt-4">
            <Button className="flex-1" disabled={p.saving} onClick={p.onSave}>
              {p.saving
                ? p.ar
                  ? "جارٍ الحفظ…"
                  : "Saving…"
                : p.editing
                  ? p.ar
                    ? "حفظ التعديلات"
                    : "Save changes"
                  : p.ar
                    ? "إضافة"
                    : "Add"}
            </Button>
            <Button variant="outline" onClick={() => p.onOpenChange(false)}>
              {p.ar ? "إلغاء" : "Cancel"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function PartyStatementSheet({
  party,
  ar,
  currencyCode,
  vouchers,
  loading,
  onClose,
  onEdit,
  onVoucher,
}: {
  party: PersonalLedgerParty | null;
  ar: boolean;
  currencyCode: string;
  vouchers: Array<{
    id: string;
    voucher_number: string;
    voucher_type: "RECEIPT" | "PAYMENT" | "OPENING";
    relation_type: any;
    voucher_date: string;
    amount: number;
    currency_code: string;
    description: string;
    status: string;
  }>;
  loading: boolean;
  onClose: () => void;
  onEdit: () => void;
  onVoucher: (type: PersonalVoucherDialogType) => void;
}) {
  const balance = personalBalanceFor(party, currencyCode);
  const filtered = vouchers.filter((voucher) => voucher.currency_code === currencyCode);
  return (
    <Sheet
      open={Boolean(party)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side={ar ? "left" : "right"} className="w-full overflow-y-auto sm:max-w-xl">
        {party ? (
          <>
            <SheetHeader>
              <SheetTitle>{party.name}</SheetTitle>
              <SheetDescription>
                {party.phone ? toSystemDigits(party.phone) : ar ? "كشف حساب" : "Statement"}
              </SheetDescription>
            </SheetHeader>
            <div className="mt-5 flex gap-2">
              <div className="flex-1 rounded-2xl border border-amber-500/20 bg-amber-500/[0.04] p-3">
                <span className="text-[11px] text-muted-foreground">
                  {ar ? "لك عنده" : "Owes you"}
                </span>
                <b className="mt-1 block font-mono text-sm text-amber-600 dark:text-amber-400">
                  {personalMoney(balance.receivable, currencyCode)}
                </b>
              </div>
              <div className="flex-1 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.04] p-3">
                <span className="text-[11px] text-muted-foreground">
                  {ar ? "له عندك" : "You owe"}
                </span>
                <b className="mt-1 block font-mono text-sm text-emerald-600 dark:text-emerald-400">
                  {personalMoney(balance.payable, currencyCode)}
                </b>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {ar ? "الحركات" : "Movements"} · {currencyCode}
              </h3>
              <Button variant="outline" size="sm" onClick={onEdit}>
                <Edit3 className="me-1 size-3.5" />
                {ar ? "تعديل" : "Edit"}
              </Button>
            </div>
            {party.is_active ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button size="sm" className="gap-1.5" onClick={() => onVoucher("RECEIPT")}>
                  <Receipt className="size-3.5" />
                  {ar ? "سند قبض" : "Receipt"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 border-rose-500/30 text-rose-600 hover:bg-rose-500/10"
                  onClick={() => onVoucher("PAYMENT")}
                >
                  <HandCoins className="size-3.5" />
                  {ar ? "سند صرف" : "Payment"}
                </Button>
              </div>
            ) : null}
            <div className="mt-3 space-y-2">
              {loading ? (
                <div className="rounded-xl border border-border p-4 text-center text-xs text-muted-foreground">
                  {ar ? "جارٍ تحميل الكشف…" : "Loading statement…"}
                </div>
              ) : filtered.length ? (
                filtered.map((voucher) => (
                  <div key={voucher.id} className="rounded-xl border border-border/70 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs font-bold">
                          {personalVoucherTypeLabel(voucher.voucher_type, ar)} ·{" "}
                          {voucher.voucher_number}
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          {voucher.voucher_date} · {personalMovementLabel(voucher, ar)}
                        </div>
                        {voucher.description ? (
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            {voucher.description}
                          </div>
                        ) : null}
                      </div>
                      <div
                        className={`shrink-0 font-mono text-xs font-bold ${voucher.status === "REVERSED" ? "text-muted-foreground line-through" : voucher.voucher_type === "RECEIPT" ? "text-emerald-600" : voucher.voucher_type === "PAYMENT" ? "text-rose-600" : "text-foreground"}`}
                      >
                        {voucher.voucher_type === "RECEIPT"
                          ? "+ "
                          : voucher.voucher_type === "PAYMENT"
                            ? "− "
                            : ""}
                        {personalMoney(voucher.amount, voucher.currency_code)}
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  {ar ? "لا توجد حركات بهذه العملة." : "No movements in this currency."}
                </div>
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
