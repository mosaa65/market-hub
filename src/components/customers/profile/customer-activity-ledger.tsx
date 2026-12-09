/**
 * سجل حركات العميل — نسخة كثيفة وأنيقة.
 *
 * سابقاً كانت الفاتورة الواحدة بطاقة من طبقتين بارتفاع يقارب 110px، فلا يرى
 * المستخدم إلا خمس حركات في الشاشة. الآن كل حركة سطر واحد (≈44px) في جدول
 * على الشاشات المتوسطة فأكبر، وسطران مضغوطان على الجوال، مع:
 *   • تجميع حسب الشهر وعنوان صغير يلخص الشهر.
 *   • رصيد تراكمي بعد كل حركة (كما في كشف الحساب).
 *   • تبويبات (الكل/فواتير/سندات/مفتوحة…) + بحث + ترتيب.
 *   • الضغط على فاتورة يفتح نافذة تفاصيلها الموحدة.
 */
import { Fragment, useMemo, useState } from "react";
import {
  ArrowDownUp,
  ChevronDown,
  CreditCard,
  FileClock,
  Receipt,
  Scale,
  Wallet,
} from "lucide-react";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { CustomerMovement } from "@/lib/statements/adapters/customer-movements";
import { monthKey, monthLabel } from "./profile-months";

type TabKey = "all" | "invoice" | "open" | "receipt" | "refund" | "opening";

const PAGE = 40;

const KIND_META: Record<
  CustomerMovement["kind"],
  { ar: string; en: string; tint: string; icon: typeof Receipt }
> = {
  invoice: { ar: "فاتورة", en: "Invoice", tint: "bg-primary/10 text-primary", icon: Receipt },
  receipt: {
    ar: "سند قبض",
    en: "Receipt",
    tint: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    icon: CreditCard,
  },
  opening: {
    ar: "رصيد افتتاحي",
    en: "Opening",
    tint: "bg-sky-500/10 text-sky-600 dark:text-sky-300",
    icon: FileClock,
  },
  refund: {
    ar: "استرداد",
    en: "Refund",
    tint: "bg-rose-500/10 text-rose-600 dark:text-rose-300",
    icon: Wallet,
  },
  adjustment: {
    ar: "تسوية",
    en: "Adjustment",
    tint: "bg-amber-500/10 text-amber-600 dark:text-amber-300",
    icon: Scale,
  },
};

