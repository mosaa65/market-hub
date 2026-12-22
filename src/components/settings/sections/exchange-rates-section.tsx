import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  CalendarCheck2,
  CalendarDays,
  ChevronDown,
  Clock3,
  Coins,
  Crown,
  History,
  Info,
  Loader2,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserRound,
} from "lucide-react";
import { SettingsPanel, SettingsStat } from "@/components/settings/settings-blocks";
import {
  useCreateExchangeRate,
  useCurrencies,
  useCurrencyAudit,
  useExchangeRates,
  type CurrencyRow,
  type ExchangeRateRow,
} from "@/hooks/use-currencies";
import { CurrencyFlag } from "@/components/currency/currency-flag";
import { AmountInput } from "@/components/ui/amount-input";
import { ActionButton } from "@/components/ui/action-button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { toast } from "@/components/ui/sonner";
import { toSystemDigits } from "@/lib/format-preferences";
import { toDateKey, todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";

/**
 * ExchangeRatesSection — لوحة أسعار الصرف بأسلوب واجهات الإعدادات الحديثة:
 *
 *  • لوحة أسعار حيّة: بطاقة لكل عملة مفعّلة بسعرها، اتجاه التغيّر، منحنى مصغّر وعمر السعر.
 *  • مؤشرات سريعة: المسعّرة، المحدّثة اليوم، التي تحتاج تحديثًا، وعدد السجلات.
 *  • مُسجّل سعر مدمج: اختيار العملات بالأعلام، معاينة السعر العكسي ونسبة التغيّر،
 *    «آخر سعر» بنقرة، واختصارات التاريخ — مع منع تكرار الزوج في اليوم نفسه.
 *  • سجل زمني مجمّع باليوم مع تصفية بالعملة والفترة، وسجل تدقيق مقروء.
 *
 * القواعد كما هي في الخادم: السجل ملحق فقط، سعر واحد لكل زوج في اليوم،
 * والإضافة للمالك/المدير.
 */

interface ExchangeRatesSectionProps {
  canEdit: boolean;
  lang: string;
}

type Period = "all" | "7" | "30" | "90";

const STALE_DAYS = 30;
const PAGE_SIZE = 40;
const BIG_CHANGE_PCT = 10;

/* -------------------------------------------------------------------------- */
/*                                  helpers                                   */
/* -------------------------------------------------------------------------- */

function fmtRate(value: number, max = 6): string {
  return toSystemDigits(
    new Intl.NumberFormat("en-US", { maximumFractionDigits: max }).format(value),
  );
}

function fmtInverse(value: number): string {
  if (!(value > 0)) return "—";
  const inv = 1 / value;
  return toSystemDigits(
    new Intl.NumberFormat("en-US", {
      maximumSignificantDigits: inv < 1 ? 4 : 8,
    }).format(inv),
  );
}

function fmtPct(value: number): string {
  return `${toSystemDigits(Math.abs(value).toFixed(Math.abs(value) < 10 ? 2 : 1))}%`;
}

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from.slice(0, 10)}T00:00:00`);
  const b = Date.parse(`${to.slice(0, 10)}T00:00:00`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function shiftDay(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00`);
  d.setDate(d.getDate() + days);
  return toDateKey(d);
}

function pairKey(from: string, to: string) {
  return `${from}>${to}`;
}

function currencyName(row: CurrencyRow | undefined, code: string, isAr: boolean) {
  if (!row) return code;
  return (isAr ? row.name_ar || row.name_en : row.name_en || row.name_ar) || code;
}

function timeOf(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value.replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return "";
  return toSystemDigits(
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }),
  );
}

/** عمر السعر بكلمات قصيرة + نبرة اللون. */
function ageInfo(date: string | null | undefined, today: string, isAr: boolean) {
  if (!date) return { label: isAr ? "بلا سعر" : "No rate", tone: "danger" as const, days: null };
  const days = Math.max(0, daysBetween(date, today));
  if (days === 0) return { label: isAr ? "اليوم" : "Today", tone: "success" as const, days };
  if (days === 1) return { label: isAr ? "أمس" : "Yesterday", tone: "info" as const, days };
  const label = isAr ? `منذ ${toSystemDigits(days)} يوم` : `${days}d ago`;
  return { label, tone: days > STALE_DAYS ? ("warning" as const) : ("neutral" as const), days };
}

const AGE_TONE: Record<"success" | "info" | "neutral" | "warning" | "danger", string> = {
  success: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  info: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  neutral: "bg-muted text-muted-foreground",
  warning: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  danger: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
};

/* -------------------------------------------------------------------------- */
/*                                Main section                                */
/* -------------------------------------------------------------------------- */

