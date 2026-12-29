/**
 * تبويبا «الأوعية» و«العملات» في شاشة الخزينة.
 *
 * - الأرصدة: دفتر الأستاذ (Y11) — رسمية على كامل القيود.
 * - النشاط (عدد الحركات، آخر حركة، الوارد/الصادر): ملخص السجل الخادمي على
 *   كامل السطور، لا الصفحات المحمّلة.
 */
import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileSpreadsheet,
  ListFilter,
  Star,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { TableToolbar } from "@/components/ui/table-toolbar";
import { Skeleton } from "@/components/ui/skeleton";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { formatFormalDateTime, formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LedgerVesselSummary } from "@/lib/treasury/ledger-reconciliation";
import type {
  TreasuryCurrencyFlow,
  TreasuryVesselFlow,
  TreasuryVesselType,
} from "@/lib/treasury/register-api";
import { CurrencyBadge, VesselDot, useCurrencyName } from "@/components/treasury/treasury-visuals";
import type { TreasuryCurrencyBalance } from "@/components/treasury/treasury-overview";

export interface TreasuryBoardVessel {
  /** معرّف الشاشة `treasury:cashbox:<uuid>`. */
  vId: string;
  rawId: string;
  type: TreasuryVesselType;
  name: string;
  code?: string | null;
  isDefault?: boolean | null;
  brandKey?: string | null;
  /** العملة الافتراضية المعرّفة للوعاء. */
  currencyCode?: string | null;
}

const TYPE_LABEL: Record<TreasuryVesselType, readonly [string, string]> = {
  cashbox: ["صندوق نقدي", "Cashbox"],
  bank: ["حساب بنكي", "Bank account"],
  wallet: ["محفظة إلكترونية", "E-wallet"],
};

export function vesselTypeLabel(type: TreasuryVesselType, isRtl: boolean) {
  return TYPE_LABEL[type][isRtl ? 0 : 1];
}

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/* ═════════════════════════════ الأوعية ═════════════════════════════ */

