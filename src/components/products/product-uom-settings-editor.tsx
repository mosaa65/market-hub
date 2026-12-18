import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  Calculator,
  Check,
  ChevronDown,
  Database,
  HelpCircle,
  Lock,
  PencilLine,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  Wand2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { fieldSurfaceClass } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { FormCombobox, type FormComboboxOption } from "@/components/products/product-form-combobox";
import { unitDimensionFilters, unitDimensionMeta } from "@/components/products/unit-dimensions";
import { toSystemDigits } from "@/lib/format-preferences";

/**
 * ProductUomSettingsEditor — وحدات البيع والشراء الإضافية للصنف.
 *
 * كيف يعمل (كما يطبّقه إجراء القاعدة `save_product_uom_settings`):
 *   • وحدة الأساس هي التي يُحفظ بها الرصيد والتكلفة؛ معاملها دائمًا 1.
 *   • كل وحدة إضافية = كم وحدة أساس تحتوي (كرتون = 24 حبة).
 *   • نوع التحويل لا يختاره المستخدم؛ يُشتق من نوعي الوحدتين:
 *       – نفس النوع القياسي (وزن↔وزن): قياسي، المعامل محسوب ولا يُعدّل.
 *       – إحداهما عبوة: محتوى عبوة ثابت، يكتبه المستخدم.
 *       – إحداهما مخصصة: خاص بالصنف، يكتبه المستخدم.
 *       – نوعان قياسيان مختلفان (وزن↔عدد): غير ممكن، فلا تُعرض الوحدة للاختيار.
 *   • التحويلات غير القياسية تحتاج بيانًا؛ إن تُرك فارغًا يُكتب تلقائيًا
 *     «1 كرتون = 24 حبة» عبر `buildConversionNote`.
 */

export type ProductUomDraft = {
  unit_id: string;
  factor_to_base: string;
  conversion_basis: "STANDARD" | "FIXED_PACKAGE" | "ITEM_SPECIFIC";
  conversion_note: string;
  quantity_increment: string;
  can_purchase: boolean;
  can_sell: boolean;
  sale_price: string;
  purchase_price: string;
  barcodes: string;
};

export type ProductUomChoice = {
  id: string;
  name: string;
  name_ar: string | null;
  short_name: string;
  dimension_code?: string;
  factor_to_reference?: number | null;
};

type Props = {
  lang: string;
  units: ProductUomChoice[];
  baseUnitId: string;
  rows: ProductUomDraft[];
  onRowsChange: (next: ProductUomDraft[]) => void;
  salesUnitId: string;
  onSalesUnitChange: (unitId: string) => void;
  purchaseUnitId: string;
  onPurchaseUnitChange: (unitId: string) => void;
  canSell: boolean;
  canPurchase: boolean;
  disabled?: boolean;
  /** سعر بيع وحدة الأساس لاقتراح سعر كل وحدة. */
  baseSalePrice?: number | null;
  /** تكلفة/سعر شراء وحدة الأساس لاقتراح سعر شراء كل وحدة. */
  baseCostPrice?: number | null;
  /** يفتح نافذة «إضافة وحدة قياس» من داخل القائمة. */
  onCreateUnit?: () => void;
};

const unitName = (unit: ProductUomChoice | undefined, ar: boolean) =>
  unit ? (ar ? unit.name_ar || unit.name : unit.name || unit.name_ar || "") : "";

/** يُشتق نوع التحويل من نوعي الوحدتين، أو null إن كان التحويل غير ممكن. */
export function deriveConversion(
  unit: ProductUomChoice | undefined,
  base: ProductUomChoice | undefined,
): { basis: ProductUomDraft["conversion_basis"]; factor: string | null } | null {
  if (!unit || !base) return null;
  const ud = unit.dimension_code ?? "CUSTOM";
  const bd = base.dimension_code ?? "CUSTOM";
  if (ud === bd && unit.factor_to_reference != null && base.factor_to_reference != null) {
    const factor = Number(unit.factor_to_reference) / Number(base.factor_to_reference);
    return { basis: "STANDARD", factor: String(Number(factor.toFixed(12))) };
  }
  if (ud === "PACKAGING" || bd === "PACKAGING") return { basis: "FIXED_PACKAGE", factor: null };
  if (ud === "CUSTOM" || bd === "CUSTOM") return { basis: "ITEM_SPECIFIC", factor: null };
  return null;
}

export function buildConversionNote(unitLabel: string, factor: string, baseLabel: string): string {
  return `1 ${unitLabel} = ${factor} ${baseLabel}`;
}

function defaultQuantityIncrement(unit: ProductUomChoice | undefined, conversionFactor: string) {
  if (["COUNT", "PACKAGING", "CUSTOM"].includes(unit?.dimension_code ?? "")) return "1";
  const factor = Number(conversionFactor);
  if (!Number.isFinite(factor) || factor <= 0) return "0.001";
  // المخزون يحتفظ بثلاث خانات عشرية لوحدة الأساس، فالوحدة الأصغر تحتاج خطوة أكبر.
  return String(Math.max(0.000001, 0.001 / factor));
}

