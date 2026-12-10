import * as React from "react";
import { BellPlus, BellRing, CalendarClock, Pencil, StickyNote, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { formatLuxuryDate, toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { FormActions } from "@/components/ui/form-layout";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import {
  QUICK_DUE_DAYS,
  addDaysKey,
  daysUntil,
  describeDueDistance,
  draftReminderAmount,
  validateDueReminderDraft,
  type DueReminderDraft,
  type ReminderAmountMode,
} from "@/lib/payment-reminders/schedule";

/**
 * DueReminderControl — «تذكير بموعد السداد» داخل شاشات البيع.
 *
 * صغير عمداً: سطر واحد تحت المبلغ المدفوع لا يظهر إلا حين يبقى مبلغ على عميل
 * مسجل. الضغط يفتح نافذة قصيرة (ورقة سفلية على الجوال): مُدد سريعة، تاريخ،
 * كامل المتبقي أو مبلغ محدد، وملاحظة. لا يُحفظ شيء قبل نجاح المستند؛ الشاشة
 * المضيفة تحفظ التذكير بعد إصدار الفاتورة وتربطه بها.
 */
export interface DueReminderControlProps {
  value: DueReminderDraft | null;
  onChange: (draft: DueReminderDraft | null) => void;
  /** المتبقي المتوقع على المستند بعد الحفظ. */
  remaining: number;
  customerName?: string | null;
  /** عميل مسجل (ليس النقدي). عند false يختفي العنصر كلياً. */
  eligible: boolean;
  isRtl?: boolean;
  disabled?: boolean;
  className?: string;
  /** نص المستند في العنوان: «الفاتورة» / «أجور الطحن». */
  documentLabel?: string;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function DueReminderControl({
  value,
  onChange,
  remaining,
  customerName,
  eligible,
  isRtl = true,
  disabled,
  className,
  documentLabel,
}: DueReminderControlProps) {
  const [open, setOpen] = React.useState(false);
  const rem = Math.max(0, round2(remaining));
  const visible = eligible && rem > 0;

  // المتبقي تغيّر بعد ضبط التذكير (دفع أكثر/حذف صنف): نحافظ على منطقية المبلغ.
  React.useEffect(() => {
    if (!value) return;
    if (!visible) {
      onChange(null);
      return;
    }
    if (value.mode === "partial" && Number(value.amount ?? 0) > rem) {
      onChange({ ...value, amount: rem });
    }
  }, [visible, rem]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!visible) return null;

  const amount = value ? draftReminderAmount(value, rem) : 0;
  const days = value ? daysUntil(value.dueDate) : 0;

  return (
    <div className={cn("animate-in fade-in duration-200", className)}>
      {value ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] py-1.5 ps-2.5 pe-1.5">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-300">
            <BellRing className="size-3.5" />
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setOpen(true)}
            className="min-w-0 flex-1 text-start"
          >
            <span className="block truncate text-[11px] font-bold text-foreground">
              {isRtl ? "تذكير السداد" : "Payment reminder"}
              {" · "}
              <span className="tabular-nums">
                {formatLuxuryDate(value.dueDate, { showYear: false }).full}
              </span>
            </span>
            <span className="block truncate text-[10px] font-medium text-muted-foreground">
              <span className="tabular-nums font-bold text-amber-700 dark:text-amber-300">
                {toSystemDigits(money(amount))}
              </span>
              {" · "}
              {value.mode === "full"
                ? isRtl
                  ? "كامل المتبقي"
                  : "Full balance"
                : isRtl
                  ? "جزء من المتبقي"
                  : "Part of balance"}
              {" · "}
              {describeDueDistance(days, isRtl)}
            </span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setOpen(true)}
            aria-label={isRtl ? "تعديل التذكير" : "Edit reminder"}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          >
            <Pencil className="size-3.5" />
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(null)}
            aria-label={isRtl ? "إزالة التذكير" : "Remove reminder"}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-rose-500/10 hover:text-rose-600"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen(true)}
          className="group flex w-full items-center justify-between gap-2 rounded-xl border border-dashed border-border/80 px-2.5 py-1.5 text-start text-[11px] font-semibold text-muted-foreground transition hover:border-amber-500/50 hover:bg-amber-500/[0.05] hover:text-foreground disabled:opacity-50"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <BellPlus className="size-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
            <span className="truncate">
              {isRtl ? "تذكير بموعد سداد المتبقي" : "Remind me when the balance is due"}
            </span>
          </span>
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[9px] font-bold tabular-nums text-muted-foreground group-hover:bg-amber-500/15 group-hover:text-amber-700 dark:group-hover:text-amber-300">
            {toSystemDigits(money(rem))}
          </span>
        </button>
      )}

      {open ? (
        <DueReminderDialog
          open={open}
          initial={value}
          remaining={rem}
          customerName={customerName}
          documentLabel={documentLabel}
          isRtl={isRtl}
          onClose={() => setOpen(false)}
          onSave={(draft) => {
            onChange(draft);
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

interface DueReminderDialogProps {
  open: boolean;
  initial: DueReminderDraft | null;
  remaining: number;
  customerName?: string | null;
  documentLabel?: string;
  isRtl: boolean;
  onClose: () => void;
  onSave: (draft: DueReminderDraft) => void;
}

function DueReminderDialog({
  open,
  initial,
  remaining,
  customerName,
  documentLabel,
  isRtl,
  onClose,
  onSave,
}: DueReminderDialogProps) {
  const today = todayKey();
  const [dueDate, setDueDate] = React.useState(initial?.dueDate ?? addDaysKey(today, 7));
  const [mode, setMode] = React.useState<ReminderAmountMode>(initial?.mode ?? "full");
  const [amount, setAmount] = React.useState<number | null>(initial?.amount ?? null);
  const [note, setNote] = React.useState(initial?.note ?? "");
  const [touched, setTouched] = React.useState(false);

  const draft: DueReminderDraft = {
    dueDate,
    mode,
    amount: mode === "partial" ? amount : null,
    note,
  };
  const validation = validateDueReminderDraft(draft, remaining, isRtl, today);
  const effectiveAmount = draftReminderAmount(draft, remaining);
  const days = /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? daysUntil(dueDate, today) : null;
  const docLabel = documentLabel ?? (isRtl ? "الفاتورة" : "invoice");

  const submit = () => {
    setTouched(true);
    if (!validation.ok) return;
    onSave({ ...draft, note: note.trim() });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      eyebrow={isRtl ? "تذكير الاستحقاق" : "Due reminder"}
      title={isRtl ? "متى سيسدد العميل؟" : "When will the customer pay?"}
      description={
        customerName
          ? isRtl
            ? `${customerName} — المتبقي على ${docLabel} ${toSystemDigits(money(remaining))}`
            : `${customerName} — ${toSystemDigits(money(remaining))} remaining`
          : undefined
      }
      footer={
        <FormActions
          sticky={false}
          cancel={
            <Button type="button" variant="outline" onClick={onClose}>
              {isRtl ? "إلغاء" : "Cancel"}
            </Button>
          }
          submit={
            <Button type="button" onClick={submit} disabled={touched && !validation.ok}>
              <BellRing className="size-4" />
              {isRtl ? "ضبط التذكير" : "Set reminder"}
            </Button>
          }
        />
      }
    >
      <div
        className="space-y-4"
        onKeyDown={(event) => {
          if (event.key === "Enter" && !(event.target instanceof HTMLTextAreaElement)) {
            event.preventDefault();
            submit();
          }
        }}
      >
        {/* المدة */}
        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
            <CalendarClock className="size-3.5 text-primary" />
            {isRtl ? "موعد السداد" : "Due date"}
          </h3>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
            {QUICK_DUE_DAYS.map((d) => {
              const key = addDaysKey(today, d);
              const active = key === dueDate;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDueDate(key)}
                  aria-pressed={active}
                  className={cn(
                    "rounded-xl border px-2 py-1.5 text-center transition",
                    active
                      ? "border-primary bg-primary/10 text-primary shadow-sm"
                      : "border-border/70 bg-surface text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  )}
                >
                  <span className="block text-sm font-black tabular-nums">{toSystemDigits(d)}</span>
                  <span className="block text-[9px] font-semibold">
                    {isRtl ? (d <= 10 ? "أيام" : "يوماً") : "days"}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <PosDatePicker
              value={dueDate}
              onChange={setDueDate}
              lang={isRtl ? "ar" : "en"}
              compactMobile={false}
              className="flex-1"
            />
            {days != null ? (
              <span
                className={cn(
                  "shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold",
                  days < 0
                    ? "bg-rose-500/10 text-rose-600"
                    : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                )}
              >
                {describeDueDistance(days, isRtl)}
              </span>
            ) : null}
          </div>
        </section>

        {/* المبلغ */}
        <section className="space-y-2">
          <h3 className="text-xs font-bold text-foreground">
            {isRtl ? "المبلغ المتفق عليه" : "Agreed amount"}
          </h3>
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-border/60 bg-muted/40 p-1">
            {(
              [
                { value: "full", ar: "كامل المتبقي", en: "Full balance" },
                { value: "partial", ar: "مبلغ محدد", en: "Specific amount" },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={mode === option.value}
                onClick={() => {
                  setMode(option.value);
                  if (option.value === "partial" && amount == null) {
                    setAmount(round2(remaining / 2));
                  }
                }}
                className={cn(
                  "rounded-xl px-3 py-1.5 text-xs font-bold transition",
                  mode === option.value
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {isRtl ? option.ar : option.en}
              </button>
            ))}
          </div>
          {mode === "partial" ? (
            <div className="space-y-1.5">
              <AmountInput
                value={amount}
                onValueChange={setAmount}
                min={0}
                max={remaining}
                showInWords={false}
                autoFocus
                placeholder={isRtl ? "المبلغ الذي سيسدده" : "Amount to be paid"}
              />
              <div className="flex flex-wrap gap-1.5">
                {[0.25, 0.5, 0.75].map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAmount(round2(remaining * ratio))}
                    className="rounded-full border border-border/70 px-2.5 py-0.5 text-[10px] font-bold text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                  >
                    {toSystemDigits(`${Math.round(ratio * 100)}%`)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        {/* الملاحظة */}
        <label className="block space-y-1.5">
          <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
            <StickyNote className="size-3.5 text-muted-foreground" />
            {isRtl ? "ملاحظة (اختياري)" : "Note (optional)"}
          </span>
          <input
            value={note}
            maxLength={200}
            onChange={(event) => setNote(event.target.value)}
            placeholder={
              isRtl ? "مثال: وعد بالسداد بعد استلام راتبه" : "e.g. Will pay after payday"
            }
            className="h-10 w-full rounded-xl border border-border/80 bg-surface px-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
          />
        </label>

        {/* الخلاصة */}
        <div
          className={cn(
            "rounded-2xl border px-3 py-2.5 text-xs leading-relaxed",
            validation.ok
              ? "border-amber-500/25 bg-amber-500/[0.06] text-foreground"
              : "border-rose-500/25 bg-rose-500/[0.06] text-rose-700 dark:text-rose-300",
          )}
        >
          {validation.ok ? (
            <>
              {isRtl ? "سيظهر في الإشعارات تذكير بتحصيل " : "You'll be reminded to collect "}
              <b className="tabular-nums">{toSystemDigits(money(effectiveAmount))}</b>
              {isRtl ? " يوم " : " on "}
              <b>{formatLuxuryDate(dueDate, { showDayName: true }).full}</b>
              {isRtl
                ? "، ويُغلق تلقائياً متى سُجّل السداد."
                : ", and it settles itself once the payment is recorded."}
            </>
          ) : (
            validation.message
          )}
        </div>
      </div>
    </Modal>
  );
}
