import { useCurrencies } from "@/hooks/use-currencies";

/**
 * قائمة اختيار عملة (ISO 4217) من كتالوج العملات النشط.
 * تستخدم في نماذج العملاء/الموردين (العملة الافتراضية) والفواتير/السندات.
 * إذا تعذّر تحميل الكتالوج تعرض عملة الأساس فقط كخيار آمن.
 */
export function CurrencySelect({
  value,
  onChange,
  baseCurrency,
  disabled,
  className,
  id,
  "aria-label": ariaLabel,
  includeBaseOption = true,
}: {
  value: string | null | undefined;
  onChange: (code: string) => void;
  baseCurrency?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
  /** إظهار خيار «العملة الأساسية» (فارغ) — مفيد في الحقول الاختيارية. */
  includeBaseOption?: boolean;
}) {
  const { activeCurrencies, baseCurrency: fetchedBase } = useCurrencies();
  const base = (baseCurrency ?? fetchedBase ?? "YER").toUpperCase();
  const options = activeCurrencies.length > 0 ? activeCurrencies : [];
  const current = (value ?? "").trim().toUpperCase();

  return (
    <select
      id={id}
      value={current}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={ariaLabel}
      className={
        className ??
        "h-10 w-full rounded-xl border border-border bg-card px-3 text-sm font-medium focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
      }
    >
      {includeBaseOption && <option value="">{`العملة الأساسية (${base})`}</option>}
      {options.length === 0 && <option value={base}>{base}</option>}
      {options.map((c) => (
        <option key={c.code} value={c.code}>
          {c.code} — {c.name_ar}
        </option>
      ))}
      {current && !options.some((c) => c.code === current) && current !== base && (
        <option value={current}>{current}</option>
      )}
    </select>
  );
}