/** نفس شرط القاعدة: المعامل × الخطوة يجب أن يتحول بدقة إلى 0.001. */
function stepIsExact(factor: string, step: string): boolean {
  const f = Number(factor);
  const s = Number(step);
  if (!(f > 0) || !(s > 0)) return true;
  const product = f * s * 1000;
  return Math.abs(product - Math.round(product)) < 1e-6;
}

const BASIS_META: Record<
  ProductUomDraft["conversion_basis"],
  { label: string; hint: string; cls: string; icon: ReactNode }
> = {
  STANDARD: {
    label: "تحويل قياسي",
    hint: "محسوب تلقائيًا ولا يحتاج تعديلًا",
    cls: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    icon: <Lock className="size-3" />,
  },
  FIXED_PACKAGE: {
    label: "محتوى عبوة",
    hint: "اكتب كم وحدة أساس داخل العبوة",
    cls: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    icon: <PencilLine className="size-3" />,
  },
  ITEM_SPECIFIC: {
    label: "خاص بهذا الصنف",
    hint: "اكتب التحويل الذي ينطبق على هذا الصنف",
    cls: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
    icon: <PencilLine className="size-3" />,
  },
};

/** رقم مقروء: فواصل آلاف وحتى 4 خانات عشرية، بأرقام النظام. */
function fmt(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return toSystemDigits(
    new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(Number(value.toFixed(4))),
  );
}

