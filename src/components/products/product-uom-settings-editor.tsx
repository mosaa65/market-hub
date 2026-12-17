import { useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { fieldSurfaceClass } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { FormCombobox } from "@/components/products/product-form-combobox";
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
  { label: string; hint: string; cls: string }
> = {
  STANDARD: {
    label: "تحويل قياسي",
    hint: "محسوب تلقائيًا من نوع الوحدتين",
    cls: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  FIXED_PACKAGE: {
    label: "محتوى عبوة",
    hint: "اكتب كم وحدة أساس داخل العبوة",
    cls: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  ITEM_SPECIFIC: {
    label: "خاص بهذا الصنف",
    hint: "اكتب التحويل الذي ينطبق على هذا الصنف",
    cls: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
};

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
}: Props) {
  const ar = lang === "ar";
  const baseUnit = units.find((unit) => unit.id === baseUnitId);
  const baseLabel = unitName(baseUnit, ar);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  const compatibleUnits = units.filter(
    (unit) => unit.id !== baseUnitId && deriveConversion(unit, baseUnit) !== null,
  );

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

  const toOption = (unit: ProductUomChoice) => ({ id: unit.id, label: unitName(unit, ar) });
  const textClass = cn(fieldSurfaceClass, "h-10 min-w-0 rounded-xl px-3 text-sm");

  return (
    <section className="space-y-3.5 rounded-2xl border border-border/60 bg-card/80 p-3.5 shadow-xs sm:p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-black text-foreground">
            <ArrowLeftRight className="size-4 text-primary" />
            {ar ? "وحدات البيع والشراء" : "Sales & purchase units"}
          </h3>
          <p className="mt-1 max-w-xl text-[11px] leading-5 text-muted-foreground">
            {ar
              ? `المخزون والتكلفة يُحفظان بوحدة الأساس${baseLabel ? ` «${baseLabel}»` : ""}. أضف الوحدات الأخرى التي تبيع أو تشتري بها هذا الصنف، مثل: كرتون = 24 ${baseLabel || "حبة"}.`
              : `Stock and cost are kept in the base unit${baseLabel ? ` (${baseLabel})` : ""}. Add the other units you sell or buy this item in.`}
          </p>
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
        (canSell || canPurchase) && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {canSell && (
              <label className="space-y-1 text-[11px] font-bold text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <ShoppingBag className="size-3.5 text-emerald-500" />
                  {ar ? "وحدة البيع الافتراضية" : "Default sales unit"}
                </span>
                <FormCombobox
                  title={ar ? "وحدة البيع الافتراضية" : "Default sales unit"}
                  value={salesUnitId}
                  onChange={onSalesUnitChange}
                  clearable={false}
                  lang={lang}
                  disabled={disabled}
                  options={eligibleSalesUnits.map(toOption)}
                  placeholder={ar ? "اختر وحدة" : "Choose a unit"}
                />
              </label>
            )}
            {canPurchase && (
              <label className="space-y-1 text-[11px] font-bold text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <ShoppingCart className="size-3.5 text-sky-500" />
                  {ar ? "وحدة الشراء الافتراضية" : "Default purchase unit"}
                </span>
                <FormCombobox
                  title={ar ? "وحدة الشراء الافتراضية" : "Default purchase unit"}
                  value={purchaseUnitId}
                  onChange={onPurchaseUnitChange}
                  clearable={false}
                  lang={lang}
                  disabled={disabled}
                  options={eligiblePurchaseUnits.map(toOption)}
                  placeholder={ar ? "اختر وحدة" : "Choose a unit"}
                />
              </label>
            )}
          </div>
        )
      )}

      {baseUnitId && rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-border/70 px-3 py-3 text-center text-[11px] text-muted-foreground">
          {ar
            ? `يُباع ويُشترى هذا الصنف بوحدة «${baseLabel}» فقط. أضف وحدة إن كنت تبيع بالكرتون أو الكيس مثلًا.`
            : `This item uses ${baseLabel} only.`}
        </p>
      )}

      {rows.map((row, index) => {
        const usedIds = new Set(
          rows.filter((_, rowIndex) => rowIndex !== index).map((item) => item.unit_id),
        );
        const selectedUnit = units.find((unit) => unit.id === row.unit_id);
        const label = unitName(selectedUnit, ar) || (ar ? "الوحدة" : "Unit");
        const basis = BASIS_META[row.conversion_basis];
        const isStandard = row.conversion_basis === "STANDARD";
        const factorNumber = Number(row.factor_to_base);
        const suggestedPrice =
          baseSalePrice && factorNumber > 0 ? baseSalePrice * factorNumber : null;
        const stepOk = stepIsExact(row.factor_to_base, row.quantity_increment);
        const open = expanded[index] ?? (!stepOk || Boolean(row.barcodes));
        return (
          <article
            key={`${row.unit_id || "new"}-${index}`}
            className="space-y-3 rounded-2xl border border-border/60 bg-muted/15 p-3"
          >
            {/* السطر الأول: الوحدة = الكمية × وحدة الأساس */}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1.3fr)_auto_minmax(0,1fr)_auto]">
              <label className="col-span-2 space-y-1 text-[11px] font-bold text-muted-foreground sm:col-span-1">
                <span>{ar ? "الوحدة" : "Unit"}</span>
                <FormCombobox
                  title={ar ? "الوحدة" : "Unit"}
                  value={row.unit_id}
                  onChange={(value) => changeUnit(index, value)}
                  clearable={false}
                  lang={lang}
                  disabled={disabled}
                  placeholder={ar ? "اختر وحدة" : "Choose a unit"}
                  options={units
                    .filter((unit) => unit.id !== baseUnitId)
                    .map((unit) => {
                      const possible = deriveConversion(unit, baseUnit) !== null;
                      return {
                        id: unit.id,
                        label: unitName(unit, ar),
                        disabled: !possible || usedIds.has(unit.id),
                        sublabel: !possible
                          ? ar
                            ? `لا تتحول إلى ${baseLabel}`
                            : `Cannot convert to ${baseLabel}`
                          : usedIds.has(unit.id)
                            ? ar
                              ? "مضافة"
                              : "Added"
                            : null,
                      };
                    })}
                />
              </label>
              <span className="hidden pb-2.5 text-sm font-black text-muted-foreground sm:block">
                =
              </span>
              <label className="space-y-1 text-[11px] font-bold text-muted-foreground">
                <span>{ar ? `كم ${baseLabel || "وحدة أساس"} تحتوي؟` : "Base units inside"}</span>
                <div className="flex items-center gap-1.5">
                  <QuantityInput
                    data-form-nav=""
                    value={row.factor_to_base === "" ? null : factorNumber}
                    onValueChange={(next) =>
                      update(index, { factor_to_base: next == null ? "" : String(next) })
                    }
                    decimals={6}
                    min={0.000001}
                    disabled={disabled || isStandard}
                    aria-label={ar ? "معامل التحويل" : "Conversion factor"}
                    className="h-10 rounded-xl"
                  />
                  <span className="shrink-0 rounded-lg bg-background px-2 py-1.5 text-[11px] font-bold text-foreground ring-1 ring-border/60">
                    {baseLabel}
                  </span>
                </div>
              </label>
              <button
                type="button"
                aria-label={ar ? "حذف الوحدة" : "Remove unit"}
                onClick={() => removeRow(index)}
                disabled={disabled}
                className="mb-0.5 grid size-9 place-items-center rounded-full text-destructive transition hover:bg-destructive/10"
              >
                <Trash2 className="size-4" />
              </button>
            </div>

            {/* ملخص التحويل */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className={cn("rounded-full border px-2 py-0.5 font-bold", basis.cls)}>
                {basis.label}
              </span>
              <span className="text-muted-foreground">{basis.hint}</span>
              {factorNumber > 0 && (
                <span className="ms-auto rounded-full bg-background px-2.5 py-0.5 font-bold text-foreground ring-1 ring-border/60">
                  {toSystemDigits("1")} {label} = {toSystemDigits(String(factorNumber))} {baseLabel}
                </span>
              )}
            </div>

            {/* البيع والشراء والأسعار */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {canSell && (
                <div className="space-y-1">
                  <PillToggle
                    active={row.can_sell}
                    disabled={disabled}
                    onToggle={() => update(index, { can_sell: !row.can_sell })}
                    icon={<ShoppingBag className="size-3.5" />}
                    label={ar ? "تُباع بهذه الوحدة" : "Sold in this unit"}
                    tone="emerald"
                  />
                  <QuantityInput
                    data-form-nav=""
                    value={row.sale_price === "" ? null : Number(row.sale_price)}
                    onValueChange={(next) =>
                      update(index, { sale_price: next == null ? "" : String(next) })
                    }
                    decimals={4}
                    min={0}
                    disabled={disabled || !row.can_sell}
                    aria-label={ar ? "سعر البيع لهذه الوحدة" : "Sales price"}
                    placeholder={
                      suggestedPrice != null
                        ? ar
                          ? `سعر البيع (تلقائي: ${toSystemDigits(String(Number(suggestedPrice.toFixed(4))))})`
                          : `Sales price (auto: ${suggestedPrice})`
                        : ar
                          ? "سعر البيع (اختياري)"
                          : "Sales price (optional)"
                    }
                    className="h-10 rounded-xl"
                  />
                </div>
              )}
              {canPurchase && (
                <div className="space-y-1">
                  <PillToggle
                    active={row.can_purchase}
                    disabled={disabled}
                    onToggle={() => update(index, { can_purchase: !row.can_purchase })}
                    icon={<ShoppingCart className="size-3.5" />}
                    label={ar ? "تُشترى بهذه الوحدة" : "Bought in this unit"}
                    tone="sky"
                  />
                  <QuantityInput
                    data-form-nav=""
                    value={row.purchase_price === "" ? null : Number(row.purchase_price)}
                    onValueChange={(next) =>
                      update(index, { purchase_price: next == null ? "" : String(next) })
                    }
                    decimals={4}
                    min={0}
                    disabled={disabled || !row.can_purchase}
                    aria-label={ar ? "سعر الشراء المرجعي" : "Reference purchase price"}
                    placeholder={ar ? "سعر الشراء المرجعي (اختياري)" : "Purchase price (optional)"}
                    className="h-10 rounded-xl"
                  />
                </div>
              )}
            </div>

            {/* خيارات متقدمة */}
            <button
              type="button"
              onClick={() => setExpanded((cur) => ({ ...cur, [index]: !open }))}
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
          </article>
        );
      })}
    </section>
  );
}

function PillToggle({
  active,
  disabled,
  onToggle,
  icon,
  label,
  tone,
}: {
  active: boolean;
  disabled?: boolean;
  onToggle: () => void;
  icon: React.ReactNode;
  label: string;
  tone: "emerald" | "sky";
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={active}
      data-form-nav=""
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-bold transition",
        active
          ? tone === "emerald"
            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
          : "border-border text-muted-foreground",
      )}
    >
      {icon}
      {label}
    </button>
  );
}
