/**
 * إنشاء تشغيلة رواتب — نموذج صغير داخل شاشة كشوف الرواتب.
 *
 * يسمح باختيار الفترة والعملة (اختيارية؛ فارغة = العملة الأساسية) وملاحظة.
 * عند اختيار عملة أجنبية يحلّ الخادم سعر الصرف الفعّال ويعتمده مجمّدًا على
 * التشغيلة (H-6)؛ تُرحّل سطور الاستحقاق بعملة التشغيلة وسعرها إلى الأساسي.
 */
import { useEffect, useMemo, useState } from "react";
import { CalendarDays } from "lucide-react";
import { CurrencySelect } from "@/components/currency/currency-select";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useHrPayrollPeriods, useHrPayrollRunActions } from "@/hooks/use-hr-payroll";
import { useI18n } from "@/lib/i18n";
import { formatFormalDate } from "@/lib/format-preferences";
import {
  FIELD_CLASS,
  Field,
  FormError,
  FormSection,
  FormShell,
  TextArea,
} from "@/components/treasury/forms/form-kit";

export interface PayrollRunCreateDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (id: string) => void;
}

export function PayrollRunCreateDialog({ open, onClose, onCreated }: PayrollRunCreateDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { currencyCode: baseCurrency } = useCompanyCurrency();
  const periodsQ = useHrPayrollPeriods();
  const { create } = useHrPayrollRunActions();

  const periods = useMemo(() => periodsQ.data ?? [], [periodsQ.data]);
  const [periodId, setPeriodId] = useState("");
  /** عملة التشغيلة؛ "" = العملة الأساسية (سلوك افتراضي). */
  const [currency, setCurrency] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) {
      setPeriodId("");
      setCurrency("");
      setNotes("");
      setError(null);
      setSaving(false);
    }
  }, [open]);

  const canSubmit = Boolean(periodId) && !saving;

  async function submit() {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const code = currency.trim().toUpperCase();
      const res = await create.mutateAsync({
        period_id: periodId,
        notes: notes.trim() || null,
        currency_code: code && code !== baseCurrency ? code : null,
      });
      const id = (res as { id?: string } | undefined)?.id;
      if (id) onCreated?.(id);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : isAr ? "تعذر إنشاء التشغيلة" : "Could not create run",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormShell
      open={open}
      onClose={onClose}
      onSubmit={() => void submit()}
      saving={saving}
      canSubmit={canSubmit}
      icon={<CalendarDays />}
      iconClassName="border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      title={isAr ? "إنشاء تشغيلة رواتب" : "New payroll run"}
      subtitle={
        isAr
          ? "اختر الفترة الجارية — العملة افتراضياً هي عملة المنشأة"
          : "Pick the period — the run currency defaults to the company base currency"
      }
      submitLabel={isAr ? "إنشاء التشغيلة" : "Create run"}
      footerNote={<FormError message={error} />}
    >
      <FormSection icon={<CalendarDays />} title={isAr ? "بيانات التشغيلة" : "Run details"}>
        <Field label={isAr ? "فترة الرواتب" : "Payroll period"} required>
          <div className="relative">
            <CalendarDays className="pointer-events-none absolute start-3.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
            <select
              data-form-nav
              value={periodId}
              onChange={(e) => setPeriodId(e.target.value)}
              className={`${FIELD_CLASS} appearance-none ps-11`}
              disabled={periodsQ.isLoading || periods.length === 0}
            >
              <option value="">
                {periodsQ.isLoading
                  ? isAr
                    ? "جارٍ تحميل الفترات…"
                    : "Loading…"
                  : periods.length === 0
                    ? isAr
                      ? "لا توجد فترات رواتب"
                      : "No payroll periods"
                    : isAr
                      ? "اختر الفترة"
                      : "Select a period"}
              </option>
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code}
                  {p.start_date ? ` — ${formatFormalDate(p.start_date)}` : ""}
                  {p.status === "CLOSED" ? " (مقفلة)" : ""}
                </option>
              ))}
            </select>
          </div>
        </Field>

        <Field
          label={isAr ? "عملة التشغيلة" : "Run currency"}
          hint={
            isAr
              ? "اتركها على العملة الأساسية، أو اختر عملة أجنبية ليُجمَّد سعر صرفها على التشغيلة."
              : "Leave on base currency, or pick a foreign currency to freeze its rate on the run."
          }
        >
          <CurrencySelect
            value={currency}
            onChange={setCurrency}
            baseCurrency={baseCurrency}
            showRate={false}
            className="w-full"
            triggerClassName="h-12"
            aria-label={isAr ? "عملة التشغيلة" : "Run currency"}
          />
        </Field>

        <Field label={isAr ? "ملاحظات" : "Notes"}>
          <TextArea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder={isAr ? "ملاحظة اختيارية…" : "Optional note…"}
          />
        </Field>
      </FormSection>
    </FormShell>
  );
}