export function ProductUomSettingsEditor({
  lang,
  units,
  baseUnitId,
  rows,
  onRowsChange,
  salesUnitId,
  onSalesUnitChange,
  purchaseUnitId,
  onPurchaseUnitChange,
  canSell,
  canPurchase,
  disabled = false,
  baseSalePrice,
  baseCostPrice,
  onCreateUnit,
}: Props) {
  const ar = lang === "ar";
  const baseUnit = units.find((unit) => unit.id === baseUnitId);
  const baseLabel = unitName(baseUnit, ar);
  const baseMeta = unitDimensionMeta(baseUnit?.dimension_code);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [rulesOpen, setRulesOpen] = useState(false);

  const compatibleUnits = units.filter(
    (unit) => unit.id !== baseUnitId && deriveConversion(unit, baseUnit) !== null,
  );

  const rowFor = (unitId: string) => rows.find((row) => row.unit_id === unitId);
  const factorOf = (unitId: string) =>
    unitId === baseUnitId ? 1 : Number(rowFor(unitId)?.factor_to_base) || 0;

  const unitsFor = (flag: "can_sell" | "can_purchase", enabled: boolean) => [
    ...(enabled && baseUnit ? [baseUnit] : []),
    ...rows
      .filter((row) => enabled && row[flag])
      .flatMap((row) => {
        const unit = units.find((candidate) => candidate.id === row.unit_id);
        return unit ? [unit] : [];
      }),
  ];
  const eligibleSalesUnits = unitsFor("can_sell", canSell);
  const eligiblePurchaseUnits = unitsFor("can_purchase", canPurchase);

  function addUnit() {
    const used = new Set([baseUnitId, ...rows.map((row) => row.unit_id)]);
    const nextUnit = compatibleUnits.find((unit) => !used.has(unit.id));
    const conversion = deriveConversion(nextUnit, baseUnit);
    const factor = conversion?.factor ?? "1";
    onRowsChange([
      ...rows,
      {
        unit_id: nextUnit?.id ?? "",
        factor_to_base: factor,
        conversion_basis: conversion?.basis ?? "ITEM_SPECIFIC",
        conversion_note: "",
        quantity_increment: defaultQuantityIncrement(nextUnit, factor),
        can_purchase: canPurchase,
        can_sell: canSell,
        sale_price: "",
        purchase_price: "",
        barcodes: "",
      },
    ]);
  }

  function update(index: number, patch: Partial<ProductUomDraft>) {
    const current = rows[index];
    if (patch.can_sell === false && current?.unit_id === salesUnitId) onSalesUnitChange(baseUnitId);
    if (patch.can_purchase === false && current?.unit_id === purchaseUnitId)
      onPurchaseUnitChange(baseUnitId);
    onRowsChange(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  function changeUnit(index: number, unitId: string) {
    const unit = units.find((candidate) => candidate.id === unitId);
    const conversion = deriveConversion(unit, baseUnit);
    const factor = conversion?.factor ?? rows[index]?.factor_to_base ?? "1";
    const previous = rows[index]?.unit_id;
    if (previous && previous === salesUnitId) onSalesUnitChange(baseUnitId);
    if (previous && previous === purchaseUnitId) onPurchaseUnitChange(baseUnitId);
    update(index, {
      unit_id: unitId,
      conversion_basis: conversion?.basis ?? "ITEM_SPECIFIC",
      factor_to_base: factor,
      conversion_note: "",
      quantity_increment: defaultQuantityIncrement(unit, factor),
    });
  }

  function removeRow(index: number) {
    const row = rows[index];
    if (row?.unit_id === salesUnitId) onSalesUnitChange(baseUnitId);
    if (row?.unit_id === purchaseUnitId) onPurchaseUnitChange(baseUnitId);
    onRowsChange(rows.filter((_, rowIndex) => rowIndex !== index));
  }

  /** خيار وحدة لقوائم الوحدة الافتراضية: الأساس أو «1 كرتون = 24 حبة». */
  const defaultOption = (unit: ProductUomChoice): FormComboboxOption => {
    const meta = unitDimensionMeta(unit.dimension_code);
    const isBase = unit.id === baseUnitId;
    const factor = factorOf(unit.id);
    return {
      id: unit.id,
      label: unitName(unit, ar),
      icon: meta.icon(),
      tone: meta.tone,
      badge: isBase ? (ar ? "الأساس" : "Base") : null,
      sublabel: isBase
        ? ar
          ? "وحدة المخزون والتكلفة"
          : "Stock & cost unit"
        : factor > 0
          ? `${toSystemDigits("1")} ${unitName(unit, ar)} = ${fmt(factor)} ${baseLabel}`
          : null,
    };
  };

  /** السعر الفعلي لوحدة: المكتوب إن وُجد، وإلا سعر الأساس × المعامل. */
  const effectivePrice = (unitId: string, kind: "sale" | "purchase") => {
    const basePrice = kind === "sale" ? baseSalePrice : baseCostPrice;
    if (unitId === baseUnitId) return { value: basePrice ?? null, auto: false };
    const row = rowFor(unitId);
    const typed = row ? (kind === "sale" ? row.sale_price : row.purchase_price) : "";
    if (typed !== "" && typed != null) return { value: Number(typed), auto: false };
    const factor = factorOf(unitId);
    return { value: basePrice != null && factor > 0 ? basePrice * factor : null, auto: true };
  };

  const textClass = cn(fieldSurfaceClass, "h-10 min-w-0 rounded-xl px-3 text-sm");

  return (
    <section className="space-y-3.5 rounded-2xl border border-border/60 bg-card/80 p-3.5 shadow-xs sm:p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/15 bg-primary/10 text-primary">
            <ArrowLeftRight className="size-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-black text-foreground">
              {ar ? "وحدات البيع والشراء" : "Sales & purchase units"}
            </h3>
            <p className="mt-0.5 max-w-xl text-[11px] leading-5 text-muted-foreground">
              {ar
                ? "حدّد بأي وحدة تبيع وبأي وحدة تشتري، وكم تساوي كل وحدة من وحدة الأساس."
                : "Choose the units you sell and buy in, and how many base units each holds."}
            </p>
          </div>
        </div>
        <button
          type="button"
          data-form-nav=""
          onClick={addUnit}
          disabled={disabled || !baseUnitId || compatibleUnits.length <= rows.length}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3.5 text-xs font-bold text-primary transition hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Plus className="size-3.5" />
          {ar ? "إضافة وحدة" : "Add unit"}
        </button>
      </header>

      {!baseUnitId ? (
        <p className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
          <AlertTriangle className="size-4 shrink-0" />
          {ar
            ? "اختر «وحدة القياس» في البيانات الأساسية أولًا؛ فهي وحدة الأساس لهذا الصنف."
            : "Choose the item's unit first; it is the base unit."}
        </p>
      ) : (
        <>
          {/* ── خريطة الوحدات: الأساس + كل وحدة وتحويلها ودورها ── */}
          <div className="rounded-2xl border border-border/60 bg-muted/20 p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-muted-foreground">
                {ar ? "خريطة وحدات الصنف" : "Unit map"}
              </span>
              <span className="flex items-center gap-2 text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <ShoppingBag className="size-3 text-emerald-600" />
                  {ar ? "بيع" : "Sell"}
                </span>
                <span className="inline-flex items-center gap-1">
                  <ShoppingCart className="size-3 text-sky-600" />
                  {ar ? "شراء" : "Buy"}
                </span>
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <UnitChip
                icon={baseMeta.icon("size-3.5")}
                tone={baseMeta.tone}
                title={baseLabel}
                detail={ar ? "الأساس · المخزون والتكلفة" : "Base · stock & cost"}
                sells={canSell}
                buys={canPurchase}
                isDefaultSale={salesUnitId === baseUnitId}
                isDefaultPurchase={purchaseUnitId === baseUnitId}
                highlight
                icons={{ base: <Database className="size-3" /> }}
              />
              {rows.map((row, index) => {
                const unit = units.find((candidate) => candidate.id === row.unit_id);
                if (!unit) return null;
                const meta = unitDimensionMeta(unit.dimension_code);
                const factor = Number(row.factor_to_base);
                return (
                  <UnitChip
                    key={`${row.unit_id}-${index}`}
                    icon={meta.icon("size-3.5")}
                    tone={meta.tone}
                    title={unitName(unit, ar)}
                    detail={
                      factor > 0
                        ? `= ${fmt(factor)} ${baseLabel}`
                        : ar
                          ? "أدخل المحتوى"
                          : "Set content"
                    }
                    sells={canSell && row.can_sell}
                    buys={canPurchase && row.can_purchase}
                    isDefaultSale={salesUnitId === row.unit_id}
                    isDefaultPurchase={purchaseUnitId === row.unit_id}
                  />
                );
              })}
            </div>
          </div>

          {/* ── الوحدات الافتراضية: ماذا يظهر أولًا في البيع والشراء ── */}
          {(canSell || canPurchase) && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {canSell && (
                <DefaultUnitCard
                  tone="emerald"
                  icon={<ShoppingBag className="size-4" />}
                  title={ar ? "وحدة البيع الافتراضية" : "Default sales unit"}
                  hint={
                    ar
                      ? "تُختار تلقائيًا في نقطة البيع وفواتير البيع"
                      : "Pre-selected in POS and sales invoices"
                  }
                  priceLabel={ar ? "سعر البيع بها" : "Sales price"}
                  price={effectivePrice(salesUnitId, "sale")}
                  ar={ar}
                >
                  <FormCombobox
                    title={ar ? "وحدة البيع الافتراضية" : "Default sales unit"}
                    subtitle={ar ? "الوحدات المفعّل البيع بها فقط" : "Units enabled for sale"}
                    value={salesUnitId}
                    onChange={onSalesUnitChange}
                    clearable={false}
                    lang={lang}
                    disabled={disabled}
                    icon={<ShoppingBag className="size-4" />}
                    options={eligibleSalesUnits.map(defaultOption)}
                    placeholder={ar ? "اختر وحدة" : "Choose a unit"}
                  />
                </DefaultUnitCard>
              )}
              {canPurchase && (
                <DefaultUnitCard
                  tone="sky"
                  icon={<ShoppingCart className="size-4" />}
                  title={ar ? "وحدة الشراء الافتراضية" : "Default purchase unit"}
                  hint={
                    ar
                      ? "تُختار تلقائيًا في الشراء السريع وفواتير الشراء"
                      : "Pre-selected in quick purchase and purchase invoices"
                  }
                  priceLabel={ar ? "سعر الشراء بها" : "Purchase price"}
                  price={effectivePrice(purchaseUnitId, "purchase")}
                  ar={ar}
                >
                  <FormCombobox
                    title={ar ? "وحدة الشراء الافتراضية" : "Default purchase unit"}
                    subtitle={ar ? "الوحدات المفعّل الشراء بها فقط" : "Units enabled for purchase"}
                    value={purchaseUnitId}
                    onChange={onPurchaseUnitChange}
                    clearable={false}
                    lang={lang}
                    disabled={disabled}
                    icon={<ShoppingCart className="size-4" />}
                    options={eligiblePurchaseUnits.map(defaultOption)}
                    placeholder={ar ? "اختر وحدة" : "Choose a unit"}
                  />
                </DefaultUnitCard>
              )}
            </div>
          )}

          {/* ── كيف تعمل التحويلات؟ ── */}
          <div className="rounded-2xl border border-border/60 bg-background/50">
            <button
              type="button"
              onClick={() => setRulesOpen((v) => !v)}
              aria-expanded={rulesOpen}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-[11px] font-bold text-muted-foreground transition hover:text-foreground"
            >
              <span className="flex items-center gap-1.5">
                <HelpCircle className="size-3.5 text-primary" />
                {ar ? "لماذا تظهر بعض الوحدات وتُمنع أخرى؟" : "Which units can be added and why?"}
              </span>
              <ChevronDown className={cn("size-4 transition", rulesOpen && "rotate-180")} />
            </button>
            {rulesOpen && (
              <div className="grid grid-cols-1 gap-2 border-t border-border/50 p-2.5 sm:grid-cols-3">
                <RuleTile
                  icon={<Lock className="size-3.5" />}
                  cls="border-sky-500/25 bg-sky-500/[0.06] text-sky-700 dark:text-sky-300"
                  title={ar ? "نفس النوع: تلقائي" : "Same type: automatic"}
                  body={
                    ar
                      ? "كيلوجرام ↔ جرام، لتر ↔ مليلتر. المعامل محسوب ولا يُعدّل."
                      : "kg ↔ g, L ↔ mL. The factor is computed."
                  }
                />
                <RuleTile
                  icon={<PencilLine className="size-3.5" />}
                  cls="border-amber-500/25 bg-amber-500/[0.06] text-amber-700 dark:text-amber-300"
                  title={ar ? "عبوة أو مخصصة: تكتبه أنت" : "Packaging/custom: you set it"}
                  body={
                    ar
                      ? `كرتون، كيس، ربطة. تكتب كم ${baseLabel} بداخلها لهذا الصنف.`
                      : `Carton, bag, bundle. You enter how many ${baseLabel} it holds.`
                  }
                />
                <RuleTile
                  icon={<Ban className="size-3.5" />}
                  cls="border-destructive/25 bg-destructive/[0.05] text-destructive"
                  title={ar ? "نوعان قياسيان مختلفان: ممنوع" : "Different standard types: blocked"}
                  body={
                    ar
                      ? `وحدة الأساس «${baseLabel}» من نوع ${baseMeta.labelAr}؛ لا يمكن تحويلها إلى وزن أو حجم أو طول آخر مباشرة. استخدم عبوة بدلًا منها.`
                      : `The base unit is ${baseMeta.labelEn}; it cannot convert to another standard type. Use a packaging unit.`
                  }
                />
              </div>
            )}
          </div>
        </>
      )}

      {baseUnitId && rows.length === 0 && (
        <button
          type="button"
          onClick={addUnit}
          disabled={disabled || compatibleUnits.length === 0}
          className="flex w-full flex-col items-center gap-1 rounded-2xl border border-dashed border-border/80 px-3 py-4 text-center transition hover:border-primary/40 hover:bg-primary/[0.03] disabled:pointer-events-none disabled:opacity-60"
        >
          <span className="grid size-9 place-items-center rounded-full bg-primary/10 text-primary">
            <Plus className="size-4" />
          </span>
          <span className="text-xs font-bold text-foreground">
            {ar ? `الصنف يستخدم «${baseLabel}» فقط` : `This item uses ${baseLabel} only`}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {compatibleUnits.length === 0
              ? ar
                ? "لا توجد وحدات قابلة للتحويل؛ أضف وحدة عبوة مثل «كرتون» من قائمة وحدة القياس."
                : "No convertible units; add a packaging unit first."
              : ar
                ? "اضغط لإضافة وحدة مثل الكرتون أو الكيس"
                : "Click to add a unit such as a carton"}
          </span>
        </button>
      )}

      {rows.map((row, index) => {
        const usedIds = new Set(
          rows.filter((_, rowIndex) => rowIndex !== index).map((item) => item.unit_id),
        );
        const selectedUnit = units.find((unit) => unit.id === row.unit_id);
        const meta = unitDimensionMeta(selectedUnit?.dimension_code);
        const label = unitName(selectedUnit, ar) || (ar ? "الوحدة" : "Unit");
        const basis = BASIS_META[row.conversion_basis];
        const isStandard = row.conversion_basis === "STANDARD";
        const factorNumber = Number(row.factor_to_base);
        const suggestedSale =
          baseSalePrice != null && factorNumber > 0 ? baseSalePrice * factorNumber : null;
        const suggestedPurchase =
          baseCostPrice != null && factorNumber > 0 ? baseCostPrice * factorNumber : null;
        const stepOk = stepIsExact(row.factor_to_base, row.quantity_increment);
        const open = expanded[index] ?? (!stepOk || Boolean(row.barcodes));

        const unitOptions: FormComboboxOption[] = units
          .filter((unit) => unit.id !== baseUnitId)
          .map((unit) => {
            const unitMeta = unitDimensionMeta(unit.dimension_code);
            const conversion = deriveConversion(unit, baseUnit);
            const possible = conversion !== null;
            const used = usedIds.has(unit.id);
            return {
              id: unit.id,
              label: unitName(unit, ar),
              icon: unitMeta.icon(),
              tone: possible ? unitMeta.tone : "bg-muted text-muted-foreground",
              filterId: unitMeta.code,
              disabled: !possible || used,
              group: possible
                ? ar
                  ? `تتحول إلى «${baseLabel}»`
                  : `Converts to ${baseLabel}`
                : ar
                  ? `لا تتحول إلى «${baseLabel}»`
                  : `Cannot convert to ${baseLabel}`,
              badge: ar ? unitMeta.labelAr : unitMeta.labelEn,
              sublabel: !possible
                ? ar
                  ? `${unitMeta.labelAr} ↔ ${baseMeta.labelAr} غير ممكن`
                  : `${unitMeta.labelEn} ↔ ${baseMeta.labelEn} not possible`
                : used
                  ? ar
                    ? "مضافة مسبقًا لهذا الصنف"
                    : "Already added"
                  : conversion?.basis === "STANDARD"
                    ? `${toSystemDigits("1")} = ${fmt(Number(conversion.factor))} ${baseLabel}`
                    : ar
                      ? "تكتب محتواها لهذا الصنف"
                      : "You set its content",
            };
          })
          .sort(
            (a, b) =>
              Number(a.disabled && !usedIds.has(a.id)) - Number(b.disabled && !usedIds.has(b.id)),
          );

        return (
          <article
            key={`${row.unit_id || "new"}-${index}`}
            className="overflow-hidden rounded-2xl border border-border/60 bg-background/60 shadow-2xs"
          >
            {/* الرأس: رقم + الوحدة + حذف */}
            <div className="flex items-center gap-2 border-b border-border/50 bg-muted/20 px-2.5 py-2">
              <span
                className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-full [&_svg]:size-4",
                  meta.tone,
                )}
              >
                {meta.icon()}
              </span>
              <div className="min-w-0 flex-1">
                <FormCombobox
                  title={ar ? "الوحدة الإضافية" : "Additional unit"}
                  subtitle={
                    ar
                      ? `الوحدات المتاحة حسب وحدة الأساس «${baseLabel}»`
                      : `Units available for base ${baseLabel}`
                  }
                  value={row.unit_id}
                  onChange={(value) => changeUnit(index, value)}
                  clearable={false}
                  lang={lang}
                  disabled={disabled}
                  icon={<ArrowLeftRight className="size-4" />}
                  placeholder={ar ? "اختر وحدة" : "Choose a unit"}
                  options={unitOptions}
                  filters={unitDimensionFilters(ar)}
                  onAddNew={onCreateUnit}
                  addNewLabel={ar ? "إضافة وحدة قياس جديدة" : "Create a new unit"}
                />
              </div>
              <button
                type="button"
                aria-label={ar ? "حذف الوحدة" : "Remove unit"}
                title={ar ? "حذف الوحدة" : "Remove unit"}
                onClick={() => removeRow(index)}
                disabled={disabled}
                className="grid size-9 shrink-0 place-items-center rounded-full text-destructive transition hover:bg-destructive/10"
              >
                <Trash2 className="size-4" />
              </button>
            </div>

            <div className="space-y-3 p-2.5 sm:p-3">
              {/* معادلة التحويل: 1 كرتون = [24] حبة */}
              <div className="rounded-xl border border-border/60 bg-card p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-muted/50 px-3 text-sm font-black text-foreground">
                    {toSystemDigits("1")} {label}
                  </span>
                  <span className="text-base font-black text-muted-foreground">=</span>
                  <div className="w-28 shrink-0 sm:w-32">
                    <QuantityInput
                      data-form-nav=""
                      value={row.factor_to_base === "" ? null : factorNumber}
                      onValueChange={(next) =>
                        update(index, { factor_to_base: next == null ? "" : String(next) })
                      }
                      decimals={6}
                      min={0.000001}
                      disabled={disabled || isStandard}
                      aria-label={ar ? `كم ${baseLabel} في ${label}` : "Conversion factor"}
                      className={cn(
                        "h-10 rounded-xl text-center text-sm font-black",
                        !isStandard && !(factorNumber > 0) && "border-destructive/60",
                      )}
                    />
                  </div>
                  <span
                    className={cn(
                      "inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-bold [&_svg]:size-3.5",
                      baseMeta.tone,
                    )}
                  >
                    {baseMeta.icon()}
                    {baseLabel}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-bold",
                      basis.cls,
                    )}
                  >
                    {basis.icon}
                    {basis.label}
                  </span>
                  <span className="text-muted-foreground">
                    {isStandard
                      ? basis.hint
                      : ar
                        ? `كم ${baseLabel} داخل ${label} الواحد لهذا الصنف؟`
                        : basis.hint}
                  </span>
                </div>
              </div>

              {/* البيع والشراء والأسعار */}
              {(canSell || canPurchase) && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {canSell && (
                    <PriceTile
                      tone="emerald"
                      ar={ar}
                      active={row.can_sell}
                      disabled={disabled}
                      onToggle={() => update(index, { can_sell: !row.can_sell })}
                      icon={<ShoppingBag className="size-3.5" />}
                      toggleLabel={ar ? "تُباع بهذه الوحدة" : "Sold in this unit"}
                      priceLabel={ar ? `سعر بيع ${label}` : `Sales price per ${label}`}
                      value={row.sale_price}
                      onValue={(v) => update(index, { sale_price: v })}
                      suggested={suggestedSale}
                      baseLabel={baseLabel}
                      factor={factorNumber}
                      basePrice={baseSalePrice ?? null}
                      isDefault={salesUnitId === row.unit_id}
                    />
                  )}
                  {canPurchase && (
                    <PriceTile
                      tone="sky"
                      ar={ar}
                      active={row.can_purchase}
                      disabled={disabled}
                      onToggle={() => update(index, { can_purchase: !row.can_purchase })}
                      icon={<ShoppingCart className="size-3.5" />}
                      toggleLabel={ar ? "تُشترى بهذه الوحدة" : "Bought in this unit"}
                      priceLabel={ar ? `سعر شراء ${label}` : `Purchase price per ${label}`}
                      value={row.purchase_price}
                      onValue={(v) => update(index, { purchase_price: v })}
                      suggested={suggestedPurchase}
                      baseLabel={baseLabel}
                      factor={factorNumber}
                      basePrice={baseCostPrice ?? null}
                      isDefault={purchaseUnitId === row.unit_id}
                    />
                  )}
                </div>
              )}

              {/* خيارات متقدمة */}
              <button
                type="button"
                onClick={() => setExpanded((cur) => ({ ...cur, [index]: !open }))}
                aria-expanded={open}
                className="flex w-full items-center justify-between rounded-xl px-1 py-1 text-[11px] font-bold text-muted-foreground transition hover:text-foreground"
              >
                <span>
                  {ar
                    ? "خيارات متقدمة: الباركود، أصغر كمية، البيان"
                    : "Advanced: barcodes, step, note"}
                </span>
                <ChevronDown className={cn("size-4 transition", open && "rotate-180")} />
              </button>
              {open && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="space-y-1 text-[11px] font-bold text-muted-foreground">
                    <span>{ar ? "أصغر كمية مسموحة في الفاتورة" : "Quantity step"}</span>
                    <QuantityInput
                      data-form-nav=""
                      value={row.quantity_increment === "" ? null : Number(row.quantity_increment)}
                      onValueChange={(next) =>
                        update(index, { quantity_increment: next == null ? "" : String(next) })
                      }
                      decimals={6}
                      min={0.000001}
                      disabled={disabled}
                      className={cn("h-10 rounded-xl", !stepOk && "border-destructive/60")}
                    />
                    {!stepOk && (
                      <span className="block text-[10px] font-medium text-destructive">
                        {ar
                          ? "هذه الخطوة لا تتحول بدقة إلى وحدة الأساس؛ اجعلها أكبر (مثل 1)."
                          : "This step does not convert exactly; use a larger step."}
                      </span>
                    )}
                  </label>
                  {!isStandard && (
                    <label className="space-y-1 text-[11px] font-bold text-muted-foreground">
                      <span>{ar ? "بيان التحويل" : "Conversion note"}</span>
                      <input
                        data-form-nav=""
                        value={row.conversion_note}
                        onChange={(event) => update(index, { conversion_note: event.target.value })}
                        disabled={disabled}
                        className={textClass}
                        placeholder={
                          factorNumber > 0
                            ? buildConversionNote(label, String(factorNumber), baseLabel)
                            : ar
                              ? "مثال: الكرتون يحتوي 24 حبة"
                              : "e.g. carton contains 24 pieces"
                        }
                      />
                    </label>
                  )}
                  <label className="space-y-1 text-[11px] font-bold text-muted-foreground sm:col-span-2">
                    <span>
                      {ar ? "باركود هذه الوحدة (كل رمز في سطر)" : "Barcodes (one per line)"}
                    </span>
                    <textarea
                      data-form-nav=""
                      value={row.barcodes}
                      onChange={(event) => update(index, { barcodes: event.target.value })}
                      disabled={disabled}
                      rows={2}
                      dir="ltr"
                      className={cn(
                        fieldSurfaceClass,
                        "min-h-16 w-full resize-y rounded-xl px-3 py-2 text-sm",
                      )}
                    />
                  </label>
                </div>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}

const TONES = {
  emerald: {
    ring: "border-emerald-500/30 bg-emerald-500/[0.05]",
    circle: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
    text: "text-emerald-700 dark:text-emerald-300",
    on: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  sky: {
    ring: "border-sky-500/30 bg-sky-500/[0.05]",
    circle: "bg-sky-500/12 text-sky-600 dark:text-sky-300",
    text: "text-sky-700 dark:text-sky-300",
    on: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
} as const;

function UnitChip({
  icon,
  tone,
  title,
  detail,
  sells,
  buys,
  isDefaultSale,
  isDefaultPurchase,
  highlight,
  icons,
}: {
  icon: ReactNode;
  tone: string;
  title: string;
  detail: string;
  sells: boolean;
  buys: boolean;
  isDefaultSale: boolean;
  isDefaultPurchase: boolean;
  highlight?: boolean;
  icons?: { base?: ReactNode };
}) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 max-w-full items-center gap-2 rounded-full border py-1 pe-2.5 ps-1",
        highlight ? "border-primary/30 bg-primary/[0.06]" : "border-border/70 bg-card",
      )}
    >
      <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", tone)}>
        {icon}
      </span>
      <span className="min-w-0 leading-tight">
        <span className="flex items-center gap-1 truncate text-xs font-bold text-foreground">
          {title}
          {icons?.base && <span className="text-primary">{icons.base}</span>}
        </span>
        <span className="block truncate text-[10px] text-muted-foreground">{detail}</span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5">
        {sells && (
          <span
            className={cn(
              "grid size-5 place-items-center rounded-full",
              isDefaultSale ? "bg-emerald-500 text-white" : "bg-emerald-500/12 text-emerald-600",
            )}
          >
            <ShoppingBag className="size-2.5" />
          </span>
        )}
        {buys && (
          <span
            className={cn(
              "grid size-5 place-items-center rounded-full",
              isDefaultPurchase ? "bg-sky-500 text-white" : "bg-sky-500/12 text-sky-600",
            )}
          >
            <ShoppingCart className="size-2.5" />
          </span>
        )}
      </span>
    </span>
  );
}

