import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowDownUp,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  History,
  Layers,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { money, moneyCell } from "@/lib/format";
import { nestApi } from "@/lib/api/nest-client";
import { todayKey } from "@/lib/time/business-date";
import { confirmAction } from "@/components/ui/confirm-host";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { FiscalLockHint } from "@/components/fiscal/fiscal-lock-hint";
import { usePeriodLock } from "@/hooks/use-fiscal-years";
import { ReportEmptyState, ReportErrorState } from "@/components/reports/shared/report-states";
import { cn } from "@/lib/utils";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const Route = createFileRoute("/_app/fx-revaluation")({
  head: () => ({ meta: [{ title: "إعادة تقييم فروق العملة — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <FxRevaluationPage />
    </ModuleGuard>
  ),
});

type PreviewResponse = Awaited<ReturnType<typeof nestApi.currency.previewRevaluation>>;
type RevaluationItem = PreviewResponse["items"][number];
type HistoryRow = Awaited<ReturnType<typeof nestApi.currency.listRevaluations>>["items"][number];
type LineRow = Awaited<ReturnType<typeof nestApi.currency.getRevaluationLines>>["items"][number];

type Preview = {
  revaluationDate: string;
  baseCurrency: string;
  items: RevaluationItem[];
  totalGain: number;
  totalLoss: number;
  net: number;
  missingRateCurrencies: string[];
};

type Tab = "new" | "history";
type DiffFilter = "all" | "gain" | "loss";
type SortKey = "impact" | "account" | "partner";

/** اليوم التالي لتاريخ بصيغة YYYY-MM-DD (تاريخ العكس التلقائي). */
function nextDateKey(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10);
}

function rateCell(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(n);
}

function PartnerLabel({
  type,
  id,
  name,
  isAr,
}: {
  type: string | null;
  id: string | null;
  name?: string | null;
  isAr: boolean;
}) {
  if (!id) return <span className="text-muted-foreground">—</span>;
  const kind = (type ?? "").toLowerCase();
  const label = name ?? (isAr ? "طرف غير معروف" : "Unknown party");
  const kindLabel =
    kind === "customer"
      ? isAr
        ? "عميل"
        : "Customer"
      : kind === "supplier"
        ? isAr
          ? "مورد"
          : "Supplier"
        : kind;
  const body = (
    <span className="inline-flex items-center gap-1.5">
      <span className="truncate font-medium">{label}</span>
      {kindLabel && (
        <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">{kindLabel}</span>
      )}
    </span>
  );
  if (kind === "customer")
    return (
      <Link to="/customers/$customerId" params={{ customerId: id }} className="hover:underline">
        {body}
      </Link>
    );
  if (kind === "supplier")
    return (
      <Link to="/suppliers/$supplierId" params={{ supplierId: id }} className="hover:underline">
        {body}
      </Link>
    );
  return body;
}

function KpiCard({
  label,
  value,
  hint,
  tone,
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "gain" | "loss" | "neutral";
  icon: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border/60 bg-card p-3">
      <div
        className={cn(
          "rounded-lg p-2 [&_svg]:size-4",
          tone === "gain" && "bg-emerald-500/10 text-emerald-600",
          tone === "loss" && "bg-rose-500/10 text-rose-600",
          (!tone || tone === "neutral") && "bg-primary/10 text-primary",
        )}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p
          className={cn(
            "mt-0.5 truncate text-lg font-bold tabular-nums",
            tone === "gain" && "text-emerald-600",
            tone === "loss" && "text-rose-600",
          )}
          dir="ltr"
        >
          {value}
        </p>
        {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

function StepStrip({ step, isAr }: { step: 1 | 2 | 3; isAr: boolean }) {
  const steps = isAr
    ? ["اختر التاريخ", "راجع الفروقات", "اعتمد القيد"]
    : ["Pick date", "Review differences", "Post entry"];
  return (
    <ol className="flex items-center gap-2 text-xs">
      {steps.map((label, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        const done = n < step;
        const active = n === step;
        return (
          <li key={label} className="flex items-center gap-2">
            <span
              className={cn(
                "flex size-6 items-center justify-center rounded-full border text-[11px] font-bold",
                done && "border-primary bg-primary text-primary-foreground",
                active && "border-primary text-primary",
                !done && !active && "border-border text-muted-foreground",
              )}
            >
              {done ? <CheckCircle2 className="size-3.5" /> : n}
            </span>
            <span className={cn(active ? "font-semibold" : "text-muted-foreground")}>{label}</span>
            {i < steps.length - 1 &&
              (isAr ? (
                <ChevronLeft className="size-3.5 text-muted-foreground" />
              ) : (
                <ChevronRight className="size-3.5 text-muted-foreground" />
              ))}
          </li>
        );
      })}
    </ol>
  );
}

function FxRevaluationPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const [tab, setTab] = useState<Tab>("new");

  // U4: تاريخ العمل المحلي وليس UTC.
  const [date, setDate] = useState(() => todayKey());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState("");

  // U5: بحث وتصفية وفرز.
  const [search, setSearch] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState<string>("all");
  const [diffFilter, setDiffFilter] = useState<DiffFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("impact");

  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [linesById, setLinesById] = useState<Record<string, LineRow[] | "loading" | string>>({});
  const [cancelRowId, setCancelRowId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const reversalDate = nextDateKey(date);
  const lockT = usePeriodLock(date);
  const lockT1 = usePeriodLock(reversalDate);
  // U6: منع الترحيل مسبقاً إن كانت فترة التقييم أو فترة العكس مقفلة.
  const periodBlocked =
    lockT.state === "closed" ||
    lockT.state === "missing" ||
    lockT1.state === "closed" ||
    lockT1.state === "missing";
  const stale = !!preview && preview.revaluationDate !== date;
  const base = preview?.baseCurrency;

  const loadHistory = useCallback(async () => {
    setHistoryError(null);
    setHistoryLoading(true);
    try {
      const res = await nestApi.currency.listRevaluations(50);
      setHistory(res.items ?? []);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : String(err));
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await nestApi.currency.previewRevaluation(date || null);
      setPreview({
        revaluationDate: res.revaluationDate,
        baseCurrency: res.baseCurrency,
        items: res.items ?? [],
        totalGain: res.totalGain,
        totalLoss: res.totalLoss,
        net: res.net,
        missingRateCurrencies: res.missingRateCurrencies ?? [],
      });
      setCurrencyFilter("all");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPreview(null);
    } finally {
      setLoading(false);
    }
  }, [date]);

  const currencies = useMemo(
    () => Array.from(new Set((preview?.items ?? []).map((i) => i.currency_code))).sort(),
    [preview],
  );

  const filtersActive = search.trim() !== "" || currencyFilter !== "all" || diffFilter !== "all";
  const resetFilters = () => {
    setSearch("");
    setCurrencyFilter("all");
    setDiffFilter("all");
  };

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (preview?.items ?? []).filter((it) => {
      if (currencyFilter !== "all" && it.currency_code !== currencyFilter) return false;
      if (diffFilter === "gain" && it.gain_loss <= 0) return false;
      if (diffFilter === "loss" && it.gain_loss >= 0) return false;
      if (!q) return true;
      return [it.account_code, it.account_name, it.partner_name ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    const sorted = [...rows].sort((a, b) => {
      if (sortKey === "impact") return Math.abs(b.gain_loss) - Math.abs(a.gain_loss);
      if (sortKey === "partner")
        return (a.partner_name ?? "￿").localeCompare(b.partner_name ?? "￿", "ar");
      return a.account_code.localeCompare(b.account_code);
    });
    // تجميع حسب العملة مع مجموع فرعي.
    const groups = new Map<string, RevaluationItem[]>();
    for (const r of sorted) {
      const g = groups.get(r.currency_code) ?? [];
      g.push(r);
      groups.set(r.currency_code, g);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [preview, search, currencyFilter, diffFilter, sortKey]);

  const nothingToPost =
    !preview || preview.items.length === 0 || (preview.totalGain === 0 && preview.totalLoss === 0);

  const step: 1 | 2 | 3 = !preview || stale ? 1 : nothingToPost ? 2 : 3;

  const handlePost = useCallback(async () => {
    if (!preview || nothingToPost || stale) return;
    // U2: تأكيد يعرض أثر القيد قبل الترحيل.
    const ok = await confirmAction({
      title: isAr ? "اعتماد إعادة التقييم؟" : "Post revaluation?",
      description: isAr
        ? `سيُرحَّل قيد بتاريخ ${preview.revaluationDate}: ربح ${money(preview.totalGain, preview.baseCurrency)} / خسارة ${money(preview.totalLoss, preview.baseCurrency)} على ${preview.items.length} بنداً، ويُعكس تلقائياً بتاريخ ${nextDateKey(preview.revaluationDate)}.`
        : `An entry dated ${preview.revaluationDate} will be posted: gain ${money(preview.totalGain, preview.baseCurrency)} / loss ${money(preview.totalLoss, preview.baseCurrency)} on ${preview.items.length} lines, auto-reversed on ${nextDateKey(preview.revaluationDate)}.`,
      confirmLabel: isAr ? "اعتماد وترحيل" : "Post",
    });
    if (!ok) return;
    setPosting(true);
    try {
      const res = await nestApi.currency.postRevaluation({
        revaluationDate: preview.revaluationDate,
        notes: notes.trim() || null,
        items: preview.items.map((i) => ({
          account_code: i.account_code,
          partner_type: i.partner_type,
          partner_id: i.partner_id,
          currency_code: i.currency_code,
          foreign_balance: i.foreign_balance,
          old_rate: i.old_rate,
          new_rate: i.new_rate,
        })),
      });
      // U7: المبالغ بعملة الأساس صراحةً.
      toast.success(
        isAr
          ? `تم اعتماد إعادة التقييم — ربح ${money(res.totalGain, preview.baseCurrency)} / خسارة ${money(res.totalLoss, preview.baseCurrency)}${res.autoReversalDate ? ` — يُعكس تلقائياً بتاريخ ${res.autoReversalDate}` : ""}`
          : `Revaluation posted — gain ${money(res.totalGain, preview.baseCurrency)} / loss ${money(res.totalLoss, preview.baseCurrency)}${res.autoReversalDate ? ` — auto-reversed on ${res.autoReversalDate}` : ""}`,
      );
      if (res.unclassifiedAccounts?.length) {
        toast.warning(
          isAr
            ? `حسابات غير مصنّفة عُوملت كأصل: ${res.unclassifiedAccounts.join("، ")}`
            : `Unclassified accounts treated as asset: ${res.unclassifiedAccounts.join(", ")}`,
        );
      }
      setNotes("");
      setPreview(null);
      await loadHistory();
      setTab("history");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPosting(false);
    }
  }, [preview, nothingToPost, stale, notes, isAr, loadHistory]);

  const toggleDetails = useCallback(
    async (id: string) => {
      if (expandedId === id) {
        setExpandedId(null);
        return;
      }
      setExpandedId(id);
      if (Array.isArray(linesById[id])) return;
      setLinesById((m) => ({ ...m, [id]: "loading" }));
      try {
        const res = await nestApi.currency.getRevaluationLines(id);
        setLinesById((m) => ({ ...m, [id]: res.items ?? [] }));
      } catch (err) {
        setLinesById((m) => ({ ...m, [id]: err instanceof Error ? err.message : String(err) }));
      }
    },
    [expandedId, linesById],
  );

  const handleCancel = useCallback(
    async (row: HistoryRow) => {
      const reason = cancelReason.trim();
      if (!reason) {
        toast.error(isAr ? "اكتب سبب الإلغاء أولاً" : "Enter a cancellation reason first");
        return;
      }
      const ok = await confirmAction({
        title: isAr ? "إلغاء إعادة التقييم؟" : "Cancel revaluation?",
        description: isAr
          ? `سيُلغى أثر تقييم ${row.revaluation_date} بالكامل بقيود معاكسة، ويمكن إعادة التقييم لنفس التاريخ بعدها.`
          : `The ${row.revaluation_date} revaluation will be fully cancelled with offsetting entries; you can revalue that date again afterwards.`,
        confirmLabel: isAr ? "إلغاء التقييم" : "Cancel revaluation",
        tone: "danger",
      });
      if (!ok) return;
      setCancellingId(row.id);
      try {
        await nestApi.currency.reverseRevaluation({ revaluationId: row.id, reason });
        toast.success(isAr ? "تم إلغاء إعادة التقييم" : "Revaluation cancelled");
        setCancelReason("");
        setCancelRowId(null);
        setPreview(null);
        await loadHistory();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setCancellingId(null);
      }
    },
    [cancelReason, isAr, loadHistory],
  );

  // الإلغاء بترتيب زمني عكسي: الأحدث المرحّل فقط.
  const latestPostedId = history.find((h) => h.status === "POSTED")?.id ?? null;
  const postedCount = history.filter((h) => h.status === "POSTED").length;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <PageHeader
        title={isAr ? "إعادة تقييم فروق العملة" : "FX Revaluation"}
        subtitle={
          isAr
            ? "تقييم الأرصدة النقدية بالعملات الأجنبية بسعر نهاية الفترة، مع عكس تلقائي في اليوم التالي"
            : "Revalue foreign-currency monetary balances at period-end rates, auto-reversed the next day"
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto p-4 custom-scrollbar">
        <div className="mx-auto w-full max-w-[1280px] space-y-4">
          <SegmentedTabs<Tab>
            value={tab}
            onChange={setTab}
            ariaLabel={isAr ? "أقسام إعادة التقييم" : "Revaluation sections"}
            className="max-w-md"
            items={[
              {
                value: "new",
                label: isAr ? "إعادة تقييم جديدة" : "New revaluation",
                icon: <RefreshCw />,
              },
              {
                value: "history",
                label: isAr ? "السجل" : "History",
                icon: <History />,
                badge:
                  postedCount > 0 ? (
                    <span className="rounded-full bg-primary/10 px-1.5 text-[10px] font-bold text-primary">
                      {postedCount}
                    </span>
                  ) : undefined,
              },
            ]}
          />

          {tab === "new" && (
            <>
              <div className="space-y-3 rounded-xl border border-border/60 bg-card p-4">
                <StepStrip step={step} isAr={isAr} />
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="fx-date" className="text-xs">
                      {isAr ? "تاريخ إعادة التقييم" : "Revaluation date"}
                    </Label>
                    <div className="flex items-center">
                      <Input
                        id="fx-date"
                        type="date"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="h-9 w-44"
                      />
                      <FiscalLockHint date={date} isArabic={isAr} />
                    </div>
                  </div>
                  {reversalDate && (
                    <div className="space-y-1">
                      <span className="text-xs text-muted-foreground">
                        {isAr ? "العكس التلقائي" : "Auto-reversal"}
                      </span>
                      <div className="flex h-9 items-center gap-1.5 rounded-md border border-dashed border-border px-2.5 text-xs">
                        <CalendarClock className="size-3.5 text-muted-foreground" />
                        <span className="font-mono">{reversalDate}</span>
                        <FiscalLockHint date={reversalDate} isArabic={isAr} className="h-6" />
                      </div>
                    </div>
                  )}
                  <Button
                    className="h-9 gap-1"
                    variant={step === 1 ? "default" : "outline"}
                    onClick={() => void loadPreview()}
                    disabled={loading || !date}
                  >
                    <RefreshCw className={cn("size-4", loading && "animate-spin")} />
                    {preview && !stale
                      ? isAr
                        ? "تحديث المعاينة"
                        : "Refresh preview"
                      : isAr
                        ? "معاينة"
                        : "Preview"}
                  </Button>
                  <div className="min-w-[220px] flex-1 space-y-1">
                    <Label htmlFor="fx-notes" className="text-xs">
                      {isAr ? "ملاحظات (اختياري)" : "Notes (optional)"}
                    </Label>
                    <Input
                      id="fx-notes"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="h-9"
                      placeholder={
                        isAr ? "مثال: تقييم نهاية ديسمبر 2026" : "e.g. Dec 2026 period-end"
                      }
                    />
                  </div>
                  <Button
                    className="h-9 gap-1"
                    onClick={() => void handlePost()}
                    disabled={posting || nothingToPost || stale || periodBlocked}
                  >
                    <CheckCircle2 className="size-4" />
                    {posting
                      ? isAr
                        ? "جارٍ الترحيل…"
                        : "Posting…"
                      : isAr
                        ? "اعتماد وترحيل القيد"
                        : "Post entry"}
                  </Button>
                </div>
                {periodBlocked && (
                  <p className="text-xs text-destructive">
                    {isAr
                      ? "لا يمكن الترحيل: يجب أن تكون فترة تاريخ التقييم وفترة اليوم التالي (العكس التلقائي) مفتوحتين."
                      : "Cannot post: both the revaluation period and the next-day (auto-reversal) period must be open."}
                  </p>
                )}
                {stale && (
                  <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="size-3.5" />
                    {isAr
                      ? `المعاينة الحالية لتاريخ ${preview?.revaluationDate}. أعد المعاينة للتاريخ الجديد قبل الترحيل.`
                      : `Preview is for ${preview?.revaluationDate}. Re-run it for the new date before posting.`}
                  </p>
                )}
              </div>

              {loading && (
                <div className="space-y-3" aria-busy="true">
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Skeleton key={i} className="h-[74px] rounded-xl" />
                    ))}
                  </div>
                  <Skeleton className="h-64 rounded-xl" />
                </div>
              )}

              {!loading && error && (
                <ReportErrorState error={error} onRetry={() => void loadPreview()} />
              )}

              {!loading && !error && !preview && (
                <ReportEmptyState
                  icon={<Coins className="h-6 w-6" />}
                  title={isAr ? "ابدأ باختيار التاريخ" : "Start by picking a date"}
                  description={
                    isAr
                      ? "اختر تاريخ نهاية الفترة ثم اضغط «معاينة» لعرض الأرصدة النقدية بالعملات الأجنبية والفروق المتوقعة. لن يُرحَّل شيء قبل تأكيدك."
                      : "Pick the period-end date and press Preview to see foreign monetary balances and expected differences. Nothing is posted until you confirm."
                  }
                />
              )}

              {!loading && !error && preview && (
                <div className={cn("space-y-3", stale && "opacity-60")}>
                  {preview.missingRateCurrencies.length > 0 && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <div className="flex-1">
                        <p className="font-semibold">
                          {isAr
                            ? "عملات بدون سعر صرف لهذا التاريخ"
                            : "Missing exchange rates for this date"}
                        </p>
                        <p className="mt-0.5 text-xs">
                          {isAr
                            ? `استُثنيت أرصدتها من المعاينة حتى يُضاف السعر: ${preview.missingRateCurrencies.join("، ")}`
                            : `Their balances were skipped until a rate is added: ${preview.missingRateCurrencies.join(", ")}`}
                        </p>
                      </div>
                      <Link
                        to="/settings"
                        search={{ section: "exchange-rates" } as never}
                        className="shrink-0 rounded-md border border-amber-500/40 px-2 py-1 text-xs font-semibold hover:bg-amber-500/10"
                      >
                        {isAr ? "إضافة سعر" : "Add rate"}
                      </Link>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <KpiCard
                      label={isAr ? "أرباح غير محققة" : "Unrealized gains"}
                      value={money(preview.totalGain, base)}
                      tone="gain"
                      icon={<TrendingUp />}
                      hint={isAr ? "حساب 4913" : "Account 4913"}
                    />
                    <KpiCard
                      label={isAr ? "خسائر غير محققة" : "Unrealized losses"}
                      value={money(preview.totalLoss, base)}
                      tone="loss"
                      icon={<TrendingDown />}
                      hint={isAr ? "حساب 5711" : "Account 5711"}
                    />
                    <KpiCard
                      label={isAr ? "الصافي" : "Net"}
                      value={money(preview.net, base)}
                      tone={preview.net > 0 ? "gain" : preview.net < 0 ? "loss" : "neutral"}
                      icon={<ArrowDownUp />}
                    />
                    <KpiCard
                      label={isAr ? "الأرصدة المتأثرة" : "Affected balances"}
                      value={String(preview.items.length)}
                      icon={<Layers />}
                      hint={
                        isAr
                          ? `${currencies.length} عملة`
                          : `${currencies.length} currenc${currencies.length === 1 ? "y" : "ies"}`
                      }
                    />
                  </div>

                  {preview.items.length === 0 ? (
                    <ReportEmptyState
                      icon={<CheckCircle2 className="h-6 w-6" />}
                      title={isAr ? "لا توجد فروقات" : "No differences"}
                      description={
                        isAr
                          ? "كل الأرصدة الأجنبية مقيّمة بسعر هذا التاريخ، أو لا توجد أرصدة نقدية بعملات أجنبية."
                          : "All foreign balances are already at this date's rate, or there are none."
                      }
                    />
                  ) : (
                    <div className="rounded-xl border border-border/60 bg-card">
                      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 p-3">
                        <div className="relative w-full sm:w-64">
                          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder={isAr ? "بحث بالحساب أو الطرف" : "Search account or party"}
                            className="h-8 ps-8"
                            aria-label={isAr ? "بحث" : "Search"}
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {["all", ...currencies].map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setCurrencyFilter(c)}
                              aria-pressed={currencyFilter === c}
                              className={cn(
                                "h-7 rounded-full border px-2.5 text-[11px] font-medium transition-colors",
                                currencyFilter === c
                                  ? "border-primary bg-primary/10 text-primary"
                                  : "border-border text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {c === "all" ? (isAr ? "كل العملات" : "All") : c}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1">
                          {(
                            [
                              ["all", isAr ? "الكل" : "All"],
                              ["gain", isAr ? "أرباح" : "Gains"],
                              ["loss", isAr ? "خسائر" : "Losses"],
                            ] as const
                          ).map(([v, l]) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() => setDiffFilter(v)}
                              aria-pressed={diffFilter === v}
                              className={cn(
                                "h-7 rounded-full border px-2.5 text-[11px] font-medium transition-colors",
                                diffFilter === v
                                  ? "border-primary bg-primary/10 text-primary"
                                  : "border-border text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {l}
                            </button>
                          ))}
                        </div>
                        <div className="flex-1" />
                        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          {isAr ? "ترتيب:" : "Sort:"}
                          <select
                            value={sortKey}
                            onChange={(e) => setSortKey(e.target.value as SortKey)}
                            className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                          >
                            <option value="impact">
                              {isAr ? "الأثر الأكبر" : "Largest impact"}
                            </option>
                            <option value="account">{isAr ? "رقم الحساب" : "Account"}</option>
                            <option value="partner">{isAr ? "اسم الطرف" : "Party"}</option>
                          </select>
                        </label>
                      </div>

                      {visibleItems.length === 0 ? (
                        <div className="p-4">
                          <ReportEmptyState
                            onResetFilters={filtersActive ? resetFilters : undefined}
                            resetLabel={isAr ? "مسح الفلاتر" : "Clear filters"}
                            context={{ hasAnyFilters: true }}
                          />
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>{isAr ? "الحساب" : "Account"}</TableHead>
                                <TableHead>{isAr ? "الطرف" : "Party"}</TableHead>
                                <TableHead className="text-end">
                                  {isAr ? "الرصيد الأجنبي" : "Foreign balance"}
                                </TableHead>
                                <TableHead className="text-end">
                                  {isAr ? `القيمة الحالية (${base})` : `Carrying (${base})`}
                                </TableHead>
                                <TableHead className="text-end">
                                  {isAr ? "السعر: الحالي ← الجديد" : "Rate: current → new"}
                                </TableHead>
                                <TableHead className="text-end">
                                  {isAr ? `القيمة الجديدة (${base})` : `New value (${base})`}
                                </TableHead>
                                <TableHead className="text-end">
                                  {isAr ? `الفرق (${base})` : `Difference (${base})`}
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {visibleItems.map(([ccy, rows]) => {
                                const subtotal = rows.reduce((s, r) => s + r.gain_loss, 0);
                                return (
                                  <Fragment key={ccy}>
                                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                                      <TableCell
                                        colSpan={6}
                                        className="py-1.5 text-xs font-semibold"
                                      >
                                        <span className="font-mono">{ccy}</span>
                                        <span className="ms-2 font-normal text-muted-foreground">
                                          {isAr ? `${rows.length} رصيد` : `${rows.length} balances`}
                                          {" · "}
                                          {isAr ? "السعر الجديد" : "new rate"}{" "}
                                          <span className="font-mono">
                                            {rateCell(rows[0].new_rate)}
                                          </span>
                                        </span>
                                      </TableCell>
                                      <TableCell
                                        className={cn(
                                          "py-1.5 text-end font-mono text-xs font-semibold",
                                          subtotal >= 0 ? "text-emerald-600" : "text-rose-600",
                                        )}
                                      >
                                        {moneyCell(subtotal)}
                                      </TableCell>
                                    </TableRow>
                                    {rows.map((it, i) => (
                                      <TableRow
                                        key={`${it.account_code}-${it.partner_id ?? ""}-${i}`}
                                      >
                                        <TableCell className="text-xs">
                                          <span className="font-mono">{it.account_code}</span>
                                          <span className="ms-1.5">{it.account_name}</span>
                                          <span className="ms-1.5 text-[10px] text-muted-foreground">
                                            {it.side === "LIABILITY"
                                              ? isAr
                                                ? "التزام"
                                                : "Liability"
                                              : isAr
                                                ? "أصل"
                                                : "Asset"}
                                          </span>
                                          {it.unclassified && (
                                            <StatusBadge tone="warning" className="ms-1.5">
                                              {isAr ? "غير مصنّف" : "Unclassified"}
                                            </StatusBadge>
                                          )}
                                          {it.residual_only && (
                                            <StatusBadge
                                              tone="info"
                                              className="ms-1.5"
                                              title={
                                                isAr
                                                  ? "الرصيد الأجنبي مُسدَّد وبقي أثر تقييم سابق؛ يُصفّى بالكامل"
                                                  : "Foreign balance settled; leftover revaluation is cleared"
                                              }
                                            >
                                              {isAr ? "تصفية متبقٍ" : "Residual"}
                                            </StatusBadge>
                                          )}
                                        </TableCell>
                                        <TableCell className="max-w-[220px] text-xs">
                                          <PartnerLabel
                                            type={it.partner_type}
                                            id={it.partner_id}
                                            name={it.partner_name}
                                            isAr={isAr}
                                          />
                                        </TableCell>
                                        <TableCell className="text-end font-mono text-xs" dir="ltr">
                                          {moneyCell(it.foreign_balance)} {it.currency_code}
                                        </TableCell>
                                        <TableCell className="text-end font-mono text-xs">
                                          {moneyCell(it.base_before)}
                                        </TableCell>
                                        <TableCell className="text-end font-mono text-xs" dir="ltr">
                                          {rateCell(it.old_rate)} → {rateCell(it.new_rate)}
                                        </TableCell>
                                        <TableCell className="text-end font-mono text-xs">
                                          {moneyCell(it.base_after)}
                                        </TableCell>
                                        <TableCell
                                          className={cn(
                                            "text-end font-mono text-xs font-semibold",
                                            it.gain_loss >= 0
                                              ? "text-emerald-600"
                                              : "text-rose-600",
                                          )}
                                        >
                                          {moneyCell(it.gain_loss)}
                                        </TableCell>
                                      </TableRow>
                                    ))}
                                  </Fragment>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {tab === "history" && (
            <div className="rounded-xl border border-border/60 bg-card">
              <div className="flex items-center gap-2 border-b border-border/60 p-3">
                <History className="size-4 text-muted-foreground" />
                <p className="text-sm font-semibold">
                  {isAr ? "سجل إعادات التقييم" : "Revaluation history"}
                </p>
                <div className="flex-1" />
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 gap-1"
                  onClick={() => void loadHistory()}
                  disabled={historyLoading}
                >
                  <RefreshCw className={cn("size-3.5", historyLoading && "animate-spin")} />
                  {isAr ? "تحديث" : "Refresh"}
                </Button>
              </div>
              {historyLoading && history.length === 0 ? (
                <div className="space-y-2 p-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} className="h-9" />
                  ))}
                </div>
              ) : historyError ? (
                <div className="p-3">
                  <ReportErrorState error={historyError} onRetry={() => void loadHistory()} />
                </div>
              ) : history.length === 0 ? (
                <div className="p-3">
                  <ReportEmptyState
                    icon={<History className="h-6 w-6" />}
                    title={isAr ? "لا توجد عمليات بعد" : "No revaluations yet"}
                    description={
                      isAr
                        ? "ستظهر هنا كل عملية إعادة تقييم مرحّلة مع قيدها وقيد عكسها التلقائي."
                        : "Posted revaluations will appear here with their entry and auto-reversal."
                    }
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8" />
                        <TableHead>{isAr ? "التاريخ" : "Date"}</TableHead>
                        <TableHead>{isAr ? "القيد" : "Entry"}</TableHead>
                        <TableHead>{isAr ? "العكس التلقائي" : "Auto-reversal"}</TableHead>
                        <TableHead className="text-end">{isAr ? "ربح" : "Gain"}</TableHead>
                        <TableHead className="text-end">{isAr ? "خسارة" : "Loss"}</TableHead>
                        <TableHead>{isAr ? "الحالة" : "Status"}</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {history.map((h) => {
                        const expanded = expandedId === h.id;
                        const lines = linesById[h.id];
                        return (
                          <Fragment key={h.id}>
                            <TableRow className={cn(expanded && "bg-muted/30")}>
                              <TableCell className="px-2">
                                <button
                                  type="button"
                                  onClick={() => void toggleDetails(h.id)}
                                  aria-expanded={expanded}
                                  aria-label={isAr ? "عرض السطور" : "Show lines"}
                                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  <ChevronDown
                                    className={cn(
                                      "size-4 transition-transform",
                                      !expanded && (isAr ? "rotate-90" : "-rotate-90"),
                                    )}
                                  />
                                </button>
                              </TableCell>
                              <TableCell className="font-mono text-xs">
                                {h.revaluation_date}
                                {h.notes && (
                                  <span className="ms-2 font-sans text-[11px] text-muted-foreground">
                                    {h.notes}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="font-mono text-xs">
                                {h.entry_number ?? "—"}
                              </TableCell>
                              <TableCell className="font-mono text-xs">
                                {h.auto_reversal_date ? (
                                  `${h.auto_reversal_date} (${h.auto_reversal_entry_number ?? "—"})`
                                ) : (
                                  <span className="font-sans text-muted-foreground">
                                    {isAr ? "لا يوجد (عملية قديمة)" : "none (legacy)"}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="text-end font-mono text-xs text-emerald-600">
                                {moneyCell(h.total_gain)}
                              </TableCell>
                              <TableCell className="text-end font-mono text-xs text-rose-600">
                                {moneyCell(h.total_loss)}
                              </TableCell>
                              <TableCell>
                                {h.status === "REVERSED" ? (
                                  <StatusBadge tone="neutral">
                                    {isAr ? "ملغاة" : "Cancelled"}
                                  </StatusBadge>
                                ) : (
                                  <StatusBadge tone="success" dot>
                                    {isAr ? "مرحّلة" : "Posted"}
                                  </StatusBadge>
                                )}
                              </TableCell>
                              <TableCell className="text-end">
                                {h.id === latestPostedId && cancelRowId !== h.id && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1"
                                    onClick={() => {
                                      setCancelRowId(h.id);
                                      setCancelReason("");
                                    }}
                                  >
                                    <Undo2 className="size-3.5" />
                                    {isAr ? "إلغاء" : "Cancel"}
                                  </Button>
                                )}
                              </TableCell>
                            </TableRow>
                            {cancelRowId === h.id && (
                              <TableRow className="bg-destructive/5 hover:bg-destructive/5">
                                <TableCell colSpan={8}>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Label htmlFor={`reason-${h.id}`} className="text-xs">
                                      {isAr ? "سبب الإلغاء" : "Reason"}
                                    </Label>
                                    <Input
                                      id={`reason-${h.id}`}
                                      autoFocus
                                      value={cancelReason}
                                      onChange={(e) => setCancelReason(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") void handleCancel(h);
                                        if (e.key === "Escape") setCancelRowId(null);
                                      }}
                                      className="h-8 min-w-[240px] flex-1"
                                      placeholder={
                                        isAr ? "مثال: سعر صرف خاطئ" : "e.g. wrong exchange rate"
                                      }
                                    />
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      className="h-8 gap-1"
                                      disabled={!cancelReason.trim() || cancellingId === h.id}
                                      onClick={() => void handleCancel(h)}
                                    >
                                      <Undo2 className="size-3.5" />
                                      {isAr ? "تأكيد الإلغاء" : "Confirm"}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-8"
                                      onClick={() => setCancelRowId(null)}
                                      aria-label={isAr ? "تراجع" : "Dismiss"}
                                    >
                                      <X className="size-3.5" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            )}
                            {expanded && (
                              <TableRow className="hover:bg-transparent">
                                <TableCell colSpan={8} className="bg-muted/20 p-0">
                                  {lines === "loading" || lines === undefined ? (
                                    <div className="space-y-1.5 p-3">
                                      <Skeleton className="h-6" />
                                      <Skeleton className="h-6" />
                                    </div>
                                  ) : typeof lines === "string" ? (
                                    <p className="p-3 text-xs text-destructive">{lines}</p>
                                  ) : lines.length === 0 ? (
                                    <p className="p-3 text-xs text-muted-foreground">
                                      {isAr ? "لا توجد سطور." : "No lines."}
                                    </p>
                                  ) : (
                                    <Table>
                                      <TableHeader>
                                        <TableRow>
                                          <TableHead className="text-[11px]">
                                            {isAr ? "الحساب" : "Account"}
                                          </TableHead>
                                          <TableHead className="text-[11px]">
                                            {isAr ? "الطرف" : "Party"}
                                          </TableHead>
                                          <TableHead className="text-end text-[11px]">
                                            {isAr ? "الرصيد الأجنبي" : "Foreign"}
                                          </TableHead>
                                          <TableHead className="text-end text-[11px]">
                                            {isAr ? "السعر" : "Rate"}
                                          </TableHead>
                                          <TableHead className="text-end text-[11px]">
                                            {isAr ? "قبل ← بعد" : "Before → after"}
                                          </TableHead>
                                          <TableHead className="text-end text-[11px]">
                                            {isAr ? "الفرق" : "Diff"}
                                          </TableHead>
                                        </TableRow>
                                      </TableHeader>
                                      <TableBody>
                                        {lines.map((l, i) => (
                                          <TableRow key={i}>
                                            <TableCell className="text-[11px]">
                                              <span className="font-mono">{l.account_code}</span>{" "}
                                              {l.account_name}
                                            </TableCell>
                                            <TableCell className="text-[11px]">
                                              <PartnerLabel
                                                type={l.partner_type}
                                                id={l.partner_id}
                                                name={l.partner_name}
                                                isAr={isAr}
                                              />
                                            </TableCell>
                                            <TableCell
                                              className="text-end font-mono text-[11px]"
                                              dir="ltr"
                                            >
                                              {moneyCell(l.foreign_balance)} {l.currency_code}
                                            </TableCell>
                                            <TableCell
                                              className="text-end font-mono text-[11px]"
                                              dir="ltr"
                                            >
                                              {rateCell(l.old_rate)} → {rateCell(l.new_rate)}
                                            </TableCell>
                                            <TableCell
                                              className="text-end font-mono text-[11px]"
                                              dir="ltr"
                                            >
                                              {moneyCell(l.base_before)} → {moneyCell(l.base_after)}
                                            </TableCell>
                                            <TableCell
                                              className={cn(
                                                "text-end font-mono text-[11px]",
                                                l.gain_loss >= 0
                                                  ? "text-emerald-600"
                                                  : "text-rose-600",
                                              )}
                                            >
                                              {moneyCell(l.gain_loss)}
                                            </TableCell>
                                          </TableRow>
                                        ))}
                                      </TableBody>
                                    </Table>
                                  )}
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