const STATUS_META = {
  paid: {
    ar: "مسددة",
    en: "Paid",
    cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  partial: {
    ar: "جزئية",
    en: "Partial",
    cls: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  unpaid: { ar: "آجلة", en: "Unpaid", cls: "bg-rose-500/10 text-rose-700 dark:text-rose-300" },
  zero: { ar: "صفرية", en: "Zero", cls: "bg-muted text-muted-foreground" },
} as const;

const GRID =
  "md:grid md:grid-cols-[minmax(0,1.7fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_76px_minmax(0,1fr)] md:items-center md:gap-3";

type Row = CustomerMovement & { running: number };

export function CustomerActivityLedger({
  movements,
  isAr,
  loading,
  onOpenInvoice,
}: {
  movements: CustomerMovement[];
  isAr: boolean;
  loading?: boolean;
  onOpenInvoice: (invoiceId: string) => void;
}) {
  const [tab, setTab] = useState<TabKey>("all");
  const [query, setQuery] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const [limit, setLimit] = useState(PAGE);

  /* الرصيد التراكمي يُحسب على كامل السجل بالترتيب الزمني قبل أي فلترة. */
  const rows = useMemo<Row[]>(() => {
    let running = 0;
    return movements.map((m) => {
      running += m.debit - m.credit;
      return { ...m, running: Math.round(running * 100) / 100 };
    });
  }, [movements]);

  const isOpen = (m: CustomerMovement) =>
    m.kind === "invoice" && !!m.invoice && m.invoice.remaining > 0.009;

  const counts = useMemo(
    () => ({
      all: rows.length,
      invoice: rows.filter((r) => r.kind === "invoice").length,
      open: rows.filter(isOpen).length,
      receipt: rows.filter((r) => r.kind === "receipt").length,
      refund: rows.filter((r) => r.kind === "refund").length,
      opening: rows.filter((r) => r.kind === "opening" || r.kind === "adjustment").length,
    }),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = rows.filter((r) => {
      if (tab === "invoice" && r.kind !== "invoice") return false;
      if (tab === "open" && !isOpen(r)) return false;
      if (tab === "receipt" && r.kind !== "receipt") return false;
      if (tab === "refund" && r.kind !== "refund") return false;
      if (tab === "opening" && r.kind !== "opening" && r.kind !== "adjustment") return false;
      if (!q) return true;
      const hay = [
        r.reference,
        r.description,
        r.tenderBreakdown,
        String(r.amount),
        ...(r.appliedInvoices ?? []).map((a) => a.invoiceNumber),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    if (newestFirst) list = [...list].reverse();
    return list;
  }, [rows, tab, query, newestFirst]);

  const visible = filtered.slice(0, limit);

  const groups = useMemo(() => {
    const out: Array<{ key: string; rows: Row[]; sales: number; collected: number }> = [];
    for (const r of visible) {
      const key = monthKey(r.occurredAt);
      let g = out[out.length - 1];
      if (!g || g.key !== key) {
        g = { key, rows: [], sales: 0, collected: 0 };
        out.push(g);
      }
      g.rows.push(r);
      if (r.kind === "invoice") g.sales += r.amount;
      if (r.kind === "invoice" || r.kind === "receipt") g.collected += r.credit;
    }
    return out;
  }, [visible]);

  const tabs: Array<{ key: TabKey; ar: string; en: string; count: number; hideEmpty?: boolean }> = [
    { key: "all", ar: "الكل", en: "All", count: counts.all },
    { key: "invoice", ar: "الفواتير", en: "Invoices", count: counts.invoice },
    { key: "open", ar: "غير مسددة", en: "Unpaid", count: counts.open, hideEmpty: true },
    { key: "receipt", ar: "السندات", en: "Receipts", count: counts.receipt },
    { key: "refund", ar: "استرداد", en: "Refunds", count: counts.refund, hideEmpty: true },
    {
      key: "opening",
      ar: "افتتاحي وتسويات",
      en: "Opening",
      count: counts.opening,
      hideEmpty: true,
    },
  ];

  return (
    <section className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
      {/* رأس السجل */}
      <div className="space-y-2.5 border-b border-border/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-black text-foreground">
            {isAr ? "سجل الحركات" : "Activity"}
            <span className="ms-1.5 text-[11px] font-semibold text-muted-foreground">
              {toSystemDigits(rows.length)} {isAr ? "حركة" : "entries"}
            </span>
          </h2>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <VortexSearchInput
              value={query}
              onValueChange={(v) => {
                setQuery(v);
                setLimit(PAGE);
              }}
              size="sm"
              placeholder={isAr ? "رقم فاتورة، مبلغ، بيان…" : "Number, amount, note…"}
              resultCount={query ? filtered.length : undefined}
              enableSlashShortcut={false}
              className="min-w-0 flex-1 sm:w-64"
            />
            <button
              type="button"
              onClick={() => setNewestFirst((v) => !v)}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-surface px-2.5 text-[11px] font-bold text-muted-foreground transition hover:text-foreground"
              title={isAr ? "تبديل الترتيب" : "Toggle order"}
            >
              <ArrowDownUp className="size-3.5" />
              {newestFirst ? (isAr ? "الأحدث" : "Newest") : isAr ? "الأقدم" : "Oldest"}
            </button>
          </div>
        </div>

        <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
          {tabs
            .filter((t) => !t.hideEmpty || t.count > 0)
            .map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setTab(t.key);
                  setLimit(PAGE);
                }}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-bold transition",
                  tab === t.key
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-border/70 bg-surface text-muted-foreground hover:text-foreground",
                  t.key === "open" && tab !== t.key && "text-amber-700 dark:text-amber-300",
                )}
              >
                {isAr ? t.ar : t.en}
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10px]",
                    tab === t.key ? "bg-white/20" : "bg-muted",
                  )}
                >
                  {toSystemDigits(t.count)}
                </span>
              </button>
            ))}
        </div>
      </div>

      {/* ترويسة الجدول — للشاشات المتوسطة فأكبر */}
      <div
        className={cn(
          "hidden border-b border-border/60 bg-muted/30 px-3 py-2 text-[10px] font-bold text-muted-foreground",
          GRID,
        )}
      >
        <span>{isAr ? "المستند" : "Document"}</span>
        <span>{isAr ? "التاريخ" : "Date"}</span>
        <span className="text-end">{isAr ? "المبلغ" : "Amount"}</span>
        <span className="text-end">{isAr ? "المسدد" : "Paid"}</span>
        <span className="text-end">{isAr ? "المتبقي" : "Due"}</span>
        <span className="text-center">{isAr ? "الحالة" : "Status"}</span>
        <span className="text-end">{isAr ? "الرصيد بعدها" : "Balance"}</span>
      </div>

      {loading ? (
        <div className="space-y-1 p-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded-lg bg-muted/50" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="py-14 text-center text-xs text-muted-foreground">
          {isAr ? "لا توجد حركات مسجلة لهذا العميل حتى الآن" : "No records yet"}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-muted-foreground">
          {isAr ? "لا توجد حركات مطابقة" : "No matching entries"}
        </div>
      ) : (
        <div>
          {groups.map((g) => (
            <Fragment key={g.key}>
              <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-3 py-1.5 text-[10px]">
                <span className="font-black text-foreground">{monthLabel(g.key, isAr, true)}</span>
                <span className="flex items-center gap-2 text-muted-foreground">
                  {g.sales > 0 && (
                    <span>
                      {isAr ? "مبيعات" : "Sales"}{" "}
                      <b className="font-mono text-foreground">
                        <Ltr>{money(g.sales)}</Ltr>
                      </b>
                    </span>
                  )}
                  {g.collected > 0 && (
                    <span>
                      {isAr ? "تحصيل" : "In"}{" "}
                      <b className="font-mono text-emerald-600 dark:text-emerald-300">
                        <Ltr>{money(g.collected)}</Ltr>
                      </b>
                    </span>
                  )}
                </span>
              </div>
              <ul className="divide-y divide-border/40">
                {g.rows.map((r) => (
                  <LedgerRow key={r.id} row={r} isAr={isAr} onOpenInvoice={onOpenInvoice} />
                ))}
              </ul>
            </Fragment>
          ))}
          {filtered.length > limit && (
            <button
              type="button"
              onClick={() => setLimit((l) => l + PAGE)}
              className="flex w-full items-center justify-center gap-1 border-t border-border/60 py-2.5 text-[11px] font-bold text-primary transition hover:bg-primary/5"
            >
              <ChevronDown className="size-3.5" />
              {isAr
                ? `عرض المزيد (${toSystemDigits(filtered.length - limit)} متبقية)`
                : `Show more (${filtered.length - limit} left)`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function LedgerRow({
  row,
  isAr,
  onOpenInvoice,
}: {
  row: Row;
  isAr: boolean;
  onOpenInvoice: (invoiceId: string) => void;
}) {
  const meta = KIND_META[row.kind];
  const Icon = meta.icon;
  const isInvoice = row.kind === "invoice" && !!row.invoice;
  const reducesBalance = row.credit > row.debit && !isInvoice;
  const status = isInvoice && row.paymentStatus ? STATUS_META[row.paymentStatus] : null;

  const title = (
    <>
      {meta[isAr ? "ar" : "en"]}
      {row.reference && (
        <span className="ms-1 font-mono text-[11px] font-bold text-muted-foreground">
          #{row.reference}
        </span>
      )}
    </>
  );

  /* سطر ثانوي قصير: وسائل الدفع، أو الفواتير التي سددها السند، أو البيان. */
  const applied = row.kind === "receipt" ? (row.appliedInvoices ?? []) : [];
  const sub =
    applied.length > 0 ? (
      <span className="flex min-w-0 flex-wrap items-center gap-1">
        <span className="text-muted-foreground">{isAr ? "سدد" : "Paid"}</span>
        {applied.slice(0, 3).map((a) => (
          <button
            key={`${a.invoiceId}-${a.invoiceNumber}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenInvoice(a.invoiceId);
            }}
            className="rounded bg-primary/10 px-1 font-mono text-[10px] font-bold text-primary hover:bg-primary/20"
            title={money(a.amount)}
          >
            #{a.invoiceNumber}
          </button>
        ))}
        {applied.length > 3 && (
          <span className="text-muted-foreground">+{toSystemDigits(applied.length - 3)}</span>
        )}
        {row.retainedCredit > 0 && (
          <span className="text-sky-700 dark:text-sky-300">
            · {isAr ? "بقي دائناً" : "kept"} <Ltr>{money(row.retainedCredit)}</Ltr>
          </span>
        )}
      </span>
    ) : (
      <span className="truncate text-muted-foreground">
        {row.tenderBreakdown ?? (row.kind === "invoice" ? null : (row.description ?? null)) ?? ""}
      </span>
    );

  const amountCls = isInvoice
    ? "text-foreground"
    : reducesBalance
      ? "text-emerald-600 dark:text-emerald-300"
      : "text-rose-600 dark:text-rose-300";
  const amountSign = isInvoice ? "" : reducesBalance ? "−" : "+";

  const runningCls =
    row.running > 0.009
      ? "text-amber-700 dark:text-amber-300"
      : row.running < -0.009
        ? "text-emerald-700 dark:text-emerald-300"
        : "text-muted-foreground";

  const clickable = isInvoice;
  const Wrapper = clickable ? "button" : "div";

  return (
    <li>
      <Wrapper
        {...(clickable
          ? { type: "button" as const, onClick: () => row.invoice && onOpenInvoice(row.invoice.id) }
          : {})}
        className={cn(
          "flex w-full items-center gap-2.5 px-3 py-2 text-start text-xs",
          GRID,
          clickable &&
            "cursor-pointer transition hover:bg-primary/[0.04] focus-visible:bg-primary/[0.06] focus-visible:outline-none",
        )}
      >
        {/* المستند */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", meta.tint)}>
            <Icon className="size-3.5" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-bold text-foreground">{title}</p>
            <div className="flex min-w-0 items-center gap-1 text-[10px]">
              {/* التاريخ يظهر هنا على الجوال فقط */}
              <span className="shrink-0 font-mono text-muted-foreground md:hidden">
                <Ltr>{formatFormalDate(row.occurredAt, { isRtl: isAr })}</Ltr>
                {(applied.length > 0 ||
                  row.tenderBreakdown ||
                  (row.kind !== "invoice" && row.description)) &&
                  " · "}
              </span>
              {sub}
            </div>
          </div>
        </div>

        {/* التاريخ — سطح المكتب */}
        <span className="hidden font-mono text-[11px] text-muted-foreground md:block">
          <Ltr>{formatFormalDate(row.occurredAt, { isRtl: isAr })}</Ltr>
        </span>

        {/* المبلغ */}
        <span
          className={cn("shrink-0 text-end font-mono font-black tabular-nums md:shrink", amountCls)}
        >
          <span className="block">
            {amountSign}
            <Ltr>{money(row.amount)}</Ltr>
          </span>
          {/* على الجوال: الحالة/المتبقي تحت المبلغ */}
          <span className="mt-0.5 flex items-center justify-end gap-1 md:hidden">
            {status && (
              <span
                className={cn("rounded px-1.5 py-px font-sans text-[9px] font-bold", status.cls)}
              >
                {status[isAr ? "ar" : "en"]}
              </span>
            )}
            {isInvoice && row.invoice!.remaining > 0.009 && row.paymentStatus === "partial" && (
              <span className="text-[10px] font-bold text-amber-700 dark:text-amber-300">
                <Ltr>{money(row.invoice!.remaining)}</Ltr>
              </span>
            )}
          </span>
        </span>

        {/* المسدد / المتبقي — سطح المكتب */}
        <span className="hidden text-end font-mono text-[11px] tabular-nums text-emerald-700 dark:text-emerald-300 md:block">
          {isInvoice ? (
            <Ltr>{money(row.invoice!.paid)}</Ltr>
          ) : (
            <span className="text-muted-foreground/50">—</span>
          )}
        </span>
        <span
          className={cn(
            "hidden text-end font-mono text-[11px] tabular-nums md:block",
            isInvoice && row.invoice!.remaining > 0.009
              ? "font-bold text-amber-700 dark:text-amber-300"
              : "text-muted-foreground/50",
          )}
        >
          {isInvoice ? <Ltr>{money(row.invoice!.remaining)}</Ltr> : "—"}
        </span>

        {/* الحالة — سطح المكتب */}
        <span className="hidden justify-center md:flex">
          {status ? (
            <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", status.cls)}>
              {status[isAr ? "ar" : "en"]}
            </span>
          ) : (
            <span className="text-[10px] text-muted-foreground/60">
              {isAr ? "مرحّل" : "Posted"}
            </span>
          )}
        </span>

        {/* الرصيد التراكمي — سطح المكتب */}
        <span
          className={cn(
            "hidden text-end font-mono text-[11px] font-bold tabular-nums md:block",
            runningCls,
          )}
        >
          <Ltr>{money(Math.abs(row.running))}</Ltr>
          <span className="ms-1 font-sans text-[9px] font-semibold opacity-70">
            {row.running > 0.009
              ? isAr
                ? "مدين"
                : "Dr"
              : row.running < -0.009
                ? isAr
                  ? "دائن"
                  : "Cr"
                : ""}
          </span>
        </span>
      </Wrapper>
    </li>
  );
}