function DefaultUnitCard({
  tone,
  icon,
  title,
  hint,
  priceLabel,
  price,
  ar,
  children,
}: {
  tone: keyof typeof TONES;
  icon: ReactNode;
  title: string;
  hint: string;
  priceLabel: string;
  price: { value: number | null; auto: boolean };
  ar: boolean;
  children: ReactNode;
}) {
  const t = TONES[tone];
  return (
    <div className={cn("space-y-2 rounded-2xl border p-2.5", t.ring)}>
      <div className="flex items-center gap-2">
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", t.circle)}>
          {icon}
        </span>
        <span className="min-w-0">
          <span className={cn("block truncate text-xs font-black", t.text)}>{title}</span>
          <span className="block truncate text-[10px] text-muted-foreground">{hint}</span>
        </span>
      </div>
      {children}
      <div className="flex items-center justify-between gap-2 rounded-xl bg-background/70 px-2.5 py-1.5 text-[11px]">
        <span className="text-muted-foreground">{priceLabel}</span>
        <span className="flex items-center gap-1.5">
          <span className="font-black tabular-nums text-foreground">
            {price.value != null ? fmt(price.value) : "—"}
          </span>
          {price.auto && price.value != null && (
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-bold text-muted-foreground">
              {ar ? "تلقائي" : "auto"}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

function PriceTile({
  tone,
  ar,
  active,
  disabled,
  onToggle,
  icon,
  toggleLabel,
  priceLabel,
  value,
  onValue,
  suggested,
  baseLabel,
  factor,
  basePrice,
  isDefault,
}: {
  tone: keyof typeof TONES;
  ar: boolean;
  active: boolean;
  disabled?: boolean;
  onToggle: () => void;
  icon: ReactNode;
  toggleLabel: string;
  priceLabel: string;
  value: string;
  onValue: (value: string) => void;
  suggested: number | null;
  baseLabel: string;
  factor: number;
  basePrice: number | null;
  isDefault: boolean;
}) {
  const t = TONES[tone];
  const isAuto = value === "";
  return (
    <div
      className={cn(
        "space-y-2 rounded-xl border p-2.5 transition",
        active ? t.ring : "border-dashed border-border/70 bg-muted/10",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={active}
          data-form-nav=""
          disabled={disabled}
          onClick={onToggle}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-bold transition",
            active ? t.on : "border-border text-muted-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "grid size-3.5 place-items-center rounded-full border transition",
              active ? "border-current bg-current" : "border-muted-foreground/50",
            )}
          >
            {active && <Check className="size-2.5 text-background" />}
          </span>
          {icon}
          {toggleLabel}
        </button>
        {isDefault && active && (
          <span className={cn("rounded-full px-2 py-0.5 text-[9px] font-black", t.on)}>
            {ar ? "افتراضية" : "Default"}
          </span>
        )}
      </div>
      {active ? (
        <>
          <label className="block space-y-1">
            <span className="block text-[10px] font-bold text-muted-foreground">{priceLabel}</span>
            <QuantityInput
              data-form-nav=""
              value={value === "" ? null : Number(value)}
              onValueChange={(next) => onValue(next == null ? "" : String(next))}
              decimals={4}
              min={0}
              disabled={disabled}
              aria-label={priceLabel}
              placeholder={
                suggested != null
                  ? `${fmt(suggested)} — ${ar ? "تلقائي" : "auto"}`
                  : ar
                    ? "اتركه فارغًا ليُحسب تلقائيًا"
                    : "Leave empty to auto-calculate"
              }
              className="h-10 rounded-xl"
            />
          </label>
          <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1">
              <Calculator className="size-3 shrink-0" />
              <span className="truncate">
                {basePrice != null && factor > 0
                  ? `${fmt(factor)} × ${fmt(basePrice)} (${ar ? "سعر" : "price per"} ${baseLabel}) = ${fmt(basePrice * factor)}`
                  : ar
                    ? `أدخل سعر ${baseLabel} ليُحسب تلقائيًا`
                    : `Set the ${baseLabel} price to auto-calculate`}
              </span>
            </span>
            {isAuto ? (
              suggested != null && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onValue(String(Number(suggested.toFixed(4))))}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 font-bold text-primary hover:bg-primary/10"
                >
                  <Wand2 className="size-3" />
                  {ar ? "تثبيت" : "Fix"}
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onValue("")}
                className="shrink-0 rounded-full px-1.5 py-0.5 font-bold text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {ar ? "تلقائي" : "Auto"}
              </button>
            )}
          </div>
        </>
      ) : (
        <p className="text-[10px] leading-4 text-muted-foreground">
          {ar ? "لن تظهر هذه الوحدة في هذه الشاشات." : "This unit will not be offered here."}
        </p>
      )}
    </div>
  );
}

function RuleTile({
  icon,
  cls,
  title,
  body,
}: {
  icon: ReactNode;
  cls: string;
  title: string;
  body: string;
}) {
  return (
    <div className={cn("rounded-xl border p-2.5", cls)}>
      <span className="flex items-center gap-1.5 text-[11px] font-black">
        {icon}
        {title}
      </span>
      <p className="mt-1 text-[10px] leading-4 text-muted-foreground">{body}</p>
    </div>
  );
}
