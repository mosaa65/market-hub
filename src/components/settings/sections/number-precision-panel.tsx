import { Sigma } from "lucide-react";
import { SettingsPanel as Panel } from "@/components/settings/settings-blocks";
import { cn } from "@/lib/utils";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import {
  DISPLAY_DECIMAL_OPTIONS,
  currencyDisplayPlaces,
  normalizeNumberFormat,
  readNumberFormatFromForm,
  type NumberFormatSettings,
} from "@/lib/number-format-settings";

/** قيم المعاينة: تبيّن أن الإعداد «حد أقصى» وليس أصفارًا إلزامية. */
const PREVIEW_VALUES: Array<{ value: number; ar: string; en: string }> = [
  { value: 1500, ar: "رقم صحيح", en: "Whole number" },
  { value: 1500.5, ar: "منزلة واحدة", en: "One place" },
  { value: 1500.75, ar: "منزلتان", en: "Two places" },
  { value: 1500.5678, ar: "كسر طويل", en: "Long fraction" },
  { value: 43000 / 24, ar: "تكلفة علبة (43,000 ÷ 24)", en: "Unit cost (43,000 ÷ 24)" },
];

export function NumberPrecisionPanel({
  form,
  setForm,
  canEdit,
  isAr,
  currencyCode,
  currencySymbol,
}: {
  form: Record<string, unknown>;
  setForm: (updater: (current: any) => any) => void;
  canEdit: boolean;
  isAr: boolean;
  currencyCode: string;
  currencySymbol: string;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const settings = readNumberFormatFromForm(form);
  const currencyPlaces = currencyDisplayPlaces(currencyCode);
  const effective = settings.source === "currency" ? currencyPlaces : settings.maxDecimals;

  const update = (patch: Partial<NumberFormatSettings>) =>
    setForm((current: any) => {
      const catalog = (current.catalog_modules as Record<string, unknown> | null) ?? {};
      return {
        ...current,
        catalog_modules: {
          ...catalog,
          numberFormat: normalizeNumberFormat({ ...readNumberFormatFromForm(current), ...patch }),
        },
      };
    });

  const placesLabel = (n: number) =>
    n === 0 ? t("بدون", "None") : isAr ? toSystemDigits(String(n)) : String(n);

  return (
    <Panel
      icon={<Sigma />}
      title={t("دقة عرض الأرقام", "Number display precision")}
      meta={
        <span className="rounded-full bg-tone-primary px-2 py-0.5 text-[10.5px] font-semibold text-tone-primary-fg">
          {t(`حتى ${toSystemDigits(String(effective))} منازل`, `Up to ${effective} places`)}
        </span>
      }
      bodyClassName="space-y-3.5"
    >
      {/* Source */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-border/60 bg-muted/40 p-1">
        {(
          [
            [
              "fixed",
              t("حد موحّد", "Fixed limit"),
              t("نفس المنازل لكل العملات", "Same for all currencies"),
            ],
            [
              "currency",
              t("حسب العملة", "By currency"),
              t(
                `منازل كل عملة من الكتالوج (${currencyCode}: ${toSystemDigits(String(currencyPlaces))})`,
                `Each currency's catalogue decimals (${currencyCode}: ${currencyPlaces})`,
              ),
            ],
          ] as const
        ).map(([key, label, hint]) => {
          const active = settings.source === key;
          return (
            <button
              key={key}
              type="button"
              disabled={!canEdit}
              aria-pressed={active}
              onClick={() => update({ source: key })}
              className={cn(
                "rounded-lg px-3 py-2 text-start transition-all disabled:pointer-events-none disabled:opacity-60",
                active
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="block text-xs font-bold">{label}</span>
              <span className="block truncate text-[10.5px] text-muted-foreground">{hint}</span>
            </button>
          );
        })}
      </div>

      {/* Max decimals */}
      <div className={cn("space-y-1.5", settings.source === "currency" && "opacity-50")}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            {t("الحد الأقصى للمنازل العشرية", "Maximum decimal places")}
          </span>
          <span className="text-[10.5px] text-muted-foreground">
            {t("لا تُعرض أصفار غير ضرورية", "No padding zeros")}
          </span>
        </div>
        <div
          role="radiogroup"
          aria-label={t("المنازل العشرية", "Decimal places")}
          className="grid grid-cols-7 gap-1"
        >
          {DISPLAY_DECIMAL_OPTIONS.map((n) => {
            const active = settings.source === "fixed" && settings.maxDecimals === n;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={!canEdit || settings.source === "currency"}
                onClick={() => update({ maxDecimals: n })}
                className={cn(
                  "h-9 rounded-lg border font-mono text-xs font-bold tabular-nums transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-border/60 bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  "disabled:pointer-events-none",
                )}
              >
                {placesLabel(n)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live preview */}
      <div className="overflow-hidden rounded-xl border border-border/60">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 bg-muted/50 px-3 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
          <span>{t("الحالة", "Case")}</span>
          <span className="text-end">{t("القيمة المخزنة", "Stored value")}</span>
          <span className="text-end">{t("المعروض", "Displayed")}</span>
        </div>
        {PREVIEW_VALUES.map((row) => (
          <div
            key={row.value}
            className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 border-t border-border/40 px-3 py-1.5 text-[11.5px]"
          >
            <span className="truncate text-muted-foreground">{isAr ? row.ar : row.en}</span>
            <bdi
              dir="ltr"
              className="text-end font-mono text-[10.5px] text-muted-foreground/80 tabular-nums"
            >
              {formatAmountNumber(row.value, { maxDecimals: 9, grouping: false })}
            </bdi>
            <bdi
              dir="ltr"
              className="whitespace-nowrap text-end font-mono font-bold text-foreground tabular-nums"
            >
              {toSystemDigits(formatAmountNumber(row.value, { maxDecimals: effective }))}
              <span className="ms-1 text-[10px] font-semibold text-muted-foreground">
                {currencySymbol}
              </span>
            </bdi>
          </div>
        ))}
      </div>

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {t(
          "إعداد عرض فقط: القيم تُخزَّن وتُحسب بدقة ٩ منازل دائمًا، والتقريب يحدث عند العرض. لا يتغير أي رصيد أو تكلفة مسجلة، وحقول الإدخال تقبل الدقة الكاملة.",
          "Display only: values are always stored and computed at 9 decimal places and rounded when shown. No recorded balance or cost changes, and inputs keep full precision.",
        )}
      </p>
    </Panel>
  );
}
