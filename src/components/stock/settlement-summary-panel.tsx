/**
 * SettlementSummaryPanel — سلة التسوية الجانبية الثابتة بنفس أسلوب سلة الفاتورة والقيود الافتتاحية:
 *   ترويسة (التاريخ · المستودع · العدد) → ① سبب التسوية → ② ملخص الفروقات → ③ القيد المتوقع
 *   → ملاحظة اختيارية → بطاقة الإجمالي وزر الاعتماد مثبتان أسفل السلة.
 */
import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Landmark,
  Loader2,
  Sparkles,
  StickyNote,
  TrendingDown,
  TrendingUp,
  Warehouse as WarehouseIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";

const SETTLEMENT_REASONS = {
  shortfall: { ar: "عجز جردي", en: "Shortfall" },
  surplus: { ar: "فائض جردي", en: "Surplus" },
  damaged: { ar: "تلف / كسر", en: "Damaged" },
  expiry: { ar: "منتهي الصلاحية", en: "Expired" },
  stocktake: { ar: "جرد دوري", en: "Stocktake" },
  mixed: { ar: "جرد مختلط (عجز وفائض)", en: "Mixed stocktake" },
  other: { ar: "سبب آخر", en: "Other" },
} as const;

export interface SettlementStats {
  lines: number;
  counted: number;
  postable: number;
  surplusQty: number;
  shortfallQty: number;
  surplusValue: number;
  shortfallValue: number;
}

export interface SettlementSummaryPanelProps {
  isRtl: boolean;
  stats: SettlementStats;
  effectiveDate: string;
  onEffectiveDateChange: (value: string) => void;
  warehouseLabel: string;
  reason: string;
  onReasonChange: (value: string) => void;
  note: string;
  onNoteChange: (value: string) => void;
  saving: boolean;
  canSubmit: boolean;
  blockedHint?: string | null;
  onSubmit: () => void;
}

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function Step({ n }: { n: string }) {
  return (
    <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
      {n}
    </span>
  );
}

function Divider() {
  return <div className="h-px bg-border/60" aria-hidden />;
}

function qty(v: number) {
  return toSystemDigits(String(Math.round(v * 1000) / 1000));
}

