/**
 * ProductCreateSummary — العمود الجانبي الثابت لواجهة إنشاء الصنف، بنفس أسلوب
 * سلة الفاتورة والتسوية الجردية:
 *   بطاقة معاينة حية للصنف → ① مصفوفة الأسعار لكل وحدة → ② الوحدات الافتراضية
 *   → ③ اكتمال البطاقة → زرا الحفظ مثبتان أسفل العمود.
 */
import type { ReactNode } from "react";
import {
  Barcode,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Crown,
  Keyboard,
  Layers3,
  Loader2,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Tag,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import { fmtNumber, marginOf, marginTone } from "./product-units-grid";

export interface PriceLadderRow {
  unitId: string;
  label: string;
  factor: number;
  isBase: boolean;
  sale: number | null;
  purchase: number | null;
  saleAuto: boolean;
  purchaseAuto: boolean;
  canSell: boolean;
  canPurchase: boolean;
  barcodes: number;
}

export interface CompletenessItem {
  key: string;
  label: string;
  done: boolean;
  required?: boolean;
}

export interface GuideStep {
  id: string;
  index: number;
  title: string;
  note: string;
  icon: ReactNode;
  /** خلفية/نص الدائرة الفاتحة. */
  tone: string;
  /** لون الدائرة المعبّأة للقسم الحالي. */
  solid: string;
  shortcut?: string;
  /** done = مكتمل، required = ناقص وإلزامي، todo = ناقص، optional = اختياري لم يُعبّأ. */
  state: "done" | "required" | "todo" | "optional";
}

export interface ProductCreateSummaryProps {
  isRtl: boolean;
  name: string;
  nameEn: string;
  sku: string;
  barcode: string;
  natureLabel: string;
  natureIcon: ReactNode;
  roleLabel: string | null;
  roleTone: string;
  categoryLabel: string | null;
  baseUnitLabel: string;
  isActive: boolean;
  currencySymbol: string;
  canViewCost: boolean;
  ladder: PriceLadderRow[];
  canSell: boolean;
  canPurchase: boolean;
  salesUnitId: string;
  purchaseUnitId: string;
  onSalesUnitChange: (id: string) => void;
  onPurchaseUnitChange: (id: string) => void;
  completeness: CompletenessItem[];
  /** مسار البطاقة: أقسام مرقّمة تنقل إليها بنقرة. */
  steps?: GuideStep[];
  activeStep?: string;
  onStepClick?: (id: string) => void;
  saving: boolean;
  canSubmit: boolean;
  blockedHint: string | null;
  onSave: () => void;
  onSaveAndNew: () => void;
  /** نص زر الحفظ (يُمرّر لـ SaveButtons) — وضع التعديل يستخدم «حفظ التعديلات». */
  saveLabel?: string;
  hideSaveAndNew?: boolean;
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

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-border/80 bg-surface px-1 font-mono text-[9px] font-semibold text-muted-foreground">
      {children}
    </kbd>
  );
}

function DefaultUnitPicker({
  isRtl,
  label,
  icon,
  rows,
  value,
  onChange,
  tone,
}: {
  isRtl: boolean;
  label: string;
  icon: ReactNode;
  rows: PriceLadderRow[];
  value: string;
  onChange: (id: string) => void;
  tone: string;
}) {
  return (
    <div className="space-y-1">
      <span className="flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
        {icon}
        {label}
      </span>
      <div className="flex flex-wrap gap-1 rounded-xl border border-border/75 bg-surface-2/60 p-1">
        {rows.map((row) => {
          const active = value === row.unitId;
          return (
            <button
              key={row.unitId}
              type="button"
              data-form-nav=""
              aria-pressed={active}
              onClick={() => onChange(row.unitId)}
              className={cn(
                "inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 truncate rounded-lg px-2 py-1.5 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                active
                  ? cn("border bg-card shadow-xs", tone)
                  : "text-muted-foreground hover:bg-surface/60 hover:text-foreground",
              )}
            >
              {active && <Crown className="size-3 shrink-0 text-amber-500" />}
              <span className="truncate">{row.label}</span>
            </button>
          );
        })}
        {rows.length === 0 && (
          <span className="w-full px-2 py-1.5 text-center text-[10px] text-muted-foreground">
            {isRtl ? "اختر وحدة الأساس أولاً" : "Pick a base unit first"}
          </span>
        )}
      </div>
    </div>
  );
}

