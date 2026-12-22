import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeftRight,
  BadgeCheck,
  CalendarClock,
  Check,
  CircleDollarSign,
  Coins,
  Crown,
  Hash,
  Languages,
  Lock,
  Plus,
  PowerOff,
  RefreshCw,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";
import {
  SettingsPanel,
  SettingsSaveBar,
  SettingsStat,
  SettingsSwitchRow,
} from "@/components/settings/settings-blocks";
import {
  useCurrencies,
  useCreateCurrency,
  useSetBaseCurrency,
  useUpdateCurrency,
  type CurrencyRow,
} from "@/hooks/use-currencies";
import { CurrencyFlag } from "@/components/currency/currency-flag";
import { ActionButton } from "@/components/ui/action-button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { confirmAction } from "@/components/ui/confirm-host";
import { toast } from "@/components/ui/sonner";
import { normalizeSearchText } from "@/lib/fuzzy-search";
import {
  KNOWN_CURRENCIES,
  knownCurrency,
  type KnownCurrency,
} from "@/lib/currency/currency-catalog";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

/**
 * CurrenciesSection — كتالوج العملات بأسلوب واجهات الإعدادات (الرسائل/الترقيم):
 *
 *  • بطاقة العملة الأساسية في الأعلى بعلمها ومعاينة مبلغ حي.
 *  • مؤشرات سريعة: المفعّلة، المعطّلة، المسعّرة، الأسعار القديمة.
 *  • قائمة جانبية بأعلام الدول (بحث + تصفية) ومحرّر تفصيلي للعملة المحددة.
 *  • إضافة عملة باختيار سريع من كتالوج العملات الشائعة يملأ كل الحقول.
 */

interface CurrenciesSectionProps {
  canEdit: boolean;
  lang: string;
}

type Filter = "all" | "active" | "inactive";
type Selection = { kind: "currency"; code: string } | { kind: "new" };

const SAMPLE_AMOUNT = 1250000.4567;
const STALE_DAYS = 30;

function sampleAmount(decimals: number): string {
  return toSystemDigits(
    new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(SAMPLE_AMOUNT),
  );
}

function formatRate(value: number): string {
  return toSystemDigits(
    new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 }).format(value),
  );
}

function daysSince(date: string | null): number | null {
  if (!date) return null;
  const time = Date.parse(date.length === 10 ? `${date}T00:00:00` : date);
  if (!Number.isFinite(time)) return null;
  return Math.max(0, Math.floor((Date.now() - time) / 86_400_000));
}

function currencyName(row: { name_ar: string; name_en: string }, isAr: boolean) {
  return (isAr ? row.name_ar || row.name_en : row.name_en || row.name_ar) || "—";
}

/* -------------------------------------------------------------------------- */
/*                                Main section                                */
/* -------------------------------------------------------------------------- */