export function SettlementSummaryPanel({
  isRtl,
  stats,
  effectiveDate,
  onEffectiveDateChange,
  warehouseLabel,
  reason,
  onReasonChange,
  note,
  onNoteChange,
  saving,
  canSubmit,
  blockedHint,
  onSubmit,
}: SettlementSummaryPanelProps) {
  const [showNote, setShowNote] = useState(Boolean(note.trim()));
  useEffect(() => {
    if (note.trim()) setShowNote(true);
  }, [note]);

  const net = stats.surplusValue - stats.shortfallValue;
  const gross = stats.surplusValue + stats.shortfallValue;
  const countedPct = stats.lines > 0 ? (stats.counted / stats.lines) * 100 : 0;
  const reasonValues =
    stats.shortfallQty > 0 && stats.surplusQty > 0
      ? (["mixed", "other"] as const)
      : stats.shortfallQty > 0
        ? (["shortfall", "damaged", "expiry", "other"] as const)
        : stats.surplusQty > 0
          ? (["surplus", "stocktake", "other"] as const)
          : ([] as const);

  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
        {/* ═══ الترويسة: التاريخ • المستودع • العدد ═══ */}
        <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
          <div className="shrink-0">
            {/* التسوية تُرحَّل بتاريخ اليوم فقط (المستند والحركة والقيد بتاريخ واحد)؛
                الحقل للعرض، وتاريخ الجرد الفعلي يُذكر في الملاحظات. */}
            <PosDatePicker
              value={effectiveDate}
              onChange={onEffectiveDateChange}
              disabled
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "تاريخ التسوية (اليوم)" : "Settlement date (today)"}
              fiscalGuard
            />
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 border-s border-border/60 ps-2">
            <WarehouseIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-[11px] font-semibold text-foreground">
              {warehouseLabel}
            </span>
          </div>
          <span className="shrink-0 rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
            {toSystemDigits(stats.lines)}
          </span>
        </div>

        {/* ═══ ① سبب التسوية ═══ */}
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <Step n={isRtl ? "١" : "1"} />
              {isRtl ? "سبب التسوية" : "Reason"}
              <span className="text-rose-500">*</span>
            </span>
            <span className="text-[10px] text-muted-foreground">
              {isRtl ? "يُوثّق على كل حركة" : "Stamped on each movement"}
            </span>
          </div>
          <div
            data-form-nav-group
            role="group"
            className={cn(
              "grid gap-1 rounded-xl border border-border/75 bg-surface-2/60 p-1",
              reasonValues.length === 2 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4",
            )}
          >
            {reasonValues.map((value) => {
              const option = SETTLEMENT_REASONS[value];
              const active = reason === value;
              return (
                <button
                  key={value}
                  type="button"
                  data-form-nav
                  data-settlement-reason
                  aria-pressed={active}
                  onClick={() => onReasonChange(value)}
                  className={cn(
                    "cursor-pointer truncate rounded-lg px-1.5 py-1.5 text-[11px] font-bold transition",
                    active
                      ? "border border-border/70 bg-card text-primary shadow-xs"
                      : "text-muted-foreground hover:bg-surface/60 hover:text-foreground",
                  )}
                >
                  {isRtl ? option.ar : option.en}
                </button>
              );
            })}
            {reasonValues.length === 0 && (
              <span className="col-span-full px-2 py-1.5 text-center text-[10px] text-muted-foreground">
                {isRtl
                  ? "أدخل الكميات الفعلية لعرض الأسباب المناسبة"
                  : "Enter counted quantities to show relevant reasons"}
              </span>
            )}
          </div>
        </div>

        <Divider />

        {/* ═══ ② ملخص الفروقات ═══ */}
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <Step n={isRtl ? "٢" : "2"} />
              {isRtl ? "ملخص الجرد" : "Count summary"}
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {isRtl
                ? `${toSystemDigits(stats.counted)} / ${toSystemDigits(stats.lines)} مُجرد`
                : `${stats.counted} / ${stats.lines} counted`}
            </span>
          </div>

          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" role="presentation">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${countedPct}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div
              className={cn(
                "rounded-xl border px-2.5 py-2",
                stats.surplusQty > 0
                  ? "border-emerald-500/25 bg-emerald-500/[0.06]"
                  : "border-border/70 bg-surface/60",
              )}
            >
              <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                <TrendingUp className="size-3" />
                {isRtl ? "فائض" : "Surplus"}
              </span>
              <span className="mt-0.5 block font-mono text-sm font-black tabular-nums text-foreground">
                {qty(stats.surplusQty)}
              </span>
              <span className="block font-mono text-[10px] tabular-nums text-muted-foreground">
                {toSystemDigits(money(stats.surplusValue))}
              </span>
            </div>
            <div
              className={cn(
                "rounded-xl border px-2.5 py-2",
                stats.shortfallQty > 0
                  ? "border-rose-500/25 bg-rose-500/[0.06]"
                  : "border-border/70 bg-surface/60",
              )}
            >
              <span className="flex items-center gap-1 text-[10px] font-semibold text-rose-700 dark:text-rose-400">
                <TrendingDown className="size-3" />
                {isRtl ? "عجز" : "Shortage"}
              </span>
              <span className="mt-0.5 block font-mono text-sm font-black tabular-nums text-foreground">
                {qty(stats.shortfallQty)}
              </span>
              <span className="block font-mono text-[10px] tabular-nums text-muted-foreground">
                {toSystemDigits(money(stats.shortfallValue))}
              </span>
            </div>
          </div>
        </div>

        <Divider />

        {/* ═══ ③ القيد المحاسبي المتوقع ═══ */}
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <Step n={isRtl ? "٣" : "3"} />
              {isRtl ? "القيد المحاسبي المتوقع" : "Expected journal"}
            </span>
            <Landmark className="size-3.5 text-primary" />
          </div>
          {gross > 0 ? (
            <div className="divide-y divide-border/50 rounded-xl border border-border/70 bg-surface/60 px-2.5 py-1 font-mono text-[11px]">
              {stats.shortfallValue > 0 && (
                <>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-foreground/85">
                      {isRtl ? "مدين · عجز الجرد (5921)" : "Dr · Shortage 5921"}
                    </span>
                    <span className="font-bold text-rose-700 dark:text-rose-400">
                      {toSystemDigits(money(stats.shortfallValue))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-muted-foreground">
                      {isRtl ? "دائن · المخزون" : "Cr · Inventory"}
                    </span>
                    <span className="font-bold">{toSystemDigits(money(stats.shortfallValue))}</span>
                  </div>
                </>
              )}
              {stats.surplusValue > 0 && (
                <>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-muted-foreground">
                      {isRtl ? "مدين · المخزون" : "Dr · Inventory"}
                    </span>
                    <span className="font-bold">{toSystemDigits(money(stats.surplusValue))}</span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-foreground/85">
                      {isRtl ? "دائن · فائض الجرد (5911)" : "Cr · Surplus 5911"}
                    </span>
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      {toSystemDigits(money(stats.surplusValue))}
                    </span>
                  </div>
                </>
              )}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-border/70 bg-surface/40 px-3 py-2.5 text-center text-[11px] text-muted-foreground">
              {isRtl
                ? "سيظهر القيد بعد إدخال فروقات جردية"
                : "The entry appears once differences are entered"}
            </p>
          )}
        </div>

        {/* ═══ ملاحظة اختيارية ═══ */}
        <div className="border-t border-border/60 px-3 py-1.5">
          <button
            type="button"
            data-form-nav
            data-form-nav-advance
            onClick={() => setShowNote((v) => !v)}
            aria-expanded={showNote}
            className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 text-xs font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          >
            <span className="flex items-center gap-1.5">
              <Sparkles className="size-3 text-primary" />
              {isRtl ? "معلومات إضافية (ملاحظة التسوية)" : "Additional info (note)"}
            </span>
            {note.trim() ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                {isRtl ? "مُدخل" : "filled"}
              </span>
            ) : (
              <span className="text-[11px] text-primary">
                {showNote ? (isRtl ? "إخفاء ▲" : "Hide ▲") : isRtl ? "إظهار ▼" : "Show ▼"}
              </span>
            )}
          </button>
          {showNote && (
            <div className="mt-2 animate-in fade-in duration-200">
              <PosLabeledField
                label={isRtl ? "الملاحظة" : "Note"}
                icon={<StickyNote className="size-3" />}
                htmlFor="stock-settlement-note"
              >
                <input
                  id="stock-settlement-note"
                  data-settlement-note
                  data-form-nav
                  value={note}
                  onChange={(e) => onNoteChange(e.target.value)}
                  placeholder={
                    isRtl
                      ? "مثال: جرد نهاية الشهر — الرف الشرقي"
                      : "e.g. Month-end count — east shelf"
                  }
                  className={POS_FIELD_CLASS}
                />
              </PosLabeledField>
            </div>
          )}
        </div>
      </div>

      {/* ═══ الإجمالي + الاعتماد — مثبتان أسفل السلة ═══ */}
      <div className="hidden shrink-0 border-t border-border/70 bg-card px-3 pb-2.5 pt-2 lg:block">
        <div className="mb-2">
          <PosTotalsCard
            countLabel={isRtl ? "فروقات قابلة للاعتماد" : "Postable differences"}
            count={stats.postable}
            rows={[
              {
                label: isRtl ? "قيمة الفائض" : "Surplus value",
                value: toSystemDigits(money(stats.surplusValue)),
                className: stats.surplusValue > 0 ? "text-emerald-600 dark:text-emerald-400" : "",
              },
              {
                label: isRtl ? "قيمة العجز" : "Shortage value",
                value: toSystemDigits(money(stats.shortfallValue)),
                className: stats.shortfallValue > 0 ? "text-rose-600 dark:text-rose-400" : "",
              },
            ]}
            totalLabel=""
            total=""
            showTotal={false}
          />
        </div>

        <div className="relative overflow-hidden rounded-xl border border-primary/25 bg-gradient-to-br from-primary/[0.07] via-card to-card px-3 py-2.5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                {isRtl ? "صافي أثر التسوية" : "Net settlement impact"}
              </span>
              <span
                className={cn(
                  "block font-mono text-2xl font-black leading-tight tabular-nums",
                  net > 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : net < 0
                      ? "text-rose-700 dark:text-rose-400"
                      : "text-foreground",
                )}
              >
                {net > 0 ? "+" : net < 0 ? "−" : ""}
                {toSystemDigits(money(Math.abs(net)))}
              </span>
              <span className="block text-[9px] text-muted-foreground">
                {isRtl
                  ? `إجمالي قيمة الفروقات ${toSystemDigits(money(gross))}`
                  : `Gross differences ${money(gross)}`}
              </span>
            </div>
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold",
                stats.postable > 0
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-border bg-surface text-muted-foreground",
              )}
            >
              {stats.postable > 0
                ? isRtl
                  ? "جاهز للاعتماد"
                  : "Ready"
                : isRtl
                  ? "لا فروقات"
                  : "No diffs"}
            </span>
          </div>
        </div>

        <button
          type="button"
          data-form-nav
          data-summary-submit
          onClick={onSubmit}
          disabled={!canSubmit || saving}
          className="mt-2 inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <CheckCircle2 className="size-4" />
          )}
          <span className="truncate">
            {saving
              ? isRtl
                ? "جارٍ الاعتماد والترحيل…"
                : "Posting…"
              : isRtl
                ? `اعتماد التسوية${stats.postable > 0 ? ` (${toSystemDigits(stats.postable)})` : ""}`
                : `Post settlement${stats.postable > 0 ? ` (${stats.postable})` : ""}`}
          </span>
          <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
            Ctrl+↵
          </kbd>
        </button>

        {blockedHint && (
          <p className="mt-1.5 text-center text-[10px] font-semibold text-amber-600 dark:text-amber-400">
            {blockedHint}
          </p>
        )}

        <p className="mt-1.5 flex items-center justify-center gap-2 text-[9px] text-muted-foreground">
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">F2</kbd>
            {isRtl ? "بحث" : "find"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
            {isRtl ? "البند التالي" : "next line"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">Ctrl+↵</kbd>
            {isRtl ? "اعتماد" : "post"}
          </span>
        </p>
      </div>
    </div>
  );
}
