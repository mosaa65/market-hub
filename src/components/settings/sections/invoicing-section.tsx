import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleDollarSign,
  Eye,
  Hash,
  Percent,
  Receipt,
  ScanBarcode,
  ShoppingCart,
  Wrench,
} from "lucide-react";
import {
  SettingsPanel as Panel,
  SettingsReadOnlyNote,
  SettingsStat as StatTile,
  SettingsSwitchRow as SwitchRow,
} from "@/components/settings/settings-blocks";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getCurrencyOptions, getCurrencySymbol, type CurrencyOption } from "@/lib/currencies";
import { FlagIcon, currencyToCountryCode } from "@/components/ui/flag-icon";
import { useCatalogModules } from "@/lib/catalog-modules";
import { cn } from "@/lib/utils";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { currencyMinorUnits, readNumberFormatFromForm } from "@/lib/number-format-settings";
import { NumberPrecisionPanel } from "@/components/settings/sections/number-precision-panel";

interface InvoicingSectionProps {
  form: any;
  setForm: Dispatch<SetStateAction<any>>;
  enablePosServiceFee: boolean;
  setEnablePosServiceFee: (v: boolean) => void;
  canEdit: boolean;
  lang: string;
}

const TAX_PRESETS = [0, 5, 10, 15] as const;

/** معاينة بالإعداد «قيد التعديل» (قبل الحفظ) لا بالإعداد المطبّق حاليًا. */
function formatPreviewAmount(amount: number, symbol: string, maxDecimals: number): string {
  return `${toSystemDigits(formatAmountNumber(amount, { maxDecimals }))}\u00A0${symbol}`;
}

/* -------------------------------------------------------------------------- */
/*                                Main Section                                */
/* -------------------------------------------------------------------------- */