export function TreasuryVesselsBoard({
  isRtl,
  baseCurrency,
  vessels,
  ledger,
  activity,
  activeCurrency,
  selectedVesselId,
  loading,
  onShowMovements,
  onStatement,
  onSelectPreset,
}: {
  isRtl: boolean;
  baseCurrency: string;
  vessels: readonly TreasuryBoardVessel[];
  ledger: ReadonlyMap<string, LedgerVesselSummary>;
  activity: ReadonlyMap<string, TreasuryVesselFlow>;
  activeCurrency: string | null;
  selectedVesselId: string | null;
  loading: boolean;
  onShowMovements: (vId: string) => void;
  onStatement: (vId: string) => void;
  onSelectPreset: (vId: string | null) => void;
}) {
  const [search, setSearch] = useState("");
  const currencyName = useCurrencyName();
  const [type, setType] = useState<"all" | TreasuryVesselType>("all");
  const [sort, setSort] = useState<"balance" | "activity" | "name">("balance");

  const counts = useMemo(() => {
    const c = { all: vessels.length, cashbox: 0, bank: 0, wallet: 0 };
    for (const v of vessels) c[v.type] += 1;
    return c;
  }, [vessels]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = vessels.filter((v) => {
      if (type !== "all" && v.type !== type) return false;
      if (q && !`${v.name} ${v.code ?? ""}`.toLowerCase().includes(q)) return false;
      if (activeCurrency) {
        const has = ledger
          .get(v.vId)
          ?.currencies.some(
            (c) => c.currencyCode === activeCurrency && Math.abs(c.originalBalance) > 0.005,
          );
        if (!has) return false;
      }
      return true;
    });
    const balanceOf = (v: TreasuryBoardVessel) => {
      const l = ledger.get(v.vId);
      if (!l) return 0;
      if (activeCurrency)
        return l.currencies.find((c) => c.currencyCode === activeCurrency)?.originalBalance ?? 0;
      return l.bookValueBase;
    };
    return list.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, "ar");
      if (sort === "activity")
        return (activity.get(b.rawId)?.last_at ?? "").localeCompare(
          activity.get(a.rawId)?.last_at ?? "",
        );
      return balanceOf(b) - balanceOf(a);
    });
  }, [vessels, type, search, activeCurrency, ledger, activity, sort]);

  return (
    <div className="space-y-3">
      <TableToolbar
        sticky={false}
        lang={isRtl ? "ar" : "en"}
        search={{
          value: search,
          onValueChange: setSearch,
          placeholder: isRtl ? "بحث باسم الوعاء أو رمزه…" : "Search vessel name or code…",
          resultCount: shown.length,
        }}
        sort={{
          options: [
            { label: isRtl ? "الأعلى رصيداً" : "Highest balance", value: "balance" },
            { label: isRtl ? "الأحدث نشاطاً" : "Most recent activity", value: "activity" },
            { label: isRtl ? "الاسم" : "Name", value: "name" },
          ],
          value: sort,
          onValueChange: (v) => setSort((v || "balance") as typeof sort),
          label: isRtl ? "ترتيب" : "Sort",
        }}
      >
        <QuickFilterBar
          value={type}
          onChange={(v) => setType(v as typeof type)}
          ariaLabel={isRtl ? "نوع الوعاء" : "Vessel type"}
          items={[
            { id: "all", label: isRtl ? "الكل" : "All", count: counts.all, tone: "primary" },
            {
              id: "cashbox",
              label: isRtl ? "صناديق" : "Cashboxes",
              count: counts.cashbox,
              tone: "success",
            },
            { id: "bank", label: isRtl ? "بنوك" : "Banks", count: counts.bank, tone: "info" },
            {
              id: "wallet",
              label: isRtl ? "محافظ" : "Wallets",
              count: counts.wallet,
              tone: "warning",
            },
          ]}
        />
      </TableToolbar>

      {activeCurrency && (
        <p className="text-xs text-muted-foreground">
          {isRtl
            ? `الأوعية التي تحمل رصيداً بعملة ${currencyName(activeCurrency, true)} (${toSystemDigits(shown.length)})`
            : `Vessels holding ${activeCurrency} (${shown.length})`}
        </p>
      )}

      {loading ? (
        <div className="grid gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-36 rounded-3xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyNote>
          {vessels.length === 0
            ? isRtl
              ? "لا توجد أوعية مالية نشطة. أضف صندوقًا أو بنكًا أو محفظة من القائمة الجانبية."
              : "No active vessels. Add a cashbox, bank or wallet from the sidebar."
            : isRtl
              ? "لا توجد أوعية مطابقة."
              : "No matching vessels."}
        </EmptyNote>
      ) : (
        <div className="grid gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
          {shown.map((v, index) => {
            const l = ledger.get(v.vId);
            const act = activity.get(v.rawId);
            const currencies = (l?.currencies ?? []).filter(
              (c) =>
                Math.abs(c.originalBalance) > 0.005 ||
                c.currencyCode === (v.currencyCode ?? baseCurrency),
            );
            const preset = selectedVesselId === v.vId;
            const last = act?.last_at ? formatFormalDateTime(act.last_at, { isRtl }) : null;
            return (
              <article
                key={v.vId}
                style={{ animationDelay: `${Math.min(index, 10) * 40}ms` }}
                className={cn(
                  "flex flex-col gap-3 rounded-3xl border bg-card p-3.5 shadow-2xs transition",
                  "animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300",
                  preset
                    ? "border-primary/60 ring-2 ring-primary/15"
                    : "border-border/70 hover:border-primary/35",
                )}
              >
                <header className="flex items-start gap-3">
                  <VesselDot type={v.type} name={v.name} brandKey={v.brandKey} size="md" />
                  <div className="min-w-0 flex-1">
                    <h3 className="flex items-center gap-1.5 truncate text-sm font-bold">
                      <span className="truncate">{v.name}</span>
                      {v.isDefault && (
                        <Star
                          className="size-3.5 shrink-0 fill-amber-400 text-amber-400"
                          aria-label={isRtl ? "افتراضي" : "Default"}
                        />
                      )}
                    </h3>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {vesselTypeLabel(v.type, isRtl)}
                      {l?.accountCode
                        ? ` · ${isRtl ? "حساب" : "acct"} ${toSystemDigits(l.accountCode)}`
                        : ""}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="font-mono text-base font-black tabular-nums">
                      {money(l?.bookValueBase ?? 0, baseCurrency)}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {isRtl ? "القيمة الدفترية" : "Book value"}
                    </p>
                  </div>
                </header>

                <ul
                  className="space-y-1"
                  aria-label={isRtl ? "الرصيد حسب العملة" : "Balance by currency"}
                >
                  {currencies.length === 0 ? (
                    <li className="text-xs text-muted-foreground">
                      {isRtl ? "لا رصيد" : "No balance"}
                    </li>
                  ) : (
                    currencies.map((c) => (
                      <li
                        key={c.currencyCode}
                        className={cn(
                          "flex items-center gap-2 rounded-xl px-2 py-1",
                          activeCurrency === c.currencyCode ? "bg-primary/8" : "bg-muted/40",
                        )}
                      >
                        <CurrencyBadge code={c.currencyCode} size="sm" />
                        <span
                          className={cn(
                            "flex-1 font-mono text-sm font-bold tabular-nums",
                            c.originalBalance < 0 && "text-rose-600 dark:text-rose-400",
                          )}
                        >
                          {money(c.originalBalance, c.currencyCode)}
                        </span>
                        {c.currencyCode !== baseCurrency && (
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            ≈ {money(c.currentValueBase ?? c.bookValueBase, baseCurrency)}
                          </span>
                        )}
                      </li>
                    ))
                  )}
                </ul>

                {l?.sharedAccount && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    {isRtl
                      ? "حساب أستاذ مشترك مع وعاء آخر: الرصيد للحساب كله."
                      : "Ledger account shared with another vessel: balance covers the whole account."}
                  </p>
                )}

                <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                  <div className="flex min-w-0 items-center gap-3 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <ArrowDownLeft className="size-3.5" />
                      {money(act?.inflow_base ?? 0, baseCurrency)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                      <ArrowUpRight className="size-3.5" />
                      {money(act?.outflow_base ?? 0, baseCurrency)}
                    </span>
                    <span className="truncate" title={last?.full}>
                      {act
                        ? `${toSystemDigits(act.count)} ${isRtl ? "حركة" : "moves"} · ${last?.date ?? ""}`
                        : isRtl
                          ? "بلا حركات"
                          : "No movements"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 rounded-full px-2.5 text-[11px]"
                      onClick={() => onSelectPreset(preset ? null : v.vId)}
                      aria-pressed={preset}
                      title={
                        isRtl
                          ? "السندات الجديدة (قبض، صرف، مصروف، تحويل) تُسجَّل على هذا الوعاء"
                          : "New vouchers will be recorded on this vessel"
                      }
                    >
                      {preset
                        ? isRtl
                          ? "✓ وعاء السندات"
                          : "✓ Voucher vessel"
                        : isRtl
                          ? "اعتمد للسندات"
                          : "Use for vouchers"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="size-7 rounded-full p-0"
                      onClick={() => onShowMovements(v.vId)}
                      title={isRtl ? "حركات هذا الوعاء" : "This vessel's movements"}
                      aria-label={isRtl ? "حركات هذا الوعاء" : "This vessel's movements"}
                    >
                      <ListFilter className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="size-7 rounded-full p-0"
                      onClick={() => onStatement(v.vId)}
                      title={isRtl ? "كشف حساب الوعاء" : "Vessel statement"}
                      aria-label={isRtl ? "كشف حساب الوعاء" : "Vessel statement"}
                    >
                      <FileSpreadsheet className="size-3.5" />
                    </Button>
                  </div>
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ═════════════════════════════ العملات ═════════════════════════════ */

export function TreasuryCurrenciesBoard({
  isRtl,
  baseCurrency,
  balances,
  totalBase,
  vessels,
  ledger,
  flows,
  loading,
  onShowCurrency,
}: {
  isRtl: boolean;
  baseCurrency: string;
  balances: readonly TreasuryCurrencyBalance[];
  totalBase: number | null;
  vessels: readonly TreasuryBoardVessel[];
  ledger: ReadonlyMap<string, LedgerVesselSummary>;
  flows: readonly TreasuryCurrencyFlow[];
  loading: boolean;
  onShowCurrency: (code: string) => void;
}) {
  const flowBy = useMemo(() => new Map(flows.map((f) => [f.currency_code, f])), [flows]);
  const currencyName = useCurrencyName();
  const totalAbs =
    balances.reduce((s, b) => s + Math.max(0, b.currentValueBase ?? b.bookValueBase), 0) || 1;

  if (loading)
    return (
      <div className="grid gap-2.5 md:grid-cols-2">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-48 rounded-3xl" />
        ))}
      </div>
    );
  if (balances.length === 0)
    return <EmptyNote>{isRtl ? "لا أرصدة بأي عملة بعد." : "No currency balances yet."}</EmptyNote>;

  return (
    <div className="grid gap-2.5 md:grid-cols-2">
      {balances.map((b, index) => {
        const value = b.currentValueBase ?? b.bookValueBase;
        const share = Math.max(0, Math.min(100, (Math.max(0, value) / totalAbs) * 100));
        const flow = flowBy.get(b.currencyCode);
        const holders = vessels
          .map((v) => ({
            v,
            amount:
              ledger.get(v.vId)?.currencies.find((c) => c.currencyCode === b.currencyCode)
                ?.originalBalance ?? 0,
          }))
          .filter((h) => Math.abs(h.amount) > 0.005)
          .sort((x, y) => y.amount - x.amount);
        const maxHolder = Math.max(...holders.map((h) => Math.abs(h.amount)), 1);
        const rate =
          b.currencyCode !== baseCurrency && Math.abs(b.originalBalance) > 0.005
            ? value / b.originalBalance
            : null;
        return (
          <article
            key={b.currencyCode}
            style={{ animationDelay: `${Math.min(index, 8) * 50}ms` }}
            className="flex flex-col gap-3 rounded-3xl border border-border/70 bg-card p-4 shadow-2xs animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300"
          >
            <header className="flex items-start gap-3">
              <CurrencyBadge code={b.currencyCode} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-muted-foreground">
                  {currencyName(b.currencyCode, isRtl)}
                </p>
                <p className="font-mono text-xl font-black tabular-nums">
                  {money(b.originalBalance, b.currencyCode)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {b.currencyCode === baseCurrency
                    ? isRtl
                      ? "العملة الأساسية"
                      : "Base currency"
                    : `≈ ${money(value, baseCurrency)}${
                        rate ? ` · ${isRtl ? "سعر" : "rate"} ${formatSystemNumber(rate)}` : ""
                      }`}
                </p>
              </div>
              <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums">
                {toSystemDigits(share.toFixed(share >= 10 ? 0 : 1))}%
              </span>
            </header>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-primary/70" style={{ width: `${share}%` }} />
            </div>
            {flow && (
              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-xl bg-emerald-500/8 px-2 py-1.5">
                  <p className="text-muted-foreground">{isRtl ? "وارد" : "In"}</p>
                  <p className="font-mono font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                    {money(flow.inflow, b.currencyCode)}
                  </p>
                </div>
                <div className="rounded-xl bg-rose-500/8 px-2 py-1.5">
                  <p className="text-muted-foreground">{isRtl ? "صادر" : "Out"}</p>
                  <p className="font-mono font-bold text-rose-600 tabular-nums dark:text-rose-400">
                    {money(flow.outflow, b.currencyCode)}
                  </p>
                </div>
                <div className="rounded-xl bg-muted/60 px-2 py-1.5">
                  <p className="text-muted-foreground">{isRtl ? "حركات" : "Moves"}</p>
                  <p className="font-mono font-bold tabular-nums">{toSystemDigits(flow.count)}</p>
                </div>
              </div>
            )}
            <ul className="space-y-1.5">
              {holders.slice(0, 6).map(({ v, amount }) => (
                <li key={v.vId} className="flex items-center gap-2 text-xs">
                  <VesselDot
                    type={v.type}
                    name={v.name}
                    brandKey={v.brandKey}
                    className="!size-6"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{v.name}</span>
                      <span
                        className={cn(
                          "font-mono font-bold tabular-nums",
                          amount < 0 && "text-rose-600 dark:text-rose-400",
                        )}
                      >
                        {money(amount, b.currencyCode)}
                      </span>
                    </span>
                    <span
                      className="mt-0.5 block h-1 overflow-hidden rounded-full bg-muted"
                      aria-hidden
                    >
                      <span
                        className={cn(
                          "block h-full rounded-full",
                          amount < 0 ? "bg-rose-500/70" : "bg-emerald-500/60",
                        )}
                        style={{ width: `${(Math.abs(amount) / maxHolder) * 100}%` }}
                      />
                    </span>
                  </span>
                </li>
              ))}
              {holders.length > 6 && (
                <li className="text-[11px] text-muted-foreground">
                  {isRtl
                    ? `+ ${toSystemDigits(holders.length - 6)} أوعية أخرى`
                    : `+ ${holders.length - 6} more`}
                </li>
              )}
            </ul>
            <Button
              variant="ghost"
              size="sm"
              className="mt-auto self-start rounded-full text-xs"
              onClick={() => onShowCurrency(b.currencyCode)}
            >
              <ListFilter className="size-3.5" />
              {isRtl
                ? `حركات ${currencyName(b.currencyCode, true)}`
                : `${currencyName(b.currencyCode, false)} movements`}
            </Button>
          </article>
        );
      })}
      {totalBase != null && (
        <p className="text-[11px] text-muted-foreground md:col-span-2">
          {isRtl
            ? `النسب محسوبة من القيمة بالعملة الأساسية (${baseCurrency}). لا تُجمع مبالغ عملتين مختلفتين مباشرة.`
            : `Shares use the base-currency value (${baseCurrency}). Amounts in different currencies are never added directly.`}
        </p>
      )}
    </div>
  );
}
