import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  HandCoins,
  Landmark,
  Loader2,
  Package,
  Save,
  Scale,
  Sparkles,
  StickyNote,
  Truck,
  Users,
  Warehouse as WarehouseIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import type { OpeningGridDraftLine } from "./use-opening-entry";

export interface OpeningSummaryPanelProps {
  isRtl: boolean;
  lines: OpeningGridDraftLine[];
  totals: { debit: number; credit: number; diff: number };
  autoCapital: number;
  effectiveDate: string;
  onEffectiveDateChange: (value: string) => void;
  warehouseLabel: string;
  notes: string;
  onNotesChange: (value: string) => void;
  isEditMode: boolean;
  /** تعديل مستند مرحّل: يُعتمد بقيد تسوية بالفرق، بلا مسودة ولا تغيير تاريخ. */
  isPostedEdit?: boolean;
  editHydrated: boolean;
  saving: boolean;
  canSubmit: boolean;
  onSaveDraft: () => void;
  onSaveAndPost: () => void;
  className?: string;
}

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function Divider() {
  return <div className="h-px bg-border/60" aria-hidden />;
}

export function OpeningSummaryPanel({
  className,
  isRtl,
  lines,
  totals,
  autoCapital,
  effectiveDate,
  onEffectiveDateChange,
  warehouseLabel,
  notes,
  onNotesChange,
  isEditMode,
  isPostedEdit = false,
  editHydrated,
  saving,
  canSubmit,
  onSaveDraft,
  onSaveAndPost,
}: OpeningSummaryPanelProps) {
  const [showAdditional, setShowAdditional] = useState(Boolean(notes.trim()));

  useEffect(() => {
    if (notes.trim()) setShowAdditional(true);
  }, [notes]);

  const breakdown = useMemo(() => {
    let stock = 0;
    let customers = 0;
    let customerAdvances = 0;
    let suppliers = 0;
    let supplierAdvances = 0;
    let treasury = 0;
    let other = 0;

    for (const line of lines) {
      const amt = Number(line.amount) || 0;
      switch (line.section) {
        case "STOCK":
          stock += amt;
          break;
        // الدفعات المقدمة تُفصل عن الذمم العادية: عميل دائن = دفعة مقدمة منه،
        // ومورد مدين = سلفة مقدمة له (نفس حسابات الترحيل 2121 و1132 دون تغيير).
        case "RECEIVABLE":
          if (line.side === "CREDIT") customerAdvances += amt;
          else customers += amt;
          break;
        case "PAYABLE":
          if (line.side === "DEBIT") supplierAdvances += amt;
          else suppliers += amt;
          break;
        case "CASH":
        case "BANK":
        case "CURRENT_ASSET":
          treasury += amt;
          break;
        default:
          other += amt;
          break;
      }
    }
    return { stock, customers, customerAdvances, suppliers, supplierAdvances, treasury, other };
  }, [lines]);

  const grandBalanced = Math.max(totals.debit, totals.credit);
  const capitalSideLabel =
    totals.diff > 0
      ? isRtl
        ? "دائن (حـ/ 3111)"
        : "Cr (3111)"
      : totals.diff < 0
        ? isRtl
          ? "مدين (حـ/ 3111)"
          : "Dr (3111)"
        : isRtl
          ? "متوازن ذاتياً"
          : "Self-balanced";

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full",
        className,
      )}
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
        {/* ═══ ترويسة السلة الجانبية: التاريخ • المستودع • عدد البنود ═══ */}
        <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
          <div className="shrink-0">
            <PosDatePicker
              value={effectiveDate}
              onChange={onEffectiveDateChange}
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "تاريخ القيد الافتتاحي" : "Effective date"}
              fiscalGuard
              disabled={isPostedEdit}
            />
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 border-s border-border/60 ps-2">
            <WarehouseIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-[11px] font-semibold text-foreground">
              {warehouseLabel}
            </span>
          </div>
          <span className="shrink-0 rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
            {toSystemDigits(lines.length)}
          </span>
        </div>

        {/* ═══ ① ملخص الترحيلات الأربعة ═══ */}
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
                ١
              </span>
              {isRtl ? "ملخص السلة الافتتاحية" : "Opening basket summary"}
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {isRtl ? `${toSystemDigits(lines.length)} بنود` : `${lines.length} lines`}
            </span>
          </div>

          <div className="divide-y divide-border/50 rounded-xl border border-border/70 bg-surface/60 px-2.5 py-1">
            {[
              {
                key: "stock",
                label: isRtl ? "المخزون السلعي" : "Inventory Stock",
                value: breakdown.stock,
                icon: Package,
                tone: "text-amber-600 dark:text-amber-400",
              },
              {
                key: "customers",
                label: isRtl ? "ذمم العملاء (مدين)" : "Customer receivables",
                value: breakdown.customers,
                icon: Users,
                tone: "text-emerald-600 dark:text-emerald-400",
              },
              ...(breakdown.customerAdvances > 0
                ? [
                    {
                      key: "customer-advances",
                      label: isRtl ? "دفعات مقدمة من العملاء (دائن)" : "Customer advances",
                      value: breakdown.customerAdvances,
                      icon: HandCoins,
                      tone: "text-violet-600 dark:text-violet-300",
                    },
                  ]
                : []),
              {
                key: "suppliers",
                label: isRtl ? "ذمم الموردين (دائن)" : "Supplier payables",
                value: breakdown.suppliers,
                icon: Truck,
                tone: "text-sky-600 dark:text-sky-400",
              },
              ...(breakdown.supplierAdvances > 0
                ? [
                    {
                      key: "supplier-advances",
                      label: isRtl ? "سلف مقدمة للموردين (مدين)" : "Supplier advances",
                      value: breakdown.supplierAdvances,
                      icon: HandCoins,
                      tone: "text-violet-600 dark:text-violet-300",
                    },
                  ]
                : []),
              {
                key: "treasury",
                label: isRtl ? "الصناديق والبنوك" : "Cash & Banks",
                value: breakdown.treasury,
                icon: Landmark,
                tone: "text-primary",
              },
              ...(breakdown.other > 0
                ? [
                    {
                      key: "other",
                      label: isRtl ? "أصول والتزامات أخرى" : "Other GL items",
                      value: breakdown.other,
                      icon: Scale,
                      tone: "text-muted-foreground",
                    },
                  ]
                : []),
            ].map((row) => {
              const Icon = row.icon;
              return (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-2 py-1.5 text-xs"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                    <Icon className={cn("size-3.5 shrink-0", row.value > 0 ? row.tone : "")} />
                    <span className="truncate font-medium text-foreground/85">{row.label}</span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono text-xs font-bold tabular-nums",
                      row.value > 0 ? "text-foreground" : "text-muted-foreground/50",
                    )}
                  >
                    {toSystemDigits(money(row.value))}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <Divider />

        {/* ═══ ② توازن رأس المال والملاحظة ═══ */}
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
                ٢
              </span>
              {isRtl ? "الموازنة المحاسبية" : "Accounting balance"}
            </span>
            <span className="font-mono text-[10px] font-bold text-primary">حـ/ 3111</span>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-border/70 bg-muted/35 px-3 py-2 text-xs">
            <span className="font-medium text-muted-foreground">
              {isRtl ? "رأس المال الموازن عند الترحيل" : "Auto-balancing capital"}
            </span>
            <div className="text-end">
              <span className="block font-mono text-xs font-black tabular-nums text-foreground">
                {toSystemDigits(money(autoCapital))}
              </span>
              <span className="block text-[9px] font-semibold text-muted-foreground">
                {capitalSideLabel}
              </span>
            </div>
          </div>
        </div>

        <div className="border-t border-border/60 px-3 py-1.5">
          <button
            type="button"
            data-form-nav
            data-form-nav-advance
            onClick={() => setShowAdditional((visible) => !visible)}
            aria-expanded={showAdditional}
            className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 text-xs font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          >
            <span className="flex items-center gap-1.5">
              <Sparkles className="size-3 text-primary" />
              {isRtl ? "معلومات إضافية (ملاحظة القيد)" : "Additional info (note)"}
            </span>
            {notes.trim() ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                {isRtl ? "مُدخل" : "filled"}
              </span>
            ) : (
              <span className="text-[11px] text-primary">
                {showAdditional ? (isRtl ? "إخفاء ▲" : "Hide ▲") : isRtl ? "إظهار ▼" : "Show ▼"}
              </span>
            )}
          </button>
          {showAdditional && (
            <div className="mt-2 animate-in fade-in duration-200">
              <PosLabeledField
                label={isRtl ? "الملاحظة" : "Note"}
                icon={<StickyNote className="size-3" />}
                htmlFor="opening-balance-note"
              >
                <input
                  id="opening-balance-note"
                  data-opening-note
                  data-form-nav
                  value={notes}
                  onChange={(e) => onNotesChange(e.target.value)}
                  placeholder={
                    isRtl ? "ملاحظة على القيد الافتتاحي (اختياري)" : "Entry note (optional)"
                  }
                  className={POS_FIELD_CLASS}
                />
              </PosLabeledField>
            </div>
          )}
        </div>
      </div>

      {/* ═══ بطاقة الإجمالي + الإجراء — مثبّتة أسفل السلة الجانبية ═══ */}
      <div className="hidden shrink-0 border-t border-border/70 bg-card px-3 pb-2.5 pt-2 lg:block">
        <div className="mb-2">
          <PosTotalsCard
            countLabel={isRtl ? "عدد البنود" : "Lines"}
            count={lines.length}
            rows={[
              {
                label: isRtl ? "إجمالي المدين (الأصول والذمم)" : "Total Debits",
                value: money(totals.debit),
              },
              {
                label: isRtl ? "إجمالي الدائن (الالتزامات)" : "Total Credits",
                value: money(totals.credit),
              },
            ]}
            highlightRows={[
              {
                label: isRtl ? "صافي رأس المال (حـ/ 3111)" : "Balancing Capital (3111)",
                value: money(autoCapital),
                className: autoCapital > 0 ? "font-semibold text-primary" : "",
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
                {isRtl ? "صافي القيد الافتتاحي المتوازن" : "Balanced Opening Total"}
              </span>
              <span className="block font-mono text-2xl font-black leading-tight tabular-nums text-foreground">
                {toSystemDigits(money(grandBalanced))}
              </span>
              <span className="block text-[9px] text-muted-foreground">
                {isRtl
                  ? `${toSystemDigits(lines.length)} بند · موازن بحساب 3111`
                  : `${lines.length} lines · balanced via 3111`}
              </span>
            </div>
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold",
                lines.length > 0
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-border bg-surface text-muted-foreground",
              )}
            >
              {lines.length > 0
                ? autoCapital === 0
                  ? isRtl
                    ? "متوازن"
                    : "Balanced"
                  : isRtl
                    ? "متوازن ٣١١١"
                    : "3111 Bal."
                : isRtl
                  ? "مسودة"
                  : "Empty"}
            </span>
          </div>

          {grandBalanced > 0 && (
            <div
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"
              role="presentation"
            >
              <div
                className="h-full rounded-full bg-emerald-500 transition-[width] duration-300"
                style={{
                  width: `${Math.min(100, Math.max(0, (totals.debit / grandBalanced) * 100))}%`,
                }}
              />
            </div>
          )}
        </div>

        <div className="mt-2 flex gap-2" dir="ltr">
          {!isPostedEdit && (
            <button
              type="button"
              data-form-nav
              onClick={onSaveDraft}
              disabled={!canSubmit || saving || (isEditMode && !editHydrated)}
              className="flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-foreground px-3 text-xs font-bold text-background shadow-md shadow-foreground/15 transition hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
              title={isRtl ? "حفظ كمسودة غير مرحلة" : "Save as draft"}
            >
              <Save className="size-4" />
              <span>
                {isEditMode ? (isRtl ? "حفظ المسودة" : "Save draft") : isRtl ? "مسودة" : "Draft"}
              </span>
            </button>
          )}

          <button
            type="button"
            data-form-nav
            data-summary-submit
            onClick={onSaveAndPost}
            disabled={!canSubmit || saving || (isEditMode && !editHydrated)}
            className="inline-flex h-10 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
            dir={isRtl ? "rtl" : "ltr"}
          >
            {saving ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            <span className="truncate">
              {isPostedEdit
                ? isRtl
                  ? "اعتماد التعديل (قيد تسوية)"
                  : "Approve edit (adjustment)"
                : isEditMode
                  ? isRtl
                    ? "تحديث وترحيل القيد"
                    : "Update & Post"
                  : isRtl
                    ? "اعتماد وترحيل القيد"
                    : "Post Opening Entry"}
            </span>
            <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
              Ctrl+↵
            </kbd>
          </button>
        </div>

        <p className="mt-1.5 flex items-center justify-center gap-2 text-[9px] text-muted-foreground">
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">F2</kbd>
            {isRtl ? "بحث" : "find"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">Alt+1..4</kbd>
            {isRtl ? "القسم" : "section"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">Ctrl+↵</kbd>
            {isRtl ? "ترحيل" : "post"}
          </span>
        </p>
      </div>
    </div>
  );
}
