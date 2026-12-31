import { withCurrencySymbol } from "@/lib/format";
import { ModuleGuard } from "@/lib/modules";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  BookCheck,
  CalendarPlus,
  CalendarRange,
  CheckCircle2,
  CircleSlash,
  History,
  Info,
  Landmark,
  Loader2,
  Lock,
  LockOpen,
  RotateCcw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  XCircle,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { formatFormalDate, formatFormalDateTime, toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { nestApi } from "@/lib/api/nest-client";
import { setPeriodStatusFn } from "@/functions/accounting/set-period-status";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useFiscalClosePreview,
  useFiscalPeriods,
  useFiscalRealtime,
  useFiscalYearEvents,
  useFiscalYears,
  useInvalidateFiscal,
} from "@/hooks/use-fiscal-years";
import type {
  ChecklistItem,
  DrawingsTarget,
  FiscalPeriodRow,
  FiscalYearEvent,
  FiscalYearSummary,
} from "@/lib/fiscal/fiscal-types";

/**
 * الإقفال السنوي والفترات المالية — الشاشة الوحيدة المعتمدة.
 *
 * دورة الإقفال (مطابقة لأنظمة ERP):
 *   فتح السنة (12 فترة) → إقفال الأشهر المنتهية تباعًا (إقفال ناعم يمنع الترحيل بتاريخها)
 *   → فحص جاهزية نهاية السنة → قيد إقفال 31/12 إلى الأرباح المحتجزة 3911
 *   → قفل السنة كاملة (القاعدة ترفض أي بيع/شراء/سند بتاريخها) → فتح السنة التالية تلقائيًا.
 * إعادة فتح سنة مقفلة للمالك فقط، بسبب مكتوب وقيد عكسي، وتُسجَّل في سجل الإقفال.
 */