export function ExchangeRatesSection({ canEdit, lang }: ExchangeRatesSectionProps) {
  const isAr = lang === "ar";
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const today = todayKey();

  const { currencies, baseCurrency } = useCurrencies();
  const { rates, isLoading, error, refetch } = useExchangeRates({ limit: 1000 });
  const [refreshing, setRefreshing] = useState(false);

  const [focusCode, setFocusCode] = useState<string>("");
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState<Period>("all");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const composerRef = useRef<HTMLDivElement>(null);
  const [composerFrom, setComposerFrom] = useState<string>("");

  const byCode = useMemo(() => new Map(currencies.map((c) => [c.code, c])), [currencies]);
  const activeForeign = useMemo(
    () =>
      currencies
        .filter((c) => c.is_active && c.code !== baseCurrency)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.code.localeCompare(b.code)),
    [currencies, baseCurrency],
  );

  /** السجلات مرتبة من الأحدث، مجمّعة لكل زوج لحساب التغيّر والمنحنى. */
  const pairHistory = useMemo(() => {
    const map = new Map<string, ExchangeRateRow[]>();
    for (const r of rates) {
      const key = pairKey(r.from_currency, r.to_currency);
      const list = map.get(key);
      if (list) list.push(r);
      else map.set(key, [r]);
    }
    return map;
  }, [rates]);

  const previousOf = useMemo(() => {
    const map = new Map<string, ExchangeRateRow | undefined>();
    for (const list of pairHistory.values()) {
      list.forEach((r, i) => map.set(r.id, list[i + 1]));
    }
    return map;
  }, [pairHistory]);

  const pricedCount = activeForeign.filter((c) => c.last_rate != null).length;
  const todayCount = activeForeign.filter((c) => c.last_rate_date === today).length;
  const staleCount = activeForeign.filter((c) => {
    const info = ageInfo(c.last_rate_date, today, isAr);
    return info.tone === "danger" || info.tone === "warning";
  }).length;

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    const minDate = period === "all" ? null : shiftDay(today, -Number(period));
    return rates.filter((r) => {
      if (focusCode && r.from_currency !== focusCode && r.to_currency !== focusCode) return false;
      if (minDate && r.effective_date < minDate) return false;
      if (!q) return true;
      const fromRow = byCode.get(r.from_currency);
      const toRow = byCode.get(r.to_currency);
      return `${r.from_currency} ${r.to_currency} ${fromRow?.name_ar ?? ""} ${toRow?.name_ar ?? ""} ${fromRow?.name_en ?? ""} ${r.source ?? ""} ${r.created_by_name ?? ""}`
        .toUpperCase()
        .includes(q);
    });
  }, [rates, focusCode, period, search, today, byCode]);

  const groups = useMemo(() => {
    const out: { date: string; rows: ExchangeRateRow[] }[] = [];
    for (const r of filtered.slice(0, visible)) {
      const last = out[out.length - 1];
      if (last && last.date === r.effective_date) last.rows.push(r);
      else out.push({ date: r.effective_date, rows: [r] });
    }
    return out;
  }, [filtered, visible]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  };

  const pickForUpdate = (code: string) => {
    setFocusCode(code);
    setVisible(PAGE_SIZE);
    if (canEdit) {
      setComposerFrom(code);
      if (typeof window !== "undefined" && window.innerWidth < 1024) {
        requestAnimationFrame(() =>
          composerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
        );
      }
    }
  };

  const periods: { id: Period; label: string }[] = [
    { id: "all", label: t("الكل", "All") },
    { id: "7", label: t("٧ أيام", "7d") },
    { id: "30", label: t("٣٠ يومًا", "30d") },
    { id: "90", label: t("٩٠ يومًا", "90d") },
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
            "عرض فقط — تسجيل الأسعار للمالك أو المدير.",
            "View only — owner or manager access is required to record rates.",
          )}
        </p>
      )}

      {/* ─────────────────────────── لوحة الأسعار ─────────────────────────── */}
      <RateBoard
        isAr={isAr}
        today={today}
        baseCurrency={baseCurrency}
        baseRow={byCode.get(baseCurrency)}
        currencies={activeForeign}
        pairHistory={pairHistory}
        focusCode={focusCode}
        loading={isLoading}
        refreshing={refreshing}
        canEdit={canEdit}
        onRefresh={() => void refresh()}
        onPick={(code) => (focusCode === code && !canEdit ? setFocusCode("") : pickForUpdate(code))}
      />

      {/* ───────────────────────────── المؤشرات ───────────────────────────── */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <SettingsStat
          tone="info"
          icon={<TrendingUp />}
          label={t("عملات مسعّرة", "Priced currencies")}
          value={`${toSystemDigits(pricedCount)} / ${toSystemDigits(activeForeign.length)}`}
        />
        <SettingsStat
          tone="success"
          icon={<CalendarCheck2 />}
          label={t("محدّثة اليوم", "Updated today")}
          value={toSystemDigits(todayCount)}
        />
        <SettingsStat
          tone={staleCount > 0 ? "warning" : "success"}
          icon={staleCount > 0 ? <AlertTriangle /> : <BadgeCheck />}
          label={t(`تحتاج تحديثًا (+${STALE_DAYS} يومًا)`, `Need update (${STALE_DAYS}d+)`)}
          value={toSystemDigits(staleCount)}
        />
        <SettingsStat
          tone="neutral"
          icon={<History />}
          label={t("سجلات الأسعار", "Rate records")}
          value={toSystemDigits(rates.length)}
        />
      </div>

      {/* ──────────────────────── المُسجّل + السجل ──────────────────────── */}
      <div
        className={cn("grid items-start gap-3", canEdit && "lg:grid-cols-[340px_minmax(0,1fr)]")}
      >
        {canEdit && (
          <div ref={composerRef} className="min-w-0 scroll-mt-3 lg:sticky lg:top-3">
            <RateComposer
              key={composerFrom || "default"}
              isAr={isAr}
              today={today}
              baseCurrency={baseCurrency}
              currencies={currencies.filter((c) => c.is_active)}
              initialFrom={composerFrom || activeForeign[0]?.code || ""}
              pairHistory={pairHistory}
            />
          </div>
        )}

        <SettingsPanel
          icon={<History />}
          title={t("سجل أسعار الصرف", "Rate history")}
          description={t(
            "1 من العملة الأولى = السعر بالعملة الثانية · السجل ملحق فقط",
            "1 of the first currency = rate in the second · append-only",
          )}
          meta={
            <span className="inline-flex h-5 items-center rounded-full bg-tone-neutral px-2 text-[11px] font-semibold tabular-nums text-tone-neutral-fg">
              {toSystemDigits(filtered.length)}
            </span>
          }
          bodyClassName="p-0"
        >
          {/* أدوات التصفية */}
          <div className="space-y-2 border-b border-border/50 p-2">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <SearchInput
                  value={search}
                  onValueChange={(v) => {
                    setSearch(v);
                    setVisible(PAGE_SIZE);
                  }}
                  size="md"
                  enableVoice={false}
                  placeholder={t("ابحث: USD، ريال، مستخدم…", "Search: USD, riyal, user…")}
                  aria-label={t("البحث في سجل الأسعار", "Search rate history")}
                  clearLabel={t("مسح البحث", "Clear search")}
                  resultCount={search ? filtered.length : undefined}
                />
              </div>
              <div className="flex shrink-0 gap-1 rounded-lg bg-muted/50 p-0.5" role="tablist">
                {periods.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    aria-selected={period === p.id}
                    onClick={() => {
                      setPeriod(p.id);
                      setVisible(PAGE_SIZE);
                    }}
                    className={cn(
                      "flex-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition sm:flex-none",
                      period === p.id
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            {activeForeign.length > 0 && (
              <div className="-mx-2 flex gap-1.5 overflow-x-auto px-2 pb-0.5 custom-scrollbar">
                <CurrencyChip
                  active={!focusCode}
                  onClick={() => setFocusCode("")}
                  label={t("كل العملات", "All")}
                />
                {activeForeign.map((c) => (
                  <CurrencyChip
                    key={c.code}
                    code={c.code}
                    active={focusCode === c.code}
                    onClick={() => {
                      setFocusCode(focusCode === c.code ? "" : c.code);
                      setVisible(PAGE_SIZE);
                    }}
                    label={c.code}
                    count={
                      rates.filter((r) => r.from_currency === c.code || r.to_currency === c.code)
                        .length
                    }
                  />
                ))}
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="space-y-2 p-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-xl bg-muted/50" />
              ))}
            </div>
          ) : error ? (
            <div className="m-3 flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-3 text-sm text-destructive">
              <AlertTriangle className="size-4 shrink-0" />
              <span className="flex-1">
                {t("تعذر تحميل الأسعار: ", "Could not load rates: ")}
                {error.message}
              </span>
              <ActionButton
                size="sm"
                tone="outline"
                icon={<RefreshCw />}
                onClick={() => void refresh()}
              >
                {t("إعادة المحاولة", "Retry")}
              </ActionButton>
            </div>
          ) : filtered.length === 0 ? (
            <div className="grid place-items-center gap-2 px-4 py-10 text-center">
              <span className="grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary">
                <Coins className="size-6" />
              </span>
              <p className="text-[13px] font-semibold text-foreground">
                {rates.length === 0
                  ? t("لا توجد أسعار صرف مسجّلة بعد", "No exchange rates yet")
                  : t("لا توجد سجلات تطابق التصفية", "No records match the filters")}
              </p>
              <p className="max-w-xs text-[11.5px] text-muted-foreground">
                {rates.length === 0 && canEdit
                  ? t(
                      "سجّل أول سعر من لوحة التسجيل وسيظهر هنا فورًا.",
                      "Record the first rate and it appears here.",
                    )
                  : t("جرّب فترة أطول أو عملة أخرى.", "Try a longer period or another currency.")}
              </p>
            </div>
          ) : (
            <div className="max-h-[70vh] overflow-y-auto overscroll-contain custom-scrollbar lg:max-h-[640px]">
              {groups.map((g) => (
                <div key={g.date}>
                  <DayHeader date={g.date} today={today} isAr={isAr} count={g.rows.length} />
                  <ul className="divide-y divide-border/40">
                    {g.rows.map((r) => (
                      <RateRow
                        key={r.id}
                        row={r}
                        previous={previousOf.get(r.id)}
                        isAr={isAr}
                        baseCurrency={baseCurrency}
                        fromRow={byCode.get(r.from_currency)}
                        toRow={byCode.get(r.to_currency)}
                      />
                    ))}
                  </ul>
                </div>
              ))}
              {filtered.length > visible && (
                <div className="p-2">
                  <button
                    type="button"
                    onClick={() => setVisible((v) => v + PAGE_SIZE)}
                    className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border/80 text-[12px] font-semibold text-muted-foreground transition hover:border-primary/40 hover:bg-primary/[0.04] hover:text-primary"
                  >
                    <ChevronDown className="size-3.5" />
                    {t(
                      `عرض المزيد (${toSystemDigits(filtered.length - visible)} متبقٍّ)`,
                      `Show more (${filtered.length - visible} left)`,
                    )}
                  </button>
                </div>
              )}
            </div>
          )}
        </SettingsPanel>
      </div>

      {canEdit && <AuditPanel isAr={isAr} />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Rate board                                 */
/* -------------------------------------------------------------------------- */

function RateBoard({
  isAr,
  today,
  baseCurrency,
  baseRow,
  currencies,
  pairHistory,
  focusCode,
  loading,
  refreshing,
  canEdit,
  onRefresh,
  onPick,
}: {
  isAr: boolean;
  today: string;
  baseCurrency: string;
  baseRow?: CurrencyRow;
  currencies: CurrencyRow[];
  pairHistory: Map<string, ExchangeRateRow[]>;
  focusCode: string;
  loading: boolean;
  refreshing: boolean;
  canEdit: boolean;
  onRefresh: () => void;
  onPick: (code: string) => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  return (
    <section className="relative overflow-hidden rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/[0.12] via-card to-card p-3 shadow-sm sm:p-4">
      <span
        aria-hidden
        className="pointer-events-none absolute -end-12 -top-14 size-48 rounded-full bg-primary/10 blur-2xl"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -bottom-16 -start-10 size-40 rounded-full bg-emerald-500/10 blur-2xl"
      />
      <div className="relative flex items-center gap-3">
        <div className="relative shrink-0">
          <CurrencyFlag code={baseCurrency} size="lg" className="ring-4" />
          <span className="absolute -bottom-1 -end-1 grid size-5 place-items-center rounded-full bg-amber-500 text-white shadow ring-2 ring-card">
            <Crown className="size-3" />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-[11px] font-semibold text-primary">
            <Sparkles className="size-3" />
            {t("لوحة أسعار الصرف", "Exchange rate board")}
          </p>
          <h2 className="line-clamp-2 text-[15px] font-black leading-6 text-foreground sm:text-lg">
            {t("كل الأسعار مقابل ", "All rates against ")}
            {currencyName(baseRow, baseCurrency, isAr)}
            <span
              className="ms-1.5 rounded-md bg-background/80 px-1.5 py-0.5 align-middle font-mono text-[10px] font-bold text-muted-foreground ring-1 ring-border/60"
              dir="ltr"
            >
              {baseCurrency}
            </span>
          </h2>
          <p className="hidden text-[11px] text-muted-foreground sm:block">
            {canEdit
              ? t(
                  "اضغط على بطاقة العملة لتسجيل سعر جديد لها وعرض سجلها.",
                  "Tap a card to record a new rate and see its history.",
                )
              : t("اضغط على بطاقة العملة لعرض سجلها.", "Tap a card to see its history.")}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          aria-label={t("تحديث", "Refresh")}
          title={t("تحديث", "Refresh")}
          className="grid size-9 shrink-0 place-items-center rounded-full border border-border/60 bg-background/70 text-muted-foreground backdrop-blur transition hover:text-primary"
        >
          <RefreshCw className={cn("size-4", (loading || refreshing) && "animate-spin")} />
        </button>
      </div>

      <div className="relative -mx-3 mt-3 flex snap-x gap-2 overflow-x-auto px-3 pb-1 custom-scrollbar sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3 2xl:grid-cols-4">
        {loading && currencies.length === 0 ? (
          [0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-[104px] w-56 shrink-0 animate-pulse rounded-xl bg-background/60 sm:w-auto"
            />
          ))
        ) : currencies.length === 0 ? (
          <div className="w-full rounded-xl border border-dashed border-border/70 bg-background/60 px-3 py-5 text-center text-[12px] text-muted-foreground sm:col-span-full">
            {t(
              "لا توجد عملات أجنبية مفعّلة — فعّلها من «العملات» أولًا.",
              "No active foreign currencies — enable some under Currencies first.",
            )}
          </div>
        ) : (
          currencies.map((c) => (
            <RateTile
              key={c.code}
              row={c}
              isAr={isAr}
              today={today}
              baseCurrency={baseCurrency}
              history={pairHistory.get(pairKey(c.code, baseCurrency)) ?? []}
              active={focusCode === c.code}
              onClick={() => onPick(c.code)}
            />
          ))
        )}
      </div>
    </section>
  );
}

function RateTile({
  row,
  isAr,
  today,
  baseCurrency,
  history,
  active,
  onClick,
}: {
  row: CurrencyRow;
  isAr: boolean;
  today: string;
  baseCurrency: string;
  history: ExchangeRateRow[];
  active: boolean;
  onClick: () => void;
}) {
  const rate =
    row.last_rate != null ? Number(row.last_rate) : history[0] ? Number(history[0].rate) : null;
  const date = row.last_rate_date ?? history[0]?.effective_date ?? null;
  const prev = history[1] ? Number(history[1].rate) : null;
  const change = rate != null && prev && prev > 0 ? ((rate - prev) / prev) * 100 : null;
  const age = ageInfo(date, today, isAr);
  const series = history
    .slice(0, 12)
    .map((r) => Number(r.rate))
    .reverse();

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "group relative flex w-[15.5rem] shrink-0 snap-start flex-col gap-2 rounded-xl border bg-background/75 p-2.5 text-start shadow-xs backdrop-blur transition sm:w-auto",
        active
          ? "border-primary/50 ring-2 ring-primary/20"
          : "border-border/60 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-sm",
      )}
    >
      <span className="flex items-center gap-2">
        <CurrencyFlag code={row.code} size="sm" className="ring-1" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-bold text-foreground">
            {currencyName(row, row.code, isAr)}
          </span>
          <span
            className="block font-mono text-[10px] font-semibold text-muted-foreground"
            dir="ltr"
          >
            {row.code} → {baseCurrency}
          </span>
        </span>
        <span
          className={cn(
            "shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold",
            AGE_TONE[age.tone],
          )}
        >
          {age.label}
        </span>
      </span>

      <span className="flex items-end justify-between gap-2">
        <span className="min-w-0">
          <span
            className={cn(
              "block truncate text-xl font-black leading-6 tabular-nums [unicode-bidi:isolate]",
              rate == null ? "text-muted-foreground/60" : "text-foreground",
            )}
          >
            {rate == null ? "—" : fmtRate(rate)}
          </span>
          <span className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground">
            {change == null ? (
              <span>
                {rate == null
                  ? isAr
                    ? "لم يُسجَّل سعر"
                    : "Not priced"
                  : isAr
                    ? "أول سعر"
                    : "First rate"}
              </span>
            ) : (
              <ChangeBadge change={change} />
            )}
          </span>
        </span>
        <Sparkline values={series} />
      </span>
    </button>
  );
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return (
      <span
        className="h-8 w-20 shrink-0 rounded-md bg-gradient-to-r from-transparent via-muted/60 to-transparent"
        aria-hidden
      />
    );
  }
  const w = 80;
  const h = 32;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map(
    (v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)] as const,
  );
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const up = values[values.length - 1] >= values[0];
  const color = up ? "text-emerald-500" : "text-rose-500";
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={cn("h-8 w-20 shrink-0", color)} aria-hidden="true">
      <polygon points={`0,${h} ${line} ${w},${h}`} className="fill-current opacity-10" />
      <polyline
        points={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle
        cx={pts[pts.length - 1][0]}
        cy={pts[pts.length - 1][1]}
        r="2.4"
        className="fill-current"
      />
    </svg>
  );
}

