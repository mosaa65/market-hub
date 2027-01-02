import { withCurrencySymbol } from "@/lib/format";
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
import {
  MillingChargeLine,
  ChargeBadge,
  ChargeValue,
  ChargeUnitChip,
  ChargeSubLines,
  ChargeSubLine,
  ChargeSubValue,
  CHARGE_INPUT_CLASS as ROW_INPUT_CLASS,
} from "@/components/milling/milling-charge-row";
import { CustodyGrainAvatar } from "@/components/milling/custody-grain-visual";
import { calculateDirectLaborCost } from "@/lib/milling/labor-cost";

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

const fmt = (value: number, digits?: number) => formatAmountNumber(value, { maxDecimals: digits });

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
  fuelUnits,
  fuelUnitWord,
  value = EMPTY_COSTS,
  onChange,
  mode = "milling",
  showLabor = true,
  followBags = true,
  unitWord = "كيس",
  laborUnits,
  laborUnitWord,
  title,
  subtitle,
  variant = "card",
  showBalance = true,
  hideCompactHeader = false,
  hint,
  breakdown,
  startIndex = 1,
  onTotalsChange,
}: {
  warehouseId: string;
  /** عدد أكياس الحبوب المطحونة في العملية الحالية — أساس الاحتساب التلقائي. */
  milledBags?: number;
  /**
   * أساس الديزل بالأكياس المرجعية (مثلاً 50 كجم): كيس 25 كجم = 0.5 وكيس 10 كجم = 0.2.
   * إن لم يُمرَّر يُستخدم عدد الأكياس الفعلي (milledBags).
   */
  fuelUnits?: number;
  /** كلمة وحدة أساس الديزل في المعادلة (مثلاً «كيس 50 كجم»). */
  fuelUnitWord?: string;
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
  /** عدد الأكياس المرجعية (50 كجم) لاحتساب أجور العمالة. */
  laborUnits?: number;
  /** وصف وحدة أجر العمالة، افتراضياً كيس 50 كجم. */
  laborUnitWord?: string;
  title?: string;
  subtitle?: string;
  /**
   * «rows»: صفّا بنود (الديزل ثم العمالة) داخل حاوية «الأجور وتكاليف التشغيل» في شاشة الطحن،
   *          مع توزيع الديزل على الحبوب ظاهراً تحت بند الديزل.
   * «inline»: بطاقة ديزل فاخرة بسطر واحد لسلة تشغيلة الإنتاج — الكمية والسعر
   * والإجمالي محسوبة داخل حقل واحد (الأجور هنا تُرحّل كتكلفة مباشرة لا تظهر).
   */
  variant?: "card" | "rows" | "inline";
  /** Hide the available fuel balance in compact mode, for production-order costing. */
  showBalance?: boolean;
  /** Hide the compact group heading when embedded inside another basket. */
  hideCompactHeader?: boolean;
  /** نص صغير بجانب عنوان البند المختصر (أساس الاحتساب مثلاً). */
  hint?: string;
  /**
   * «inline» فقط: حصص المواد من أساس الديزل (مثلاً أكياس 10/25/50 كجم) — تُوزَّع
   * عليها الكمية الفعلية ويُعرض لكل حصة لتراتها وتكلفتها في «عرض المزيد».
   */
  breakdown?: { key: string; label: string; detail?: string; units: number }[];
  /** «rows»: رقم أول بند في جدول الأجور (بعد بند أجور الطحن). */
  startIndex?: number;
  /** يبلّغ الأب بتكلفة الديزل والعمالة لعرضها في تذييل جدول البنود. */
  onTotalsChange?: (totals: { diesel: number; labor: number }) => void;
}) {
  const { currencySymbol: currency } = useCompanyCurrency();
  const settings = useMillingCostsSettings();
  const fuel = useFuelProducts(warehouseId);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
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
  /** أجر العامل لكل كيس مرجعي 50 كجم (الافتراضي 100). */
  const laborPerBag =
    (mode === "production" ? settings.data?.productionLaborDefault : settings.data?.laborDefault) ??
    100;
  const laborBasisUnits = Math.max(0, laborUnits ?? fuelUnits ?? milledBags);
  const laborBasisWord = laborUnitWord ?? fuelUnitWord ?? unitWord;
  const autoLabor = calculateDirectLaborCost(laborBasisUnits, laborPerBag);
  const defaultFuel = pickDefaultFuel(fuel.items, settings.data?.defaultDieselProductId);
  const selectedFuel = fuel.items.find((item) => item.id === value.dieselProductId);
  const fuelBasis = Math.max(0, fuelUnits ?? milledBags);
  const fuelWord = fuelUnitWord ?? unitWord;
  const autoQuantity = fuelBasis > 0 && ratePerBag > 0 ? roundQty(fuelBasis * ratePerBag) : 0;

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

  const summary = useMemo(
    () => `${withCurrencySymbol(fmt(total), currency)}`.trim(),
    [total, currency],
  );

  const totalsRef = useRef(onTotalsChange);
  totalsRef.current = onTotalsChange;
  useEffect(() => {
    totalsRef.current?.({ diesel: enabled ? dieselCost : 0, labor: enabled ? labor : 0 });
  }, [dieselCost, labor, enabled]);

  // توزيع الكمية الفعلية (تلقائية أو يدوية) على المواد بنسبة حصة كل منها من الأساس.
  // آخر سطر يأخذ الباقي حتى يساوي مجموع اللترات والتكلفة الإجمالي المعروض حرفياً.
  const breakdownRows = useMemo(
    () => splitDieselBreakdown(breakdown, quantity, dieselCost),
    [breakdown, quantity, dieselCost],
  );
  const breakdownPanel =
    breakdownRows.length > 0 ? (
      <DieselBreakdownPanel
        rows={breakdownRows}
        open={detailsOpen}
        onToggle={() => setDetailsOpen((open) => !open)}
        quantity={quantity}
        total={dieselCost}
        unit={unit}
        currency={currency}
        basisUnits={fuelBasis}
        basisWord={fuelWord}
        ratePerUnit={isAutoQty ? ratePerBag : undefined}
        unitPrice={selectedFuel?.price}
      />
    ) : null;

  if (!enabled) return null;

  if (variant === "inline") {
    const canPickFuel = fuel.items.length > 1;
    const canRecalc = ratePerBag > 0 && fuelBasis > 0;
    const recalcTitle = `${fmt(fuelBasis, 3)} ${fuelWord} × ${fmt(ratePerBag, 3)} = ${fmt(autoQuantity, 3)} ${unit}`;
    const noFuel = fuel.isSuccess && fuel.items.length === 0;
    const price = selectedFuel?.price ?? 0;
    return (
      <div
        className={cn(
          "relative overflow-hidden rounded-2xl border bg-gradient-to-br from-amber-500/[0.07] via-card to-card shadow-2xs transition",
          fuelShort ? "border-destructive/40" : "border-amber-500/25",
        )}
      >
        {/* أيقونة شفافة خلفية — نفس لمسة حاويات المطحنة */}
        <Fuel
          aria-hidden
          className="pointer-events-none absolute -bottom-3 -left-2 size-16 rotate-[-12deg] text-amber-500/[0.07]"
          strokeWidth={1.5}
        />

        <div className="relative flex items-stretch gap-2.5 p-2.5">
          {/* الأيقونة يمين الحاوية بكامل ارتفاعها */}
          <span className="grid w-10 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-600 ring-1 ring-amber-500/25 dark:text-amber-400">
            <Fuel className="size-5" strokeWidth={2} />
          </span>

          <div className="min-w-0 flex-1 space-y-1.5">
            {/* الاسم + شارة الاحتساب */}
            <div className="flex min-w-0 items-center gap-1.5">
              {canPickFuel ? (
                <button
                  type="button"
                  onClick={() => setPickerOpen((open) => !open)}
                  aria-expanded={showPicker}
                  className="flex min-w-0 cursor-pointer items-center gap-0.5 rounded text-[12.5px] font-bold text-foreground transition hover:text-primary"
                  title="تغيير صنف الديزل"
                >
                  <span className="truncate">{selectedFuel?.nameAr ?? title ?? "الديزل"}</span>
                  <ChevronDown
                    className={cn("size-3 shrink-0 transition", showPicker && "rotate-180")}
                  />
                </button>
              ) : (
                <span className="truncate text-[12.5px] font-bold text-foreground">
                  {noFuel ? "لا يوجد صنف ديزل" : (selectedFuel?.nameAr ?? title ?? "الديزل")}
                </span>
              )}
              <span className="ms-auto flex shrink-0 items-center gap-1">
                {canRecalc &&
                  (isAutoQty ? (
                    <span
                      className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold text-primary"
                      title={recalcTitle}
                    >
                      <Wand2 className="size-2.5" />
                      تلقائي
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        qtyTouched.current = false;
                        emit({ dieselQuantity: String(autoQuantity) });
                      }}
                      className="inline-flex cursor-pointer items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9px] font-bold text-primary transition hover:bg-primary/10"
                      title={`إعادة الاحتساب: ${recalcTitle}`}
                    >
                      <Wand2 className="size-2.5" />
                      احتساب
                    </button>
                  ))}
              </span>
            </div>

            {/* حقل ذكي واحد: الكمية لتر × سعر اللتر = الإجمالي — كل المبالغ في مكان واحد */}
            <div
              className={cn(
                "flex h-10 items-center gap-1 rounded-xl border bg-background/90 ps-1 pe-2.5 transition focus-within:border-amber-500/60 focus-within:ring-2 focus-within:ring-amber-500/15",
                fuelShort ? "border-destructive/50" : "border-border/80",
              )}
            >
              <QuantityInput
                id="milling-diesel-quantity"
                value={value.dieselQuantity === "" ? null : Number(value.dieselQuantity)}
                onValueChange={(next) => {
                  const current = value.dieselQuantity === "" ? null : Number(value.dieselQuantity);
                  if (next === current) return;
                  qtyTouched.current = true;
                  emit({ dieselQuantity: next == null ? "" : String(next) });
                }}
                decimals={3}
                min={0}
                placeholder="0"
                disabled={!value.dieselProductId}
                aria-label={`كمية الديزل المصروفة (${unit})`}
                containerClassName="w-[4.25rem] shrink-0"
                className={cn(
                  "h-8 w-full rounded-lg border-0 bg-transparent px-1 text-center font-mono text-[13px] font-bold tabular-nums shadow-none outline-none focus-visible:ring-0",
                  fuelShort && "text-destructive",
                )}
              />
              <span className="shrink-0 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                {unit}
              </span>
              <span className="shrink-0 px-0.5 text-[11px] text-muted-foreground/60">×</span>
              <span className="min-w-0 truncate font-mono text-[11px] font-semibold tabular-nums text-muted-foreground">
                {selectedFuel ? fmt(price) : "—"}
              </span>
              <span className="ms-auto flex shrink-0 items-baseline gap-1 border-s border-border/70 ps-2">
                <span className="font-mono text-[13.5px] font-extrabold tabular-nums text-foreground">
                  {fmt(dieselCost)}
                </span>
                <span className="text-[9.5px] font-semibold text-muted-foreground">{currency}</span>
              </span>
            </div>
          </div>
        </div>

        {showPicker && canPickFuel && (
          <div className="relative px-2.5 pb-2.5">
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
              ariaLabel="صنف الديزل المصروف للتشغيلة"
              showBalance={showBalance}
              nextFocusId="milling-diesel-quantity"
            />
          </div>
        )}

        {fuelShort && (
          <p className="relative px-2.5 pb-2 text-[10px] font-semibold text-destructive">
            الكمية أعلى من رصيد الديزل ({fmt(selectedFuel?.balanceKg ?? 0, 3)} {unit}).
          </p>
        )}

        {/* عرض المزيد: توزيع اللترات وتكلفتها على المواد/أحجام الأكياس */}
        {breakdownPanel}
      </div>
    );
  }

  if (variant === "rows") {
    const canPickFuel = fuel.items.length > 1;
    const canRecalc = ratePerBag > 0 && fuelBasis > 0;
    const noFuel = fuel.isSuccess && fuel.items.length === 0;
    const laborIsAuto = autoLabor > 0 && labor === autoLabor;
    const fuelPrice = selectedFuel?.price ?? 0;
    const basisTotal = breakdownRows.reduce((sum, row) => sum + row.units, 0);
    const laborRate =
      laborBasisUnits > 0 ? Math.round((labor / laborBasisUnits) * 100) / 100 : laborPerBag;
    const laborIndex = startIndex + 1;
    return (
      <>
        {/* الديزل: بند داخلي بأعمدة البنود — الكمية تتبع الحبوب تلقائياً وتُعدَّل يدوياً */}
        <MillingChargeLine
          index={startIndex}
          tone="amber"
          icon={<Fuel />}
          invalid={fuelShort}
          title={noFuel ? "لا يوجد صنف ديزل" : (selectedFuel?.nameAr ?? title ?? "الديزل")}
          titleSuffix={
            canPickFuel ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setPickerOpen((open) => !open)}
                aria-expanded={showPicker}
                className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-primary"
                title="تغيير صنف الديزل"
                aria-label="تغيير صنف الديزل"
              >
                <ChevronDown className={cn("size-3 transition", showPicker && "rotate-180")} />
              </button>
            ) : null
          }
          badges={
            <>
              <ChargeBadge tone="amber">تكلفة داخلية</ChargeBadge>
              {canRecalc && isAutoQty ? (
                <ChargeBadge tone="amber">
                  <Wand2 />
                  تلقائي
                </ChargeBadge>
              ) : null}
            </>
          }
          meta={
            <>
              {selectedFuel && showBalance ? (
                <span className={cn("tabular-nums", fuelShort && "font-bold text-destructive")}>
                  الرصيد {fmt(selectedFuel.balanceKg, 3)} {unit}
                  {fuelShort ? " — أقل من المطلوب" : ""}
                </span>
              ) : null}
              {breakdownRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDetailsOpen((open) => !open)}
                  aria-expanded={detailsOpen}
                  aria-controls="milling-diesel-distribution"
                  className={cn(
                    "inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full border px-1.5 text-[9.5px] font-bold leading-4 transition",
                    detailsOpen
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200"
                      : "border-border/80 text-muted-foreground hover:border-amber-500/40 hover:text-amber-700 dark:hover:text-amber-300",
                  )}
                >
                  {detailsOpen ? "إخفاء التفاصيل" : `التفاصيل (${breakdownRows.length})`}
                  <ChevronDown
                    className={cn("size-2.5 transition-transform", detailsOpen && "rotate-180")}
                  />
                </button>
              )}
            </>
          }
          unit={
            <ChargeUnitChip label={unit} hint={`وحدة صرف ${selectedFuel?.nameAr ?? "الديزل"}`} />
          }
          quantity={
            <QuantityInput
              id="milling-diesel-quantity"
              value={value.dieselQuantity === "" ? null : Number(value.dieselQuantity)}
              onValueChange={(next) => {
                const current = value.dieselQuantity === "" ? null : Number(value.dieselQuantity);
                // الخروج من الحقل يُعيد إرسال القيمة نفسها — لا نعتبره تعديلاً يدوياً.
                if (next === current) return;
                qtyTouched.current = true;
                emit({ dieselQuantity: next == null ? "" : String(next) });
              }}
              decimals={3}
              min={0}
              placeholder="0"
              disabled={!value.dieselProductId}
              aria-label={`كمية الديزل المصروفة (${unit})`}
              className={cn(ROW_INPUT_CLASS, fuelShort && "border-destructive/60 text-destructive")}
            />
          }
          price={
            <ChargeValue title={`سعر ${unit}`} muted={!selectedFuel}>
              {selectedFuel ? fmt(fuelPrice) : "—"}
            </ChargeValue>
          }
          total={fmt(dieselCost)}
          totalCaption={currency}
          action={
            canRecalc && !isAutoQty ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => {
                  qtyTouched.current = false;
                  emit({ dieselQuantity: String(autoQuantity) });
                }}
                className="grid size-7 cursor-pointer place-items-center rounded-full text-amber-600 transition hover:bg-amber-500/10 dark:text-amber-400"
                title={`إعادة الاحتساب تلقائياً: ${fmt(fuelBasis, 3)} ${fuelWord} × ${fmt(ratePerBag, 3)} = ${fmt(autoQuantity, 3)} ${unit}`}
                aria-label="إعادة احتساب الديزل تلقائياً"
              >
                <Wand2 className="size-3.5" />
              </button>
            ) : null
          }
        >
          {showPicker && canPickFuel && (
            <div className="mt-2 md:mx-2 md:mb-2.5 md:mt-0">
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
                showBalance={showBalance}
                nextFocusId="milling-diesel-quantity"
              />
            </div>
          )}

          {/* تفاصيل البند: حصة كل حبوب من ديزل هذه الطحنة — مخفية حتى يطلبها المستخدم */}
          {detailsOpen && breakdownRows.length > 0 && (
            <div id="milling-diesel-distribution">
              <ChargeSubLines tone="amber">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 bg-amber-500/[0.06] px-3 py-1.5 text-[10.5px]">
                  <span className="font-bold text-amber-800 dark:text-amber-200">
                    توزيع استهلاك الديزل على الحبوب
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    حسب الأساس: {fuelWord}
                    {isAutoQty && ratePerBag > 0 ? ` · ${fmt(ratePerBag, 3)} ${unit} لكل كيس` : ""}
                  </span>
                </div>
                {breakdownRows.map((row, i) => (
                  <ChargeSubLine
                    key={row.key}
                    number={`${startIndex}.${i + 1}`}
                    avatar={<CustodyGrainAvatar size="xs" active />}
                    title={row.label}
                    detail={row.detail}
                    unit={<ChargeSubValue unit="كيس">{fmt(row.units, 3)}</ChargeSubValue>}
                    quantity={<ChargeSubValue unit={unit}>{fmt(row.liters, 3)}</ChargeSubValue>}
                    price={<ChargeSubValue>{selectedFuel ? fmt(fuelPrice) : "—"}</ChargeSubValue>}
                    total={fmt(row.cost)}
                    share={basisTotal > 0 ? (row.units / basisTotal) * 100 : 0}
                  />
                ))}
                {breakdownRows.length > 1 && (
                  <ChargeSubLine
                    number="Σ"
                    strong
                    avatar={
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-300">
                        <Fuel className="size-3.5" />
                      </span>
                    }
                    title="إجمالي ديزل الطحنة"
                    shareLabel="مغطّى"
                    unit={<ChargeSubValue unit="كيس">{fmt(basisTotal, 3)}</ChargeSubValue>}
                    quantity={<ChargeSubValue unit={unit}>{fmt(quantity, 3)}</ChargeSubValue>}
                    price={<ChargeSubValue>{selectedFuel ? fmt(fuelPrice) : "—"}</ChargeSubValue>}
                    total={fmt(dieselCost)}
                    share={100}
                  />
                )}
              </ChargeSubLines>
            </div>
          )}
        </MillingChargeLine>

        {showLabor && (
          <MillingChargeLine
            index={laborIndex}
            tone="sky"
            icon={<HardHat />}
            title="أجور العمالة المباشرة"
            badges={
              <>
                <ChargeBadge tone="sky">تكلفة داخلية</ChargeBadge>
                {laborIsAuto && (
                  <ChargeBadge tone="sky">
                    <Wand2 />
                    تلقائي
                  </ChargeBadge>
                )}
              </>
            }
            meta={<span className="truncate">تُرحّل إلى تكلفة الطحن</span>}
            unit={<ChargeUnitChip label={laborBasisWord} hint={`الأجر لكل ${laborBasisWord}`} />}
            quantity={
              <ChargeValue
                unit={laborBasisWord}
                title="أكياس 50 كجم مكافئة"
                muted={!(laborBasisUnits > 0)}
              >
                {fmt(laborBasisUnits, 3)}
              </ChargeValue>
            }
            price={
              <AmountInput
                value={laborBasisUnits > 0 || labor > 0 ? laborRate : null}

                onValueChange={(next) => {
                  if (next === laborRate) return;
                  laborTouched.current = true;
                  emit({
                    directLaborCost:
                      next == null ? "" : String(calculateDirectLaborCost(laborBasisUnits, next)),
                  });
                }}
                min={0}
                currencySymbol=""
                showInWords={false}
                placeholder={fmt(laborPerBag)}
                id="milling-direct-labor"
                data-form-nav
                disabled={!(laborBasisUnits > 0)}
                aria-label={`أجر العامل لكل ${laborBasisWord}`}
                className={ROW_INPUT_CLASS}
              />
            }
            total={fmt(labor)}
            totalCaption={currency}
            action={
              autoLabor > 0 && !laborIsAuto ? (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => {
                    laborTouched.current = false;
                    emit({ directLaborCost: String(autoLabor) });
                  }}
                  className="grid size-7 cursor-pointer place-items-center rounded-full text-sky-600 transition hover:bg-sky-500/10 dark:text-sky-400"
                  title={`إعادة الاحتساب التلقائي (${fmt(laborBasisUnits, 3)} ${laborBasisWord} × ${fmt(laborPerBag)} = ${fmt(autoLabor)})`}

                  aria-label="إعادة احتساب أجور العمالة"
                >
                  <Wand2 className="size-3.5" />
                </button>
              ) : null
            }
          />
        )}
      </>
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
              const current = value.dieselQuantity === "" ? null : Number(value.dieselQuantity);
              if (next === current) return;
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
                const current = value.directLaborCost === "" ? null : Number(value.directLaborCost);
                if (next === current) return;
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
                {fmt(laborBasisUnits, 3)} {laborBasisWord} × {fmt(laborPerBag)} = {fmt(autoLabor)}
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
        {ratePerBag > 0 && fuelBasis > 0 && (
          <button
            type="button"
            onClick={() => {
              qtyTouched.current = false;
              emit({ dieselQuantity: String(autoQuantity) });
            }}
            className="tabular-nums hover:text-primary cursor-pointer"
            title="إعادة الاحتساب التلقائي"
          >
            {fmt(fuelBasis, 3)} {fuelWord} × {fmt(ratePerBag, 3)} = {fmt(autoQuantity, 3)} {unit}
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

interface DieselBreakdownRow {
  key: string;
  label: string;
  detail?: string;
  units: number;
  liters: number;
  cost: number;
}

/**
 * يوزّع كمية الديزل الفعلية وتكلفتها على حصص الأساس (أصناف/أحجام أكياس) بالتناسب.
 * السطر الأخير يأخذ فرق التقريب، فيطابق المجموع الكمية والتكلفة المعروضة بالضبط.
 */
export function splitDieselBreakdown(
  breakdown: { key: string; label: string; detail?: string; units: number }[] | undefined,
  quantity: number,
  totalCost: number,
): DieselBreakdownRow[] {
  const rows = (breakdown ?? []).filter((row) => row.units > 0);
  const basis = rows.reduce((sum, row) => sum + row.units, 0);
  if (rows.length === 0 || !(basis > 0) || !(quantity > 0)) return [];
  let litersLeft = roundQty(quantity);
  let costLeft = Math.round(totalCost * 100) / 100;
  return rows.map((row, index) => {
    const last = index === rows.length - 1;
    const liters = last ? litersLeft : roundQty((quantity * row.units) / basis);
    const cost = last ? costLeft : Math.round(((totalCost * row.units) / basis) * 100) / 100;
    litersLeft = roundQty(litersLeft - liters);
    costLeft = Math.round((costLeft - cost) * 100) / 100;
    return { ...row, liters, cost };
  });
}

function DieselBreakdownPanel({
  rows,
  open,
  onToggle,
  quantity,
  total,
  unit,
  currency,
  basisUnits,
  basisWord,
  ratePerUnit,
  unitPrice,
}: {
  rows: DieselBreakdownRow[];
  open: boolean;
  onToggle: () => void;
  quantity: number;
  total: number;
  unit: string;
  currency: string;
  /** مجموع أساس الديزل (أكياس مرجعية). */
  basisUnits?: number;
  basisWord?: string;
  /** المعدل لكل وحدة أساس (لتر/كيس مرجعي). */
  ratePerUnit?: number;
  /** سعر لتر الديزل. */
  unitPrice?: number;
}) {
  const basis = rows.reduce((sum, row) => sum + row.units, 0);
  return (
    <div className="relative border-t border-amber-500/15">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-center gap-1 py-1 text-[10.5px] font-semibold text-amber-700/80 transition hover:bg-amber-500/[0.06] hover:text-amber-800 dark:text-amber-300/80"
      >
        {open ? "إخفاء توزيع الديزل" : `توزيع الديزل على الحبوب (${rows.length})`}
        <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="px-2.5 pb-2.5 animate-in fade-in slide-in-from-top-1 duration-200">
          <section className="overflow-hidden rounded-xl border border-amber-500/25 bg-gradient-to-b from-amber-500/[0.07] to-transparent">
            {/* معادلة الاحتساب */}
            {basisUnits != null && basisUnits > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 border-b border-amber-500/15 bg-amber-500/[0.06] px-3 py-1.5 font-mono text-[10.5px] tabular-nums text-amber-800 [unicode-bidi:isolate] dark:text-amber-200">
                <span>
                  {fmt(basisUnits, 3)} {basisWord ?? "كيس"}
                </span>
                {ratePerUnit != null && ratePerUnit > 0 && (
                  <>
                    <span aria-hidden>×</span>
                    <span>
                      {fmt(ratePerUnit, 3)} {unit}
                    </span>
                  </>
                )}
                <span aria-hidden>=</span>
                <strong>
                  {fmt(quantity, 3)} {unit}
                </strong>
                {unitPrice != null && unitPrice > 0 && (
                  <>
                    <span aria-hidden>×</span>
                    <span>{fmt(unitPrice)}</span>
                    <span aria-hidden>=</span>
                    <strong>{withCurrencySymbol(fmt(total), currency)}</strong>
                  </>
                )}
              </div>
            )}
            <div className="divide-y divide-amber-500/15 px-3">
              {rows.map((row) => {
                const share = basis > 0 ? (row.units / basis) * 100 : 0;
                return (
                  <div key={row.key} className="space-y-1 py-2 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          <Fuel className="size-3" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate font-bold text-foreground">
                            {row.label}
                          </span>
                          {row.detail ? (
                            <span className="block truncate text-[10px] text-muted-foreground">
                              {row.detail}
                            </span>
                          ) : null}
                        </span>
                      </span>
                      <span className="shrink-0 text-end font-mono [unicode-bidi:isolate]">
                        <span className="block font-bold tabular-nums text-foreground">
                          {withCurrencySymbol(fmt(row.cost), currency)}
                        </span>
                        <span className="block text-[10.5px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {fmt(row.liters, 3)} {unit}
                        </span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-amber-500/10">
                        <span
                          className="block h-full rounded-full bg-gradient-to-l from-amber-400 to-amber-600 transition-all duration-500"
                          style={{ width: `${Math.min(100, Math.max(2, share))}%` }}
                        />
                      </span>
                      <span className="w-10 shrink-0 text-end font-mono text-[10px] font-bold tabular-nums text-muted-foreground">
                        {fmt(Math.round(share * 10) / 10, 1)}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-amber-500/25 bg-amber-500/[0.06] px-3 py-1.5 text-xs font-bold">
              <span>
                الإجمالي · {fmt(quantity, 3)} {unit}
              </span>
              <span className="font-mono text-amber-700 [unicode-bidi:isolate] dark:text-amber-300">
                {withCurrencySymbol(fmt(total), currency)}
              </span>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