export function InvoicingSection({
  form,
  setForm,
  enablePosServiceFee,
  setEnablePosServiceFee,
  canEdit,
  lang,
}: InvoicingSectionProps) {
  const isAr = lang === "ar";
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const navigate = useNavigate();

  const { config: catalogConfig, updateConfig: updateCatalogConfig } = useCatalogModules();
  const currencyOptions = useMemo(() => getCurrencyOptions(lang), [lang]);

  const currencyCode = form.currency ?? "YER";
  const currencyPreviewSymbol =
    form.currency_symbol?.trim() || getCurrencySymbol(currencyCode, isAr ? "ar-YE" : "en");
  const selectedCurrencyMeta = useMemo(
    () => currencyOptions.find((c) => c.code === currencyCode),
    [currencyOptions, currencyCode],
  );

  const pendingNumberFormat = readNumberFormatFromForm(form);
  const previewDecimals =
    pendingNumberFormat.source === "currency"
      ? currencyMinorUnits(currencyCode)
      : pendingNumberFormat.maxDecimals;

  const parsedTaxRate = useMemo(() => {
    const num = Number(form.tax_rate ?? 0);
    return Number.isFinite(num) && num >= 0 && num <= 100 ? num : 0;
  }, [form.tax_rate]);

  // Sample amounts for the live preview panel
  const sampleSubtotal = 40000;
  const sampleTax = Math.round(((sampleSubtotal * parsedTaxRate) / 100) * 100) / 100;
  const sampleTotal = sampleSubtotal + sampleTax;

  return (
    <div className="flex flex-col gap-3" dir={isAr ? "rtl" : "ltr"}>
      {/* ------------------------------ Header ------------------------------ */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-tone-primary text-tone-primary-fg">
          <Receipt className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold leading-6 text-foreground">
            {t("الفواتير والعملة", "Invoices & Currency")}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {t(
              "العملة الأساسية ونسبة الضريبة وخيارات نقطة البيع والباركود",
              "Base currency, tax rate, and POS service & barcode options",
            )}
          </p>
        </div>
      </div>

      {!canEdit && (
        <SettingsReadOnlyNote>
          {t(
            "عرض فقط — تحتاج صلاحية المالك أو المدير لتعديل إعدادات العملة والضريبة.",
            "View only — owner or manager access is required to edit currency & tax settings.",
          )}
        </SettingsReadOnlyNote>
      )}

      {/* ------------------------------- Stats ------------------------------ */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <StatTile
          tone="primary"
          icon={<CircleDollarSign />}
          label={t("العملة الأساسية", "Base currency")}
          value={`${currencyCode} (${currencyPreviewSymbol})`}
        />
        <StatTile
          tone="info"
          icon={<Percent />}
          label={t("نسبة الضريبة", "Tax rate")}
          value={parsedTaxRate > 0 ? `${parsedTaxRate}%` : t("معفى (0%)", "Exempt (0%)")}
        />
        <StatTile
          tone={enablePosServiceFee ? "success" : "warning"}
          icon={<Wrench />}
          label={t("أجرة التركيب في POS", "POS service fee")}
          value={enablePosServiceFee ? t("مفعّلة", "Enabled") : t("معطّلة", "Off")}
        />
        <StatTile
          tone={catalogConfig.enableBarcode ? "success" : "warning"}
          icon={<ScanBarcode />}
          label={t("قارئ الباركود", "Barcode scanner")}
          value={catalogConfig.enableBarcode ? t("مفعّل", "Enabled") : t("معطّل", "Off")}
        />
      </div>

      {/* ------------------------------- Body ------------------------------- */}
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(310px,360px)]">
        {/* Main column */}
        <div className="flex min-w-0 flex-col gap-3">
          {/* Panel 1: Currency & Tax */}
          <Panel
            icon={<CircleDollarSign />}
            title={t("العملة والضريبة", "Currency & tax")}
            meta={
              selectedCurrencyMeta ? (
                <span className="truncate text-[11px] text-muted-foreground">
                  {selectedCurrencyMeta.name}
                </span>
              ) : undefined
            }
            bodyClassName="space-y-3.5"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <CurrencyPicker
                options={currencyOptions}
                selectedCode={currencyCode}
                language={lang}
                disabled={!canEdit}
                onSelect={(code) =>
                  setForm((current: any) => ({
                    ...current,
                    currency: code,
                    currency_symbol: getCurrencySymbol(code, isAr ? "ar-YE" : "en"),
                  }))
                }
              />

              <div className="grid gap-1.5">
                <Label htmlFor="currency-symbol" className="text-xs font-semibold">
                  {t("رمز العرض", "Display symbol")}
                </Label>
                <Input
                  id="currency-symbol"
                  value={form.currency_symbol ?? currencyPreviewSymbol}
                  onChange={(event) =>
                    setForm((current: any) => ({
                      ...current,
                      currency_symbol: event.target.value,
                    }))
                  }
                  disabled={!canEdit}
                  placeholder={currencyPreviewSymbol}
                  className="h-9 rounded-lg text-xs"
                />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="tax-rate" className="text-xs font-semibold">
                  {t("نسبة الضريبة %", "Tax rate %")}
                </Label>
                <QuantityInput
                  id="tax-rate"
                  decimals={2}
                  min={0}
                  max={100}
                  unit="%"
                  value={form.tax_rate === "" ? null : Number(form.tax_rate ?? 0)}
                  onValueChange={(v) =>
                    setForm((current: any) => ({
                      ...current,
                      tax_rate: v == null ? "" : String(v),
                    }))
                  }
                  disabled={!canEdit}
                  placeholder="0"
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {/* Quick tax presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">
                {t("نسب شائعة:", "Quick rates:")}
              </span>
              {TAX_PRESETS.map((rate) => {
                const active = parsedTaxRate === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      setForm((current: any) => ({ ...current, tax_rate: String(rate) }))
                    }
                    className={cn(
                      "rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors",
                      active
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                      "disabled:pointer-events-none disabled:opacity-50",
                    )}
                  >
                    {rate}%
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t(
                "العملة الافتراضية للمنشآت الجديدة هي الريال اليمني. تغيير العملة لا يحوّل المبالغ المسجلة سابقاً.",
                "New companies default to Yemeni Rial. Changing the currency does not convert previously recorded amounts.",
              )}
            </p>
          </Panel>

          {/* Panel 1.5: Display precision */}
          <NumberPrecisionPanel
            form={form}
            setForm={setForm}
            canEdit={canEdit}
            isAr={isAr}
            currencyCode={currencyCode}
            currencySymbol={currencyPreviewSymbol}
          />

          {/* Panel 2: POS & Services options */}
          <Panel
            icon={<ShoppingCart />}
            title={t("خيارات نقطة البيع والخدمات", "POS & services options")}
            bodyClassName="space-y-1 p-1.5"
          >
            <SwitchRow
              id="pos-service-fee"
              icon={<Wrench />}
              iconClassName="bg-tone-warning text-tone-warning-fg"
              label={t("خدمة أو أجرة تركيب بسعر مخصص", "Custom labor / service fee")}
              hint={t(
                "إظهار زر في سلة نقطة البيع (POS) لإضافة بند خدمة سريعة أو أجور عمالة مباشرة.",
                "Show a quick button in the POS cart to add custom service or labor charges.",
              )}
              checked={enablePosServiceFee}
              disabled={!canEdit}
              onChange={(v) => {
                setEnablePosServiceFee(v);
              }}
            />

            <div className="mx-2 border-t border-dashed border-border/50" />

            <SwitchRow
              id="pos-barcode-scanner"
              icon={<ScanBarcode />}
              iconClassName="bg-tone-info text-tone-info-fg"
              label={t("تفعيل قارئ الباركود في نقطة البيع", "Barcode scanner in POS")}
              hint={t(
                "السماح بمسح الباركود بالكاميرا أو القارئ اليدوي لإضافة الأصناف بسرعة.",
                "Allow barcode scanning via camera or handheld scanner at POS.",
              )}
              checked={catalogConfig.enableBarcode}
              disabled={!canEdit}
              onChange={(v) => {
                updateCatalogConfig({ enableBarcode: v });
                setForm((current: any) => ({ ...current, barcode_enabled: v }));
              }}
            />
          </Panel>

          {/* Cross-link to dedicated Document Numbering page */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card px-3.5 py-2.5 shadow-sm">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-tone-primary text-tone-primary-fg">
                <Hash className="size-4" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-foreground">
                  {t(
                    "ترقيم المستندات أصبح في صفحة مستقلة",
                    "Document numbering now has its own page",
                  )}
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {t(
                    "خصّص بادئة وشكل وتسلسل الفواتير وسندات القبض والصرف والمشتريات",
                    "Customize prefix, format, and sequences for invoices, receipts, and vouchers",
                  )}
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-lg text-xs"
              onClick={() =>
                void navigate({
                  to: "/settings",
                  search: { section: "document-numbering" } as any,
                })
              }
            >
              <span>{t("فتح ترقيم المستندات", "Open numbering")}</span>
              {isAr ? <ArrowLeft className="size-3.5" /> : <ArrowRight className="size-3.5" />}
            </Button>
          </div>
        </div>

        {/* Sticky Live Amount Preview */}
        <Panel
          icon={<Eye />}
          title={t("معاينة شكل المبالغ", "Amount format preview")}
          meta={
            <span className="rounded-full bg-tone-neutral px-2 py-0.5 font-mono text-[10.5px] font-semibold text-tone-neutral-fg">
              {currencyCode}
            </span>
          }
          className="xl:sticky xl:top-3"
          bodyClassName="space-y-3"
        >
          {/* Mini receipt / summary preview */}
          <div className="rounded-xl border border-border/60 bg-muted/30 p-3 text-xs">
            <div className="mb-2 flex items-center justify-between border-b border-dashed border-border/60 pb-2">
              <span className="font-semibold text-foreground">
                {t("ملخص فاتورة تجريبية", "Sample invoice summary")}
              </span>
              <span className="font-mono text-[10.5px] text-muted-foreground" dir="ltr">
                #INV-0001
              </span>
            </div>

            <div className="space-y-1.5 text-[11.5px]">
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>{t("صنف تجريبي × 2", "Sample item × 2")}</span>
                <span className="font-mono tabular-nums text-foreground" dir="ltr">
                  {formatPreviewAmount(25000, currencyPreviewSymbol, previewDecimals)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>{t("صنف إضافي × 1", "Extra item × 1")}</span>
                <span className="font-mono tabular-nums text-foreground" dir="ltr">
                  {formatPreviewAmount(15000, currencyPreviewSymbol, previewDecimals)}
                </span>
              </div>

              <div className="my-2 border-t border-border/50" />

              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>{t("المجموع الفرعي", "Subtotal")}</span>
                <span className="font-mono tabular-nums text-foreground" dir="ltr">
                  {formatPreviewAmount(sampleSubtotal, currencyPreviewSymbol, previewDecimals)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>
                  {parsedTaxRate > 0
                    ? t(`الضريبة (${parsedTaxRate}%)`, `Tax (${parsedTaxRate}%)`)
                    : t("الضريبة (معفى)", "Tax (exempt)")}
                </span>
                <span className="font-mono tabular-nums text-foreground" dir="ltr">
                  {formatPreviewAmount(sampleTax, currencyPreviewSymbol, previewDecimals)}
                </span>
              </div>

              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-tone-primary px-2.5 py-2 text-tone-primary-fg">
                <span className="text-xs font-bold">{t("الإجمالي النهائي", "Grand total")}</span>
                <span className="font-mono text-sm font-extrabold tabular-nums" dir="ltr">
                  {formatPreviewAmount(sampleTotal, currencyPreviewSymbol, previewDecimals)}
                </span>
              </div>
            </div>
          </div>

          {/* Mini price display chips */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-border/60 bg-background/60 px-2.5 py-2">
              <div className="text-[10.5px] text-muted-foreground">
                {t("سعر وحدة", "Unit price")}
              </div>
              <div
                className="mt-0.5 font-mono text-xs font-bold tabular-nums text-foreground"
                dir="ltr"
              >
                {formatPreviewAmount(12500, currencyPreviewSymbol, previewDecimals)}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/60 px-2.5 py-2">
              <div className="text-[10.5px] text-muted-foreground">
                {t("كسر عشري", "Decimal sample")}
              </div>
              <div
                className="mt-0.5 font-mono text-xs font-bold tabular-nums text-foreground"
                dir="ltr"
              >
                {formatPreviewAmount(149.75, currencyPreviewSymbol, previewDecimals)}
              </div>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}

const POPULAR_CURRENCIES = ["YER", "SAR", "USD", "AED", "OMR", "KWD", "EUR", "EGP"];

function CurrencyRow({
  currency,
  selected,
  isAr,
}: {
  currency: CurrencyOption;
  selected: boolean;
  isAr: boolean;
}) {
  const places = currencyMinorUnits(currency.code);
  return (
    <>
      <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full border border-border/60 bg-muted/40">
        <FlagIcon
          code={currencyToCountryCode(currency.code) || ""}
          emoji={currency.flag}
          size="size-5"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-semibold text-foreground">
          {currency.name}
        </span>
        <span className="block font-mono text-[10.5px] text-muted-foreground">
          {currency.code} ·{" "}
          {isAr
            ? `${toSystemDigits(String(places))} ${places === 1 ? "منزلة" : "منازل"}`
            : `${places} dp`}
        </span>
      </span>
      <bdi
        dir="auto"
        className="min-w-9 shrink-0 rounded-md border border-border/60 bg-background px-1.5 py-0.5 text-center text-[11px] font-bold text-foreground"
      >
        {currency.symbol}
      </bdi>
      <Check
        className={cn("size-4 shrink-0 text-primary", selected ? "opacity-100" : "opacity-0")}
      />
    </>
  );
}

function CurrencyPicker({
  options,
  selectedCode,
  language,
  disabled,
  onSelect,
}: {
  options: CurrencyOption[];
  selectedCode: string;
  language: string;
  disabled: boolean;
  onSelect: (code: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const isAr = language === "ar";
  const selected = options.find((currency) => currency.code === selectedCode);
  const popular = POPULAR_CURRENCIES.map((code) => options.find((o) => o.code === code)).filter(
    (o): o is CurrencyOption => Boolean(o),
  );
  const rest = options.filter((o) => !POPULAR_CURRENCIES.includes(o.code));

  const renderItem = (currency: CurrencyOption, group: string) => (
    <CommandItem
      key={`${group}-${currency.code}`}
      value={`${group} ${currency.code} ${currency.name} ${currency.symbol}`}
      onSelect={() => {
        onSelect(currency.code);
        setOpen(false);
      }}
      className="gap-2.5 rounded-lg px-2 py-1.5"
    >
      <CurrencyRow currency={currency} selected={currency.code === selectedCode} isAr={isAr} />
    </CommandItem>
  );

  return (
    <div className="grid gap-1.5">
      <Label className="text-xs font-semibold">{isAr ? "العملة الأساسية" : "Base currency"}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="h-9 w-full justify-between gap-2 rounded-lg px-2 text-xs font-normal"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full border border-border/60 bg-muted/40">
                {selected ? (
                  <FlagIcon
                    code={currencyToCountryCode(selected.code) || ""}
                    emoji={selected.flag}
                    size="size-4"
                  />
                ) : (
                  "🌐"
                )}
              </span>
              <span className="truncate text-start font-semibold">
                {selected?.name ?? selectedCode}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
                {selectedCode}
              </span>
              <ChevronDown className="size-3.5 opacity-50" />
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(380px,calc(100vw-2rem))] p-0">
          <Command dir={isAr ? "rtl" : "ltr"}>
            <CommandInput
              placeholder={isAr ? "ابحث باسم العملة أو رمزها..." : "Search by currency or code..."}
            />
            <CommandList className="max-h-[min(360px,55vh)] p-1">
              <CommandEmpty>{isAr ? "لم يتم العثور على عملة." : "No currency found."}</CommandEmpty>
              {popular.length > 0 && (
                <CommandGroup heading={isAr ? "الأكثر استخدامًا" : "Popular"}>
                  {popular.map((c) => renderItem(c, "popular"))}
                </CommandGroup>
              )}
              <CommandGroup heading={isAr ? "كل العملات" : "All currencies"}>
                {rest.map((c) => renderItem(c, "all"))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