export const Route = createFileRoute("/_app/fiscal-periods")({
  head: () => ({ meta: [{ title: "الإقفال السنوي والفترات المالية — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <FiscalClosingPage />
    </ModuleGuard>
  ),
});

const MONTHS_AR = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];
const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function chipClass(active: boolean) {
  return cn(
    "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition",
    active
      ? "border-primary/40 bg-primary/10 text-primary shadow-2xs"
      : "border-border/70 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground",
  );
}

const SEVERITY: Record<ChecklistItem["severity"], { icon: ReactNode; ring: string; text: string }> =
  {
    blocker: {
      icon: <XCircle className="size-4" />,
      ring: "border-destructive/30 bg-destructive/5",
      text: "text-destructive",
    },
    warning: {
      icon: <AlertTriangle className="size-4" />,
      ring: "border-warning/35 bg-warning/5",
      text: "text-warning",
    },
    info: {
      icon: <Info className="size-4" />,
      ring: "border-info/30 bg-info/5",
      text: "text-info",
    },
    ok: {
      icon: <CheckCircle2 className="size-4" />,
      ring: "border-border/60 bg-card",
      text: "text-success",
    },
  };

function FiscalClosingPage() {
  const { lang } = useI18n();
  const ar = lang !== "en";
  const { roles } = useAuth();
  const isOwner = roles?.includes("owner") ?? false;
  const canManage =
    isOwner || (roles?.includes("manager") ?? false) || (roles?.includes("accountant") ?? false);
  const currency = getCompanyCurrencySymbol();
  const invalidate = useInvalidateFiscal();

  useFiscalRealtime(true);
  const yearsQ = useFiscalYears();
  const periodsQ = useFiscalPeriods();
  const years = yearsQ.data?.years ?? [];
  const today = yearsQ.data?.today ?? todayKey();

  // السنة المختارة: أقدم سنة مفتوحة انتهت (هي التي تنتظر الإقفال)، وإلا السنة الحالية.
  const [year, setYear] = useState<number | null>(null);
  useEffect(() => {
    if (year != null || years.length === 0) return;
    const currentYear = Number(today.slice(0, 4));
    const pending = [...years]
      .filter((y) => y.status === "OPEN" && y.year < currentYear)
      .sort((a, b) => a.year - b.year)[0];
    setYear(pending?.year ?? years.find((y) => y.year === currentYear)?.year ?? years[0].year);
  }, [years, year, today]);

  const summary = years.find((y) => y.year === year) ?? null;
  const [drawingsTarget, setDrawingsTarget] = useState<DrawingsTarget>("NONE");
  const previewQ = useFiscalClosePreview(canManage ? year : null, drawingsTarget);
  const eventsQ = useFiscalYearEvents(canManage ? year : null);

  const [openYearDlg, setOpenYearDlg] = useState(false);
  const [closeDlg, setCloseDlg] = useState(false);
  const [reopenDlg, setReopenDlg] = useState(false);

  const yearPeriods = useMemo(
    () => (periodsQ.data ?? []).filter((p) => p.fiscal_year === year),
    [periodsQ.data, year],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={ar ? "الإقفال السنوي والفترات المالية" : "Year-end close & fiscal periods"}
        subtitle={
          ar
            ? "اقفل الأشهر المنتهية، راجع جاهزية نهاية السنة، ثم رحّل النتيجة إلى الأرباح المحتجزة واقفل السنة"
            : "Lock finished months, review year-end readiness, then post the result to retained earnings and lock the year"
        }
        actions={
          canManage ? (
            <Button onClick={() => setOpenYearDlg(true)} variant="outline" className="gap-2">
              <CalendarPlus className="size-4" />
              {ar ? "فتح سنة مالية" : "Open fiscal year"}
            </Button>
          ) : null
        }
      />

      {/* ─── شريط السنوات ─── */}
      <div className="panel-elevated flex flex-wrap items-center gap-2 p-3">
        <span className="flex items-center gap-1.5 pe-2 text-xs font-bold text-muted-foreground">
          <CalendarRange className="size-4 text-primary" />
          {ar ? "السنة المالية" : "Fiscal year"}
        </span>
        {yearsQ.isLoading ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : years.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            {ar
              ? "لا توجد سنوات مالية بعد — افتح سنة للبدء."
              : "No fiscal years yet — open one to start."}
          </span>
        ) : (
          [...years]
            .sort((a, b) => b.year - a.year)
            .map((y) => (
              <button
                key={y.year}
                type="button"
                onClick={() => setYear(y.year)}
                className={chipClass(y.year === year)}
                aria-pressed={y.year === year}
              >
                {y.status === "CLOSED" ? (
                  <Lock className="size-3.5 text-muted-foreground" />
                ) : (
                  <span className="size-2 rounded-full bg-success" />
                )}
                <span className="font-mono">{toSystemDigits(y.year)}</span>
              </button>
            ))
        )}
      </div>

      {summary ? (
        <>
          <YearMetrics summary={summary} currency={currency} ar={ar} />

          <div className="grid gap-4 xl:grid-cols-3">
            <div className="space-y-4 xl:col-span-2">
              {summary.status === "CLOSED" ? (
                <ClosedYearCard
                  summary={summary}
                  ar={ar}
                  currency={currency}
                  canReopen={isOwner}
                  onReopen={() => setReopenDlg(true)}
                />
              ) : canManage ? (
                <ReadinessPanel
                  ar={ar}
                  currency={currency}
                  loading={previewQ.isLoading}
                  refreshing={previewQ.isFetching && !previewQ.isLoading}
                  error={previewQ.error}
                  preview={previewQ.data ?? null}
                  drawingsTarget={drawingsTarget}
                  onDrawingsTarget={setDrawingsTarget}
                  onClose={() => setCloseDlg(true)}
                />
              ) : null}
            </div>
            <EventsTimeline
              ar={ar}
              currency={currency}
              events={eventsQ.data ?? []}
              loading={eventsQ.isLoading}
            />
          </div>

          <PeriodsSection
            ar={ar}
            periods={yearPeriods}
            loading={periodsQ.isLoading}
            refreshing={periodsQ.isFetching && !periodsQ.isLoading}
            error={periodsQ.error}
            onRetry={() => void periodsQ.refetch()}
            yearClosed={summary.status === "CLOSED"}
            canManage={canManage}
            today={today}
            onChanged={invalidate}
          />
        </>
      ) : null}

      <OpenYearDialog
        open={openYearDlg}
        onOpenChange={setOpenYearDlg}
        ar={ar}
        existing={years.map((y) => y.year)}
        onDone={(y) => {
          invalidate();
          setYear(y);
        }}
      />
      {summary && previewQ.data ? (
        <CloseYearDialog
          open={closeDlg}
          onOpenChange={setCloseDlg}
          ar={ar}
          currency={currency}
          year={summary.year}
          warnings={previewQ.data.checklist.filter((c) => c.severity === "warning")}
          net={previewQ.data.closing.net}
          drawingsTarget={drawingsTarget}
          onDone={invalidate}
        />
      ) : null}
      {summary ? (
        <ReopenYearDialog
          open={reopenDlg}
          onOpenChange={setReopenDlg}
          ar={ar}
          year={summary.year}
          onDone={invalidate}
        />
      ) : null}
    </div>
  );
}

// ─── بطاقات الإجماليات ─────────────────────────────────────────────────────
function YearMetrics({
  summary,
  currency,
  ar,
}: {
  summary: FiscalYearSummary;
  currency: string;
  ar: boolean;
}) {
  const profit = summary.net_result >= 0;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <VortexMetricCard
        title={ar ? "الإيرادات" : "Revenue"}
        value={summary.revenue}
        currency={currency}
        type="currency"
        tone="success"
        icon={<TrendingUp />}
        subtitle={ar ? `سنة ${toSystemDigits(summary.year)}` : `Year ${summary.year}`}
      />
      <VortexMetricCard
        title={ar ? "المصروفات والتكاليف" : "Expenses & costs"}
        value={summary.expense}
        currency={currency}
        type="currency"
        tone="warning"
        icon={<TrendingDown />}
        subtitle={ar ? "تكلفة مبيعات ومصروفات" : "COGS and expenses"}
      />
      <VortexMetricCard
        title={profit ? (ar ? "صافي الربح" : "Net profit") : ar ? "صافي الخسارة" : "Net loss"}
        value={Math.abs(summary.net_result)}
        currency={currency}
        type="currency"
        tone={profit ? "info" : "danger"}
        icon={<Landmark />}
        subtitle={ar ? "يُرحّل إلى الأرباح المحتجزة 3911" : "Posted to retained earnings 3911"}
      />
      <VortexMetricCard
        title={ar ? "الفترات المقفلة" : "Closed periods"}
        value={summary.periods_closed}
        type="count"
        tone={summary.status === "CLOSED" ? "default" : "info"}
        icon={summary.status === "CLOSED" ? <Lock /> : <LockOpen />}
        subtitle={
          summary.status === "CLOSED"
            ? ar
              ? "السنة مقفلة رسميًا"
              : "Year formally closed"
            : ar
              ? `من ${toSystemDigits(summary.periods_total)} فترة — ${toSystemDigits(summary.entries_count)} قيد`
              : `of ${summary.periods_total} — ${summary.entries_count} entries`
        }
      />
    </div>
  );
}