export function ProductCreateSummary({
  isRtl,
  name,
  nameEn,
  sku,
  barcode,
  natureLabel,
  natureIcon,
  roleLabel,
  roleTone,
  categoryLabel,
  baseUnitLabel,
  isActive,
  currencySymbol,
  canViewCost,
  ladder,
  canSell,
  canPurchase,
  salesUnitId,
  purchaseUnitId,
  onSalesUnitChange,
  onPurchaseUnitChange,
  completeness,
  steps = [],
  activeStep,
  onStepClick,
  saving,
  canSubmit,
  blockedHint,
  onSave,
  onSaveAndNew,
  saveLabel,
  hideSaveAndNew = false,
}: ProductCreateSummaryProps) {
  const ar = isRtl;
  const done = completeness.filter((c) => c.done).length;
  const pct = completeness.length ? (done / completeness.length) * 100 : 0;
  const base = ladder.find((r) => r.isBase);
  const baseMargin = marginOf(base?.sale ?? null, canViewCost ? (base?.purchase ?? null) : null);

  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
        {/* ═══ بطاقة المعاينة الحية ═══ */}
        <div className="relative overflow-hidden border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 pb-3 pt-3">
          <div
            aria-hidden
            className="pointer-events-none absolute -end-10 -top-12 size-36 rounded-full bg-primary/10 blur-2xl"
          />
          <div className="relative flex items-start gap-2.5">
            <span
              className={cn(
                "grid size-11 shrink-0 place-items-center rounded-2xl border border-border/60 shadow-xs [&_svg]:size-5",
                roleTone,
              )}
            >
              {natureIcon}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h3
                  className={cn(
                    "truncate text-sm font-black leading-tight",
                    name ? "text-foreground" : "text-muted-foreground/60",
                  )}
                >
                  {name || (ar ? "اسم الصنف يظهر هنا" : "Item name appears here")}
                </h3>
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    isActive ? "bg-emerald-500" : "bg-muted-foreground/40",
                  )}
                  title={isActive ? (ar ? "نشط" : "Active") : ar ? "موقوف" : "Inactive"}
                />
              </div>
              {nameEn && (
                <p dir="ltr" className="truncate text-end text-[11px] text-muted-foreground">
                  {nameEn}
                </p>
              )}
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 text-[9px] font-bold text-foreground/80">
                  {natureLabel}
                </span>
                {roleLabel && (
                  <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 text-[9px] font-bold text-foreground/80">
                    {roleLabel}
                  </span>
                )}
                {categoryLabel && (
                  <span className="inline-flex items-center gap-0.5 rounded-full border border-primary/25 bg-primary/[0.06] px-1.5 py-0.5 text-[9px] font-bold text-primary">
                    <Tag className="size-2.5" />
                    {categoryLabel}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="relative mt-2.5 grid grid-cols-2 gap-1.5">
            <div className="rounded-lg border border-border/60 bg-card/70 px-2 py-1">
              <span className="block text-[9px] font-semibold text-muted-foreground">SKU</span>
              <span dir="ltr" className="block truncate font-mono text-[11px] font-bold">
                {sku || "—"}
              </span>
            </div>
            <div className="rounded-lg border border-border/60 bg-card/70 px-2 py-1">
              <span className="flex items-center gap-0.5 text-[9px] font-semibold text-muted-foreground">
                <Barcode className="size-2.5" />
                {ar ? "الباركود" : "Barcode"}
              </span>
              <span dir="ltr" className="block truncate font-mono text-[11px] font-bold">
                {barcode || "—"}
              </span>
            </div>
          </div>
        </div>

        {/* ═══ مسار البطاقة ═══ */}
        {steps.length > 0 && (
          <div className="px-3 pb-2 pt-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className={stepLabel}>{ar ? "خطوات البطاقة" : "Card steps"}</span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums",
                  pct >= 100
                    ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
                    : "bg-primary/10 text-primary",
                )}
              >
                {toSystemDigits(Math.round(pct))}%
              </span>
            </div>
            <ol className="relative">
              {steps.map((step, i) => {
                const active = activeStep === step.id;
                const last = i === steps.length - 1;
                return (
                  <li key={step.id} className="relative">
                    {!last && (
                      <span
                        aria-hidden
                        className={cn(
                          "absolute start-[15px] top-8 bottom-0 w-0.5 rounded-full",
                          step.state === "done" ? "bg-emerald-500/35" : "bg-border/70",
                        )}
                      />
                    )}
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => onStepClick?.(step.id)}
                      aria-current={active ? "step" : undefined}
                      className={cn(
                        "group flex w-full cursor-pointer items-start gap-2.5 rounded-xl px-0.5 py-1 text-start transition",
                        active ? "bg-muted/45" : "hover:bg-muted/30",
                      )}
                    >
                      <span
                        className={cn(
                          "relative z-[1] grid size-8 shrink-0 place-items-center rounded-full font-mono text-[11px] font-black ring-4 ring-card transition-all duration-300",
                          step.state === "done"
                            ? "bg-emerald-500 text-white"
                            : active
                              ? cn(step.solid, "scale-105 text-white shadow-md")
                              : cn(step.tone),
                        )}
                      >
                        {step.state === "done" ? (
                          <Check className="size-4 animate-in zoom-in-50 duration-300" />
                        ) : (
                          toSystemDigits(step.index)
                        )}
                      </span>
                      <span className="min-w-0 flex-1 pb-1.5 pt-0.5">
                        <span className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "truncate text-[12px] font-black",
                              active ? "text-foreground" : "text-foreground/85",
                            )}
                          >
                            {step.title}
                          </span>
                          {step.state === "required" && (
                            <span className="size-1.5 shrink-0 rounded-full bg-rose-500" />
                          )}
                          {step.shortcut && (
                            <kbd className="ms-auto hidden rounded border border-border/70 px-1 font-mono text-[8px] font-semibold text-muted-foreground/70 group-hover:inline">
                              {step.shortcut}
                            </kbd>
                          )}
                        </span>
                        <span
                          className={cn(
                            "block truncate text-[10px]",
                            step.state === "required"
                              ? "font-semibold text-rose-600 dark:text-rose-400"
                              : step.state === "todo"
                                ? "font-semibold text-amber-600 dark:text-amber-400"
                                : "text-muted-foreground",
                          )}
                        >
                          {step.note}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2" role="presentation">
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-500",
                  pct >= 100 ? "bg-emerald-500" : "bg-gradient-to-l from-primary to-primary/60",
                )}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}

        <Divider />

        {/* ═══ ① مصفوفة الأسعار ═══ */}
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <Layers3 className="size-3 text-violet-500" />
              {ar ? "مصفوفة الأسعار" : "Price matrix"}
            </span>
            <span className="rounded-full bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-bold text-violet-600 dark:text-violet-300">
              {toSystemDigits(ladder.length)} {ar ? "وحدة" : "units"}
            </span>
          </div>

          {ladder.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/70 bg-surface/40 px-3 py-3 text-center text-[11px] text-muted-foreground">
              {ar
                ? "اختر وحدة الأساس وأدخل السعر لتظهر مصفوفة الأسعار"
                : "Pick a base unit and enter prices"}
            </p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border/70">
              <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_3.2rem] gap-1 bg-muted/40 px-2 py-1 text-[9px] font-bold text-muted-foreground">
                <span>{ar ? "الوحدة" : "Unit"}</span>
                <span className="text-end">{ar ? "شراء" : "Buy"}</span>
                <span className="text-end">{ar ? "بيع" : "Sell"}</span>
                <span className="text-end">%</span>
              </div>
              <div className="divide-y divide-border/50">
                {ladder.map((row) => {
                  const margin = marginOf(row.sale, canViewCost ? row.purchase : null);
                  return (
                    <div
                      key={row.unitId}
                      className={cn(
                        "grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_3.2rem] items-center gap-1 px-2 py-1.5",
                        row.isBase && "bg-primary/[0.04]",
                      )}
                    >
                      <div className="min-w-0">
                        <span className="flex items-center gap-1 truncate text-[11px] font-bold text-foreground">
                          {row.label}
                          {row.unitId === salesUnitId && canSell && (
                            <Crown className="size-2.5 shrink-0 text-amber-500" />
                          )}
                        </span>
                        <span className="block truncate font-mono text-[9px] text-muted-foreground">
                          {row.isBase
                            ? ar
                              ? "أساس"
                              : "base"
                            : `= ${fmtNumber(row.factor, 12)} ${baseUnitLabel}`}
                          {row.barcodes > 0 && ` · ${toSystemDigits(row.barcodes)}▮`}
                        </span>
                      </div>
                      <span
                        className={cn(
                          "truncate text-end font-mono text-[11px] font-semibold tabular-nums",
                          !row.canPurchase && "line-through opacity-40",
                          row.purchaseAuto && "text-muted-foreground/70 italic",
                        )}
                      >
                        {canViewCost ? fmtNumber(row.purchase) : "•••"}
                      </span>
                      <span
                        className={cn(
                          "truncate text-end font-mono text-[12px] font-black tabular-nums text-primary",
                          !row.canSell && "line-through opacity-40",
                          row.saleAuto && "font-semibold text-primary/60 italic",
                        )}
                      >
                        {fmtNumber(row.sale)}
                      </span>
                      <span
                        className={cn(
                          "text-end font-mono text-[10px] font-bold tabular-nums",
                          marginTone(margin),
                        )}
                      >
                        {margin == null ? "—" : fmtNumber(margin, 1)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {ladder.some((r) => r.saleAuto || r.purchaseAuto) && (
            <p className="text-[9px] text-muted-foreground">
              {ar
                ? "الأرقام المائلة مقترحة تلقائياً = سعر الأساس × المحتوى، ولا تُحفظ إلا إذا كتبتها."
                : "Italic prices are suggestions (base × factor) and are not saved unless typed."}
            </p>
          )}
        </div>

        <Divider />

        {/* ═══ ② الوحدات الافتراضية ═══ */}
        <div className="space-y-2 px-3 py-2.5">
          <span className={stepLabel}>
            <Crown className="size-3 text-amber-500" />
            {ar ? "الوحدة الافتراضية في المستندات" : "Default units on documents"}
          </span>
          {canSell && (
            <DefaultUnitPicker
              isRtl={ar}
              label={ar ? "عند البيع" : "When selling"}
              icon={<ShoppingCart className="size-3 text-emerald-600" />}
              rows={ladder.filter((r) => r.canSell)}
              value={salesUnitId}
              onChange={onSalesUnitChange}
              tone="border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
            />
          )}
          {canPurchase && (
            <DefaultUnitPicker
              isRtl={ar}
              label={ar ? "عند الشراء" : "When purchasing"}
              icon={<ShoppingBag className="size-3 text-sky-600" />}
              rows={ladder.filter((r) => r.canPurchase)}
              value={purchaseUnitId}
              onChange={onPurchaseUnitChange}
              tone="border-sky-500/30 text-sky-700 dark:text-sky-300"
            />
          )}
          {!canSell && !canPurchase && (
            <p className="text-[10px] text-muted-foreground">
              {ar ? "الصنف غير متاح للبيع أو الشراء." : "Item is neither sold nor purchased."}
            </p>
          )}
        </div>

        <Divider />

        {steps.length === 0 && (
          <>
            {/* ═══ ③ اكتمال البطاقة ═══ */}
            <div className="space-y-2 px-3 py-2.5">
              <div className="flex items-center justify-between">
                <span className={stepLabel}>
                  <Step n={ar ? "٣" : "3"} />
                  {ar ? "اكتمال بطاقة الصنف" : "Card completeness"}
                </span>
                <span className="font-mono text-[10px] font-bold text-muted-foreground">
                  {toSystemDigits(Math.round(pct))}%
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" role="presentation">
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-300",
                    pct >= 100 ? "bg-emerald-500" : "bg-primary",
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <ul className="grid grid-cols-2 gap-x-2 gap-y-1">
                {completeness.map((item) => (
                  <li
                    key={item.key}
                    className={cn(
                      "flex items-center gap-1 truncate text-[10px]",
                      item.done ? "text-foreground/85" : "text-muted-foreground",
                    )}
                  >
                    {item.done ? (
                      <Check className="size-3 shrink-0 text-emerald-500" />
                    ) : (
                      <Circle
                        className={cn(
                          "size-2.5 shrink-0",
                          item.required ? "text-rose-500" : "text-muted-foreground/50",
                        )}
                      />
                    )}
                    <span className="truncate">{item.label}</span>
                    {item.required && !item.done && <span className="text-rose-500">*</span>}
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}

        <details className="group/kbd border-t border-border/60 px-3 py-2">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[10px] font-semibold text-muted-foreground transition hover:text-foreground [&::-webkit-details-marker]:hidden">
            <Keyboard className="size-3" />
            {ar ? "اختصارات لوحة المفاتيح" : "Keyboard shortcuts"}
            <ChevronDown className="ms-auto size-3 transition group-open/kbd:rotate-180" />
          </summary>
          <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
            <span className="flex items-center justify-between gap-1">
              {ar ? "الحقل التالي" : "Next field"} <Kbd>↵</Kbd>
            </span>
            <span className="flex items-center justify-between gap-1">
              {ar ? "صف أعلى/أسفل" : "Row up/down"} <Kbd>↑ ↓</Kbd>
            </span>
            <span className="flex items-center justify-between gap-1">
              {ar ? "وحدة جديدة" : "New unit"} <Kbd>Alt+N</Kbd>
            </span>
            <span className="flex items-center justify-between gap-1">
              {ar ? "حذف الصف" : "Delete row"} <Kbd>Alt+Del</Kbd>
            </span>
            <span className="flex items-center justify-between gap-1">
              {ar ? "الأقسام" : "Sections"} <Kbd>Alt+1…4</Kbd>
            </span>
            <span className="flex items-center justify-between gap-1">
              {ar ? "الاسم" : "Name"} <Kbd>F2</Kbd>
            </span>
          </div>
        </details>
      </div>

      {/* ═══ الحفظ — مثبت أسفل العمود ═══ */}
      <div className="hidden shrink-0 border-t border-border/70 bg-card px-3 pb-2.5 pt-2 lg:block">
        <div className="relative mb-2 overflow-hidden rounded-xl border border-primary/25 bg-gradient-to-br from-primary/[0.07] via-card to-card px-3 py-2.5 shadow-sm">
          <div className="flex items-end justify-between gap-2">
            <div className="min-w-0">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                {ar ? `سعر بيع ${baseUnitLabel || "الأساس"}` : `Base sale price`}
              </span>
              <span className="block font-mono text-2xl font-black leading-tight tabular-nums text-foreground">
                {fmtNumber(base?.sale ?? null)}
                <span className="ms-1 text-xs font-bold text-muted-foreground">
                  {currencySymbol}
                </span>
              </span>
            </div>
            {canViewCost && (
              <div className="text-end">
                <span className="block text-[9px] font-bold text-muted-foreground">
                  {ar ? "الهامش" : "Margin"}
                </span>
                <span className={cn("font-mono text-sm font-black", marginTone(baseMargin))}>
                  {baseMargin == null ? "—" : `${fmtNumber(baseMargin, 1)}%`}
                </span>
              </div>
            )}
          </div>
        </div>
        <SaveButtons
          isRtl={ar}
          saving={saving}
          canSubmit={canSubmit}
          blockedHint={blockedHint}
          onSave={onSave}
          onSaveAndNew={onSaveAndNew}
          saveLabel={saveLabel}
          hideSaveAndNew={hideSaveAndNew}
        />
      </div>
    </div>
  );
}

export function SaveButtons({
  isRtl,
  saving,
  canSubmit,
  blockedHint,
  onSave,
  onSaveAndNew,
  compact = false,
  saveLabel,
  hideSaveAndNew = false,
}: {
  isRtl: boolean;
  saving: boolean;
  canSubmit: boolean;
  blockedHint: string | null;
  onSave: () => void;
  onSaveAndNew: () => void;
  compact?: boolean;
  /** نص زر الحفظ — يستخدمه وضع التعديل («حفظ التعديلات»). */
  saveLabel?: string;
  /** إخفاء زر «حفظ وجديد» في وضع التعديل. */
  hideSaveAndNew?: boolean;
}) {
  const ar = isRtl;
  return (
    <div className="space-y-1.5">
      <div className="flex gap-1.5">
        <button
          type="button"
          data-form-nav=""
          onClick={onSave}
          disabled={saving || !canSubmit}
          className="inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-black text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <CheckCircle2 className="size-4" />
          )}
          {saveLabel ?? (ar ? "حفظ الصنف" : "Save item")}
          {!compact && (
            <kbd className="rounded border border-primary-foreground/30 px-1 font-mono text-[9px] font-semibold opacity-80">
              Ctrl+↵
            </kbd>
          )}
        </button>
        {!hideSaveAndNew && (
          <button
            type="button"
            data-form-nav=""
            onClick={onSaveAndNew}
            disabled={saving || !canSubmit}
            title={ar ? "حفظ وبدء صنف جديد (Ctrl+Shift+↵)" : "Save & new (Ctrl+Shift+↵)"}
            className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-3 text-xs font-bold text-primary transition hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="size-4" />
            {compact ? null : ar ? "حفظ وجديد" : "Save & new"}
          </button>
        )}
      </div>
      {blockedHint && !saving && (
        <p className="text-center text-[10px] font-medium text-amber-600 dark:text-amber-400">
          {blockedHint}
        </p>
      )}
    </div>
  );
}
