import { formatAmountNumber } from "@/lib/format-preferences";
import { useEffect, useMemo, useRef, useState } from "react";
import { Fuel, Wand2, ChevronDown, HardHat } from "lucide-react";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import { ProductPicker } from "@/components/products/product-picker";
import {
  useFuelProducts,
  useMillingCostsSettings,
  pickDefaultFuel,
  roundQty,
} from "@/hooks/use-milling-costs-settings";
import { cn } from "@/lib/utils";

export interface MillingOperationCostInput {
  dieselProductId: string;
  dieselQuantity: string;
  directLaborCost: string;
}

const EMPTY_COSTS: MillingOperationCostInput = {
  dieselProductId: "",
  dieselQuantity: "",
  directLaborCost: "",
};

const fmt = (value: number, digits = 9) => formatAmountNumber(value, { maxDecimals: digits });

/**
 * بطاقة تكاليف تشغيل الطحن — بنفس أسلوب بطاقة «أجور الخدمة» في سند الاستلام:
 * حقلان فقط (الديزل + أجور العمالة) يُعبآن تلقائياً ويبقيان قابلين للتعديل.
 *
 * - صنف الديزل يُختار تلقائياً (الافتراضي في الإعدادات ← الوحيد ← الأعلى رصيداً).
 * - كمية الديزل = الأكياس المطحونة × معدل المنشأة (مثلاً 0.700 لتر/كيس)، وتتبع
 *   تغيّر الأكياس ما لم يعدّلها المستخدم يدوياً.
 * - أجور العمالة المباشرة = الأكياس المطحونة × أجر الكيس من الإعدادات (100) وتُرحّل إلى 5351.
 */
