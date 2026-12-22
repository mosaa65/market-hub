/**
 * سجل حركات المورد — نسخة كثيفة وأنيقة (توأم سجل العميل).
 *
 * كل حركة سطر واحد في جدول على الشاشات المتوسطة فأكبر وسطران مضغوطان على
 * الجوال، مع تجميع شهري، ورصيد تراكمي بعد كل حركة (موجب = مستحق للمورد)،
 * وتبويبات وبحث وترتيب. الضغط على فاتورة يفتح نافذة تفاصيلها الموحدة.
 */
import { Fragment, useMemo, useState } from "react";
import {
  HandCoins,
  ArrowDownUp,
  Banknote,
  ChevronDown,
  FileClock,
  Receipt,
  RotateCcw,
  Scale,
} from "lucide-react";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { SupplierMovement } from "@/lib/statements/adapters/supplier-movements";
import { monthKey, monthLabel } from "@/components/customers/profile/profile-months";
import { invoicePaidAtIssue } from "./supplier-profile-utils";

type TabKey = "all" | "invoice" | "open" | "payment" | "return" | "opening";

const PAGE = 40;

const KIND_META: Record<
  SupplierMovement["kind"],
  { ar: string; en: string; tint: string; icon: typeof Receipt }
> = {
  invoice: { ar: "فاتورة شراء", en: "Purchase", tint: "bg-primary/10 text-primary", icon: Receipt },
  payment: {
    ar: "سند صرف",
    en: "Payment",
    tint: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    icon: Banknote,
  },
  refund: {
    ar: "سند قبض استرداد",
    en: "Refund receipt",
    tint: "bg-teal-500/10 text-teal-600 dark:text-teal-300",
    icon: HandCoins,
  },
  return: {
    ar: "مرتجع",
    en: "Return",
    tint: "bg-sky-500/10 text-sky-600 dark:text-sky-300",
    icon: RotateCcw,
  },
  opening: {
    ar: "رصيد افتتاحي",
    en: "Opening",
    tint: "bg-violet-500/10 text-violet-600 dark:text-violet-300",
    icon: FileClock,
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

type Row = SupplierMovement & { running: number };

const isOpen = (m: SupplierMovement) =>
  m.kind === "invoice" && !!m.invoice && m.invoice.remaining > 0.009;

export function SupplierActivityLedger({
  movements,
  isAr,
  loading,
  onOpenInvoice,
}: {
  movements: SupplierMovement[];
  isAr: boolean;
  loading?: boolean;
  onOpenInvoice: (invoiceId: string) => void;
}) {
  const [tab, setTab] = useState<TabKey>("all");
  const [query, setQuery] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const [limit, setLimit] = useState(PAGE);

  /*
   * المصدر يرتب الأحدث أولاً؛ نعيد الترتيب زمنياً تصاعدياً لحساب الرصيد
   * التراكمي على كامل السجل قبل أي فلترة. الفاتورة تزيد المستحق للمورد
   * (دائن)، والسند والمرتجع يخفضانه (مدين).
   */
  const rows = useMemo<Row[]>(() => {
    const chrono = [...movements].sort(
      (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    );
    let running = 0;
    return chrono.map((m) => {
      running += m.credit - m.debit;
      return { ...m, running: Math.round(running * 100) / 100 };
    });
  }, [movements]);

  const counts = useMemo(
    () => ({
      all: rows.length,
      invoice: rows.filter((r) => r.kind === "invoice").length,
      open: rows.filter(isOpen).length,
      payment: rows.filter((r) => r.kind === "payment" || r.kind === "refund").length,
      return: rows.filter((r) => r.kind === "return").length,
      opening: rows.filter((r) => r.kind === "opening" || r.kind === "adjustment").length,
    }),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = rows.filter((r) => {
      if (tab === "invoice" && r.kind !== "invoice") return false;
      if (tab === "open" && !isOpen(r)) return false;
      if (tab === "payment" && r.kind !== "payment" && r.kind !== "refund") return false;
      if (tab === "return" && r.kind !== "return") return false;
      if (tab === "opening" && r.kind !== "opening" && r.kind !== "adjustment") return false;
      if (!q) return true;
      const hay = [r.reference, r.description, r.paymentMethod, String(r.amount)]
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
    const out: Array<{ key: string; rows: Row[]; purchases: number; paid: number }> = [];
    for (const r of visible) {
      const key = monthKey(r.occurredAt);
      let g = out[out.length - 1];
      if (!g || g.key !== key) {
        g = { key, rows: [], purchases: 0, paid: 0 };
        out.push(g);
      }
      g.rows.push(r);
      if (r.kind === "invoice") {
        g.purchases += r.amount;
        g.paid += invoicePaidAtIssue(r);
      }
      if (r.kind === "payment") g.paid += r.amount;
      if (r.kind === "refund") g.paid -= r.amount;
    }
    return out;
  }, [visible]);

  const tabs: Array<{ key: TabKey; ar: string; en: string; count: number; hideEmpty?: boolean }> = [
    { key: "all", ar: "الكل", en: "All", count: counts.all },
    { key: "invoice", ar: "الفواتير", en: "Invoices", count: counts.invoice },
    { key: "open", ar: "غير مسددة", en: "Unpaid", count: counts.open, hideEmpty: true },
    { key: "payment", ar: "السندات", en: "Vouchers", count: counts.payment },
    { key: "return", ar: "المرتجعات", en: "Returns", count: counts.return, hideEmpty: true },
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

      <div
        className={cn(
          "hidden border-b border-border/60 bg-muted/30 px-3 py-2 text-[10px] font-bold text-muted-foreground",
          GRID,
        )}
      >
        <span>{isAr ? "المستند" : "Document"}</span>
        <span>{isAr ? "التاريخ" : "Date"}</span>
        <span className="text-end">{isAr ? "المبلغ" : "Amount"}</span>
        <span className="text-end">{isAr ? "المدفوع" : "Paid"}</span>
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
          {isAr ? "لا توجد حركات مسجلة لهذا المورد حتى الآن" : "No records yet"}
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
                  {g.purchases > 0 && (
                    <span>
                      {isAr ? "مشتريات" : "Purchases"}{" "}
                      <b className="font-mono text-foreground">
                        <Ltr>{money(g.purchases)}</Ltr>
                      </b>
                    </span>
                  )}
                  {g.paid > 0 && (
                    <span>
                      {isAr ? "دُفع" : "Paid"}{" "}
                      <b className="font-mono text-emerald-600 dark:text-emerald-300">
                        <Ltr>{money(g.paid)}</Ltr>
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
  const reducesPayable = !isInvoice && row.debit > row.credit;
  const status = isInvoice && row.paymentStatus ? STATUS_META[row.paymentStatus] : null;
  const returnInvoiceId = row.kind === "return" ? (row.returnItem?.invoiceId ?? null) : null;
  const showRef =
    row.reference && row.reference !== "—" && row.kind !== "opening" && row.kind !== "adjustment";

  /* سطر ثانوي قصير: طريقة الدفع أو البيان أو رابط الفاتورة الأصلية للمرتجع. */
  const subText =
    row.kind === "invoice"
      ? row.paymentMethod && row.paymentMethod !== "—"
        ? row.paymentMethod
        : (row.description ?? "")
      : row.kind === "payment" || row.kind === "refund"
        ? [row.paymentMethod !== "—" ? row.paymentMethod : null, row.description]
            .filter(Boolean)
            .join(" · ")
        : (row.description ?? "");
  const sub = (
    <span className="flex min-w-0 items-center gap-1">
      {returnInvoiceId && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenInvoice(returnInvoiceId);
          }}
          className="shrink-0 rounded bg-primary/10 px-1 text-[10px] font-bold text-primary hover:bg-primary/20"
        >
          {isAr ? "الفاتورة الأصلية" : "Source invoice"}
        </button>
      )}
      {subText && <span className="truncate text-muted-foreground">{subText}</span>}
    </span>
  );

  const amountCls = isInvoice
    ? "text-foreground"
    : reducesPayable
      ? "text-emerald-600 dark:text-emerald-300"
      : "text-amber-600 dark:text-amber-300";
  const amountSign = isInvoice ? "" : reducesPayable ? "−" : "+";

  const runningCls =
    row.running > 0.009
      ? "text-amber-700 dark:text-amber-300"
      : row.running < -0.009
        ? "text-sky-700 dark:text-sky-300"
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
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", meta.tint)}>
            <Icon className="size-3.5" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-bold text-foreground">
              {meta[isAr ? "ar" : "en"]}
              {showRef && (
                <span className="ms-1 font-mono text-[11px] font-bold text-muted-foreground">
                  {row.reference}
                </span>
              )}
            </p>
            <div className="flex min-w-0 items-center gap-1 text-[10px]">
              <span className="shrink-0 font-mono text-muted-foreground md:hidden">
                <Ltr>{formatFormalDate(row.occurredAt, { isRtl: isAr })}</Ltr>
                {(subText || returnInvoiceId) && " · "}
              </span>
              {sub}
            </div>
          </div>
        </div>

        <span className="hidden font-mono text-[11px] text-muted-foreground md:block">
          <Ltr>{formatFormalDate(row.occurredAt, { isRtl: isAr })}</Ltr>
        </span>

        <span
          className={cn("shrink-0 text-end font-mono font-black tabular-nums md:shrink", amountCls)}
        >
          <span className="block">
            {amountSign}
            <Ltr>{money(row.amount)}</Ltr>
          </span>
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
                ? "له"
                : "Cr"
              : row.running < -0.009
                ? isAr
                  ? "لنا"
                  : "Dr"
                : ""}
          </span>
        </span>
      </Wrapper>
    </li>
  );
}
