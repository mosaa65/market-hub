import { useMemo, type Dispatch, type SetStateAction } from "react";
import { Eye, Hash, Percent, Receipt, RotateCcw } from "lucide-react";
import { SettingsPanel, SettingsSwitchRow } from "@/components/settings/settings-blocks";
import { Input } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { CurrencyFlag } from "@/components/currency/currency-flag";
import type { CurrencyRow } from "@/hooks/use-currencies";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { parseTaxRate, pendingDisplayDecimals } from "./currency-display-helpers";
import { cn } from "@/lib/utils";

type SettingsForm = Record<string, any>;

const TAX_PRESETS = [0, 5, 10, 15] as const;

function money(amount: number, symbol: string, maxDecimals: number) {
  return `${toSystemDigits(formatAmountNumber(amount, { maxDecimals }))}\u00A0${symbol}`;
}

/* -------------------------------------------------------------------------- */
/*                    رمز العرض في الشاشات والمطبوعات + الضريبة                 */
/* -------------------------------------------------------------------------- */

export function SymbolAndTaxPanel({
  form,
  setForm,
  base,
  canEdit,
  isAr,
}: {
  form: SettingsForm;
  setForm: Dispatch<SetStateAction<any>>;
  base: CurrencyRow | undefined;
  canEdit: boolean;
  isAr: boolean;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const symbol = String(form.currency_symbol ?? "");
  const catalogSymbol = base?.symbol?.trim() ?? "";
  const differs = catalogSymbol !== "" && symbol.trim() !== catalogSymbol;
  const taxRate = parseTaxRate(form.tax_rate);
  const suggestions = [catalogSymbol, base?.code].filter(
    (s, i, arr): s is string => !!s && s !== symbol.trim() && arr.indexOf(s) === i,
  );

  return (
    <SettingsPanel
      icon={<Receipt />}
      title={t("رمز العرض والضريبة", "Display symbol & tax")}
      description={t(
        "ما يظهر بجانب المبالغ في الفواتير والإيصالات، ونسبة الضريبة الافتراضية للمستندات الجديدة.",
        "What appears next to amounts on invoices and receipts, and the default tax for new documents.",
      )}
    >
      <div className="grid gap-3 p-1 sm:grid-cols-2">
        {/* الرمز */}
        <div className="flex flex-col gap-1.5 rounded-xl border border-border/60 bg-muted/20 p-3">
          <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-foreground">
            <Hash className="size-3.5 text-primary" />
            {t("رمز العملة في المستندات", "Symbol on documents")}
          </span>
          <div className="flex items-center gap-1.5">
            <Input
              value={symbol}
              onChange={(e) =>
                setForm((cur: SettingsForm) => ({ ...cur, currency_symbol: e.target.value }))
              }
              disabled={!canEdit}
              maxLength={16}
              placeholder={catalogSymbol || base?.code || ""}
              className="h-10 flex-1 rounded-lg text-center text-base font-bold"
            />
            {canEdit &&
              suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setForm((cur: SettingsForm) => ({ ...cur, currency_symbol: s }))}
                  className="h-10 shrink-0 rounded-lg border border-dashed border-border px-2.5 text-xs font-bold text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                  title={t("استخدم هذا الرمز", "Use this symbol")}
                >
                  {s}
                </button>
              ))}
          </div>
          <p className="text-[10.5px] leading-4 text-muted-foreground">
            {differs ? (
              <span className="inline-flex flex-wrap items-center gap-1">
                <RotateCcw className="size-3" />
                {t(
                  `يختلف عن رمز الكتالوج «${catalogSymbol}». يتزامن تلقائيًا عند تعديل رمز العملة الأساسية.`,
                  `Differs from the catalogue symbol “${catalogSymbol}”. Syncs when the base symbol is edited.`,
                )}
              </span>
            ) : (
              t(
                "مطابق لرمز العملة الأساسية في الكتالوج.",
                "Matches the base currency symbol in the catalogue.",
              )
            )}
          </p>
        </div>

        {/* الضريبة */}
        <div className="flex flex-col gap-1.5 rounded-xl border border-border/60 bg-muted/20 p-3">
          <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-foreground">
            <Percent className="size-3.5 text-primary" />
            {t("نسبة الضريبة الافتراضية", "Default tax rate")}
          </span>
          <QuantityInput
            id="tax-rate"
            decimals={2}
            min={0}
            max={100}
            unit="%"
            value={form.tax_rate === "" ? null : Number(form.tax_rate ?? 0)}
            onValueChange={(v) =>
              setForm((cur: SettingsForm) => ({ ...cur, tax_rate: v == null ? "" : String(v) }))
            }
            disabled={!canEdit}
            placeholder="0"
            className="h-10 rounded-lg text-center text-base font-bold"
          />
          <div className="flex flex-wrap gap-1">
            {TAX_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                disabled={!canEdit}
                onClick={() => setForm((cur: SettingsForm) => ({ ...cur, tax_rate: String(p) }))}
                className={cn(
                  "h-7 min-w-11 rounded-full border px-2 text-[11px] font-bold transition",
                  taxRate === p
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border/60 bg-background text-muted-foreground hover:border-primary/40 hover:text-primary",
                  "disabled:pointer-events-none disabled:opacity-50",
                )}
              >
                {p === 0 ? t("بدون", "None") : `${toSystemDigits(p)}%`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* مفتاح عملة الفاتورة الاختياري: مستقل عن عملة الدفع في المبيعات والمشتريات */}
      <div className="mt-3 rounded-xl border border-border/60 bg-muted/20 p-1">
        <SettingsSwitchRow
          id="invoice-currency-enabled"
          icon={<Hash className="size-3.5 text-primary" />}
          label={t("تفعيل عملة الفاتورة", "Enable invoice currency")}
          hint={t(
            "يظهر حقل «عملة الفاتورة» مستقلًّا عن «عملة الدفع» في المبيعات والمشتريات، وتُدخل أسعار البنود والخصم بعملة الفاتورة. عند التعطيل تبقى الفاتورة بالعملة الأساسية.",
            "Shows a document currency field independent of payment currency in sales and purchases; prices and discounts are entered in the invoice currency. When off, invoices stay in the base currency.",
          )}
          checked={Boolean(form.invoice_currency_enabled)}
          disabled={!canEdit}
          onChange={(next) =>
            setForm((cur: SettingsForm) => ({ ...cur, invoice_currency_enabled: next }))
          }
        />
      </div>
    </SettingsPanel>
  );
}

