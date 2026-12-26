/**
 * بنود تكاليف الشراء داخل جدول الفاتورة نفسه.
 *
 * - التكلفة (شحن، تنزيل، جمارك…) بند واحد بنوعه وطريقة دفعه ومبلغه، يظهر في
 *   نهاية بنود الأصناف بنفس شكلها، ويتوزع تلقائياً على كل الأصناف بالقيمة أو
 *   الكمية. لا توجد شاشة منفصلة ولا تكرار لقائمة الأصناف.
 * - تُضاف التكلفة من نافذة بحث بأسلوب بحث الأصناف: اكتب اسم النوع واختر بـ Enter.
 * - حصة صنف معيّن يمكن تعديلها يدوياً من عمود «المحملة» في صفه.
 */
import * as React from "react";
import { Check, Layers, Search, Trash2, Truck } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { landedCostTypeLabel } from "@/lib/purchases/landed-cost-types";
import { AmountInput } from "@/components/ui/amount-input";
import { Modal } from "@/components/ui/modal";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { CurrencySelect } from "@/components/currency/currency-select";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
export interface LandedCostDraftItem {
  id: string;
  /** بنود قديمة فقط: مفتاح سطر تخصه التكلفة. البنود الجديدة عامة دائماً (فارغ). */
  lineKey?: string | null;
  costTypeId: string;
  costTypeCode?: string;
  description: string;
  /** يُحفظ فقط لبنود قديمة سُجّلت آجلًا على مورد خدمة حتى لا يتغير قيدها. */
  supplierId?: string;
  amount: number | string;
  taxRate: number;
  /** `cash` على الصندوق، `bank` على البنك/المحفظة. `credit` لبنود قديمة فقط. */
  paymentMethod: "credit" | "cash" | "bank";
  paymentMethodId?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
  /** عملة دفع بند التكلفة وسعر صرفه ومبلغه الأصلي (بند 2.6). */
  currencyCode?: string | null;
  exchangeRate?: number | null;
  originalAmount?: number | null;
}

export interface LandedCostTypeItem {
  id: string;
  code: string;
  name: string;
  name_ar: string;
  default_split_method?: string;
}

export type LandedSplitMethod = "BY_VALUE" | "BY_QUANTITY";

/** تحويل قيمة طريقة الدفع من الكتالوج إلى نوع التسوية الذي يرحّله الخادم. */
export function toLandedCostSettlement(
  legacyValue?: string | null,
): LandedCostDraftItem["paymentMethod"] {
  if (legacyValue === "credit") return "credit";
  if (!legacyValue || legacyValue === "cash") return "cash";
  return "bank";
}

/* ───────────────────────────── صفوف التكاليف داخل الجدول ───────────────────────────── */

export interface PurchaseCostRowsProps {
  isRtl: boolean;
  costs: LandedCostDraftItem[];
  costTypes: LandedCostTypeItem[];
  /** عدد أعمدة الجدول الحالي (يتغير بظهور عمود «المحملة»). */
  columnCount: number;
  showLandedColumn: boolean;
  splitMethod: LandedSplitMethod;
  onSplitMethodChange: (method: LandedSplitMethod) => void;
  onChange: (id: string, patch: Partial<LandedCostDraftItem>) => void;
  onRemove: (id: string) => void;
  /** بند أضيف للتو: يأخذ التركيز على حقل المبلغ. */
  focusCostId?: string | null;
  /** عملة الفاتورة وسعرها والعملة الأساسية لعرض المعادل ودعم عملة مستقلة لكل بند. */
  invoiceCurrency?: string | null;
  invoiceExchangeRate?: number | null;
  baseCurrency?: string | null;
}

