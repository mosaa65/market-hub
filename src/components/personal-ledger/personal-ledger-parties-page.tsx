import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CirclePlus,
  Edit3,
  Eye,
  HandCoins,
  Receipt,
  UserRound,
  UserRoundX,
  UsersRound,
} from "lucide-react";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { IconButton } from "@/components/ui/icon-button";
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
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsView } from "@/components/ui/records-view";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexMetricCard } from "@/components/vortex-ui";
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
  personalBalanceFor,
  personalMoney,
  personalMovementLabel,
  personalVoucherTypeLabel,
} from "./personal-ledger-utils";
import type { PersonalLedgerParty } from "@/lib/personal-ledger/types";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import { toast } from "@/components/ui/sonner";
import { todayKey } from "@/lib/time/business-date";

const inputClass = "h-10 rounded-xl";

export function PersonalLedgerPartiesPage() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const partiesQuery = usePersonalLedgerParties();
  const parties = partiesQuery.data ?? [];
  const { activeCurrencies, baseCurrency } = useCurrencies();
  const [currencyCode, setCurrencyCode] = useState(baseCurrency);
  const [search, setSearch] = useState("");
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
  const currency = activeCurrencies.find((item) => item.code === currencyCode);
  const symbol = currency?.symbol || currencyCode;

  useEffect(() => {
    if (!activeCurrencies.some((item) => item.code === currencyCode) && baseCurrency)
      setCurrencyCode(baseCurrency);
    if (!activeCurrencies.some((item) => item.code === openingCurrency) && baseCurrency)
      setOpeningCurrency(baseCurrency);
  }, [activeCurrencies, baseCurrency, currencyCode, openingCurrency]);

  const visibleRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const filtered = parties.filter((party) => {
      if (!query) return true;
      return [party.name, party.phone, party.notes]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase().includes(query));
    });
    if (!sort) return filtered;
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sort.key === "name") return a.name.localeCompare(b.name) * direction;
      const aBalance = personalBalanceFor(a, currencyCode);
      const bBalance = personalBalanceFor(b, currencyCode);
      if (sort.key === "receivable") return (aBalance.receivable - bBalance.receivable) * direction;
      if (sort.key === "payable") return (aBalance.payable - bBalance.payable) * direction;
      return a.created_at.localeCompare(b.created_at) * direction;
    });
  }, [parties, search, sort, currencyCode]);

  const totals = useMemo(() => {
    return {
      active: parties.filter((party) => party.is_active).length,
      receivableCount: parties.filter(
        (party) => personalBalanceFor(party, currencyCode).receivable > 0.005,
      ).length,
      payableCount: parties.filter(
        (party) => personalBalanceFor(party, currencyCode).payable > 0.005,
      ).length,
      receivable: parties.reduce(
        (sum, party) => sum + personalBalanceFor(party, currencyCode).receivable,
        0,
      ),
      payable: parties.reduce(
        (sum, party) => sum + personalBalanceFor(party, currencyCode).payable,
        0,
      ),
    };
  }, [parties, currencyCode]);

  const columns: DataTableColumn<PersonalLedgerParty>[] = [
    {
      key: "name",
      header: ar ? "الشخص" : "Person",
      sortable: true,
      cell: (party) => (
        <div className="flex items-center gap-2 py-0.5">
          <PartyAvatar name={party.name} className="size-7 text-[10px]" />
          <div className="min-w-0">
            <span className="block truncate text-xs font-medium text-foreground">{party.name}</span>
            <span className="block truncate font-mono text-[10px] text-muted-foreground" dir="ltr">
              {party.phone ? toSystemDigits(party.phone) : "—"}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "receivable",
      header: ar ? "لك عنده" : "Owes you",
      align: "end",
      sortable: true,
      cell: (party) => (
        <span className="font-mono text-xs font-bold tabular-nums text-amber-600 dark:text-amber-400">
          {personalMoney(personalBalanceFor(party, currencyCode).receivable, currencyCode)}
        </span>
      ),
    },
    {
      key: "payable",
      header: ar ? "له عندك" : "You owe",
      align: "end",
      sortable: true,
      cell: (party) => (
        <span className="font-mono text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
          {personalMoney(personalBalanceFor(party, currencyCode).payable, currencyCode)}
        </span>
      ),
    },
    {
      key: "status",
      header: ar ? "الحالة" : "Status",
      cell: (party) =>
        party.is_active ? (
          <StatusBadge tone="success">{ar ? "نشط" : "Active"}</StatusBadge>
        ) : (
          <StatusBadge tone="neutral">{ar ? "موقوف" : "Inactive"}</StatusBadge>
        ),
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
  ];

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
    <div className="min-w-0 space-y-4 pb-8" dir={ar ? "rtl" : "ltr"}>
      <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">
            {ar ? "الأشخاص" : "People"}
          </h1>
          <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
            {toSystemDigits(visibleRows.length.toString())}
          </span>
        </div>
        <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-95 active:scale-95 sm:px-3.5"
          >
            <CirclePlus className="size-4 shrink-0" />
            <span>{ar ? "إضافة شخص" : "Add person"}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <VortexMetricCard
          title={ar ? "الأشخاص النشطون" : "Active people"}
          value={totals.active}
          type="count"
          currency={false}
          subtitle={`${toSystemDigits(parties.length.toString())} ${ar ? "إجمالي" : "total"}`}
          icon={<UsersRound className="size-4 text-blue-500" />}
          gradient="blue"
        />
        <VortexMetricCard
          title={ar ? "لك عند الآخرين" : "Owed to you"}
          value={totals.receivable}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(totals.receivableCount.toString())} ${ar ? "شخص" : "people"}`}
          icon={<ArrowDownLeft className="size-4 text-amber-500" />}
          gradient="amber"
        />
        <VortexMetricCard
          title={ar ? "للآخرين عندك" : "You owe"}
          value={totals.payable}
          type="currency"
          currency={symbol}
          subtitle={`${toSystemDigits(totals.payableCount.toString())} ${ar ? "شخص" : "people"}`}
          icon={<ArrowUpRight className="size-4 text-emerald-500" />}
          gradient="emerald"
        />
      </div>

      <RecordsView
        rows={visibleRows}
        getRowId={(party) => party.id}
        viewMode={viewMode}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        onRowClick={setSelected}
        loading={partiesQuery.isLoading}
        refreshing={partiesQuery.isFetching && !partiesQuery.isLoading}
        error={partiesQuery.error}
        onRetry={() => void partiesQuery.refetch()}
        empty={{
          title: ar ? "لا يوجد أشخاص" : "No people yet",
          action: <Button onClick={openCreate}>{ar ? "إضافة شخص" : "Add person"}</Button>,
        }}
        toolbar={
          <RecordsToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder={ar ? "البحث بالاسم أو رقم الهاتف..." : "Search name or phone..."}
            sticky={false}
            compactSearch={false}
            resultCount={visibleRows.length}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            viewModes={["table", "cards", "list"]}
            hideFilter
          >
            {activeCurrencies.length > 1 ? (
              <div className="flex items-center gap-2 border-t border-border/50 pt-2">
                <CurrencySelect
                  value={currencyCode}
                  onChange={(code) => {
                    if (code) setCurrencyCode(code);
                  }}
                  showRate={false}
                  size="sm"
                  label={ar ? "عملة الأرصدة" : "Balance currency"}
                  className="w-[170px]"
                />
              </div>
            ) : null}
          </RecordsToolbar>
        }
        renderCard={(party) => (
          <PartyCard
            party={party}
            currencyCode={currencyCode}
            ar={ar}
            onStatement={() => setSelected(party)}
            onEdit={() => openEdit(party)}
            onVoucher={(type) => openVoucher(type, party)}
          />
        )}
        renderListRow={(party) => (
          <PartyCard
            party={party}
            currencyCode={currencyCode}
            ar={ar}
            compact
            onStatement={() => setSelected(party)}
            onEdit={() => openEdit(party)}
            onVoucher={(type) => openVoucher(type, party)}
          />
        )}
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
            variant="ghost"
            tooltip
            round
            ariaLabel={ar ? "سند قبض" : "Receipt"}
            icon={<Receipt className="text-emerald-600" />}
            onClick={() => onVoucher("RECEIPT")}
          />
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            round
            ariaLabel={ar ? "سند صرف" : "Payment"}
            icon={<HandCoins className="text-rose-600" />}
            onClick={() => onVoucher("PAYMENT")}
          />
        </>
      ) : null}
      <IconButton
        size="sm"
        variant="ghost"
        tooltip
        round
        ariaLabel={ar ? "كشف الحساب" : "Statement"}
        icon={<Eye />}
        onClick={onStatement}
      />
      <IconButton
        size="sm"
        variant="ghost"
        tooltip
        round
        ariaLabel={ar ? "تعديل" : "Edit"}
        icon={<Edit3 />}
        onClick={onEdit}
      />
    </>
  );
}

function PartyCard({
  party,
  currencyCode,
  ar,
  compact,
  onStatement,
  onEdit,
  onVoucher,
}: {
  party: PersonalLedgerParty;
  currencyCode: string;
  ar: boolean;
  compact?: boolean;
  onStatement: () => void;
  onEdit: () => void;
  onVoucher: (type: PersonalVoucherDialogType) => void;
}) {
  const balance = personalBalanceFor(party, currencyCode);
  const identity = (
    <div className="flex min-w-0 items-center gap-2">
      <PartyAvatar name={party.name} className="size-8 text-[11px]" />
      <div className="min-w-0">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-bold text-foreground">{party.name}</span>
          {!party.is_active ? (
            <StatusBadge tone="neutral" className="px-1.5 py-0 text-[10px]">
              {ar ? "موقوف" : "Inactive"}
            </StatusBadge>
          ) : null}
        </span>
        <span className="block truncate font-mono text-[10px] text-muted-foreground" dir="ltr">
          {party.phone ? toSystemDigits(party.phone) : "—"}
        </span>
      </div>
    </div>
  );
  const balances = (
    <div className={cn("grid grid-cols-2 gap-2", compact && "min-w-[220px]")}>
      <span className="rounded-xl bg-amber-500/5 px-2 py-1 text-[10px] text-muted-foreground">
        {ar ? "لك عنده" : "Owes you"}
        <b className="mt-0.5 block font-mono text-xs text-amber-600 dark:text-amber-400">
          {personalMoney(balance.receivable, currencyCode)}
        </b>
      </span>
      <span className="rounded-xl bg-emerald-500/5 px-2 py-1 text-[10px] text-muted-foreground">
        {ar ? "له عندك" : "You owe"}
        <b className="mt-0.5 block font-mono text-xs text-emerald-600 dark:text-emerald-400">
          {personalMoney(balance.payable, currencyCode)}
        </b>
      </span>
    </div>
  );
  const actions = (
    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <PartyActions
        party={party}
        ar={ar}
        onStatement={onStatement}
        onEdit={onEdit}
        onVoucher={onVoucher}
      />
    </div>
  );
  if (compact) {
    return (
      <div
        className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card p-3 transition hover:border-primary/30"
        onClick={onStatement}
      >
        {identity}
        <div className="hidden sm:block">{balances}</div>
        {actions}
      </div>
    );
  }
  return (
    <div
      className="card-mullak flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-3 transition-all duration-200 hover:shadow-md sm:p-4.5"
      onClick={onStatement}
    >
      {identity}
      <div className="mt-3 border-t border-border/60 pt-3">{balances}</div>
      <div className="mt-3 flex justify-end border-t border-border/60 pt-2">{actions}</div>
    </div>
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