/* -------------------------------------------------------------------------- */
/*                         معاينة فاتورة بالإعدادات الحالية                     */
/* -------------------------------------------------------------------------- */

export function InvoicePreviewCard({
  form,
  base,
  baseCode,
  isAr,
}: {
  form: SettingsForm;
  base: CurrencyRow | undefined;
  baseCode: string;
  isAr: boolean;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const decimals = pendingDisplayDecimals(form, baseCode);
  const symbol = String(form.currency_symbol ?? "").trim() || base?.symbol || baseCode;
  const taxRate = parseTaxRate(form.tax_rate);

  const lines = useMemo(
    () => [
      { name: t("سكر أبيض — كيس ٥٠ كجم", "White sugar — 50kg bag"), qty: 2, price: 18750.5 },
      { name: t("زيت طبخ ١.٥ لتر", "Cooking oil 1.5L"), qty: 6, price: 1416.625 },
      { name: t("أرز بسمتي ١٠ كجم", "Basmati rice 10kg"), qty: 1, price: 9000 },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isAr],
  );
  const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const tax = (subtotal * taxRate) / 100;
  const total = subtotal + tax;

  return (
    <SettingsPanel
      icon={<Eye />}
      title={t("معاينة الفاتورة", "Invoice preview")}
      description={t("تتحدث فورًا مع كل تعديل قبل الحفظ.", "Updates live before you save.")}
    >
      <div className="overflow-hidden rounded-xl border border-border/60 bg-background">
        <div className="flex items-center gap-2.5 border-b border-dashed border-border/60 bg-muted/30 px-3 py-2.5">
          <CurrencyFlag code={baseCode} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-black text-foreground">
              {t("فاتورة مبيعات", "Sales invoice")}
            </div>
            <div className="font-mono text-[10px] text-muted-foreground" dir="ltr">
              INV-000128 · {baseCode}
            </div>
          </div>
          <span className="rounded-full bg-tone-info px-2 py-0.5 text-[10px] font-bold text-tone-info-fg">
            {decimals === 0
              ? t("بدون كسور", "No decimals")
              : t(`حتى ${toSystemDigits(decimals)} منازل`, `Up to ${decimals} dp`)}
          </span>
        </div>
        <ul className="divide-y divide-border/40 px-3">
          {lines.map((l) => (
            <li key={l.name} className="flex items-center gap-2 py-2 text-[11.5px]">
              <span className="min-w-0 flex-1 truncate text-foreground">{l.name}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {toSystemDigits(l.qty)} ×
              </span>
              <span className="w-28 shrink-0 text-end font-semibold tabular-nums text-foreground">
                {money(l.qty * l.price, symbol, decimals)}
              </span>
            </li>
          ))}
        </ul>
        <div className="space-y-1 border-t border-dashed border-border/60 bg-muted/20 px-3 py-2.5 text-[11.5px]">
          <div className="flex justify-between text-muted-foreground">
            <span>{t("المجموع", "Subtotal")}</span>
            <span className="tabular-nums">{money(subtotal, symbol, decimals)}</span>
          </div>
          <div className="flex justify-between text-muted-foreground">
            <span>
              {t("الضريبة", "Tax")} ({toSystemDigits(taxRate)}%)
            </span>
            <span className="tabular-nums">{money(tax, symbol, decimals)}</span>
          </div>
          <div className="flex items-center justify-between pt-1 text-[13px] font-black text-foreground">
            <span>{t("الإجمالي", "Total")}</span>
            <span className="tabular-nums text-primary">{money(total, symbol, decimals)}</span>
          </div>
        </div>
      </div>
    </SettingsPanel>
  );
}