export function PurchaseCostRows({
  isRtl,
  costs,
  costTypes,
  columnCount,
  showLandedColumn,
  splitMethod,
  onSplitMethodChange,
  onChange,
  onRemove,
  focusCostId,
  invoiceCurrency,
  invoiceExchangeRate,
  baseCurrency,
}: PurchaseCostRowsProps) {
  if (costs.length === 0) return null;

  const docCcy = (invoiceCurrency || baseCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  const baseCcy = (baseCurrency || docCcy).trim().toUpperCase();
  const docFx = Number(invoiceExchangeRate) > 0 ? Number(invoiceExchangeRate) : 1;
  const resolveRowCurrency = (c: LandedCostDraftItem) =>
    (c.currencyCode || docCcy).trim().toUpperCase();
  const resolveRowRate = (c: LandedCostDraftItem) => {
    const ccy = resolveRowCurrency(c);
    if (ccy === baseCcy) return 1;
    if (Number(c.exchangeRate) > 0) return Number(c.exchangeRate);
    if (ccy === docCcy) return docFx;
    return 1;
  };
  const hasMixedCurrencies = costs.some((c) => resolveRowCurrency(c) !== docCcy);
  const totalBase = costs.reduce((sum, c) => sum + (Number(c.amount) || 0) * resolveRowRate(c), 0);
  const totalDisplay = hasMixedCurrencies
    ? totalBase
    : costs.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  const totalDisplayCcy = hasMixedCurrencies ? baseCcy : docCcy;

  return (
    <tbody
      data-form-nav-zone=""
      className="divide-y divide-border/60 border-t-2 border-amber-500/25"
    >
      {/* عنوان مجموعة التكاليف + طريقة التوزيع */}
      <tr className="bg-amber-500/[0.06]">
        <td colSpan={columnCount} className="px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="grid size-6 place-items-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <Truck className="size-3.5" />
            </span>
            <span className="text-[11px] font-bold text-foreground">
              {isRtl ? "تكاليف الشراء" : "Purchase costs"}
            </span>
            <span className="hidden text-[10px] text-muted-foreground sm:inline">
              {isRtl ? "تتوزع تلقائياً على كل الأصناف" : "Split automatically across all items"}
            </span>
            <div className="ms-auto flex items-center gap-2">
              <span className="text-[10px] font-semibold text-muted-foreground">
                {isRtl ? "التوزيع" : "Split"}
              </span>
              <div
                role="radiogroup"
                aria-label={isRtl ? "طريقة التوزيع" : "Split method"}
                className="inline-grid grid-cols-2 rounded-full border border-border/80 bg-surface p-0.5"
              >
                {(["BY_VALUE", "BY_QUANTITY"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    tabIndex={-1}
                    aria-checked={splitMethod === m}
                    onClick={() => onSplitMethodChange(m)}
                    className={cn(
                      "h-6 rounded-full px-2.5 text-[10px] font-bold transition",
                      splitMethod === m
                        ? "bg-amber-600 text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {m === "BY_VALUE" ? (isRtl ? "بالقيمة" : "Value") : isRtl ? "بالكمية" : "Qty"}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </td>
      </tr>

      {costs.map((cost, index) => {
        const type = costTypes.find((t) => t.id === cost.costTypeId);
        const label = landedCostTypeLabel(type, isRtl) || cost.description;
        const amount = Number(cost.amount) || 0;
        const rowCurrency = resolveRowCurrency(cost);
        const rowRate = resolveRowRate(cost);
        const isRowForeignToBase = rowCurrency !== baseCcy;
        const rowBaseAmount = Math.round(amount * rowRate * 100) / 100;
        return (
          <tr
            key={cost.id}
            className="group bg-amber-500/[0.025] transition-colors hover:bg-amber-500/[0.06]"
          >
            <td className="px-2 py-2 text-center align-middle font-mono text-[11px] text-amber-700/80 dark:text-amber-300/80">
              {toSystemDigits(index + 1)}
            </td>

            {/* نوع التكلفة هو «اسم البند» — سطر واحد */}
            <td className="px-3 py-2 align-middle">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <Truck className="size-3.5" />
                </span>
                <p className="min-w-0 truncate text-xs font-semibold text-foreground" title={label}>
                  {label}
                </p>
              </div>
            </td>

            {/* تحت عمودي الوحدة والكمية: نطاق التوزيع فقط — السداد والعملة في لوحة الملخص */}
            <td colSpan={2} className="px-2 py-2 align-middle">
              <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                <Layers className="size-3" />
                {isRtl ? "على كل الأصناف" : "All items"}
              </span>
            </td>

            {/* المبلغ فقط — بعملة سداد التكاليف (تظهر رمزًا بجانب الحقل عند اختلافها) */}
            <td className="px-2 py-2 align-middle">
              <div className="flex min-w-28 items-center gap-1">
                <AmountInput
                  data-form-nav
                  min={0}
                  showInWords={false}
                  value={cost.amount === "" ? null : Number(cost.amount)}
                  onValueChange={(v) => onChange(cost.id, { amount: v ?? "" })}
                  onFocus={(e) => e.currentTarget.select()}
                  autoFocus={cost.id === focusCostId}
                  placeholder={isRtl ? "المبلغ" : "Amount"}
                  className="h-8 rounded-lg border-amber-500/30 bg-surface text-center [text-align:center]"
                  containerClassName="flex-1 [&_input]:h-8 [&_input]:text-center"
                  aria-label={isRtl ? `مبلغ ${label}` : `${label} amount`}
                />
                {rowCurrency !== docCcy && (
                  <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                    {rowCurrency}
                  </span>
                )}
              </div>
            </td>

            {showLandedColumn && (
              <td className="px-2 py-2 text-center align-middle text-[10px] text-muted-foreground">
                —
              </td>
            )}

            <td className="px-3 py-2 text-end align-middle">
              <div className="flex flex-col items-end">
                <span className="font-mono text-[13px] font-bold tabular-nums text-amber-700 dark:text-amber-300">
                  {toSystemDigits(money(amount, rowCurrency))}
                </span>
                {isRowForeignToBase && rowCurrency !== docCcy && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    ≈ {toSystemDigits(money(rowBaseAmount, baseCcy))}
                  </span>
                )}
              </div>
            </td>

            <td className="px-2 py-2 text-center align-middle">
              <button
                type="button"
                tabIndex={-1}
                onClick={() => onRemove(cost.id)}
                title={isRtl ? "حذف التكلفة" : "Remove cost"}
                aria-label={isRtl ? `حذف ${label}` : `Remove ${label}`}
                className="grid size-7 place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
              >
                <Trash2 className="size-3.5" />
              </button>
            </td>
          </tr>
        );
      })}

      {costs.length > 1 && (
        <tr className="bg-amber-500/[0.04] text-xs">
          <td />
          <td
            colSpan={columnCount - (showLandedColumn ? 4 : 3)}
            className="px-3 py-1.5 text-[11px] font-semibold text-muted-foreground"
          >
            {isRtl ? "إجمالي التكاليف" : "Total costs"}
          </td>
          <td className="px-3 py-1.5 text-end font-mono text-[13px] font-black text-amber-700 dark:text-amber-300">
            {toSystemDigits(money(totalDisplay, totalDisplayCcy))}
          </td>
          <td />
        </tr>
      )}
    </tbody>
  );
}

/* ───────────────────────────── سداد التكاليف (لوحة الملخص) ───────────────────────────── */

export interface PurchaseCostSettlementProps {
  isRtl: boolean;
  costs: LandedCostDraftItem[];
  /** يطبّق التعديل على كل بنود التكاليف (السداد موحّد). */
  onChangeAll: (patch: Partial<LandedCostDraftItem>) => void;
  invoiceCurrency?: string | null;
  invoiceExchangeRate?: number | null;
  baseCurrency?: string | null;
  rateDate?: string | null;
  disabled?: boolean;
}

/**
 * قسم «سداد التكاليف» في لوحة الملخص — يظهر فقط عند وجود تكاليف شراء.
 * طريقة الدفع والصندوق/البنك وعملة الدفع وسعرها تُختار مرة واحدة لكل التكاليف بنفس منتقيات
 * سداد الفاتورة، بدل منتقيات مصغّرة مكدسة داخل كل صف من صفوف الجدول.
 */
export function PurchaseCostSettlement({
  isRtl,
  costs,
  onChangeAll,
  invoiceCurrency,
  invoiceExchangeRate,
  baseCurrency,
  rateDate,
  disabled = false,
}: PurchaseCostSettlementProps) {
  // طرق الدفع المفعّلة للمشتريات. الشيكات مستبعدة لأن بند التكلفة لا يحمل بيانات الشيك.
  const hasLegacyCredit = costs.some((c) => c.paymentMethod === "credit");
  const { methods: allPaymentMethods, isLoading: paymentMethodsLoading } =
    usePaymentMethodsForContext("purchases", { includeCredit: hasLegacyCredit });
  const paymentMethods = React.useMemo(
    () => allPaymentMethods.filter((m) => m.legacyValue !== "cheque"),
    [allPaymentMethods],
  );

  const baseCcy = (baseCurrency || invoiceCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  const docCcy = (invoiceCurrency || baseCcy).trim().toUpperCase();
  const docFx = Number(invoiceExchangeRate) > 0 ? Number(invoiceExchangeRate) : 1;
  const ref = costs[0];
  const currency = (ref?.currencyCode || docCcy).trim().toUpperCase();
  const isForeign = currency !== baseCcy;
  const fx = useEffectiveRate(currency, baseCcy, rateDate, isForeign && currency !== docCcy);
  const storedRate = Number(ref?.exchangeRate) > 0 ? Number(ref?.exchangeRate) : null;
  const rate = !isForeign ? 1 : (storedRate ?? (currency === docCcy ? docFx : fx.rate));

  const mixed = costs.some(
    (c) =>
      c.paymentMethod !== ref?.paymentMethod ||
      (c.paymentMethodId ?? null) !== (ref?.paymentMethodId ?? null) ||
      (c.cashboxId ?? null) !== (ref?.cashboxId ?? null) ||
      (c.bankAccountId ?? null) !== (ref?.bankAccountId ?? null) ||
      (c.currencyCode || docCcy).trim().toUpperCase() !== currency,
  );

  // سعر عملة أجنبية لم يُثبَّت بعد: يُملأ تلقائيًا بالسعر الفعّال حال وصوله.
  React.useEffect(() => {
    if (!isForeign || currency === docCcy || storedRate != null || !fx.rateReady) return;
    if (!(fx.rate > 0)) return;
    onChangeAll({ exchangeRate: fx.rate });
  }, [isForeign, currency, docCcy, storedRate, fx.rateReady, fx.rate, onChangeAll]);

  if (!ref) return null;
  const settlementMethod = ref.paymentMethod === "bank" ? "bank_transfer" : ref.paymentMethod;
  const total = costs.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);

  return (
    <div className="space-y-1.5 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          <span className="grid size-4 place-items-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Truck className="size-2.5" />
          </span>
          {isRtl ? "سداد التكاليف" : "Costs payment"}
        </span>
        <span className="font-mono text-[11px] font-bold tabular-nums text-amber-700 dark:text-amber-300">
          {toSystemDigits(money(total, currency))}
        </span>
      </div>

      <PaymentMethodSelect
        context="purchases"
        methods={paymentMethods}
        loading={paymentMethodsLoading}
        hideReference
        includeCredit={hasLegacyCredit}
        disabled={disabled}
        value={ref.paymentMethodId || settlementMethod}
        onChange={(method) =>
          onChangeAll({
            paymentMethodId: method.id,
            paymentMethod: toLandedCostSettlement(method.legacyValue),
          })
        }
        settlement={{
          method: settlementMethod,
          paymentMethodId: ref.paymentMethodId ?? null,
          cashboxId: ref.cashboxId ?? null,
          bankAccountId: ref.bankAccountId ?? null,
          reference: ref.paymentReference ?? "",
        }}
        onSettlementChange={(next) =>
          onChangeAll({
            paymentMethodId: next.paymentMethodId ?? ref.paymentMethodId ?? null,
            paymentMethod: toLandedCostSettlement(next.method),
            cashboxId: next.cashboxId ?? null,
            bankAccountId: next.bankAccountId ?? null,
            paymentReference: next.reference?.trim() ? next.reference : null,
          })
        }
      />

      <div className="flex items-stretch gap-1.5">
        <div className="min-w-0 flex-1">
          <CurrencySelect
            value={currency}
            onChange={(code) => {
              const next = (code || baseCcy).trim().toUpperCase();
              onChangeAll({
                currencyCode: next,
                exchangeRate: next === baseCcy ? 1 : next === docCcy ? docFx : null,
              });
            }}
            baseCurrency={baseCcy}
            rateDate={rateDate ?? undefined}
            disabled={disabled}
            showRate={false}
            label={isRtl ? "عملة سداد التكاليف" : "Costs currency"}
          />
        </div>
        {isForeign && (
          <div
            className="w-28 shrink-0"
            title={isRtl ? "سعر الصرف بالعملة الأساسية" : "Rate in base"}
          >
            <AmountInput
              min={0}
              showInWords={false}
              disabled={disabled}
              value={rate > 0 ? rate : null}
              onValueChange={(v) => onChangeAll({ exchangeRate: v && v > 0 ? v : null })}
              onFocus={(e) => e.currentTarget.select()}
              placeholder={isRtl ? "سعر الصرف" : "FX rate"}
              className="h-10 rounded-lg border-border/80 bg-surface text-center font-mono text-xs [text-align:center]"
              containerClassName="[&_input]:h-10 [&_input]:text-center"
              aria-label={isRtl ? "سعر صرف عملة التكاليف" : "Costs exchange rate"}
            />
          </div>
        )}
      </div>

      {mixed && (
        <p className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
          {isRtl
            ? "بنود التكاليف مسجلة بطرق سداد مختلفة — أي اختيار هنا يوحّدها كلها."
            : "Costs use different payment settings — any choice here applies to all."}
        </p>
      )}
    </div>
  );
}

/* ───────────────────────────── نافذة إضافة تكلفة ───────────────────────────── */

export interface PurchaseCostTypePickerProps {
  open: boolean;
  onClose: () => void;
  isRtl: boolean;
  costTypes: LandedCostTypeItem[];
  /** أنواع مضافة مسبقاً (للإشارة فقط؛ يمكن إضافة النوع نفسه مرة أخرى). */
  usedTypeIds?: ReadonlySet<string>;
  itemsCount: number;
  onPick: (type: LandedCostTypeItem) => void;
}

export function PurchaseCostTypePicker({
  open,
  onClose,
  isRtl,
  costTypes,
  usedTypeIds,
  itemsCount,
  onPick,
}: PurchaseCostTypePickerProps) {
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(id);
  }, [open]);

  const results = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return costTypes;
    return costTypes.filter((t) =>
      fuzzyMatch([landedCostTypeLabel(t, isRtl), t.name_ar, t.name, t.code].join(" "), q),
    );
  }, [costTypes, query, isRtl]);

  React.useEffect(() => {
    setActiveIndex((i) => Math.min(i, Math.max(0, results.length - 1)));
  }, [results.length]);

  React.useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  function choose(type: LandedCostTypeItem | undefined) {
    if (!type) return;
    onPick(type);
    onClose();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (["Enter", "ArrowDown", "ArrowUp"].includes(event.key)) event.stopPropagation();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(results[activeIndex] ?? results[0]);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      eyebrow={isRtl ? "تكاليف الشراء" : "Purchase costs"}
      title={isRtl ? "إضافة تكلفة على الفاتورة" : "Add a cost to the invoice"}
      description={
        isRtl
          ? `اختر نوع التكلفة، ثم حدّد طريقة الدفع والمبلغ في بندها. تتوزع على ${toSystemDigits(itemsCount)} صنف تلقائياً.`
          : `Pick the cost type, then set payment and amount on its line. It is split across ${itemsCount} item(s).`
      }
    >
      <div className="flex flex-col gap-3" dir={isRtl ? "rtl" : "ltr"}>
        <div className="flex h-11 items-center gap-2.5 rounded-xl border border-border/80 bg-surface px-3.5 transition focus-within:border-primary/60 focus-within:ring-4 focus-within:ring-primary/10">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
            data-form-nav-skip
            role="combobox"
            aria-expanded
            aria-controls="purchase-cost-type-results"
            aria-autocomplete="list"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            placeholder={isRtl ? "ابحث عن نوع التكلفة… (شحن، تنزيل، جمارك)" : "Search cost type…"}
            aria-label={isRtl ? "ابحث عن نوع التكلفة" : "Search cost type"}
            className="h-full min-w-0 flex-1 truncate bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/80"
          />
        </div>

        <div
          ref={listRef}
          id="purchase-cost-type-results"
          role="listbox"
          className="max-h-[min(55vh,22rem)] overflow-y-auto overscroll-contain rounded-xl border border-border/70 bg-surface p-1 custom-scrollbar"
        >
          {results.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <p className="text-sm font-semibold text-foreground">
                {isRtl ? "لا يوجد نوع تكلفة مطابق" : "No matching cost type"}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {isRtl ? "جرّب اسماً آخر." : "Try another name."}
              </p>
            </div>
          ) : (
            results.map((type, index) => {
              const used = usedTypeIds?.has(type.id);
              const active = index === activeIndex;
              return (
                <button
                  key={type.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-index={index}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(type)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start transition",
                    active ? "bg-primary/10 ring-1 ring-primary/25" : "hover:bg-muted/60",
                  )}
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                    <Truck className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {landedCostTypeLabel(type, isRtl)}
                    </span>
                    <span className="block text-[10px] text-muted-foreground">
                      {isRtl
                        ? "تكلفة واحدة موزعة على كل الأصناف"
                        : "One cost split across all items"}
                    </span>
                  </span>
                  {used && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <Check className="size-3" />
                      {isRtl ? "مضافة" : "Added"}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
