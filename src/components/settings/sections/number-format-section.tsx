import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, CalendarDays, Check, Hash, Languages, Sigma } from "lucide-react";
import { SettingsPanel, SettingsStat } from "@/components/settings/settings-blocks";
import { AutoSaveBadge } from "@/components/settings/auto-save-badge";
import { useI18n } from "@/lib/i18n";
import {
  formatAmountNumber,
  getDigitPreference,
  setDigitPreference,
  toSystemDigits,
  type DigitStyle,
} from "@/lib/format-preferences";
import { getCompanyCurrencySymbol } from "@/lib/format";
import { getDisplayDecimals, getNumberFormatSettings } from "@/lib/number-format-settings";
import { useNumberFormatSettings } from "@/hooks/use-number-format";
import { cn } from "@/lib/utils";

/**
 * نظام الأرقام — شكل الخانات (لاتينية/مشرقية) في كل الشاشات والمطبوعات.
 * يُحفظ فورًا على هذا الجهاز. المعاينة تستخدم الدقة العشرية المركزية الفعلية
 * (بلا أصفار حشو) التي تُضبط من «العملات ← عرض المبالغ والضريبة».
 */
export function NumberFormatSection() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  useNumberFormatSettings();
  const [digitStyle, setDigitStyle] = useState<DigitStyle>("latin");
  const [savePulse, setSavePulse] = useState(0);
  useEffect(() => setDigitStyle(getDigitPreference()), []);

  const symbol = getCompanyCurrencySymbol();
  const decimals = getDisplayDecimals();
  const source = getNumberFormatSettings().source;
  const today = new Date();
  const dateText = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(today);

  const samples = [
    { label: t("مبلغ صحيح", "Whole amount"), value: 1250 },
    { label: t("مبلغ بكسر", "With fraction"), value: 1250.5 },
    { label: t("تكلفة وحدة", "Unit cost"), value: 43000 / 24 },
  ];

  const selectStyle = (style: DigitStyle) => {
    if (style === digitStyle) return;
    setDigitStyle(style);
    setDigitPreference(style);
    setSavePulse((n) => n + 1);
  };

  const options: { id: DigitStyle; title: string; range: string; hint: string }[] = [
    {
      id: "latin",
      title: t("أرقام لاتينية", "Latin digits"),
      range: "0 1 2 3 4 5 6 7 8 9",
      hint: t("الأكثر شيوعًا في الأنظمة المحاسبية", "Most common in accounting systems"),
    },
    {
      id: "arabic",
      title: t("أرقام عربية مشرقية", "Eastern Arabic digits"),
      range: "٠ ١ ٢ ٣ ٤ ٥ ٦ ٧ ٨ ٩",
      hint: t("الشكل التقليدي في المستندات العربية", "Traditional in Arabic documents"),
    },
  ];

  return (
    <div className="flex flex-col gap-3" dir={isAr ? "rtl" : "ltr"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-tone-primary text-tone-primary-fg">
          <Hash className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold leading-6 text-foreground">
            {t("نظام الأرقام", "Number format")}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {t(
              "شكل الخانات في كل الشاشات والفواتير والتقارير — يُطبَّق ويُحفظ فورًا.",
              "Digit style across screens, invoices and reports — applied instantly.",
            )}
          </p>
        </div>
        <AutoSaveBadge lang={isAr ? "ar" : "en"} trigger={savePulse} />
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
        <SettingsStat
          tone="primary"
          icon={<Languages />}
          label={t("الخانات المعتمدة", "Active digits")}
          value={digitStyle === "arabic" ? t("مشرقية", "Eastern") : t("لاتينية", "Latin")}
        />
        <SettingsStat
          tone="info"
          icon={<Sigma />}
          label={t("الدقة العشرية", "Decimal precision")}
          value={
            decimals === 0
              ? t("بدون كسور", "None")
              : t(`حتى ${toSystemDigits(decimals)} منازل`, `Up to ${decimals}`)
          }
        />
        <div className="col-span-2 lg:col-span-1">
          <SettingsStat
            tone="success"
            icon={<Check />}
            label={t("الأصفار الزائدة", "Trailing zeros")}
            value={t("لا تُعرض", "Hidden")}
          />
        </div>
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
        <SettingsPanel
          icon={<Languages />}
          title={t("شكل الخانات", "Digit style")}
          description={t(
            "اختر الشكل الذي يناسب فريقك وعملاءك. يمكن لكل مستخدم اختيار شكله على جهازه.",
            "Pick what suits your team and customers. Each user can choose on their device.",
          )}
        >
          <div role="radiogroup" className="grid gap-2 p-1 sm:grid-cols-2">
            {options.map((opt) => {
              const selected = digitStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => selectStyle(opt.id)}
                  className={cn(
                    "group relative flex flex-col gap-2 rounded-xl border p-3 text-start transition",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                    selected
                      ? "border-primary/50 bg-primary/[0.06] ring-1 ring-primary/25"
                      : "border-border/60 bg-muted/20 hover:border-primary/30 hover:bg-muted/40",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-bold text-foreground">{opt.title}</span>
                    <span
                      className={cn(
                        "grid size-5 place-items-center rounded-full border transition",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background",
                      )}
                    >
                      {selected && <Check className="size-3" />}
                    </span>
                  </span>
                  <span
                    className="rounded-lg bg-background/80 px-2 py-1.5 text-center font-mono text-[13px] font-bold tracking-wider text-foreground ring-1 ring-border/50"
                    dir="ltr"
                  >
                    {opt.range}
                  </span>
                  <span className="text-[10.5px] text-muted-foreground">{opt.hint}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-dashed border-border/60 pt-2 text-[11px] tabular-nums text-foreground">
                    <span className="font-semibold">
                      {toSystemDigits(
                        formatAmountNumber(1250.5, { maxDecimals: decimals }),
                        opt.id,
                      )}{" "}
                      <bdi className="text-primary">{symbol}</bdi>
                    </span>
                    <span className="text-muted-foreground" dir="ltr">
                      {toSystemDigits(dateText, opt.id)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </SettingsPanel>

        <SettingsPanel
          icon={<Sigma />}
          tone="info"
          title={t("معاينة بالدقة الحالية", "Preview at current precision")}
          description={
            source === "currency"
              ? t("المنازل حسب العملة الأساسية.", "Decimals follow the base currency.")
              : t("المنازل ثابتة لكل المبالغ.", "Fixed decimals for all amounts.")
          }
        >
          <ul className="divide-y divide-border/40 rounded-lg border border-border/60 bg-background">
            {samples.map((row) => (
              <PreviewRow key={row.label} label={row.label}>
                {toSystemDigits(formatAmountNumber(row.value, { maxDecimals: decimals }))}{" "}
                <bdi className="text-primary">{symbol}</bdi>
              </PreviewRow>
            ))}
            <PreviewRow label={t("التاريخ", "Date")} icon={<CalendarDays className="size-3" />}>
              <span dir="ltr">{toSystemDigits(dateText)}</span>
            </PreviewRow>
          </ul>
          <button
            type="button"
            onClick={() => {
              try {
                window.localStorage.setItem("settings.currencies.tab", "display");
              } catch {
                /* التخزين غير متاح */
              }
              void navigate({ to: "/settings", search: { section: "currencies" } });
            }}
            className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary/10 px-3 py-2 text-[11.5px] font-bold text-primary transition hover:bg-primary/15"
          >
            {t("ضبط الدقة العشرية من العملات", "Adjust precision in Currencies")}
            {isAr ? <ArrowLeft className="size-3.5" /> : <ArrowRight className="size-3.5" />}
          </button>
        </SettingsPanel>
      </div>
    </div>
  );
}

function PreviewRow({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="font-bold tabular-nums text-foreground">{children}</span>
    </li>
  );
}
