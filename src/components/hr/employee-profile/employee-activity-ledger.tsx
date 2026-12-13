/**
 * سجل حركات الموظف — نسخة كثيفة ومطابقة لـ `CustomerActivityLedger`.
 *
 * يعرض كل حركات الموظف المالية (صرف راتب، سلف وسحوبات، مكافآت، خصومات)
 * مع التجميع حسب الشهر، تبويبات نوعية، بحث فوري، ترتيب أحدث/أقدم،
 * وعند الضغط على أي حركة يفتح نافذة التفاصيل الموحدة `VortexPayrollDetailsSheet`.
 */
import { Fragment, useMemo, useState } from "react";
import { ArrowDownUp, Award, Banknote, ChevronDown, HandCoins, MinusCircle } from "lucide-react";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { Ltr } from "@/components/ltr-value";
import { HrMoney } from "@/components/hr/hr-money";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { monthKey, monthLabel } from "@/components/customers/profile/profile-months";
import {
  PAYROLL_KIND_META,
  payrollStatusLabel,
  type KindTab,
  type PayrollRecord,
  type RecordKind,
} from "@/components/hr/payroll-records";

const PAGE = 40;

const KIND_VISUAL: Record<RecordKind, { tint: string; icon: typeof Banknote }> = {
  salary: {
    tint: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    icon: Banknote,
  },
  advance: {
    tint: "bg-sky-500/10 text-sky-600 dark:text-sky-300",
    icon: HandCoins,
  },
  bonus: {
    tint: "bg-amber-500/10 text-amber-600 dark:text-amber-300",
    icon: Award,
  },
  deduction: {
    tint: "bg-rose-500/10 text-rose-600 dark:text-rose-300",
    icon: MinusCircle,
  },
};

const GRID =
  "md:grid md:grid-cols-[minmax(0,1.9fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,0.9fr)_84px_104px] md:items-center md:gap-3";