export function MillingOperationCosts({
  warehouseId,
  milledBags = 0,
  value = EMPTY_COSTS,
  onChange,
  mode = "milling",
  showLabor = true,
  followBags = true,
  unitWord = "كيس",
  title,
  subtitle,
  variant = "card",
  showBalance = true,
  hideCompactHeader = false,
}: {
  warehouseId: string;
  /** عدد أكياس الحبوب المطحونة في العملية الحالية — أساس الاحتساب التلقائي. */
  milledBags?: number;
  value?: MillingOperationCostInput;
  onChange: (value: MillingOperationCostInput) => void;
  /**
   * «production»: يقرأ معدل الديزل/الأجر الخاص بالإنتاج من الإعدادات بدل معدل الطحن.
   * البطاقة نفسها تُستخدم في شاشة تشغيلة الإنتاج لعرض الديزل في السلة كما في الطحن.
   */
  mode?: "milling" | "production";
  /** إخفاء حقل الأجور (الإنتاج يرحّل الأجور كسطر تكلفة مباشرة بطريقة سداد). */
  showLabor?: boolean;
  /** false في وضع التعديل: تُحفظ الكمية المحمّلة ولا تُعاد حسابها حتى يطلب المستخدم. */
  followBags?: boolean;
  /** كلمة الوحدة في المعادلة («كيس» للطحن، «وحدة» للإنتاج). */
  unitWord?: string;
  title?: string;
  subtitle?: string;
  /** «compact»: بندان أفقيان صغيران (الديزل ثم العمالة) لسلة الطحن. */
  variant?: "card" | "compact";
  /** إظهار رصيد الديزل في سطر البند المصغّر (الإنتاج يكتفي بسعر اللتر). */
  showBalance?: boolean;
  /** إخفاء سطر العنوان فوق البند المصغّر. */
  hideCompactHeader?: boolean;
}) {
  const { currencySymbol: currency } = useCompanyCurrency();
  const settings = useMillingCostsSettings();
  const fuel = useFuelProducts(warehouseId);
  const [pickerOpen, setPickerOpen] = useState(false);
  const qtyTouched = useRef(!followBags);
  const laborTouched = useRef(!followBags);
  /**
   * آخر قيمة أُرسلت للأب. التأثيرات الثلاثة قد تعمل في الدورة نفسها (تغيّر الأكياس
   * يغيّر كمية الديزل والأجور معاً)، وكل منها كان ينشر `value` القديمة فيمسح آخرها
   * ما كتبه الأول — لذلك كانت كمية الديزل لا تُعبّأ في شاشة الطحن. الآن كل تحديث
   * يُدمج فوق آخر قيمة مُرسلة.
   */
  const latestRef = useRef(value);
  latestRef.current = value;
  const emit = (patch: Partial<MillingOperationCostInput>) => {
    const next = { ...latestRef.current, ...patch };
    latestRef.current = next;
    onChange(next);
  };

  const enabled = settings.data?.enabled !== false;
  const ratePerBag =
    mode === "production"
      ? Math.max(0, settings.data?.productionFuelRatePerBag ?? 0)
      : settings.data?.autoCalculate
        ? (settings.data?.fuelRatePerBag ?? 0)
        : 0;
  /** أجر العامل لكل كيس مطحون (الافتراضي 100). */
  const laborPerBag =
    (mode === "production" ? settings.data?.productionLaborDefault : settings.data?.laborDefault) ??
    100;
  const autoLabor =
    milledBags > 0 && laborPerBag > 0 ? Math.round(milledBags * laborPerBag * 100) / 100 : 0;
  const defaultFuel = pickDefaultFuel(fuel.items, settings.data?.defaultDieselProductId);
  const selectedFuel = fuel.items.find((item) => item.id === value.dieselProductId);
  const autoQuantity = milledBags > 0 && ratePerBag > 0 ? roundQty(milledBags * ratePerBag) : 0;

  // 1) تعبئة القيم الافتراضية عند فتح العملية أو بعد إعادة ضبطها من الشاشة الأم.
  useEffect(() => {
    if (!enabled || !settings.isSuccess || value.dieselProductId || !defaultFuel) return;
    qtyTouched.current = !followBags;
    laborTouched.current = !followBags;
    emit({
      dieselProductId: defaultFuel.id,
      dieselQuantity: followBags
        ? autoQuantity > 0
          ? String(autoQuantity)
          : ""
        : value.dieselQuantity,
      directLaborCost: !showLabor
        ? ""
        : value.directLaborCost !== ""
          ? value.directLaborCost
          : autoLabor > 0 && followBags
            ? String(autoLabor)
            : "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, settings.isSuccess, value.dieselProductId, defaultFuel?.id]);

  // 2) الكمية تتبع عدد الأكياس تلقائياً ما لم تُعدَّل يدوياً.
  useEffect(() => {
    if (!value.dieselProductId || qtyTouched.current) return;
    const next = autoQuantity > 0 ? String(autoQuantity) : "";
    if (next !== value.dieselQuantity) emit({ dieselQuantity: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoQuantity, value.dieselProductId]);

  // 3) أجور العمالة تتبع عدد الأكياس (أكياس × أجر الكيس) ما لم تُعدَّل يدوياً.
  useEffect(() => {
    if (!showLabor || !enabled || !settings.isSuccess || laborTouched.current) return;
    const next = autoLabor > 0 ? String(autoLabor) : "";
    if (next !== value.directLaborCost) emit({ directLaborCost: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLabor, enabled, settings.isSuccess]);

  const quantity = Number(value.dieselQuantity) || 0;
  const labor = showLabor ? Number(value.directLaborCost) || 0 : 0;
  const dieselCost = selectedFuel ? Math.round(selectedFuel.price * quantity * 100) / 100 : 0;
  const total = dieselCost + labor;
  const fuelShort = Boolean(selectedFuel && quantity > selectedFuel.balanceKg + 0.0005);
  const isAutoQty = !qtyTouched.current && autoQuantity > 0 && quantity === autoQuantity;
  const unit = selectedFuel?.baseUnit || "لتر";
  const showPicker = pickerOpen || (!value.dieselProductId && fuel.items.length > 0);

  const summary = useMemo(() => `${fmt(total)} ${currency}`.trim(), [total, currency]);

  if (!enabled) return null;

  if (variant === "compact") {
    const rowClass =
      "relative flex items-center gap-2 rounded-xl border border-border/70 bg-surface px-2.5 py-1.5 shadow-2xs";
    return (
      <div className="space-y-1.5">
        {!hideCompactHeader && (
          <div className="flex items-center justify-between px-0.5 text-[10.5px] font-semibold text-muted-foreground">
            <span>{title ?? "تكاليف التشغيل"}</span>
            <span className="font-mono tabular-nums text-foreground">{summary}</span>
          </div>
        )}

        {/* بند الديزل: الصنف وسعر اللتر، الكمية، الإجمالي */}
        <div className={cn(rowClass, fuelShort && "border-destructive/40")}>
          <span
            aria-hidden
            className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-amber-500/80"
          />
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-amber-500/12 text-amber-600 ring-1 ring-amber-500/20 dark:text-amber-400">
            <Fuel className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setPickerOpen((open) => !open)}
              disabled={fuel.items.length <= 1}
              className="flex max-w-full items-center gap-0.5 truncate text-start text-xs font-bold text-foreground enabled:cursor-pointer enabled:hover:text-primary"
              title={fuel.items.length > 1 ? "تغيير صنف الديزل" : undefined}
            >
              <span className="truncate">{selectedFuel?.nameAr ?? "الديزل"}</span>
              {fuel.items.length > 1 && <ChevronDown className="size-3 shrink-0" />}
            </button>
            <span className="block truncate text-[10px] tabular-nums text-muted-foreground">
              {selectedFuel ? `${fmt(selectedFuel.price)} / ${unit}` : "—"}
              {selectedFuel && showBalance ? ` · الرصيد ${fmt(selectedFuel.balanceKg, 3)}` : ""}
            </span>
          </div>
          <div className="relative w-[4.5rem] shrink-0">
            <QuantityInput
              id="milling-diesel-quantity"
              value={value.dieselQuantity === "" ? null : Number(value.dieselQuantity)}
              onValueChange={(next) => {
                qtyTouched.current = true;
                emit({ dieselQuantity: next == null ? "" : String(next) });
              }}
              decimals={3}
              min={0}
              placeholder={unit}
              disabled={!value.dieselProductId}
              aria-label="كمية الديزل المصروفة"
              className={cn(
                "h-8 rounded-lg border-border/80 bg-background px-1.5 text-center text-xs font-bold",
                fuelShort && "border-destructive/60 text-destructive",
              )}
            />
            {isAutoQty ? (
              <span className="pointer-events-none absolute -top-2 end-1 inline-flex items-center gap-0.5 rounded-full bg-primary px-1 text-[8.5px] font-bold leading-[14px] text-primary-foreground">
                <Wand2 className="size-2" /> تلقائي
              </span>
            ) : ratePerBag > 0 && milledBags > 0 ? (
              <button
                type="button"
                onClick={() => {
                  qtyTouched.current = false;
                  emit({ dieselQuantity: String(autoQuantity) });
                }}
                className="absolute -top-2 end-1 inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-muted px-1 text-[8.5px] font-bold leading-[14px] text-muted-foreground ring-1 ring-border hover:text-primary"
                title={`${fmt(milledBags, 3)} ${unitWord} × ${fmt(ratePerBag, 3)} = ${fmt(autoQuantity, 3)} ${unit}`}
              >
                <Wand2 className="size-2" /> {fmt(autoQuantity, 3)}
              </button>
            ) : null}
          </div>
          <span className="w-16 shrink-0 text-end font-mono text-xs font-black tabular-nums text-foreground">
            {fmt(dieselCost)}
          </span>
        </div>

        {showLabor && (
          <div className={rowClass}>
            <span
              aria-hidden
              className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-sky-500/80"
            />
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-sky-500/12 text-sky-600 ring-1 ring-sky-500/20 dark:text-sky-400">
              <HardHat className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <span className="block truncate text-xs font-bold text-foreground">
                أجور العمال المباشرة
              </span>
              {autoLabor > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    laborTouched.current = false;
                    emit({ directLaborCost: String(autoLabor) });
                  }}
                  className="block cursor-pointer truncate text-[10px] tabular-nums text-muted-foreground hover:text-primary"
                  title="إعادة الاحتساب التلقائي"
                >
                  {fmt(milledBags, 3)} {unitWord} × {fmt(laborPerBag)}
                </button>
              ) : (
                <span className="block text-[10px] text-muted-foreground">تُرحّل لتكلفة الطحن</span>
              )}
            </div>
            <AmountInput
              value={value.directLaborCost === "" ? null : Number(value.directLaborCost)}
              onValueChange={(next) => {
                laborTouched.current = true;
                emit({ directLaborCost: next == null ? "" : String(next) });
              }}
              min={0}
              currencySymbol=""
              showInWords={false}
              placeholder="0"
              aria-label="أجور عمال الطحن المباشرة"
              className="h-8 w-[6.5rem] shrink-0 rounded-lg border-border/80 bg-background text-xs font-black text-primary"
            />
          </div>
        )}

        {showPicker && fuel.items.length > 1 && (
          <ProductPicker
            value={value.dieselProductId}
            items={fuel.items}
            classes={["RAW_MATERIAL"]}
            loading={fuel.isLoading}
            onChange={(item) => {
              setPickerOpen(false);
              emit({ dieselProductId: item.id });
            }}
            placeholder="اختر صنف الديزل…"
            ariaLabel="صنف الديزل المصروف للطحن"
            showBalance
            nextFocusId="milling-diesel-quantity"
          />
        )}
        {fuel.isSuccess && fuel.items.length === 0 && (
          <p className="text-[10.5px] font-semibold text-destructive">
            لا يوجد صنف ديزل مخزني — أضف صنفاً باسم «ديزل» بدور مادة أولية.
          </p>
        )}
        {fuelShort && (
          <p className="text-[10.5px] font-semibold text-destructive">
            الكمية أعلى من رصيد الديزل ({fmt(selectedFuel?.balanceKg ?? 0, 3)} {unit}).
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-3.5 space-y-3 shadow-2xs dark:border-primary/30 dark:bg-primary/[0.08]">
      {/* الترويسة */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="inline-flex size-7 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary shadow-xs">
            <Fuel className="size-4" />
          </div>
          <div className="min-w-0">
            <span className="block truncate text-xs font-bold text-foreground">
              {title ?? "تكاليف التشغيل"}
            </span>
            <span className="text-[10px] font-semibold text-primary">
              {subtitle ?? (showLabor ? "ديزل + أجور عمالة مباشرة" : "ديزل مصروف من المخزون")}
            </span>
          </div>
        </div>
        <div className="shrink-0 rounded-lg border border-border/60 bg-background/80 px-2.5 py-1 text-xs font-semibold text-muted-foreground">
          الإجمالي: <strong className="tabular-nums text-foreground">{summary}</strong>
        </div>
      </div>

      {/* الحقلان */}
      <div className={cn("grid gap-2.5", showLabor ? "grid-cols-2" : "grid-cols-1")}>
        <div>
          <label
            htmlFor="milling-diesel-quantity"
            className="mb-1 flex items-center justify-between text-[11px] font-semibold text-muted-foreground"
          >
            <span>الديزل ({unit})</span>
            {isAutoQty && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 text-[9px] font-bold text-primary">
                <Wand2 className="size-2.5" /> تلقائي
              </span>
            )}
          </label>
          <QuantityInput
            id="milling-diesel-quantity"
            value={value.dieselQuantity === "" ? null : Number(value.dieselQuantity)}
            onValueChange={(next) => {
              qtyTouched.current = true;
              emit({ dieselQuantity: next == null ? "" : String(next) });
            }}
            decimals={3}
            min={0}
            placeholder="0"
            disabled={!value.dieselProductId}
            aria-label="كمية الديزل المصروفة"
            className={cn(
              "h-9 rounded-xl border-border/80 bg-background text-sm font-bold",
              fuelShort && "border-destructive/60 text-destructive",
            )}
          />
        </div>
        {showLabor && (
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              أجور العمالة المباشرة
            </label>
            <AmountInput
              value={value.directLaborCost === "" ? null : Number(value.directLaborCost)}
              onValueChange={(next) => {
                laborTouched.current = true;
                emit({ directLaborCost: next == null ? "" : String(next) });
              }}
              min={0}
              currencySymbol=""
              showInWords={false}
              placeholder="0.00"
              aria-label="أجور عمال الطحن المباشرة"
              className="h-9 rounded-xl border-border/80 bg-background text-sm font-bold text-primary"
            />
            {autoLabor > 0 && (
              <button
                type="button"
                onClick={() => {
                  laborTouched.current = false;
                  emit({ directLaborCost: String(autoLabor) });
                }}
                className="mt-1 block cursor-pointer text-[10px] tabular-nums text-muted-foreground hover:text-primary"
                title="إعادة الاحتساب التلقائي"
              >
                {fmt(milledBags, 3)} {unitWord} × {fmt(laborPerBag)} = {fmt(autoLabor)}
              </button>
            )}
          </div>
        )}
      </div>

      {/* سطر الصنف والمعادلة — مختصر */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        {selectedFuel ? (
          <button
            type="button"
            onClick={() => setPickerOpen((open) => !open)}
            className="inline-flex items-center gap-1 font-semibold hover:text-foreground cursor-pointer"
          >
            <span>
              {selectedFuel.nameAr} · الرصيد {fmt(selectedFuel.balanceKg, 3)} {unit}
            </span>
            {fuel.items.length > 1 && <ChevronDown className="size-3" />}
          </button>
        ) : (
          <span />
        )}
        {ratePerBag > 0 && milledBags > 0 && (
          <button
            type="button"
            onClick={() => {
              qtyTouched.current = false;
              emit({ dieselQuantity: String(autoQuantity) });
            }}
            className="tabular-nums hover:text-primary cursor-pointer"
            title="إعادة الاحتساب التلقائي"
          >
            {fmt(milledBags, 3)} {unitWord} × {fmt(ratePerBag, 3)} = {fmt(autoQuantity, 3)} {unit}
          </button>
        )}
      </div>

      {showPicker && fuel.items.length > 1 && (
        <ProductPicker
          value={value.dieselProductId}
          items={fuel.items}
          classes={["RAW_MATERIAL"]}
          loading={fuel.isLoading}
          onChange={(item) => {
            setPickerOpen(false);
            emit({ dieselProductId: item.id });
          }}
          placeholder="اختر صنف الديزل…"
          ariaLabel="صنف الديزل المصروف للطحن"
          showBalance
          nextFocusId="milling-diesel-quantity"
        />
      )}

      {fuel.isSuccess && fuel.items.length === 0 && (
        <p className="text-[11px] font-semibold text-destructive">
          لا يوجد صنف ديزل مخزني. أضف صنفاً باسم «ديزل» بدور مادة أولية ومخزني للمنشأة.
        </p>
      )}
      {fuelShort && (
        <p className="text-[11px] font-semibold text-destructive">
          الكمية أعلى من رصيد الديزل في هذا المستودع ({fmt(selectedFuel?.balanceKg ?? 0, 3)} {unit}
          ).
        </p>
      )}
    </div>
  );
}