function ChangeBadge({ change, className }: { change: number; className?: string }) {
  const flat = Math.abs(change) < 0.005;
  const up = change > 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums [unicode-bidi:isolate]",
        flat
          ? "bg-muted text-muted-foreground"
          : up
            ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
            : "bg-rose-500/12 text-rose-700 dark:text-rose-300",
        className,
      )}
    >
      {flat ? (
        <Minus className="size-3" />
      ) : up ? (
        <ArrowUpRight className="size-3" />
      ) : (
        <ArrowDownRight className="size-3" />
      )}
      {flat ? "0%" : fmtPct(change)}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*                                Rate composer                               */
/* -------------------------------------------------------------------------- */

function RateComposer({
  isAr,
  today,
  baseCurrency,
  currencies,
  initialFrom,
  pairHistory,
}: {
  isAr: boolean;
  today: string;
  baseCurrency: string;
  currencies: CurrencyRow[];
  initialFrom: string;
  pairHistory: Map<string, ExchangeRateRow[]>;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const createRate = useCreateExchangeRate();
  const rateRef = useRef<HTMLInputElement | null>(null);
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(baseCurrency);
  const [rate, setRate] = useState<number | null>(null);
  const [date, setDate] = useState(today);
  const yesterday = shiftDay(today, -1);

  const target = to || baseCurrency;
  const samePair = !!from && from === target;
  const history = pairHistory.get(pairKey(from, target)) ?? [];
  const last = history[0];
  const lastRate = last ? Number(last.rate) : null;
  const duplicate = history.some((r) => r.effective_date === date);
  const change = rate && lastRate ? ((rate - lastRate) / lastRate) * 100 : null;
  const bigChange = change != null && Math.abs(change) >= BIG_CHANGE_PCT;
  const futureDate = date > today;
  const fromCodes = currencies.map((c) => c.code);
  const canSubmit =
    !!from &&
    !!target &&
    !samePair &&
    !duplicate &&
    !!rate &&
    rate > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(date);

  const swap = () => {
    setFrom(target);
    setTo(from);
    setRate(rate && rate > 0 ? Number((1 / rate).toPrecision(8)) : null);
  };

  const submit = async () => {
    if (!canSubmit) {
      if (!(rate && rate > 0)) {
        toast.error(t("أدخل سعرًا أكبر من صفر", "Enter a rate greater than zero"));
        rateRef.current?.focus();
      }
      return;
    }
    try {
      await createRate.mutateAsync({
        from_currency: from,
        to_currency: target,
        rate: rate!,
        effective_date: date,
        source: "MANUAL",
      });
      toast.success(
        t(
          `تم تسجيل السعر: 1 ${from} = ${fmtRate(rate!)} ${target}`,
          `Rate recorded: 1 ${from} = ${fmtRate(rate!)} ${target}`,
        ),
      );
      setRate(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("تعذر الإضافة", "Could not add rate"));
    }
  };

  return (
    <SettingsPanel
      icon={<Plus />}
      tone="success"
      title={t("تسجيل سعر صرف", "Record a rate")}
      description={t("يُضاف للسجل ولا يغيّر الأسعار السابقة", "Appended — past rates never change")}
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {/* العملة */}
        <div className="space-y-1.5">
          <FieldLabel>{t("العملة", "Currency")}</FieldLabel>
          <div className="flex flex-wrap gap-1.5">
            {currencies
              .filter((c) => c.code !== target || c.code === from)
              .map((c) => (
                <CurrencyChip
                  key={c.code}
                  code={c.code}
                  label={c.code}
                  active={from === c.code}
                  onClick={() => {
                    setFrom(c.code);
                    setRate(null);
                    requestAnimationFrame(() => rateRef.current?.focus());
                  }}
                />
              ))}
            {fromCodes.length === 0 && (
              <span className="text-[11px] text-muted-foreground">
                {t("لا توجد عملات مفعّلة", "No active currencies")}
              </span>
            )}
          </div>
        </div>

        {/* الزوج */}
        <div className="rounded-xl border border-border/60 bg-muted/30 p-2">
          <div className="flex items-center gap-2" dir="ltr">
            <PairSide code={from} />
            <button
              type="button"
              onClick={swap}
              disabled={!from}
              title={t("عكس الاتجاه", "Swap direction")}
              aria-label={t("عكس الاتجاه", "Swap direction")}
              className="grid size-8 shrink-0 place-items-center rounded-full border border-border/60 bg-card text-muted-foreground shadow-xs transition hover:rotate-180 hover:text-primary disabled:opacity-40"
            >
              <ArrowLeftRight className="size-3.5" />
            </button>
            <PairSide code={target} align="end" />
          </div>
          {target !== baseCurrency && (
            <button
              type="button"
              onClick={() => setTo(baseCurrency)}
              className="mt-1.5 w-full rounded-lg bg-amber-500/10 px-2 py-1 text-[10.5px] font-semibold text-amber-700 transition hover:bg-amber-500/15 dark:text-amber-300"
            >
              {t(
                `الزوج لا يقابل العملة الأساسية — اضغط للعودة إلى ${baseCurrency}`,
                `Not against base — switch back to ${baseCurrency}`,
              )}
            </button>
          )}
        </div>

        {/* السعر */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel>
              <span dir="ltr" className="font-mono">
                1 {from || "—"} =
              </span>
            </FieldLabel>
            {lastRate != null && (
              <button
                type="button"
                onClick={() => {
                  setRate(lastRate);
                  rateRef.current?.focus();
                }}
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-bold text-primary transition hover:bg-primary/15"
              >
                <History className="size-3" />
                {t("آخر سعر", "Last")}{" "}
                <span className="tabular-nums [unicode-bidi:isolate]">{fmtRate(lastRate)}</span>
              </button>
            )}
          </div>
          <AmountInput
            ref={rateRef}
            value={rate}
            onValueChange={setRate}
            decimals={10}
            min={0}
            showInWords={false}
            currencySymbol={target}
            placeholder={lastRate != null ? String(lastRate) : "0"}
            aria-label={t(`سعر 1 ${from} بالعملة ${target}`, `Rate of 1 ${from} in ${target}`)}
            className="h-11 text-base font-black"
          />
          <div className="flex min-h-5 flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
            {rate && rate > 0 ? (
              <>
                <span dir="ltr" className="font-mono tabular-nums">
                  1 {target} = {fmtInverse(rate)} {from}
                </span>
                {change != null && (
                  <>
                    <span className="size-1 rounded-full bg-border" aria-hidden />
                    <span>{t("مقابل آخر سعر", "vs last")}</span>
                    <ChangeBadge change={change} />
                  </>
                )}
              </>
            ) : (
              <span>
                {t(
                  "السعر = كم وحدة من العملة الثانية تساوي وحدة واحدة من الأولى.",
                  "Rate = units of the second per one of the first.",
                )}
              </span>
            )}
          </div>
          {bigChange && (
            <p className="flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[10.5px] font-medium text-amber-800 dark:text-amber-200">
              <AlertTriangle className="mt-px size-3.5 shrink-0" />
              {t(
                `تغيّر كبير (${fmtPct(change!)}) عن آخر سعر — تأكد من الرقم قبل الحفظ.`,
                `Large change (${fmtPct(change!)}) from last rate — double-check before saving.`,
              )}
            </p>
          )}
        </div>

        {/* التاريخ */}
        <div className="space-y-1.5">
          <FieldLabel>{t("تاريخ السريان", "Effective date")}</FieldLabel>
          <div className="flex items-center gap-1.5">
            <div className="flex shrink-0 gap-1 rounded-lg bg-muted/50 p-0.5">
              {[
                { key: today, label: t("اليوم", "Today") },
                { key: yesterday, label: t("أمس", "Yesterday") },
              ].map((d) => (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => setDate(d.key)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-semibold transition",
                    date === d.key
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <div className="relative min-w-0 flex-1">
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="h-8 text-[12px]"
                aria-label={t("تاريخ السريان", "Effective date")}
              />
            </div>
          </div>
          {futureDate && (
            <p className="flex items-center gap-1 text-[10.5px] text-sky-700 dark:text-sky-300">
              <CalendarDays className="size-3" />
              {t(
                "تاريخ مستقبلي — يسري السعر ابتداءً من هذا اليوم.",
                "Future date — applies from that day.",
              )}
            </p>
          )}
        </div>

        {duplicate && (
          <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] px-2 py-1.5 text-[10.5px] font-medium text-rose-700 dark:text-rose-300">
            <Info className="mt-px size-3.5 shrink-0" />
            {t(
              `يوجد سعر مسجّل لـ ${from} → ${target} بهذا التاريخ. يُسمح بسعر واحد لكل زوج في اليوم؛ اختر تاريخًا آخر.`,
              `A ${from} → ${target} rate already exists for this date. One rate per pair per day.`,
            )}
          </p>
        )}

        <ActionButton
          type="submit"
          className="h-10 w-full"
          disabled={!canSubmit || createRate.isPending}
          loading={createRate.isPending}
          icon={createRate.isPending ? <Loader2 /> : <Plus />}
        >
          {t("تسجيل السعر", "Record rate")}
          <kbd className="ms-1 hidden rounded bg-primary-foreground/15 px-1 font-mono text-[10px] sm:inline">
            Enter
          </kbd>
        </ActionButton>

        <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
          <ShieldCheck className="size-3 shrink-0" />
          {t(
            "سعر واحد لكل زوج في اليوم · التصحيح بسعر جديد بتاريخ لاحق.",
            "One rate per pair per day · correct with a newer rate.",
          )}
        </p>
      </form>
    </SettingsPanel>
  );
}

function PairSide({ code, align = "start" }: { code: string; align?: "start" | "end" }) {
  return (
    <span
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-card px-2 py-1.5 shadow-xs ring-1 ring-border/50",
        align === "end" && "flex-row-reverse text-end",
      )}
    >
      {code ? (
        <CurrencyFlag code={code} size="sm" className="ring-1" />
      ) : (
        <span className="size-7 rounded-full bg-muted" />
      )}
      <span className="truncate font-mono text-[13px] font-black text-foreground">
        {code || "—"}
      </span>
    </span>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="block text-[11px] font-bold text-muted-foreground">{children}</span>;
}

function CurrencyChip({
  code,
  label,
  active,
  count,
  onClick,
}: {
  code?: string;
  label: string;
  active: boolean;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border ps-1 pe-2.5 text-[11px] font-bold transition",
        !code && "ps-2.5",
        active
          ? "border-primary/40 bg-primary text-primary-foreground shadow-sm"
          : "border-border/60 bg-card text-foreground/80 hover:border-primary/30 hover:bg-primary/[0.05]",
      )}
    >
      {code && <CurrencyFlag code={code} size="xs" className="ring-1" />}
      <span className={cn(code && "font-mono")}>{label}</span>
      {count != null && (
        <span
          className={cn(
            "tabular-nums text-[10px]",
            active ? "opacity-80" : "text-muted-foreground",
          )}
        >
          {toSystemDigits(count)}
        </span>
      )}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*                                History rows                                */
/* -------------------------------------------------------------------------- */

function DayHeader({
  date,
  today,
  isAr,
  count,
}: {
  date: string;
  today: string;
  isAr: boolean;
  count: number;
}) {
  const diff = daysBetween(date, today);
  const rel =
    diff === 0 ? (isAr ? "اليوم" : "Today") : diff === 1 ? (isAr ? "أمس" : "Yesterday") : null;
  let long = date;
  const d = new Date(`${date}T00:00:00`);
  if (!Number.isNaN(d.getTime())) {
    long = toSystemDigits(
      new Intl.DateTimeFormat(isAr ? "ar" : "en", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        numberingSystem: "latn",
      }).format(d),
    );
  }
  return (
    <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border/40 bg-card/95 px-3 py-1.5 backdrop-blur">
      <CalendarDays className="size-3.5 text-primary" />
      {rel && (
        <span className="rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-bold text-primary">
          {rel}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-foreground">
        {long}
      </span>
      <span className="rounded-full bg-muted px-1.5 py-px text-[10px] font-semibold tabular-nums text-muted-foreground">
        {isAr ? `${toSystemDigits(count)} سعر` : `${count} rate${count === 1 ? "" : "s"}`}
      </span>
    </div>
  );
}

function RateRow({
  row,
  previous,
  isAr,
  baseCurrency,
  fromRow,
  toRow,
}: {
  row: ExchangeRateRow;
  previous?: ExchangeRateRow;
  isAr: boolean;
  baseCurrency: string;
  fromRow?: CurrencyRow;
  toRow?: CurrencyRow;
}) {
  const rate = Number(row.rate);
  const prev = previous ? Number(previous.rate) : null;
  const change = prev && prev > 0 ? ((rate - prev) / prev) * 100 : null;
  const againstBase = row.to_currency === baseCurrency;
  const time = timeOf(row.created_at);
  const user = row.created_by_name ?? null;

  return (
    <li className="group flex items-center gap-2.5 px-3 py-2 transition-colors hover:bg-muted/40">
      <span className="relative flex shrink-0 items-center" dir="ltr">
        <CurrencyFlag code={row.from_currency} size="sm" className="ring-2" />
        <CurrencyFlag code={row.to_currency} size="xs" className="-ms-2 mt-3 ring-2" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-[12.5px] font-black text-foreground" dir="ltr">
            {row.from_currency}
            <ArrowRight className="mx-0.5 inline size-3 text-muted-foreground" />
            {row.to_currency}
          </span>
          {!againstBase && (
            <span className="rounded-full bg-violet-500/12 px-1.5 py-px text-[9.5px] font-bold text-violet-700 dark:text-violet-300">
              {isAr ? "زوج متقاطع" : "Cross"}
            </span>
          )}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] text-muted-foreground">
          <span className="truncate">{currencyName(fromRow, row.from_currency, isAr)}</span>
          {time && (
            <>
              <span className="size-1 rounded-full bg-border" aria-hidden />
              <span className="inline-flex items-center gap-0.5 tabular-nums">
                <Clock3 className="size-3" />
                {time}
              </span>
            </>
          )}
          {user && (
            <>
              <span className="size-1 rounded-full bg-border" aria-hidden />
              <span className="inline-flex min-w-0 items-center gap-0.5">
                <UserRound className="size-3 shrink-0" />
                <span className="truncate">{user}</span>
              </span>
            </>
          )}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-end">
        <span className="text-[14px] font-black leading-5 tabular-nums text-foreground [unicode-bidi:isolate]">
          {fmtRate(rate, 10)}
          <span className="ms-1 font-mono text-[10px] font-bold text-muted-foreground">
            {toRow?.symbol ?? row.to_currency}
          </span>
        </span>
        <span className="flex items-center gap-1">
          {change != null ? (
            <ChangeBadge change={change} />
          ) : (
            <span className="rounded-full bg-sky-500/12 px-1.5 py-px text-[9.5px] font-bold text-sky-700 dark:text-sky-300">
              {isAr ? "أول سعر" : "First"}
            </span>
          )}
          {row.source && (
            <span className="hidden rounded-full bg-muted px-1.5 py-px font-mono text-[9px] font-bold uppercase text-muted-foreground sm:inline">
              {row.source === "MANUAL" ? (isAr ? "يدوي" : "Manual") : row.source}
            </span>
          )}
        </span>
      </span>
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Audit trail                                */
/* -------------------------------------------------------------------------- */

const AUDIT_META: Record<string, { ar: string; en: string; icon: ReactNode; tone: string }> = {
  "currency.rate_created": {
    ar: "إضافة سعر صرف",
    en: "Rate added",
    icon: <TrendingUp className="size-3.5" />,
    tone: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  },
  "currency.created": {
    ar: "إضافة عملة",
    en: "Currency created",
    icon: <Plus className="size-3.5" />,
    tone: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  },
  "currency.updated": {
    ar: "تعديل عملة",
    en: "Currency updated",
    icon: <Coins className="size-3.5" />,
    tone: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  },
  "currency.base_changed": {
    ar: "تغيير العملة الأساسية",
    en: "Base currency changed",
    icon: <Crown className="size-3.5" />,
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
};

function auditSummary(
  action: string,
  payload: Record<string, unknown> | null,
  isAr: boolean,
): string {
  const p = payload ?? {};
  const s = (v: unknown) => (v == null ? "" : String(v));
  switch (action) {
    case "currency.rate_created":
      return `1 ${s(p.from)} = ${fmtRate(Number(p.rate) || 0, 10)} ${s(p.to)} · ${toSystemDigits(s(p.effective_date))}`;
    case "currency.base_changed":
      return `${s(p.previous) || "—"} → ${s(p.next)}`;
    case "currency.created":
      return `${s(p.code)} — ${s(isAr ? p.name_ar : p.name_en) || s(p.name_ar)}`;
    case "currency.updated": {
      const parts: string[] = [];
      if (typeof p.is_active === "boolean")
        parts.push(p.is_active ? (isAr ? "تفعيل" : "activated") : isAr ? "تعطيل" : "deactivated");
      for (const [k, label] of [
        ["name_ar", isAr ? "الاسم" : "name"],
        ["symbol", isAr ? "الرمز" : "symbol"],
        ["decimal_places", isAr ? "الخانات" : "decimals"],
      ] as const) {
        if (p[k] != null) parts.push(`${label}: ${toSystemDigits(s(p[k]))}`);
      }
      return `${s(p.code)}${parts.length ? ` · ${parts.join("، ")}` : ""}`;
    }
    default:
      return Object.entries(p)
        .slice(0, 4)
        .map(([k, v]) => `${k}: ${s(v)}`)
        .join(" · ");
  }
}

function AuditPanel({ isAr }: { isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [open, setOpen] = useState(false);
  const { audit, isLoading } = useCurrencyAudit(open);

  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-10 w-full items-center gap-2 px-3 py-2 text-start transition hover:bg-muted/40"
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-tone-neutral text-tone-neutral-fg">
          <ShieldCheck className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-foreground">
            {t("سجل تدقيق العملات والأسعار", "Currency & rate audit")}
          </span>
          <span className="block text-[10.5px] leading-4 text-muted-foreground">
            {t(
              "سجل غير قابل للتعديل: من غيّر ماذا ومتى.",
              "Immutable trail: who changed what and when.",
            )}
          </span>
        </span>
        <ChevronDown
          className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>

      {open && (
        <div className="max-h-[420px] overflow-y-auto overscroll-contain border-t border-border/50 custom-scrollbar">
          {isLoading ? (
            <div className="flex items-center gap-2 px-3 py-6 text-[12px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t("جارٍ التحميل…", "Loading…")}
            </div>
          ) : audit.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">
              {t("لا توجد تغييرات مسجّلة.", "No changes recorded.")}
            </p>
          ) : (
            <ol className="relative space-y-0 py-1">
              {audit.map(
                (row: {
                  id: string;
                  action: string;
                  actor_name?: string | null;
                  created_at: string;
                  payload: Record<string, unknown> | null;
                }) => {
                  const meta = AUDIT_META[row.action] ?? {
                    ar: row.action,
                    en: row.action,
                    icon: <Info className="size-3.5" />,
                    tone: "bg-muted text-muted-foreground",
                  };
                  return (
                    <li key={row.id} className="flex items-start gap-2.5 px-3 py-2">
                      <span
                        className={cn(
                          "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full",
                          meta.tone,
                        )}
                      >
                        {meta.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[12px] font-bold text-foreground">
                            {isAr ? meta.ar : meta.en}
                          </span>
                          <span className="text-[10.5px] tabular-nums text-muted-foreground">
                            {toSystemDigits(row.created_at.slice(0, 16).replace("T", " "))}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground [unicode-bidi:plaintext]">
                          {auditSummary(row.action, row.payload, isAr)}
                        </span>
                      </span>
                      <span className="hidden shrink-0 items-center gap-1 text-[10.5px] text-muted-foreground sm:inline-flex">
                        <UserRound className="size-3" />
                        {row.actor_name ?? "—"}
                      </span>
                    </li>
                  );
                },
              )}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