// ─── جاهزية الإقفال ومعاينة القيد ───────────────────────────────────────────
function ReadinessPanel({
  ar,
  currency,
  loading,
  refreshing,
  error,
  preview,
  drawingsTarget,
  onDrawingsTarget,
  onClose,
}: {
  ar: boolean;
  currency: string;
  loading: boolean;
  refreshing: boolean;
  error: unknown;
  preview: import("@/lib/fiscal/fiscal-types").FiscalClosePreview | null;
  drawingsTarget: DrawingsTarget;
  onDrawingsTarget: (v: DrawingsTarget) => void;
  onClose: () => void;
}) {
  const ordered = useMemo(() => {
    const rank = { blocker: 0, warning: 1, info: 2, ok: 3 } as const;
    return [...(preview?.checklist ?? [])].sort((a, b) => rank[a.severity] - rank[b.severity]);
  }, [preview]);

  return (
    <div
      className={cn("panel-elevated space-y-4 p-4 transition-opacity", refreshing && "opacity-70")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-primary" />
            {ar ? "جاهزية الإقفال السنوي" : "Year-end readiness"}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {ar
              ? "الموانع (الحمراء) تمنع الإقفال، والتنبيهات تحتاج موافقتك."
              : "Blockers (red) prevent closing; warnings need your acknowledgement."}
          </p>
        </div>
        {preview ? (
          <div className="flex items-center gap-1.5">
            <StatusBadge tone={preview.blockers ? "danger" : "success"} dot>
              {preview.blockers
                ? ar
                  ? `${toSystemDigits(preview.blockers)} مانع`
                  : `${preview.blockers} blockers`
                : ar
                  ? "لا موانع"
                  : "No blockers"}
            </StatusBadge>
            {preview.warnings ? (
              <StatusBadge tone="warning">
                {ar ? `${toSystemDigits(preview.warnings)} تنبيه` : `${preview.warnings} warnings`}
              </StatusBadge>
            ) : null}
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-muted/50" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {errMessage(error)}
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {ordered.map((c) => {
            const s = SEVERITY[c.severity];
            return (
              <div
                key={c.key}
                className={cn(
                  "flex items-start gap-2.5 rounded-xl border p-3 animate-in fade-in-0",
                  s.ring,
                )}
              >
                <span className={cn("mt-0.5 shrink-0", s.text)}>{s.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold">{c.title}</span>
                    {c.link && c.severity !== "ok" ? (
                      <Link
                        to={c.link as never}
                        className="shrink-0 text-[11px] font-semibold text-primary hover:underline"
                      >
                        {ar ? "معالجة" : "Resolve"}
                      </Link>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                    {c.detail}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {preview ? (
        <>
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
            <span className="text-xs font-bold text-muted-foreground">
              {ar ? "مسحوبات المالك (32xx):" : "Owner drawings (32xx):"}
            </span>
            {(
              [
                ["NONE", ar ? "تبقى كما هي" : "Keep as is"],
                ["3111", ar ? "إقفال في رأس المال 3111" : "Close to capital 3111"],
                ["3911", ar ? "إقفال في الأرباح المحتجزة 3911" : "Close to retained 3911"],
              ] as Array<[DrawingsTarget, string]>
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                className={chipClass(drawingsTarget === v)}
                aria-pressed={drawingsTarget === v}
                onClick={() => onDrawingsTarget(v)}
              >
                {label}
              </button>
            ))}
          </div>

          <ClosingEntryPreview ar={ar} currency={currency} preview={preview} />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">
              {ar
                ? `سيُرحَّل قيد بتاريخ ${formatFormalDate(preview.closeDate, { isRtl: true })}، وتُقفل الفترات الاثنتا عشرة، وتُرفض بعدها أي فاتورة أو سند بتاريخ السنة.`
                : `A closing entry dated ${preview.closeDate} will be posted and all 12 periods locked; any document dated in the year is rejected afterwards.`}
            </p>
            <Button onClick={onClose} disabled={!preview.canClose} className="gap-2">
              <Lock className="size-4" />
              {ar ? `إقفال سنة ${toSystemDigits(preview.year)}` : `Close ${preview.year}`}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function ClosingEntryPreview({
  ar,
  currency,
  preview,
}: {
  ar: boolean;
  currency: string;
  preview: import("@/lib/fiscal/fiscal-types").FiscalClosePreview;
}) {
  const c = preview.closing;
  if (c.lines.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-border/80 p-4 text-xs text-muted-foreground">
        <CircleSlash className="size-4" />
        {ar
          ? "لا توجد أرصدة إيرادات أو مصروفات لإقفالها — ستُقفل السنة دون قيد."
          : "No revenue or expense balances — the year will be locked without an entry."}
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-border/70">
      <div className="flex items-center justify-between bg-muted/40 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-bold">
          <BookCheck className="size-4 text-primary" />
          {ar ? "معاينة قيد الإقفال" : "Closing entry preview"}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {toSystemDigits(c.lines.length)} {ar ? "سطر" : "lines"}
        </span>
      </div>
      <div className="max-h-72 overflow-y-auto custom-scrollbar">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-card text-[11px] text-muted-foreground">
            <tr className="border-b border-border/60">
              <th className="px-3 py-1.5 text-start font-semibold">{ar ? "الحساب" : "Account"}</th>
              <th className="px-3 py-1.5 text-end font-semibold">{ar ? "مدين" : "Debit"}</th>
              <th className="px-3 py-1.5 text-end font-semibold">{ar ? "دائن" : "Credit"}</th>
            </tr>
          </thead>
          <tbody>
            {c.lines.map((l, i) => (
              <tr
                key={`${l.account_code}-${i}`}
                className={cn(
                  "border-b border-border/40 last:border-0",
                  (l.role === "retained" || l.role === "drawings_target") &&
                    "bg-primary/5 font-semibold",
                )}
              >
                <td className="px-3 py-1.5">
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {l.account_code}
                  </span>{" "}
                  {l.account_name}
                </td>
                <td className="px-3 py-1.5 text-end font-mono tabular-nums">
                  {l.debit ? money(l.debit) : "—"}
                </td>
                <td className="px-3 py-1.5 text-end font-mono tabular-nums">
                  {l.credit ? money(l.credit) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 bg-muted/60 font-bold">
            <tr>
              <td className="px-3 py-1.5">
                {ar ? "الإجمالي" : "Total"}{" "}
                <span className="font-normal text-muted-foreground">({currency})</span>
              </td>
              <td className="px-3 py-1.5 text-end font-mono tabular-nums">{money(c.totalDebit)}</td>
              <td className="px-3 py-1.5 text-end font-mono tabular-nums">
                {money(c.totalCredit)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

// ─── سنة مقفلة ──────────────────────────────────────────────────────────────
function ClosedYearCard({
  summary,
  ar,
  currency,
  canReopen,
  onReopen,
}: {
  summary: FiscalYearSummary;
  ar: boolean;
  currency: string;
  canReopen: boolean;
  onReopen: () => void;
}) {
  return (
    <div className="panel-elevated space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Lock className="size-5" />
          </span>
          <div>
            <h3 className="text-sm font-bold">
              {ar
                ? `السنة المالية ${toSystemDigits(summary.year)} مقفلة`
                : `Fiscal year ${summary.year} is closed`}
            </h3>
            <p className="text-xs text-muted-foreground">
              {summary.closed_at
                ? formatFormalDateTime(summary.closed_at, { isRtl: ar }).full
                : "—"}
              {summary.closed_by_name ? ` · ${summary.closed_by_name}` : ""}
            </p>
          </div>
        </div>
        {canReopen ? (
          <Button
            variant="outline"
            onClick={onReopen}
            className="gap-2 text-destructive hover:bg-destructive/5"
          >
            <RotateCcw className="size-4" />
            {ar ? "إعادة فتح السنة" : "Reopen year"}
          </Button>
        ) : (
          <StatusBadge tone="neutral" icon={<ShieldCheck className="size-3" />}>
            {ar ? "إعادة الفتح للمالك فقط" : "Owner-only reopen"}
          </StatusBadge>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <InfoTile
          label={ar ? "قيد الإقفال" : "Closing entry"}
          value={summary.closing_entry_number ?? (ar ? "بلا قيد" : "No entry")}
          mono
        />
        <InfoTile
          label={ar ? "النتيجة المرحّلة" : "Result posted"}
          value={`${withCurrencySymbol(money(Math.abs(summary.net_result)), currency)}`}
          hint={summary.net_result >= 0 ? (ar ? "ربح" : "Profit") : ar ? "خسارة" : "Loss"}
          mono
        />
        <InfoTile
          label={ar ? "مرات إعادة الفتح" : "Times reopened"}
          value={toSystemDigits(summary.reopen_count)}
          hint={summary.reopen_reason ?? undefined}
        />
      </div>
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Info className="size-3.5" />
        {ar
          ? "أي فاتورة أو سند أو قيد بتاريخ هذه السنة يُرفض من النظام. التسويات تُسجَّل في السنة المفتوحة."
          : "Any invoice, voucher or entry dated in this year is rejected. Adjustments go in the open year."}
      </p>
    </div>
  );
}

function InfoTile({
  label,
  value,
  hint,
  mono,
}: {
  label: string;
  value: string;
  hint?: string;
  mono?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-card p-3">
      <span className="block text-[11px] text-muted-foreground">{label}</span>
      <span className={cn("block truncate text-sm font-bold", mono && "font-mono tabular-nums")}>
        {value}
      </span>
      {hint ? (
        <span className="block truncate text-[11px] text-muted-foreground">{hint}</span>
      ) : null}
    </div>
  );
}

// ─── سجل الإقفال ────────────────────────────────────────────────────────────
const EVENT_META: Record<
  FiscalYearEvent["action"],
  {
    ar: string;
    en: string;
    tone: "success" | "danger" | "warning" | "info" | "neutral";
    icon: ReactNode;
  }
> = {
  YEAR_OPENED: {
    ar: "فتح السنة",
    en: "Year opened",
    tone: "success",
    icon: <CalendarPlus className="size-3.5" />,
  },
  YEAR_CLOSED: {
    ar: "إقفال السنة",
    en: "Year closed",
    tone: "info",
    icon: <Lock className="size-3.5" />,
  },
  YEAR_REOPENED: {
    ar: "إعادة فتح السنة",
    en: "Year reopened",
    tone: "danger",
    icon: <RotateCcw className="size-3.5" />,
  },
  PERIOD_CLOSED: {
    ar: "إقفال فترة",
    en: "Period closed",
    tone: "neutral",
    icon: <Lock className="size-3.5" />,
  },
  PERIOD_OPENED: {
    ar: "فتح فترة",
    en: "Period opened",
    tone: "warning",
    icon: <LockOpen className="size-3.5" />,
  },
};

function EventsTimeline({
  ar,
  currency,
  events,
  loading,
}: {
  ar: boolean;
  currency: string;
  events: FiscalYearEvent[];
  loading: boolean;
}) {
  return (
    <div className="panel-elevated flex max-h-[34rem] flex-col p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <History className="size-4 text-primary" />
        {ar ? "سجل الإقفال" : "Close log"}
      </h3>
      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded-xl bg-muted/50" />
          ))}
        </div>
      ) : events.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          {ar ? "لا توجد أحداث مسجلة لهذه السنة بعد." : "No events recorded for this year yet."}
        </p>
      ) : (
        <ol className="relative min-h-0 flex-1 space-y-3 overflow-y-auto ps-4 custom-scrollbar before:absolute before:inset-y-1 before:start-1.5 before:w-px before:bg-border">
          {events.map((e) => {
            const m = EVENT_META[e.action];
            return (
              <li key={e.id} className="relative animate-in fade-in-0 slide-in-from-top-1">
                <span className="absolute -start-[0.95rem] top-1 size-2.5 rounded-full border-2 border-card bg-primary" />
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge tone={m.tone} icon={m.icon}>
                    {ar ? m.ar : m.en}
                    {e.period_code ? ` ${e.period_code}` : ""}
                  </StatusBadge>
                  {e.journal_entry_number ? (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {e.journal_entry_number}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {formatFormalDateTime(e.created_at, { isRtl: ar }).full}
                  {e.actor_name ? ` · ${e.actor_name}` : ""}
                </p>
                {e.net_result != null && e.action === "YEAR_CLOSED" ? (
                  <p className="text-[11px] font-semibold">
                    {ar ? "النتيجة: " : "Result: "}
                    <span className="font-mono">{money(e.net_result)}</span> {currency}
                  </p>
                ) : null}
                {e.reason ? (
                  <p className="text-[11px] italic text-muted-foreground">“{e.reason}”</p>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

// ─── الفترات الشهرية ────────────────────────────────────────────────────────
function PeriodsSection({
  ar,
  periods,
  loading,
  refreshing,
  error,
  onRetry,
  yearClosed,
  canManage,
  today,
  onChanged,
}: {
  ar: boolean;
  periods: FiscalPeriodRow[];
  loading: boolean;
  refreshing: boolean;
  error: unknown;
  onRetry: () => void;
  yearClosed: boolean;
  canManage: boolean;
  today: string;
  onChanged: () => void;
}) {
  const [viewMode, setViewMode] = usePersistedViewMode("fiscal-periods", "cards");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState("month_asc");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const monthName = (p: FiscalPeriodRow) => (ar ? MONTHS_AR : MONTHS_EN)[p.period_no - 1] ?? p.code;
  const isCurrent = (p: FiscalPeriodRow) => p.start_date <= today && today <= p.end_date;
  const isEnded = (p: FiscalPeriodRow) => p.end_date < today;

  const filterDefinitions: FilterDefinition[] = [
    {
      key: "status",
      label: ar ? "الحالة" : "Status",
      type: "select",
      options: [
        { value: "OPEN", label: ar ? "مفتوحة" : "Open" },
        { value: "CLOSED", label: ar ? "مقفلة" : "Closed" },
      ],
    },
    {
      key: "stage",
      label: ar ? "المرحلة" : "Stage",
      type: "select",
      options: [
        { value: "ended_open", label: ar ? "انتهت ولم تُقفل" : "Ended, not closed" },
        { value: "current", label: ar ? "الفترة الجارية" : "Current period" },
        { value: "future", label: ar ? "فترات قادمة" : "Upcoming" },
      ],
    },
  ];
  const sortOptions: SortOption[] = [
    { value: "month_asc", label: ar ? "الشهر: من يناير" : "Month: January first" },
    { value: "month_desc", label: ar ? "الشهر: من ديسمبر" : "Month: December first" },
    { value: "status", label: ar ? "المقفلة أولًا" : "Closed first" },
  ];

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const status = typeof filters.status === "string" ? filters.status : "";
    const stage = typeof filters.stage === "string" ? filters.stage : "";
    let rows = periods.filter((p) => {
      if (status && p.status !== status) return false;
      if (stage === "ended_open" && !(isEnded(p) && p.status === "OPEN")) return false;
      if (stage === "current" && !isCurrent(p)) return false;
      if (stage === "future" && !(p.start_date > today)) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        MONTHS_AR[p.period_no - 1]?.includes(q) ||
        MONTHS_EN[p.period_no - 1]?.toLowerCase().includes(q)
      );
    });
    if (sort) {
      const dir = sort.direction === "asc" ? 1 : -1;
      rows = [...rows].sort((a, b) =>
        sort.key === "status"
          ? a.status.localeCompare(b.status) * dir
          : (a.period_no - b.period_no) * dir,
      );
    } else if (sortKey === "month_desc") rows = [...rows].sort((a, b) => b.period_no - a.period_no);
    else if (sortKey === "status")
      rows = [...rows].sort(
        (a, b) => a.status.localeCompare(b.status) || a.period_no - b.period_no,
      );
    else rows = [...rows].sort((a, b) => a.period_no - b.period_no);
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periods, search, filters, sortKey, sort, today]);

  const toggle = async (p: FiscalPeriodRow) => {
    setBusyId(p.id);
    try {
      await setPeriodStatusFn({
        data: { periodId: p.id, status: p.status === "OPEN" ? "CLOSED" : "OPEN" },
      });
      toast.success(
        p.status === "OPEN"
          ? ar
            ? `أُقفلت الفترة ${p.code} — لن يُقبل أي ترحيل بتاريخها`
            : `Period ${p.code} closed`
          : ar
            ? `أُعيد فتح الفترة ${p.code}`
            : `Period ${p.code} reopened`,
      );
      onChanged();
    } catch (e) {
      toast.error(errMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const statusBadge = (p: FiscalPeriodRow) =>
    p.status === "CLOSED" ? (
      <StatusBadge tone="neutral" icon={<Lock className="size-3" />}>
        {ar ? "مقفلة" : "Closed"}
      </StatusBadge>
    ) : isCurrent(p) ? (
      <StatusBadge tone="success" dot>
        {ar ? "جارية" : "Current"}
      </StatusBadge>
    ) : isEnded(p) ? (
      <StatusBadge tone="warning">{ar ? "انتهت — مفتوحة" : "Ended — open"}</StatusBadge>
    ) : (
      <StatusBadge tone="info">{ar ? "قادمة" : "Upcoming"}</StatusBadge>
    );

  const action = (p: FiscalPeriodRow, compact = false) => {
    if (!canManage || yearClosed) return null;
    return (
      <Button
        size="sm"
        variant={p.status === "OPEN" ? "outline" : "ghost"}
        disabled={busyId === p.id}
        onClick={(e) => {
          e.stopPropagation();
          void toggle(p);
        }}
        className={cn("h-8 gap-1.5", compact && "px-2")}
      >
        {busyId === p.id ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : p.status === "OPEN" ? (
          <Lock className="size-3.5" />
        ) : (
          <LockOpen className="size-3.5" />
        )}
        {compact ? null : p.status === "OPEN" ? (ar ? "إقفال" : "Close") : ar ? "فتح" : "Reopen"}
      </Button>
    );
  };

  const range = (p: FiscalPeriodRow) =>
    `${formatFormalDate(p.start_date, { isRtl: ar })} ← ${formatFormalDate(p.end_date, { isRtl: ar })}`;

  const columns: DataTableColumn<FiscalPeriodRow>[] = [
    {
      key: "period_no",
      header: ar ? "الفترة" : "Period",
      sortable: true,
      sortValue: (p) => p.period_no,
      cell: (p) => (
        <div className="flex items-center gap-2">
          <span className="grid size-8 place-items-center rounded-xl bg-primary/10 font-mono text-xs font-bold text-primary">
            {toSystemDigits(p.period_no)}
          </span>
          <div className="min-w-0">
            <span className="block text-xs font-bold">{monthName(p)}</span>
            <span className="block font-mono text-[11px] text-muted-foreground">{p.code}</span>
          </div>
        </div>
      ),
    },
    {
      key: "range",
      header: ar ? "من — إلى" : "From — to",
      hideBelow: "md",
      cell: (p) => <span className="text-xs">{range(p)}</span>,
    },
    {
      key: "status",
      header: ar ? "الحالة" : "Status",
      sortable: true,
      sortValue: (p) => p.status,
      cell: statusBadge,
    },
    {
      key: "closed_at",
      header: ar ? "تاريخ الإقفال" : "Closed at",
      hideBelow: "lg",
      cell: (p) => (
        <span className="text-[11px] text-muted-foreground">
          {p.closed_at ? formatFormalDateTime(p.closed_at, { isRtl: ar }).full : "—"}
        </span>
      ),
    },
    { key: "action", header: "", align: "end", cell: (p) => action(p) },
  ];

  const endedOpen = periods.filter((p) => isEnded(p) && p.status === "OPEN").length;

  return (
    <div className="panel-elevated space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <CalendarRange className="size-4 text-primary" />
          {ar ? "الفترات الشهرية" : "Monthly periods"}
        </h3>
        {endedOpen > 0 && !yearClosed ? (
          <StatusBadge tone="warning" icon={<AlertTriangle className="size-3" />}>
            {ar
              ? `${toSystemDigits(endedOpen)} فترة منتهية لم تُقفل`
              : `${endedOpen} ended periods still open`}
          </StatusBadge>
        ) : null}
      </div>
      <RecordsView<FiscalPeriodRow>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={ar ? "ar" : "en"}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder: ar ? "ابحث بالشهر أو رمز الفترة…" : "Search month or period code…",
              resultCount: visible.length,
            }}
            filters={{ definitions: filterDefinitions, values: filters, onValueChange: setFilters }}
            sort={{
              options: sortOptions,
              value: sortKey,
              onValueChange: (v) => {
                setSort(null);
                setSortKey(v);
              },
            }}
            viewToggle={
              <RecordsViewToggle
                value={viewMode}
                onChange={setViewMode}
                modes={["table", "cards", "list"]}
              />
            }
          />
        }
        viewMode={viewMode}
        rows={visible}
        getRowId={(p) => p.id}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        loading={loading}
        refreshing={refreshing}
        error={error}
        onRetry={onRetry}
        cardsGridClassName="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4"
        empty={{
          icon: <CalendarRange className="size-6" />,
          title: periods.length
            ? ar
              ? "لا توجد فترات مطابقة"
              : "No matching periods"
            : ar
              ? "لا توجد فترات لهذه السنة"
              : "No periods for this year",
          description: periods.length
            ? ar
              ? "جرّب تعديل البحث أو إزالة الفلاتر."
              : "Try clearing the search or filters."
            : ar
              ? "افتح السنة المالية لإنشاء فتراتها الاثنتي عشرة."
              : "Open the fiscal year to create its twelve periods.",
        }}
        renderCard={(p) => (
          <div
            className={cn(
              "flex h-full flex-col gap-2 rounded-2xl border bg-card p-3 shadow-sm transition-all hover:shadow-md",
              p.status === "CLOSED"
                ? "border-border/60 bg-muted/30"
                : "border-border/80 hover:border-primary/40",
              isCurrent(p) && "border-success/40 ring-1 ring-success/20",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="block text-sm font-bold">{monthName(p)}</span>
                <span className="block font-mono text-[11px] text-muted-foreground">{p.code}</span>
              </div>
              {p.status === "CLOSED" ? (
                <Lock className="size-4 text-muted-foreground" />
              ) : (
                <LockOpen className="size-4 text-success" />
              )}
            </div>
            <span className="text-[11px] text-muted-foreground">{range(p)}</span>
            <div className="mt-auto flex items-center justify-between gap-2 pt-1">
              {statusBadge(p)}
              {action(p, true)}
            </div>
          </div>
        )}
        renderListRow={(p) => (
          <div className="flex items-center gap-3 px-3 py-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary/10 font-mono text-xs font-bold text-primary">
              {toSystemDigits(p.period_no)}
            </span>
            <div className="min-w-0 flex-1">
              <span className="block text-xs font-bold">
                {monthName(p)}{" "}
                <span className="font-mono font-normal text-muted-foreground">{p.code}</span>
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">{range(p)}</span>
            </div>
            {statusBadge(p)}
            {action(p, true)}
          </div>
        )}
      />
      {yearClosed ? (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Lock className="size-3.5" />
          {ar
            ? "فترات السنة المقفلة لا تُفتح منفردة — أعد فتح السنة نفسها (المالك فقط)."
            : "Periods of a closed year can't be reopened individually — reopen the year (owner only)."}
        </p>
      ) : null}
    </div>
  );
}

// ─── الحوارات ───────────────────────────────────────────────────────────────
function OpenYearDialog({
  open,
  onOpenChange,
  ar,
  existing,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  ar: boolean;
  existing: number[];
  onDone: (year: number) => void;
}) {
  const suggested = existing.length ? Math.max(...existing) + 1 : Number(todayKey().slice(0, 4));
  const [value, setValue] = useState(String(suggested));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setValue(String(suggested));
  }, [open, suggested]);
  const y = Number(value);
  const valid = Number.isInteger(y) && y >= 2000 && y <= 2100;
  const exists = existing.includes(y);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await nestApi.accounting.openFiscalYear({ year: y });
      toast.success(
        ar
          ? `فُتحت السنة ${y} — أُنشئت ${res.periodsCreated} فترة`
          : `Year ${y} opened — ${res.periodsCreated} periods created`,
      );
      onOpenChange(false);
      onDone(y);
    } catch (e) {
      toast.error(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarPlus className="size-5 text-primary" />
            {ar ? "فتح سنة مالية" : "Open a fiscal year"}
          </DialogTitle>
          <DialogDescription>
            {ar
              ? "تُنشأ اثنتا عشرة فترة شهرية مفتوحة. لا يُقبل أي بيع أو شراء بتاريخ خارج سنة مفتوحة."
              : "Twelve open monthly periods are created. Nothing can be posted outside an open year."}
          </DialogDescription>
        </DialogHeader>
        <Input
          inputMode="numeric"
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
          className="h-11 text-center font-mono text-lg"
          autoFocus
        />
        {exists ? (
          <p className="text-xs text-warning">
            {ar
              ? "هذه السنة موجودة — سيُستكمل ما ينقصها من فترات فقط."
              : "This year exists — only missing periods are added."}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button onClick={() => void submit()} disabled={!valid || busy} className="gap-2">
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CalendarPlus className="size-4" />
            )}
            {ar ? "فتح السنة" : "Open year"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CloseYearDialog({
  open,
  onOpenChange,
  ar,
  currency,
  year,
  warnings,
  net,
  drawingsTarget,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  ar: boolean;
  currency: string;
  year: number;
  warnings: ChecklistItem[];
  net: number;
  drawingsTarget: DrawingsTarget;
  onDone: () => void;
}) {
  const [ack, setAck] = useState(false);
  const [typed, setTyped] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setAck(false);
      setTyped("");
      setNotes("");
    }
  }, [open]);
  const ready = typed === String(year) && (warnings.length === 0 || ack);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await nestApi.accounting.closeFiscalYear({
        year,
        confirmYear: Number(typed),
        drawingsTarget,
        acknowledgeWarnings: ack,
        notes: notes.trim() || null,
      });
      toast.success(
        ar
          ? `أُقفلت السنة ${year}${res.entryNumber ? ` بالقيد ${res.entryNumber}` : ""}${res.nextYearOpened ? ` وفُتحت ${year + 1}` : ""}`
          : `Year ${year} closed${res.entryNumber ? ` (entry ${res.entryNumber})` : ""}`,
      );
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="size-5 text-primary" />
            {ar ? `إقفال السنة المالية ${toSystemDigits(year)}` : `Close fiscal year ${year}`}
          </DialogTitle>
          <DialogDescription>
            {ar
              ? `سيُرحَّل ${net >= 0 ? "صافي ربح" : "صافي خسارة"} قدره ${withCurrencySymbol(money(Math.abs(net)), currency)} إلى الأرباح المحتجزة، وتُقفل كل فترات السنة. لا يمكن التراجع إلا بإعادة فتح يقوم بها المالك.`
              : `A net ${net >= 0 ? "profit" : "loss"} of ${withCurrencySymbol(money(Math.abs(net)), currency)} goes to retained earnings and all periods are locked. Only the owner can reopen.`}
          </DialogDescription>
        </DialogHeader>

        {warnings.length > 0 ? (
          <div className="space-y-2 rounded-xl border border-warning/35 bg-warning/5 p-3">
            {warnings.map((w) => (
              <p key={w.key} className="flex items-start gap-2 text-xs">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span>
                  <b>{w.title}:</b> {w.detail}
                </span>
              </p>
            ))}
            <label className="flex cursor-pointer items-center gap-2 border-t border-warning/25 pt-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
                className="size-4 accent-primary"
              />
              {ar
                ? "راجعت التنبيهات وأوافق على الإقفال"
                : "I reviewed the warnings and approve closing"}
            </label>
          </div>
        ) : null}

        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={ar ? "ملاحظات الإقفال (اختياري)" : "Closing notes (optional)"}
          rows={2}
          maxLength={500}
        />
        <div className="space-y-1.5">
          <span className="text-xs text-muted-foreground">
            {ar ? `للتأكيد اكتب رقم السنة ${year}` : `Type ${year} to confirm`}
          </span>
          <Input
            inputMode="numeric"
            value={typed}
            onChange={(e) => setTyped(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
            className="h-11 text-center font-mono text-lg"
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button onClick={() => void submit()} disabled={!ready || busy} className="gap-2">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
            {ar ? "إقفال نهائي" : "Close year"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReopenYearDialog({
  open,
  onOpenChange,
  ar,
  year,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  ar: boolean;
  year: number;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setReason("");
      setTyped("");
    }
  }, [open]);
  const ready = reason.trim().length >= 5 && typed === String(year);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await nestApi.accounting.reopenFiscalYear({ year, reason: reason.trim() });
      toast.success(
        ar
          ? `أُعيد فتح السنة ${year}${res.reversalEntryNumber ? ` — قيد العكس ${res.reversalEntryNumber}` : ""}`
          : `Year ${year} reopened`,
      );
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <ArrowLeftRight className="size-5" />
            {ar ? `إعادة فتح السنة ${toSystemDigits(year)}` : `Reopen year ${year}`}
          </DialogTitle>
          <DialogDescription>
            {ar
              ? "يُعكس قيد الإقفال بقيد مقابل، وتُفتح فترات السنة. العملية مسجلة باسمك وسببها في سجل الإقفال. أعد الإقفال بعد إنهاء التسوية."
              : "The closing entry is reversed and the periods reopened. The action and reason are logged. Close again when done."}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={ar ? "سبب إعادة الفتح (إلزامي)" : "Reason (required)"}
          rows={3}
          maxLength={500}
          autoFocus
        />
        <div className="space-y-1.5">
          <span className="text-xs text-muted-foreground">
            {ar ? `للتأكيد اكتب رقم السنة ${year}` : `Type ${year} to confirm`}
          </span>
          <Input
            inputMode="numeric"
            value={typed}
            onChange={(e) => setTyped(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
            className="h-11 text-center font-mono text-lg"
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button
            variant="destructive"
            onClick={() => void submit()}
            disabled={!ready || busy}
            className="gap-2"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
            {ar ? "إعادة الفتح" : "Reopen"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
