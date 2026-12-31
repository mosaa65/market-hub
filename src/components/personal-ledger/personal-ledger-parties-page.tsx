import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookUser,
  CirclePlus,
  Edit3,
  Eye,
  UserRound,
  UserRoundX,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CurrencySelect } from "@/components/currency/currency-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsView } from "@/components/ui/records-view";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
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
const selectClass =
  "h-10 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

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
      header: ar ? "الشخص / بيانات التواصل" : "Person / contact",
      sortable: true,
      cell: (party) => (
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <UserRound className="size-4" />
          </span>
          <div className="min-w-0">
            <span className="block truncate text-sm font-bold text-foreground">{party.name}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {party.phone || (ar ? "لا يوجد رقم هاتف" : "No phone number")}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "receivable",
      header: ar ? "له عنده" : "Due to owner",
      align: "end",
      sortable: true,
      cell: (party) => (
        <span className="font-mono text-xs font-bold tabular-nums text-emerald-600">
          {personalMoney(personalBalanceFor(party, currencyCode).receivable, currencyCode)}
        </span>
      ),
    },
    {
      key: "payable",
      header: ar ? "عليه له" : "Due to party",
      align: "end",
      sortable: true,
      cell: (party) => (
        <span className="font-mono text-xs font-bold tabular-nums text-rose-600">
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
      header: ar ? "إجراءات" : "Actions",
      align: "end",
      cell: (party) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="icon"
            title={ar ? "كشف الحساب" : "Statement"}
            onClick={(event) => {
              event.stopPropagation();
              setSelected(party);
            }}
          >
            <Eye className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title={ar ? "تعديل" : "Edit"}
            onClick={(event) => {
              event.stopPropagation();
              openEdit(party);
            }}
          >
            <Edit3 className="size-4" />
          </Button>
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
      toast.error(ar ? "اكتب اسم الشخص أو الجهة" : "Enter a person or party name");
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
        toast.success(ar ? "تم تحديث بيانات الطرف" : "Party updated");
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
        error instanceof Error ? error.message : ar ? "تعذر حفظ الطرف" : "Could not save party",
      );
    }
  }

  return (
    <div className="min-w-0 space-y-4 pb-8" dir={ar ? "rtl" : "ltr"}>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <BookUser className="size-5 text-primary" />
            <h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">
              {ar ? "الأطراف الشخصية" : "Personal parties"}
            </h1>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {ar
              ? "أشخاص وجهات يتعامل معهم المالك بماله الخاص، بعيدًا عن قائمة عملاء وموردي المنشأة."
              : "People and parties the owner deals with personally, apart from company customers and suppliers."}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link to="/personal-ledger">{ar ? "رجوع للسجل" : "Back to register"}</Link>
          </Button>
          <Button onClick={openCreate}>
            <CirclePlus className="me-1.5 size-4" />
            {ar ? "إضافة طرف" : "Add party"}
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <VortexMetricCard
          title={ar ? "الأطراف النشطة" : "Active parties"}
          value={totals.active}
          currency={false}
          icon={UsersRound}
          tone="info"
        />
        <VortexMetricCard
          title={ar ? `له عند الآخرين · ${currencyCode}` : `Due to owner · ${currencyCode}`}
          value={totals.receivable}
          currency={symbol}
          icon={ArrowDownLeft}
          tone="success"
        />
        <VortexMetricCard
          title={ar ? `عليه للآخرين · ${currencyCode}` : `Due to others · ${currencyCode}`}
          value={totals.payable}
          currency={symbol}
          icon={ArrowUpRight}
          tone="warning"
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
          title: ar ? "لا توجد أطراف شخصية" : "No personal parties",
          description: ar
            ? "أضف أول شخص لتسجيل ما لك أو ما عليك خارج المنشأة."
            : "Add the first person to track personal balances outside the company.",
          action: <Button onClick={openCreate}>{ar ? "إضافة طرف" : "Add party"}</Button>,
        }}
        toolbar={
          <RecordsToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder={ar ? "ابحث بالاسم أو رقم الهاتف…" : "Search name or phone…"}
            resultCount={visibleRows.length}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            viewModes={["table", "cards", "list"]}
            hideFilter
            action={
              <Button onClick={openCreate}>
                <CirclePlus className="me-1.5 size-4" />
                {ar ? "إضافة طرف" : "Add party"}
              </Button>
            }
          >
            {activeCurrencies.length > 1 ? (
              <div className="flex items-center gap-2 border-t border-border/50 pt-2">
                <span className="text-[11px] text-muted-foreground">
                  {ar ? "عرض الأرصدة بعملة" : "Show balances in"}
                </span>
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
      />
    </div>
  );
}

function PartyCard({
  party,
  currencyCode,
  ar,
  compact,
  onStatement,
  onEdit,
}: {
  party: PersonalLedgerParty;
  currencyCode: string;
  ar: boolean;
  compact?: boolean;
  onStatement: () => void;
  onEdit: () => void;
}) {
  const balance = personalBalanceFor(party, currencyCode);
  return (
    <div
      className={`rounded-2xl border border-border/70 bg-card p-3 ${compact ? "flex items-center justify-between gap-3" : "space-y-3"}`}
    >
      <button
        type="button"
        onClick={onStatement}
        className="flex min-w-0 items-center gap-2 text-start"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <UserRound className="size-4" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold">{party.name}</span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {party.phone || (ar ? "بدون رقم" : "No phone")}
          </span>
        </span>
      </button>
      <div className={`grid grid-cols-2 gap-2 ${compact ? "min-w-[220px]" : ""}`}>
        <span className="rounded-xl bg-emerald-500/5 px-2 py-1 text-[10px] text-muted-foreground">
          {ar ? "له عنده" : "Due to owner"}
          <b className="mt-0.5 block font-mono text-xs text-emerald-600">
            {personalMoney(balance.receivable, currencyCode)}
          </b>
        </span>
        <span className="rounded-xl bg-rose-500/5 px-2 py-1 text-[10px] text-muted-foreground">
          {ar ? "عليه له" : "Due to party"}
          <b className="mt-0.5 block font-mono text-xs text-rose-600">
            {personalMoney(balance.payable, currencyCode)}
          </b>
        </span>
      </div>
      <div className="flex gap-1">
        <Button
          variant="ghost"
          size="icon"
          title={ar ? "كشف" : "Statement"}
          onClick={(event) => {
            event.stopPropagation();
            onStatement();
          }}
        >
          <Eye className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title={ar ? "تعديل" : "Edit"}
          onClick={(event) => {
            event.stopPropagation();
            onEdit();
          }}
        >
          <Edit3 className="size-4" />
        </Button>
      </div>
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
                ? "تعديل الطرف الشخصي"
                : "Edit personal party"
              : p.ar
                ? "إضافة طرف شخصي"
                : "Add personal party"}
          </SheetTitle>
          <SheetDescription>
            {p.ar
              ? "هذه البيانات محفوظة في دفتر المالك الشخصي فقط."
              : "These details are saved only in the owner's personal ledger."}
          </SheetDescription>
        </SheetHeader>
        <div className="mt-6 space-y-4">
          <label className="block">
            <span className={inputLabel}>
              {p.ar ? "اسم الشخص أو الجهة *" : "Person or party name *"}
            </span>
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
                {p.ar
                  ? "الطرف نشط ويسمح بتسجيل حركات جديدة"
                  : "Active party can receive new movements"}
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
                <span>
                  {p.ar ? "إدخال رصيد قائم عند بداية التسجيل" : "Enter an existing opening balance"}
                </span>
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
                    <select
                      value={p.openingSide}
                      onChange={(event) =>
                        p.setOpeningSide(event.target.value as "RECEIVABLE" | "PAYABLE")
                      }
                      className={selectClass}
                    >
                      <option value="RECEIVABLE">
                        {p.ar ? "له عند الطرف — الطرف مدين لي" : "Due to owner — party owes me"}
                      </option>
                      <option value="PAYABLE">
                        {p.ar ? "عليه للطرف — أنا مدين له" : "Due to party — I owe them"}
                      </option>
                    </select>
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
                    ? "إضافة إلى الدفتر"
                    : "Add to ledger"}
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
                {party.phone || (ar ? "كشف حساب شخصي" : "Personal statement")}
              </SheetDescription>
            </SheetHeader>
            <div className="mt-5 flex gap-2">
              <div className="flex-1 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.04] p-3">
                <span className="text-[11px] text-muted-foreground">
                  {ar ? "له عنده" : "Due to owner"}
                </span>
                <b className="mt-1 block font-mono text-sm text-emerald-600">
                  {personalMoney(balance.receivable, currencyCode)}
                </b>
              </div>
              <div className="flex-1 rounded-2xl border border-rose-500/20 bg-rose-500/[0.04] p-3">
                <span className="text-[11px] text-muted-foreground">
                  {ar ? "عليه له" : "Due to party"}
                </span>
                <b className="mt-1 block font-mono text-sm text-rose-600">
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
                {ar ? "تعديل بيانات" : "Edit details"}
              </Button>
            </div>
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