export function CurrenciesSection({ canEdit, lang }: CurrenciesSectionProps) {
  const isAr = lang === "ar";
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const { currencies, baseCurrency, isLoading, error, refetch } = useCurrencies();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selection, setSelectionState] = useState<Selection | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const setSelection = (next: Selection | null, scroll = true) => {
    setSelectionState(next);
    // على الجوال المحرّر تحت القائمة: انزل إليه بعد الاختيار.
    if (scroll && typeof window !== "undefined" && window.innerWidth < 1024) {
      requestAnimationFrame(() =>
        editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    }
  };

  const sorted = useMemo(
    () =>
      [...currencies].sort((a, b) => {
        if (a.code === baseCurrency) return -1;
        if (b.code === baseCurrency) return 1;
        if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
        return (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.code.localeCompare(b.code);
      }),
    [currencies, baseCurrency],
  );

  const filtered = useMemo(() => {
    const q = normalizeSearchText(search);
    return sorted.filter((row) => {
      if (filter === "active" && !row.is_active) return false;
      if (filter === "inactive" && row.is_active) return false;
      if (!q) return true;
      return normalizeSearchText(
        `${row.code} ${row.name_ar} ${row.name_en} ${row.symbol}`,
      ).includes(q);
    });
  }, [sorted, search, filter]);

  // اختيار تلقائي: العملة الأساسية أولًا.
  useEffect(() => {
    if (selection || sorted.length === 0) return;
    setSelectionState({ kind: "currency", code: sorted[0].code });
  }, [selection, sorted]);

  const baseRow = currencies.find((c) => c.code === baseCurrency);
  const activeCount = currencies.filter((c) => c.is_active).length;
  const foreign = currencies.filter((c) => c.is_active && c.code !== baseCurrency);
  const pricedCount = foreign.filter((c) => c.last_rate != null).length;
  const staleCount = foreign.filter((c) => {
    const age = daysSince(c.last_rate_date);
    return c.last_rate == null || (age != null && age > STALE_DAYS);
  }).length;

  const selectedRow =
    selection?.kind === "currency" ? currencies.find((c) => c.code === selection.code) : undefined;

  const filters: { id: Filter; label: string; count: number }[] = [
    { id: "all", label: t("الكل", "All"), count: currencies.length },
    { id: "active", label: t("المفعّلة", "Active"), count: activeCount },
    { id: "inactive", label: t("المعطّلة", "Inactive"), count: currencies.length - activeCount },
  ];

  return (
    <div className="flex flex-col gap-3" dir={isAr ? "rtl" : "ltr"}>
      {!canEdit && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-border/60 bg-tone-warning px-3 py-2 text-xs text-tone-warning-fg"
        >
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          {t(
            "عرض فقط — تحتاج صلاحية المالك أو المدير لتعديل العملات.",
            "View only — owner or manager access is required to change currencies.",
          )}
        </p>
      )}

      {/* ─────────────────────── بطاقة العملة الأساسية ─────────────────────── */}
      <BaseCurrencyHero
        code={baseCurrency}
        row={baseRow}
        isAr={isAr}
        loading={isLoading}
        onRefresh={() => void refetch()}
      />

      {/* ───────────────────────────── المؤشرات ───────────────────────────── */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <SettingsStat
          tone="success"
          icon={<BadgeCheck />}
          label={t("عملات مفعّلة", "Active currencies")}
          value={toSystemDigits(activeCount)}
        />
        <SettingsStat
          tone="neutral"
          icon={<PowerOff />}
          label={t("عملات معطّلة", "Inactive")}
          value={toSystemDigits(currencies.length - activeCount)}
        />
        <SettingsStat
          tone="info"
          icon={<TrendingUp />}
          label={t("لها سعر صرف", "With exchange rate")}
          value={`${toSystemDigits(pricedCount)} / ${toSystemDigits(foreign.length)}`}
        />
        <SettingsStat
          tone={staleCount > 0 ? "warning" : "success"}
          icon={staleCount > 0 ? <AlertTriangle /> : <Check />}
          label={t("تحتاج تحديث السعر", "Rates need update")}
          value={toSystemDigits(staleCount)}
        />
      </div>

      {/* ───────────────────────────── المحتوى ───────────────────────────── */}
      {isLoading ? (
        <div className="grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
          <div className="h-80 animate-pulse rounded-xl border border-border/60 bg-muted/40" />
          <div className="h-80 animate-pulse rounded-xl border border-border/60 bg-muted/40" />
        </div>
      ) : error ? (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">
            {t("تعذر تحميل العملات: ", "Could not load currencies: ")}
            {error.message}
          </span>
          <ActionButton
            size="sm"
            tone="outline"
            icon={<RefreshCw />}
            onClick={() => void refetch()}
          >
            {t("إعادة المحاولة", "Retry")}
          </ActionButton>
        </div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
          {/* القائمة الجانبية */}
          <SettingsPanel
            icon={<Coins />}
            title={t("العملات", "Currencies")}
            meta={
              <span className="flex items-center gap-1.5">
                <span className="inline-flex h-5 items-center rounded-full bg-tone-neutral px-2 text-[11px] font-semibold tabular-nums text-tone-neutral-fg">
                  {toSystemDigits(currencies.length)}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setSelection({ kind: "new" })}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold transition",
                      selection?.kind === "new"
                        ? "bg-primary text-primary-foreground"
                        : "bg-primary/10 text-primary hover:bg-primary/15",
                    )}
                  >
                    <Plus className="size-3.5" />
                    {t("إضافة", "Add")}
                  </button>
                )}
              </span>
            }
            bodyClassName="p-0"
            className="lg:sticky lg:top-3"
          >
            <div className="space-y-2 border-b border-border/50 p-2">
              <SearchInput
                value={search}
                onValueChange={setSearch}
                size="md"
                enableVoice={false}
                placeholder={t("ابحث: ريال، USD، $", "Search: riyal, USD, $")}
                aria-label={t("البحث في العملات", "Search currencies")}
                clearLabel={t("مسح البحث", "Clear search")}
                resultCount={search ? filtered.length : undefined}
              />
              <div className="flex gap-1 rounded-lg bg-muted/50 p-0.5" role="tablist">
                {filters.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      "flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition",
                      filter === f.id
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {f.label}
                    <span className="tabular-nums opacity-60">{toSystemDigits(f.count)}</span>
                  </button>
                ))}
              </div>
            </div>

            <ul className="max-h-[60vh] divide-y divide-border/40 overflow-y-auto overscroll-contain custom-scrollbar lg:max-h-[560px]">
              {filtered.length === 0 ? (
                <li className="px-4 py-8 text-center text-[13px] text-muted-foreground">
                  {t("لا توجد عملات تطابق البحث.", "No currencies match.")}
                </li>
              ) : (
                filtered.map((row) => (
                  <CurrencyListItem
                    key={row.code}
                    row={row}
                    isAr={isAr}
                    isBase={row.code === baseCurrency}
                    baseCurrency={baseCurrency}
                    active={selection?.kind === "currency" && selection.code === row.code}
                    onSelect={() => setSelection({ kind: "currency", code: row.code })}
                  />
                ))
              )}
            </ul>
          </SettingsPanel>

          {/* المحرّر */}
          <div ref={editorRef} className="min-w-0 scroll-mt-3">
            {selection?.kind === "new" && canEdit ? (
              <NewCurrencyPanel
                isAr={isAr}
                lang={lang}
                existing={currencies}
                onCancel={() =>
                  setSelection(sorted[0] ? { kind: "currency", code: sorted[0].code } : null)
                }
                onCreated={(code) => setSelection({ kind: "currency", code })}
              />
            ) : selectedRow ? (
              <CurrencyDetail
                key={`${selectedRow.code}-${selectedRow.name_ar}-${selectedRow.symbol}-${selectedRow.decimal_places}-${selectedRow.is_active}`}
                row={selectedRow}
                baseCurrency={baseCurrency}
                canEdit={canEdit}
                isAr={isAr}
                lang={lang}
              />
            ) : (
              <div className="grid min-h-60 place-items-center rounded-xl border border-dashed border-border/70 text-sm text-muted-foreground">
                {t("اختر عملة من القائمة", "Pick a currency from the list")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Base hero card                               */
/* -------------------------------------------------------------------------- */

function BaseCurrencyHero({
  code,
  row,
  isAr,
  loading,
  onRefresh,
}: {
  code: string;
  row?: CurrencyRow;
  isAr: boolean;
  loading: boolean;
  onRefresh: () => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const known = knownCurrency(code);
  const name = row
    ? currencyName(row, isAr)
    : known
      ? isAr
        ? known.name_ar
        : known.name_en
      : code;
  const symbol = row?.symbol ?? known?.symbol ?? code;
  const decimals = row?.decimal_places ?? known?.decimal_places ?? 2;

  return (
    <section className="relative overflow-hidden rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/[0.12] via-card to-card p-4 shadow-sm sm:p-5">
      <span
        aria-hidden
        className="pointer-events-none absolute -end-10 -top-12 size-44 rounded-full bg-primary/10 blur-2xl"
      />
      <div className="relative flex flex-wrap items-center gap-4">
        <div className="relative">
          <CurrencyFlag code={code} size="xl" className="ring-4" />
          <span className="absolute -bottom-1 -end-1 grid size-6 place-items-center rounded-full bg-amber-500 text-white shadow ring-2 ring-card">
            <Crown className="size-3.5" />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold text-primary">
            {t("العملة الأساسية للمنشأة", "Company base currency")}
          </p>
          <h2 className="mt-0.5 flex flex-wrap items-center gap-2 text-lg font-black text-foreground sm:text-xl">
            {loading ? <span className="h-6 w-32 animate-pulse rounded bg-muted" /> : name}
            <span
              className="rounded-md bg-background/80 px-2 py-0.5 font-mono text-xs font-bold text-muted-foreground ring-1 ring-border/60"
              dir="ltr"
            >
              {code}
            </span>
          </h2>
          <p className="mt-1 text-[11.5px] leading-5 text-muted-foreground">
            {t(
              "تُحسب بها الأرصدة والقيود والتقارير، وتُحوَّل إليها كل عملة أخرى بسعر الصرف.",
              "Balances, journals and reports are kept in it; other currencies convert into it.",
            )}
          </p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <div className="flex-1 rounded-xl border border-border/60 bg-background/70 px-3.5 py-2 text-end backdrop-blur sm:flex-none">
            <div className="text-[10px] font-medium text-muted-foreground">
              {t("هكذا تظهر المبالغ", "Amounts look like")}
            </div>
            <div className="mt-0.5 whitespace-nowrap text-base font-black tabular-nums text-foreground">
              {sampleAmount(decimals)} <bdi className="text-primary">{symbol}</bdi>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            aria-label={t("تحديث", "Refresh")}
            title={t("تحديث", "Refresh")}
            className="grid size-9 shrink-0 place-items-center rounded-full border border-border/60 bg-background/70 text-muted-foreground transition hover:text-primary"
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </button>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 List item                                  */
/* -------------------------------------------------------------------------- */

function CurrencyListItem({
  row,
  isAr,
  isBase,
  baseCurrency,
  active,
  onSelect,
}: {
  row: CurrencyRow;
  isAr: boolean;
  isBase: boolean;
  baseCurrency: string;
  active: boolean;
  onSelect: () => void;
}) {
  const age = daysSince(row.last_rate_date);
  const stale =
    !isBase && row.is_active && (row.last_rate == null || (age != null && age > STALE_DAYS));
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? "true" : undefined}
        className={cn(
          "relative flex w-full items-center gap-2.5 px-3 py-2.5 text-start transition-colors",
          active ? "bg-primary/10" : "hover:bg-muted/50",
        )}
      >
        {active && (
          <span
            className="absolute inset-y-1.5 start-0 w-1 rounded-e-full bg-primary"
            aria-hidden="true"
          />
        )}
        <span className="relative">
          <CurrencyFlag code={row.code} size="md" muted={!row.is_active} />
          {isBase && (
            <span className="absolute -bottom-0.5 -end-0.5 grid size-4 place-items-center rounded-full bg-amber-500 text-white ring-2 ring-card">
              <Crown className="size-2.5" />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span
              className={cn(
                "truncate text-[13px] text-foreground",
                active ? "font-bold" : "font-semibold",
                !row.is_active && "text-muted-foreground",
              )}
            >
              {currencyName(row, isAr)}
            </span>
            {!row.is_active && (
              <span className="shrink-0 rounded-full bg-tone-neutral px-1.5 py-px text-[9.5px] font-semibold text-tone-neutral-fg">
                {isAr ? "معطّلة" : "Off"}
              </span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="font-mono font-semibold" dir="ltr">
              {row.code}
            </span>
            <span className="size-1 rounded-full bg-border" aria-hidden />
            <bdi className="truncate">{row.symbol}</bdi>
          </span>
        </span>
        <span className="shrink-0 text-end">
          {isBase ? (
            <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
              {isAr ? "الأساس" : "Base"}
            </span>
          ) : row.last_rate != null ? (
            <span className="block">
              <span
                className="block font-mono text-[12px] font-bold tabular-nums text-foreground"
                dir="ltr"
              >
                {formatRate(row.last_rate)}
              </span>
              <span
                className={cn(
                  "block text-[9.5px]",
                  stale ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground",
                )}
              >
                {stale ? (isAr ? "سعر قديم" : "Stale") : baseCurrency}
              </span>
            </span>
          ) : row.is_active ? (
            <span className="rounded-full bg-tone-warning px-1.5 py-0.5 text-[9.5px] font-semibold text-tone-warning-fg">
              {isAr ? "بلا سعر" : "No rate"}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/*                                Detail editor                               */
/* -------------------------------------------------------------------------- */

function CurrencyDetail({
  row,
  baseCurrency,
  canEdit,
  isAr,
  lang,
}: {
  row: CurrencyRow;
  baseCurrency: string;
  canEdit: boolean;
  isAr: boolean;
  lang: string;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const update = useUpdateCurrency();
  const setBase = useSetBaseCurrency();
  const [nameAr, setNameAr] = useState(row.name_ar);
  const [nameEn, setNameEn] = useState(row.name_en);
  const [symbol, setSymbol] = useState(row.symbol);
  const [decimals, setDecimals] = useState(row.decimal_places);
  const [active, setActive] = useState(row.is_active);
  const [saveError, setSaveError] = useState<string | null>(null);

  const isBase = row.code === baseCurrency;
  const known = knownCurrency(row.code);
  const dirty =
    nameAr.trim() !== row.name_ar ||
    nameEn.trim() !== row.name_en ||
    symbol.trim() !== row.symbol ||
    decimals !== row.decimal_places ||
    active !== row.is_active;
  const valid = nameAr.trim().length > 0 && nameEn.trim().length > 0 && symbol.trim().length > 0;
  const age = daysSince(row.last_rate_date);
  const stale = row.last_rate == null || (age != null && age > STALE_DAYS);

  const discard = () => {
    setNameAr(row.name_ar);
    setNameEn(row.name_en);
    setSymbol(row.symbol);
    setDecimals(row.decimal_places);
    setActive(row.is_active);
    setSaveError(null);
  };

  const save = async () => {
    if (!valid) {
      setSaveError(t("الاسمان والرمز مطلوبة", "Names and symbol are required"));
      return;
    }
    setSaveError(null);
    try {
      await update.mutateAsync({
        code: row.code,
        name_ar: nameAr.trim(),
        name_en: nameEn.trim(),
        symbol: symbol.trim(),
        decimal_places: decimals,
        is_active: active,
      });
      toast.success(t("تم حفظ العملة", "Currency saved"));
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t("تعذر الحفظ", "Save failed"));
    }
  };

  const makeBase = async () => {
    const ok = await confirmAction({
      title: t(`اعتماد ${row.name_ar} عملةً أساسية؟`, `Make ${row.name_en} the base currency?`),
      description: t(
        "يؤثر التغيير على العمليات الجديدة فقط؛ تبقى المستندات السابقة بعملتها وسعرها المجمّد. تأكد من تسجيل أسعار الصرف مقابل العملة الجديدة.",
        "Only new operations are affected; past documents keep their frozen currency and rate. Make sure exchange rates exist against the new base.",
      ),
      confirmLabel: t("اعتماد", "Confirm"),
      tone: "default",
    });
    if (!ok) return;
    try {
      await setBase.mutateAsync(row.code);
      toast.success(t("تم تغيير العملة الأساسية", "Base currency changed"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("تعذر التغيير", "Update failed"));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* رأس العملة + المعاينة */}
      <section className="overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-border/50 p-3.5">
          <CurrencyFlag code={row.code} size="lg" muted={!active} />
          <div className="min-w-0 flex-1">
            <h3 className="flex flex-wrap items-center gap-1.5 text-[15px] font-black text-foreground">
              {currencyName({ name_ar: nameAr, name_en: nameEn }, isAr)}
              <span className="font-mono text-[11px] font-bold text-muted-foreground" dir="ltr">
                {row.code}
              </span>
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {isBase && (
                <StatusChip
                  className="bg-amber-500/12 text-amber-700 dark:text-amber-300"
                  icon={<Crown />}
                >
                  {t("العملة الأساسية", "Base currency")}
                </StatusChip>
              )}
              <StatusChip
                className={
                  active
                    ? "bg-tone-success text-tone-success-fg"
                    : "bg-tone-neutral text-tone-neutral-fg"
                }
                icon={active ? <Check /> : <PowerOff />}
              >
                {active ? t("مفعّلة", "Active") : t("معطّلة", "Inactive")}
              </StatusChip>
              {row.is_system && (
                <StatusChip className="bg-tone-info text-tone-info-fg" icon={<Lock />}>
                  {t("عملة نظام", "System")}
                </StatusChip>
              )}
              {dirty && (
                <StatusChip className="bg-tone-warning text-tone-warning-fg" icon={<Sparkles />}>
                  {t("معدّلة", "Edited")}
                </StatusChip>
              )}
            </div>
          </div>
          {canEdit && !isBase && row.is_active && (
            <ActionButton
              size="sm"
              tone="outline"
              icon={<Crown />}
              onClick={() => void makeBase()}
              loading={setBase.isPending}
              disabled={dirty}
              title={dirty ? t("احفظ التعديلات أولًا", "Save changes first") : undefined}
            >
              {t("اعتمادها أساسية", "Make base")}
            </ActionButton>
          )}
        </div>

        <div className={cn("grid gap-2.5 p-3.5", !isBase && "sm:grid-cols-2")}>
          {/* معاينة المبلغ */}
          <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-border/60 bg-muted/30 px-4 py-4 text-center">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("معاينة مبلغ في الفواتير والتقارير", "Invoice & report preview")}
            </span>
            <span className="whitespace-nowrap text-2xl font-black tabular-nums text-foreground sm:text-[26px]">
              {sampleAmount(decimals)} <bdi className="text-primary">{symbol.trim() || "—"}</bdi>
            </span>
            <span className="text-[10.5px] text-muted-foreground">
              {decimals === 0
                ? t("بدون كسور عشرية", "No decimal places")
                : t(`${toSystemDigits(decimals)} منازل عشرية`, `${decimals} decimal places`)}
            </span>
          </div>

          {/* سعر الصرف */}
          {!isBase && (
            <div
              className={cn(
                "flex flex-col justify-between gap-2 rounded-xl border px-3.5 py-3",
                stale
                  ? "border-amber-500/30 bg-amber-500/[0.06]"
                  : "border-sky-500/25 bg-sky-500/[0.05]",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground">
                  <ArrowLeftRight className="size-3.5 text-sky-600 dark:text-sky-400" />
                  {t("آخر سعر صرف", "Latest exchange rate")}
                </span>
                {row.last_rate_date && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      stale
                        ? "bg-tone-warning text-tone-warning-fg"
                        : "bg-tone-info text-tone-info-fg",
                    )}
                  >
                    <CalendarClock className="size-3" />
                    {age === 0
                      ? t("اليوم", "Today")
                      : t(`منذ ${toSystemDigits(age ?? 0)} يوم`, `${age} days ago`)}
                  </span>
                )}
              </div>
              {row.last_rate != null ? (
                <div className="flex flex-wrap items-center justify-center gap-2 py-1" dir="ltr">
                  <RatePill code={row.code} value="1" />
                  <span className="text-lg font-black text-muted-foreground">=</span>
                  <RatePill code={baseCurrency} value={formatRate(row.last_rate)} strong />
                </div>
              ) : (
                <p className="flex items-center justify-center gap-1.5 py-2 text-[12px] font-semibold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="size-4" />
                  {t(
                    "لا يوجد سعر صرف — لن تعمل المستندات بهذه العملة",
                    "No rate yet — documents in this currency can't be posted",
                  )}
                </p>
              )}
              <button
                type="button"
                onClick={() =>
                  void navigate({ to: "/settings", search: { section: "exchange-rates" } })
                }
                className="inline-flex items-center justify-center gap-1 self-center rounded-full bg-background/80 px-3 py-1 text-[11px] font-bold text-primary ring-1 ring-border/60 transition hover:bg-primary/10"
              >
                <TrendingUp className="size-3.5" />
                {row.last_rate == null
                  ? t("أضف سعر الصرف", "Add exchange rate")
                  : t("تحديث سعر الصرف", "Update exchange rate")}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* البيانات */}
      <SettingsPanel icon={<CircleDollarSign />} title={t("بيانات العملة", "Currency details")}>
        <div className="grid grid-cols-1 gap-3 p-1 sm:grid-cols-2">
          <Field label={t("الاسم العربي", "Arabic name")} icon={<Languages />}>
            <Input
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              disabled={!canEdit}
              maxLength={100}
              className="h-10 rounded-lg"
            />
          </Field>
          <Field label={t("الاسم الإنجليزي", "English name")} icon={<Languages />}>
            <Input
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              disabled={!canEdit}
              maxLength={100}
              dir="ltr"
              className="h-10 rounded-lg"
            />
          </Field>
          <Field
            label={t("رمز العرض", "Display symbol")}
            icon={<Hash />}
            hint={t("يظهر بجانب المبالغ", "Shown next to amounts")}
          >
            <div className="flex items-center gap-1.5">
              <Input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                disabled={!canEdit}
                maxLength={16}
                className="h-10 flex-1 rounded-lg text-center text-base font-bold"
              />
              {canEdit &&
                [known?.symbol, row.code]
                  .filter((s, i, arr): s is string => !!s && s !== symbol && arr.indexOf(s) === i)
                  .map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSymbol(s)}
                      className="h-10 shrink-0 rounded-lg border border-dashed border-border px-2.5 text-xs font-bold text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                      title={t("استخدم هذا الرمز", "Use this symbol")}
                    >
                      {s}
                    </button>
                  ))}
            </div>
          </Field>
          <Field
            label={t("المنازل العشرية", "Decimal places")}
            icon={<Hash />}
            hint={t("دقة عرض وتقريب مبالغ هذه العملة", "Display & rounding precision")}
          >
            <DecimalsPicker value={decimals} onChange={setDecimals} disabled={!canEdit} />
          </Field>
        </div>

        <div className="mt-2 border-t border-border/50 pt-2">
          <SettingsSwitchRow
            id={`currency-active-${row.code}`}
            icon={<BadgeCheck />}
            tone={active ? "success" : "neutral"}
            label={t("العملة مفعّلة", "Currency active")}
            hint={
              isBase
                ? t("العملة الأساسية لا يمكن تعطيلها.", "The base currency can't be deactivated.")
                : t(
                    "المفعّلة فقط تظهر في الفواتير والسندات وقوائم الاختيار.",
                    "Only active currencies appear in invoices, vouchers and pickers.",
                  )
            }
            checked={active}
            disabled={!canEdit || isBase}
            onChange={setActive}
          />
        </div>
      </SettingsPanel>

      {canEdit && (
        <SettingsSaveBar
          lang={lang}
          dirty={dirty}
          saving={update.isPending}
          error={saveError}
          canSave={valid}
          onSave={save}
          onDiscard={discard}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               New currency                                 */
/* -------------------------------------------------------------------------- */

function NewCurrencyPanel({
  isAr,
  lang,
  existing,
  onCancel,
  onCreated,
}: {
  isAr: boolean;
  lang: string;
  existing: CurrencyRow[];
  onCancel: () => void;
  onCreated: (code: string) => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const create = useCreateCurrency();
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState({
    code: "",
    name_ar: "",
    name_en: "",
    symbol: "",
    decimal_places: 2,
  });

  const existingCodes = useMemo(() => new Set(existing.map((c) => c.code)), [existing]);
  const suggestions = useMemo(() => {
    const q = normalizeSearchText(query);
    return KNOWN_CURRENCIES.filter((c) => !existingCodes.has(c.code)).filter(
      (c) =>
        !q || normalizeSearchText(`${c.code} ${c.name_ar} ${c.name_en} ${c.symbol}`).includes(q),
    );
  }, [query, existingCodes]);

  const code = draft.code.trim().toUpperCase();
  const duplicate = existingCodes.has(code);
  const codeValid = /^[A-Z]{3}$/.test(code);
  const valid =
    codeValid &&
    !duplicate &&
    draft.name_ar.trim() !== "" &&
    draft.name_en.trim() !== "" &&
    draft.symbol.trim() !== "";

  const pick = (c: KnownCurrency) =>
    setDraft({
      code: c.code,
      name_ar: c.name_ar,
      name_en: c.name_en,
      symbol: c.symbol,
      decimal_places: c.decimal_places,
    });

  const submit = async () => {
    if (!valid) return;
    try {
      await create.mutateAsync({
        code,
        name_ar: draft.name_ar.trim(),
        name_en: draft.name_en.trim(),
        symbol: draft.symbol.trim(),
        decimal_places: draft.decimal_places,
      });
      toast.success(t("تمت إضافة العملة", "Currency added"));
      onCreated(code);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("تعذر إضافة العملة", "Could not add currency"),
      );
    }
  };

  return (
    <div className="flex flex-col gap-3" lang={lang}>
      <SettingsPanel
        icon={<Sparkles />}
        title={t("اختر عملة شائعة", "Pick a common currency")}
        description={t(
          "ضغطة واحدة تملأ الاسم والرمز والمنازل العشرية — يمكنك تعديلها بعد ذلك.",
          "One tap fills the names, symbol and decimals — you can still edit them.",
        )}
        meta={
          <button
            type="button"
            onClick={onCancel}
            aria-label={t("إلغاء", "Cancel")}
            className="grid size-7 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        }
      >
        <SearchInput
          value={query}
          onValueChange={setQuery}
          size="md"
          enableVoice={false}
          placeholder={t("ابحث عن عملة أو دولة", "Search a currency or country")}
          aria-label={t("البحث في العملات الشائعة", "Search common currencies")}
          clearLabel={t("مسح البحث", "Clear search")}
        />
        <div className="mt-2 grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto overscroll-contain custom-scrollbar p-0.5 sm:grid-cols-3 xl:grid-cols-4">
          {suggestions.length === 0 ? (
            <p className="col-span-full py-4 text-center text-xs text-muted-foreground">
              {t(
                "لا توجد اقتراحات — أدخل العملة يدويًا بالأسفل.",
                "No suggestions — enter it manually below.",
              )}
            </p>
          ) : (
            suggestions.map((c) => {
              const selected = code === c.code;
              return (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => pick(c)}
                  className={cn(
                    "flex min-w-0 items-center gap-2 rounded-xl border px-2 py-1.5 text-start transition",
                    selected
                      ? "border-primary/50 bg-primary/10 ring-1 ring-primary/20"
                      : "border-border/60 hover:border-primary/30 hover:bg-muted/40",
                  )}
                >
                  <CurrencyFlag code={c.code} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-bold text-foreground">
                      {isAr ? c.name_ar : c.name_en}
                    </span>
                    <span className="block font-mono text-[10px] text-muted-foreground" dir="ltr">
                      {c.code} · <bdi>{c.symbol}</bdi>
                    </span>
                  </span>
                  {selected && <Check className="size-3.5 shrink-0 text-primary" />}
                </button>
              );
            })
          )}
        </div>
      </SettingsPanel>

      <SettingsPanel icon={<Plus />} title={t("بيانات العملة الجديدة", "New currency details")}>
        <div className="mb-3 flex items-center gap-3 rounded-xl border border-border/60 bg-muted/30 p-3">
          <CurrencyFlag code={codeValid ? code : "???"} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-black text-foreground">
              {(isAr ? draft.name_ar : draft.name_en) || t("عملة جديدة", "New currency")}
            </div>
            <div className="font-mono text-[11px] text-muted-foreground" dir="ltr">
              {code || "ISO"}
            </div>
          </div>
          <div className="text-end">
            <div className="text-[10px] text-muted-foreground">{t("معاينة", "Preview")}</div>
            <div className="whitespace-nowrap text-sm font-black tabular-nums text-foreground">
              {sampleAmount(draft.decimal_places)}{" "}
              <bdi className="text-primary">{draft.symbol.trim() || "—"}</bdi>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={t("رمز ISO", "ISO code")}
            icon={<Hash />}
            hint={
              duplicate
                ? t("هذه العملة موجودة مسبقًا", "Already exists")
                : t("ثلاثة أحرف لاتينية، مثل SAR", "Three letters, e.g. SAR")
            }
            error={duplicate || (code.length === 3 && !codeValid)}
          >
            <Input
              value={draft.code}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  code: e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase(),
                }))
              }
              maxLength={3}
              placeholder="SAR"
              dir="ltr"
              className="h-10 rounded-lg text-center font-mono text-base font-bold tracking-[0.3em]"
            />
          </Field>
          <Field label={t("رمز العرض", "Display symbol")} icon={<Hash />}>
            <Input
              value={draft.symbol}
              onChange={(e) => setDraft((d) => ({ ...d, symbol: e.target.value }))}
              maxLength={16}
              placeholder={isAr ? "ر.س" : "$"}
              className="h-10 rounded-lg text-center text-base font-bold"
            />
          </Field>
          <Field label={t("الاسم العربي", "Arabic name")} icon={<Languages />}>
            <Input
              value={draft.name_ar}
              onChange={(e) => setDraft((d) => ({ ...d, name_ar: e.target.value }))}
              maxLength={100}
              placeholder="ريال سعودي"
              className="h-10 rounded-lg"
            />
          </Field>
          <Field label={t("الاسم الإنجليزي", "English name")} icon={<Languages />}>
            <Input
              value={draft.name_en}
              onChange={(e) => setDraft((d) => ({ ...d, name_en: e.target.value }))}
              maxLength={100}
              placeholder="Saudi Riyal"
              dir="ltr"
              className="h-10 rounded-lg"
            />
          </Field>
          <Field
            label={t("المنازل العشرية", "Decimal places")}
            icon={<Hash />}
            className="sm:col-span-2"
          >
            <DecimalsPicker
              value={draft.decimal_places}
              onChange={(v) => setDraft((d) => ({ ...d, decimal_places: v }))}
            />
          </Field>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-3">
          <ActionButton size="sm" tone="ghost" icon={<X />} onClick={onCancel}>
            {t("إلغاء", "Cancel")}
          </ActionButton>
          <ActionButton
            size="sm"
            icon={<Plus />}
            onClick={() => void submit()}
            loading={create.isPending}
            disabled={!valid || create.isPending}
          >
            {t("إضافة العملة", "Add currency")}
          </ActionButton>
        </div>
      </SettingsPanel>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Primitives                                 */
/* -------------------------------------------------------------------------- */

function Field({
  label,
  icon,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  icon?: ReactNode;
  hint?: string;
  error?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("grid min-w-0 gap-1.5", className)}>
      <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        {icon && <span className="text-muted-foreground [&_svg]:size-3.5">{icon}</span>}
        {label}
      </span>
      {children}
      {hint && (
        <span className={cn("text-[10.5px]", error ? "text-destructive" : "text-muted-foreground")}>
          {hint}
        </span>
      )}
    </div>
  );
}

function DecimalsPicker({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      className="grid h-10 grid-cols-7 gap-0.5 rounded-lg border border-border/70 bg-muted/40 p-0.5"
      dir="ltr"
    >
      {[0, 1, 2, 3, 4, 5, 6].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          disabled={disabled}
          onClick={() => onChange(n)}
          className={cn(
            "rounded-md font-mono text-[13px] font-bold transition disabled:cursor-not-allowed",
            value === n
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:bg-background hover:text-foreground",
          )}
        >
          {toSystemDigits(n)}
        </button>
      ))}
    </div>
  );
}

function StatusChip({
  icon,
  className,
  children,
}: {
  icon: ReactNode;
  className: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold [&_svg]:size-3",
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}

function RatePill({ code, value, strong }: { code: string; value: string; strong?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border bg-background/80 py-1 pe-3 ps-1",
        strong ? "border-primary/30" : "border-border/60",
      )}
    >
      <CurrencyFlag code={code} size="xs" />
      <span
        className={cn(
          "font-mono tabular-nums",
          strong
            ? "text-base font-black text-foreground"
            : "text-sm font-bold text-muted-foreground",
        )}
      >
        {value}
      </span>
      <span className="font-mono text-[10px] font-bold text-muted-foreground">{code}</span>
    </span>
  );
}