export function EmployeeActivityLedger({
  records,
  isAr,
  loading,
  onOpenRecord,
}: {
  records: PayrollRecord[];
  isAr: boolean;
  loading?: boolean;
  onOpenRecord: (record: PayrollRecord) => void;
}) {
  const [tab, setTab] = useState<KindTab>("all");
  const [query, setQuery] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const [limit, setLimit] = useState(PAGE);

  const orderedRecords = useMemo(
    () =>
      [...records].sort((a, b) =>
        newestFirst
          ? b.createdAt.localeCompare(a.createdAt)
          : a.createdAt.localeCompare(b.createdAt),
      ),
    [records, newestFirst],
  );

  const counts = useMemo(
    () => ({
      all: records.length,
      salary: records.filter((r) => r.kind === "salary").length,
      advance: records.filter((r) => r.kind === "advance").length,
      bonus: records.filter((r) => r.kind === "bonus").length,
      deduction: records.filter((r) => r.kind === "deduction").length,
    }),
    [records],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orderedRecords.filter((r) => {
      if (tab !== "all" && r.kind !== tab) return false;
      if (!q) return true;
      return [r.number, r.reason, r.notes, r.periodLabel, String(r.amount)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [orderedRecords, tab, query]);

  const visible = filtered.slice(0, limit);

  const groups = useMemo(() => {
    const out: Array<{
      key: string;
      rows: PayrollRecord[];
      disbursed: number;
      bonuses: number;
      deductions: number;
    }> = [];
    for (const r of visible) {
      const key = monthKey(r.createdAt);
      let g = out[out.length - 1];
      if (!g || g.key !== key) {
        g = { key, rows: [], disbursed: 0, bonuses: 0, deductions: 0 };
        out.push(g);
      }
      g.rows.push(r);
      if (r.status === "CANCELLED") continue;
      if (r.kind === "salary" || r.kind === "advance") g.disbursed += r.amount;
      else if (r.kind === "bonus") g.bonuses += r.amount;
      else if (r.kind === "deduction") g.deductions += r.amount;
    }
    return out;
  }, [visible]);

  const tabs: Array<{ key: KindTab; ar: string; en: string; count: number }> = [
    { key: "all", ar: "الكل", en: "All", count: counts.all },
    { key: "salary", ar: "صرف راتب", en: "Salary", count: counts.salary },
    { key: "advance", ar: "سلف وسحوبات", en: "Advances", count: counts.advance },
    { key: "bonus", ar: "مكافآت", en: "Bonuses", count: counts.bonus },
    { key: "deduction", ar: "خصومات", en: "Deductions", count: counts.deduction },
  ];

  return (
    <section className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
      {/* رأس السجل */}
      <div className="space-y-2.5 border-b border-border/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-black text-foreground">
            {isAr ? "سجل الرواتب والحركات" : "Payroll & Activity"}
            <span className="ms-1.5 text-[11px] font-semibold text-muted-foreground">
              {toSystemDigits(records.length)} {isAr ? "حركة" : "entries"}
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
              placeholder={isAr ? "رقم السند، مبلغ، بيان…" : "Voucher #, amount, reason…"}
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
          {tabs.map((t) => (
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
        <span>{isAr ? "السند والبيان" : "Voucher & Reason"}</span>
        <span>{isAr ? "التاريخ" : "Date"}</span>
        <span className="text-end">{isAr ? "المبلغ" : "Amount"}</span>
        <span className="text-end">{isAr ? "المتبقي" : "Remaining"}</span>
        <span className="text-center">{isAr ? "الشهر" : "Period"}</span>
        <span className="text-center">{isAr ? "الحالة" : "Status"}</span>
      </div>

      {loading ? (
        <div className="space-y-1 p-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded-lg bg-muted/50" />
          ))}
        </div>
      ) : records.length === 0 ? (
        <div className="py-14 text-center text-xs text-muted-foreground">
          {isAr
            ? "لا توجد حركات رواتب أو سلف مسجلة لهذا الموظف حتى الآن"
            : "No payroll records yet"}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-muted-foreground">
          {isAr ? "لا توجد حركات مطابقة" : "No matching records"}
        </div>
      ) : (
        <div>
          {groups.map((g) => (
            <Fragment key={g.key}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-3 py-1.5 text-[10px]">
                <span className="font-black text-foreground">{monthLabel(g.key, isAr, true)}</span>
                <span className="flex flex-wrap items-center gap-2.5 text-muted-foreground">
                  {g.disbursed > 0 && (
                    <span>
                      {isAr ? "منصرف" : "Paid"}{" "}
                      <b className="font-mono text-foreground">
                        <HrMoney amount={g.disbursed} />
                      </b>
                    </span>
                  )}
                  {g.bonuses > 0 && (
                    <span>
                      {isAr ? "مكافآت" : "Bonus"}{" "}
                      <b className="font-mono text-emerald-600 dark:text-emerald-300">
                        +<HrMoney amount={g.bonuses} />
                      </b>
                    </span>
                  )}
                  {g.deductions > 0 && (
                    <span>
                      {isAr ? "خصومات" : "Ded."}{" "}
                      <b className="font-mono text-rose-600 dark:text-rose-300">
                        <HrMoney amount={g.deductions} negative />
                      </b>
                    </span>
                  )}
                </span>
              </div>
              <ul className="divide-y divide-border/40">
                {g.rows.map((r) => (
                  <LedgerRow key={r.id} row={r} isAr={isAr} onOpenRecord={onOpenRecord} />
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
  onOpenRecord,
}: {
  row: PayrollRecord;
  isAr: boolean;
  onOpenRecord: (record: PayrollRecord) => void;
}) {
  const meta = PAYROLL_KIND_META[row.kind];
  const visual = KIND_VISUAL[row.kind];
  const Icon = visual.icon;
  const st = payrollStatusLabel(row.status, isAr, row.kind);

  const statusToneClass =
    st.tone === "success"
      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : st.tone === "info"
        ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
        : st.tone === "warning"
          ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : st.tone === "danger"
            ? "bg-rose-500/10 text-rose-700 dark:text-rose-300"
            : "bg-muted text-muted-foreground";

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpenRecord(row)}
        className={cn(
          "flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-start text-xs transition hover:bg-primary/[0.04] focus-visible:bg-primary/[0.06] focus-visible:outline-none",
          GRID,
        )}
      >
        {/* السند والبيان */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", visual.tint)}>
            <Icon className="size-3.5" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-bold text-foreground">
              {isAr ? meta.labelAr : meta.labelEn}
              <span className="ms-1 font-mono text-[11px] font-bold text-muted-foreground">
                #{row.number}
              </span>
            </p>
            <p className="truncate text-[10px] text-muted-foreground">
              <span className="font-mono md:hidden">
                <Ltr>{formatFormalDate(row.createdAt, { isRtl: isAr })}</Ltr>
                {" · "}
              </span>
              {row.reason}
            </p>
          </div>
        </div>

        {/* التاريخ — سطح المكتب */}
        <span className="hidden font-mono text-[11px] text-muted-foreground md:block">
          <Ltr>{formatFormalDate(row.createdAt, { isRtl: isAr })}</Ltr>
        </span>

        {/* المبلغ */}
        <span
          className={cn(
            "shrink-0 text-end font-mono font-black tabular-nums md:shrink",
            meta.amountClass,
          )}
        >
          <span className="block">
            <HrMoney amount={row.amount} negative={row.kind === "deduction"} />
          </span>
          <span className="mt-0.5 flex items-center justify-end gap-1 md:hidden">
            <span
              className={cn("rounded px-1.5 py-px font-sans text-[9px] font-bold", statusToneClass)}
            >
              {st.label}
            </span>
          </span>
        </span>

        {/* المتبقي — سطح المكتب */}
        <span className="hidden text-end font-mono text-[11px] tabular-nums md:block">
          {row.kind === "advance" && row.remaining > 0 ? (
            row.remaining < row.amount ? (
              <span className="font-bold text-amber-700 dark:text-amber-300">
                <HrMoney amount={row.remaining} />
              </span>
            ) : (
              <span className="font-sans text-[10px] font-medium text-muted-foreground">
                {isAr ? "عند الإقفال" : "At close"}
              </span>
            )
          ) : (
            <span className="text-muted-foreground/50">—</span>
          )}
        </span>

        {/* الشهر — سطح المكتب */}
        <span className="hidden justify-center md:flex">
          <span className="rounded-md border border-border/60 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground">
            {toSystemDigits(row.periodLabel)}
          </span>
        </span>

        {/* الحالة — سطح المكتب */}
        <span className="hidden justify-center md:flex">
          <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", statusToneClass)}>
            {st.label}
          </span>
        </span>
      </button>
    </li>
  );
}
