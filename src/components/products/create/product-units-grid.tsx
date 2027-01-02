/**
 * ProductUnitsGrid — جدول «الوحدات والأسعار» في واجهة إنشاء الصنف.
 *
 * بنفس لغة جداول بنود الفاتورة والتسوية الجردية والقيود الافتتاحية:
 *   • الصف الأول هو وحدة الأساس (يُحفظ بها الرصيد والتكلفة، معاملها 1).
 *   • كل صف بعده وحدة إضافية: كم وحدة أساس تحتوي، سعر شرائها وبيعها،
 *     الهامش المحسوب، باركوداتها، وهل تُستخدم في البيع / الشراء.
 *   • السعر الفارغ يُقترح تلقائياً = سعر الأساس × المحتوى (يظهر باهتاً).
 *   • «التسعير من وحدة»: اختر أي وحدة (مثلاً علبة 1000 لتر) واكتب سعرها، فيُقسَم
 *     على محتواها ليصبح سعر وحدة الأساس، ثم يُضرب في محتوى كل وحدة أخرى — أكبر
 *     أو أصغر — للشراء والبيع كلٌّ على حدة.
 *   • الصف الواحد يبقى سطراً واحداً: الأعمدة مضغوطة وتتبع عرض الحاوية نفسها
 *     (container query) لا عرض الشاشة، وعمود الباركود يُخفى من زر رأس القسم.
 *   • الأسعار حتى 9 منازل عشرية (تطابق numeric(24,9) في قاعدة البيانات).
 *
 * لوحة المفاتيح:
 *   ↵ / Tab      الحقل التالي (نفس طبقة التنقل الموحدة في النظام)
 *   ↑ / ↓        نفس العمود في الصف السابق / التالي
 *   Alt+N        وحدة جديدة (من الشاشة الأم)
 *   Alt+Delete   حذف الصف الحالي
 */
import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowLeftRight,
  Barcode,
  Calculator,
  Crown,
  Lock,
  Plus,
  ScanBarcode,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { FormCombobox, type FormComboboxOption } from "@/components/products/product-form-combobox";
import { unitDimensionFilters, unitDimensionMeta } from "@/components/products/unit-dimensions";
import {
  deriveConversion,
  type ProductUomDraft,
} from "@/components/products/product-uom-settings-editor";
import type { ProductCreateMeta } from "./use-product-create-meta";

export type UnitDraft = ProductUomDraft & { key: string };
type UnitChoice = ProductCreateMeta["units"][number];

export interface ProductUnitsGridProps {
  isRtl: boolean;
  units: UnitChoice[];
  baseUnitId: string;
  onBaseUnitChange: (unitId: string) => void;
  baseSalePrice: number | null;
  onBaseSalePriceChange: (value: number | null) => void;
  baseCostPrice: number | null;
  onBaseCostPriceChange: (value: number | null) => void;
  baseBarcode: string;
  onBaseBarcodeChange: (value: string) => void;
  onScanBaseBarcode?: () => void;
  showBarcode: boolean;
  rows: UnitDraft[];
  onRowsChange: (rows: UnitDraft[]) => void;
  /** طبيعة الصنف تسمح بالبيع / الشراء أصلاً. */
  canSell: boolean;
  canPurchase: boolean;
  /** يملك المستخدم إدارة وحدات إضافية (مالك / مدير) والجداول مطبّقة. */
  allowAlternates: boolean;
  canViewCost: boolean;
  salesUnitId: string;
  purchaseUnitId: string;
  onAddUnit: (unitId?: string) => void;
  onCreateUnit?: () => void;
  currencySymbol: string;
  disabled?: boolean;
}

const unitName = (unit: UnitChoice | undefined, ar: boolean) =>
  unit ? (ar ? unit.name_ar || unit.name : unit.name || unit.name_ar || "") : "";

/** دقة أسعار وتكاليف الوحدة — تطابق numeric(24,9) في الخادم. */
export const PRICE_DECIMALS = 9;

/** تقريب لـ 9 منازل دون ذيول الفاصلة العائمة (0.30000000000000004). */
export function roundPrice(value: number): number {
  return Number(value.toFixed(PRICE_DECIMALS));
}

export function fmtNumber(value: number | null | undefined, max = PRICE_DECIMALS): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return toSystemDigits(
    new Intl.NumberFormat("en-US", { maximumFractionDigits: max }).format(
      Number(value.toFixed(Math.min(max, 12))),
    ),
  );
}

export function marginOf(sale: number | null, cost: number | null): number | null {
  if (sale == null || cost == null || !(sale > 0)) return null;
  return ((sale - cost) / sale) * 100;
}

export function marginTone(margin: number | null): string {
  if (margin == null) return "text-muted-foreground/60";
  if (margin < 0) return "text-rose-600 dark:text-rose-400";
  if (margin < 8) return "text-amber-600 dark:text-amber-400";
  return "text-emerald-600 dark:text-emerald-400";
}

/** نفس منطق محرر الوحدات: الوحدات المعدودة تُتداول بأعداد صحيحة. */
export function defaultQuantityIncrement(unit: UnitChoice | undefined, factor: string) {
  if (["COUNT", "PACKAGING", "CUSTOM"].includes(unit?.dimension_code ?? "")) return "1";
  const f = Number(factor);
  if (!Number.isFinite(f) || f <= 0) return "0.001";
  // الخطوة تُقرَّب لـ 6 خانات — قيد الخادم quantity_increment = round(…, 6).
  return String(Math.max(0.000001, Number((0.001 / f).toFixed(6))));
}

export function unitOption(unit: UnitChoice, ar: boolean, extra?: Partial<FormComboboxOption>) {
  const dim = unitDimensionMeta(unit.dimension_code);
  return {
    id: unit.id,
    label: unitName(unit, ar),
    sublabel: ar
      ? `${dim.labelAr}${unit.short_name && unit.short_name !== unit.name_ar ? ` · ${unit.short_name}` : ""}`
      : dim.labelEn,
    icon: dim.icon(),
    tone: dim.tone,
    filterId: dim.code,
    group: ar ? dim.labelAr : dim.labelEn,
    keywords: `${unit.short_name ?? ""} ${unit.name ?? ""}`,
    ...extra,
  } satisfies FormComboboxOption;
}

const DIM_ORDER = ["COUNT", "MASS", "VOLUME", "LENGTH", "AREA", "TIME", "PACKAGING", "CUSTOM"];

/*
 * تخطيط الصف يتبع عرض الحاوية (`@container`) لا الشاشة: الجدول يعيش داخل عمود
 * من واجهة الصنف وليس بعرض الشاشة كاملة، فكان `xl:` يفرض سطراً واحداً أعرض من
 * الحاوية ويخرج عنها. السطر الواحد يظهر متى اتسعت الحاوية له، وإخفاء الباركود
 * يُصغّر الحد المطلوب فيظهر السطر الواحد في حاوية أضيق.
 * الأصناف كاملة حرفية هنا ليلتقطها Tailwind.
 */
const LAYOUT = {
  withBarcode: {
    grid: "@min-[35.5rem]:grid-cols-[1.5rem_minmax(5.5rem,1.3fr)_minmax(3.75rem,0.6fr)_minmax(4.25rem,1fr)_minmax(4.25rem,1fr)_3rem_minmax(4.5rem,0.8fr)_3.75rem_1.25rem]",
    show: "@min-[35.5rem]:grid",
    hide: "@min-[35.5rem]:hidden",
    one: "@min-[35.5rem]:col-span-1",
    block: "@min-[35.5rem]:block",
    flex: "@min-[35.5rem]:flex",
    center: "@min-[35.5rem]:items-center",
    justify: "@min-[35.5rem]:justify-center",
    compact:
      "@min-[35.5rem]:[&_[data-combo-icon]]:hidden @min-[35.5rem]:[&_[data-combo-meta]]:hidden @min-[50rem]:[&_[data-combo-icon]]:contents",
  },
  noBarcode: {
    grid: "@lg:grid-cols-[1.5rem_minmax(6rem,1.3fr)_minmax(3.75rem,0.6fr)_minmax(4.25rem,1fr)_minmax(4.25rem,1fr)_3rem_3.75rem_1.25rem]",
    show: "@lg:grid",
    hide: "@lg:hidden",
    one: "@lg:col-span-1",
    block: "@lg:block",
    flex: "@lg:flex",
    center: "@lg:items-center",
    justify: "@lg:justify-center",
    compact:
      "@lg:[&_[data-combo-icon]]:hidden @lg:[&_[data-combo-meta]]:hidden @min-[46rem]:[&_[data-combo-icon]]:contents",
  },
} as const;
type Layout = (typeof LAYOUT)[keyof typeof LAYOUT];

const CELL_INPUT =
  "h-8 rounded-md border-border/70 bg-background px-1.5 text-center font-mono text-[12px] font-bold tabular-nums [direction:ltr]";

function CellLabel({ children, L }: { children: ReactNode; L: Layout }) {
  return (
    <span className={cn("mb-1 block text-[10px] font-semibold text-muted-foreground", L.hide)}>
      {children}
    </span>
  );
}

/** «base» = التسعير من وحدة الأساس (السلوك الافتراضي)، وإلا مفتاح صف الوحدة. */
type PriceAnchor = "base" | string;

export function ProductUnitsGrid({
  isRtl,
  units,
  baseUnitId,
  onBaseUnitChange,
  baseSalePrice,
  onBaseSalePriceChange,
  baseCostPrice,
  onBaseCostPriceChange,
  baseBarcode,
  onBaseBarcodeChange,
  onScanBaseBarcode,
  showBarcode,
  rows,
  onRowsChange,
  canSell,
  canPurchase,
  allowAlternates,
  canViewCost,
  salesUnitId,
  purchaseUnitId,
  onAddUnit,
  onCreateUnit,
  currencySymbol,
  disabled = false,
}: ProductUnitsGridProps) {
  const ar = isRtl;
  const L: Layout = showBarcode ? LAYOUT.withBarcode : LAYOUT.noBarcode;
  const gridRef = useRef<HTMLDivElement | null>(null);
  const baseUnit = units.find((u) => u.id === baseUnitId);
  const baseLabel = unitName(baseUnit, ar);
  const [anchor, setAnchor] = useState<PriceAnchor>("base");

  const sortedUnits = useMemo(
    () =>
      [...units].sort(
        (a, b) =>
          DIM_ORDER.indexOf(a.dimension_code ?? "CUSTOM") -
          DIM_ORDER.indexOf(b.dimension_code ?? "CUSTOM"),
      ),
    [units],
  );

  const compatible = useMemo(
    () => sortedUnits.filter((u) => u.id !== baseUnitId && deriveConversion(u, baseUnit) !== null),
    [sortedUnits, baseUnitId, baseUnit],
  );
  const used = useMemo(
    () => new Set([baseUnitId, ...rows.map((r) => r.unit_id)]),
    [baseUnitId, rows],
  );
  const suggestions = compatible.filter((u) => !used.has(u.id)).slice(0, 6);

  const anchorRow = anchor === "base" ? null : (rows.find((r) => r.key === anchor) ?? null);
  const anchorFactor = anchorRow ? Number(anchorRow.factor_to_base) || 0 : 1;
  const anchorActive = Boolean(anchorRow && anchorRow.unit_id && anchorFactor > 0);

  const update = useCallback(
    (key: string, patch: Partial<UnitDraft>) =>
      onRowsChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r))),
    [rows, onRowsChange],
  );

  /**
   * التسعير من وحدة: سعر الوحدة المختارة ÷ محتواها = سعر الأساس، ثم
   * سعر كل وحدة = سعر الوحدة المختارة × (محتواها ÷ محتوى الوحدة المختارة).
   * الحساب من السعر المُدخل مباشرة (لا من سعر أساس مقرّب) حتى لا تتراكم الكسور،
   * والوحدة المختارة تحتفظ بسعرها كما كُتب حرفياً.
   */
  const applyAnchor = useCallback(
    (key: string, prices: { sale?: number | null; purchase?: number | null }) => {
      const source = rows.find((r) => r.key === key);
      const fA = source ? Number(source.factor_to_base) || 0 : 0;
      if (!source || !(fA > 0)) return;
      const kinds = (["sale", "purchase"] as const).filter((k) => k in prices);
      let next = rows;
      for (const kind of kinds) {
        const price = prices[kind] ?? null;
        const field = kind === "sale" ? "sale_price" : "purchase_price";
        if (price == null) {
          next = next.map((r) => (r.key === key ? { ...r, [field]: "" } : r));
          continue;
        }
        const base = roundPrice(price / fA);
        if (kind === "sale") onBaseSalePriceChange(base);
        else onBaseCostPriceChange(base);
        next = next.map((r) => {
          if (r.key === key) return { ...r, [field]: String(price) };
          const f = Number(r.factor_to_base) || 0;
          if (!r.unit_id || !(f > 0)) return r;
          return { ...r, [field]: String(roundPrice((price * f) / fA)) };
        });
      }
      onRowsChange(next);
    },
    [rows, onRowsChange, onBaseSalePriceChange, onBaseCostPriceChange],
  );

  const chooseAnchor = useCallback(
    (key: PriceAnchor) => {
      if (key === "base" || anchor === key) {
        setAnchor("base");
        return;
      }
      setAnchor(key);
      // سعر مكتوب مسبقاً في الوحدة المختارة يُوزَّع فوراً على بقية الوحدات.
      const row = rows.find((r) => r.key === key);
      if (!row) return;
      const prices: { sale?: number; purchase?: number } = {};
      if (row.sale_price.trim() !== "" && Number(row.sale_price) > 0)
        prices.sale = Number(row.sale_price);
      if (canViewCost && row.purchase_price.trim() !== "" && Number(row.purchase_price) > 0)
        prices.purchase = Number(row.purchase_price);
      if (Object.keys(prices).length > 0) applyAnchor(key, prices);
    },
    [anchor, rows, canViewCost, applyAnchor],
  );

  const changeUnit = useCallback(
    (key: string, unitId: string) => {
      const unit = units.find((u) => u.id === unitId);
      const conv = deriveConversion(unit, baseUnit);
      const current = rows.find((r) => r.key === key);
      const factor = conv?.factor ?? current?.factor_to_base ?? "1";
      update(key, {
        unit_id: unitId,
        conversion_basis: conv?.basis ?? "ITEM_SPECIFIC",
        factor_to_base: factor,
        conversion_note: "",
        quantity_increment: defaultQuantityIncrement(unit, factor),
      });
    },
    [units, baseUnit, rows, update],
  );

  const removeRow = useCallback(
    (key: string) => {
      if (anchor === key) setAnchor("base");
      onRowsChange(rows.filter((r) => r.key !== key));
    },
    [rows, onRowsChange, anchor],
  );

  /* ↑/↓ = نفس العمود في الصف المجاور، Alt+Delete = حذف الصف. */
  const onGridKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      const cell = target.closest<HTMLElement>("[data-grid-col]");
      if (!cell || !gridRef.current) return;
      const row = Number(cell.dataset.gridRow);
      const col = cell.dataset.gridCol;
      if (event.altKey && event.key === "Delete") {
        const draft = rows[row - 1];
        if (!draft) return;
        event.preventDefault();
        removeRow(draft.key);
        window.setTimeout(() => {
          const prev = gridRef.current?.querySelector<HTMLElement>(
            `[data-grid-row="${row - 1}"][data-grid-col="unit"] button, [data-grid-row="${row - 1}"][data-grid-col="unit"] input`,
          );
          prev?.focus();
        }, 30);
        return;
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // داخل قائمة مفتوحة تبقى الأسهم لها.
      if (target.closest("[cmdk-root]")) return;
      const nextRow = row + (event.key === "ArrowDown" ? 1 : -1);
      const next = gridRef.current.querySelector<HTMLElement>(
        `[data-grid-row="${nextRow}"][data-grid-col="${col}"]`,
      );
      const focusable = next?.querySelector<HTMLElement>("input, button") ?? null;
      if (!focusable) return;
      event.preventDefault();
      focusable.focus();
      if (focusable instanceof HTMLInputElement) focusable.select();
    },
    [rows, removeRow],
  );

  const baseOptions = useMemo(
    () =>
      sortedUnits
        .filter((unit) => unit.is_base_eligible !== false || unit.id === baseUnitId)
        .map((unit) => unitOption(unit, ar)),
    [sortedUnits, ar, baseUnitId],
  );

  const priceCell = (
    rowIndex: number,
    kind: "purchase" | "sale",
    value: number | null,
    onChange: (v: number | null) => void,
    suggested: number | null,
    enabled: boolean,
    isAnchor: boolean,
  ) => (
    <div data-grid-row={rowIndex} data-grid-col={kind} className="min-w-0">
      <CellLabel L={L}>
        {kind === "sale" ? (ar ? "سعر البيع" : "Sale price") : ar ? "سعر الشراء" : "Purchase price"}
      </CellLabel>
      {kind === "purchase" && !canViewCost ? (
        <span className="flex h-8 items-center justify-center rounded-md border border-dashed border-border/70 text-[10px] text-muted-foreground">
          {ar ? "مخفي" : "Hidden"}
        </span>
      ) : (
        <div className="relative">
          <QuantityInput
            data-form-nav=""
            value={value}
            onValueChange={onChange}
            decimals={PRICE_DECIMALS}
            min={0}
            groupThousands
            disabled={disabled || !enabled}
            placeholder={suggested != null ? fmtNumber(suggested) : "0.00"}
            title={value != null ? fmtNumber(value) : undefined}
            aria-label={
              kind === "sale"
                ? ar
                  ? `سعر بيع الصف ${rowIndex + 1}`
                  : `Sale price, row ${rowIndex + 1}`
                : ar
                  ? `سعر شراء الصف ${rowIndex + 1}`
                  : `Purchase price, row ${rowIndex + 1}`
            }
            className={cn(
              CELL_INPUT,
              kind === "sale"
                ? "border-primary/30 bg-primary/[0.03] text-primary focus:border-primary"
                : "text-foreground",
              isAnchor && "border-amber-500/60 ring-1 ring-amber-500/30",
              !enabled && "opacity-45",
            )}
            containerClassName="min-w-0 w-full"
          />
          {value == null && suggested != null && enabled && (
            <span className="pointer-events-none absolute -top-1.5 start-1 rounded bg-sky-500/12 px-1 text-[8px] font-bold text-sky-700 dark:text-sky-300">
              {ar ? "تلقائي" : "auto"}
            </span>
          )}
        </div>
      )}
    </div>
  );

  /** زر «سعّر من هذه الوحدة» يجاور رقم الصف — صغير ولا يأخذ عموداً خاصاً. */
  const anchorButton = (key: PriceAnchor, label: string, enabled: boolean) => {
    const active = anchor === key || (key === "base" && !anchorActive);
    return (
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled || !enabled}
        onClick={() => chooseAnchor(key)}
        aria-pressed={active}
        title={
          ar
            ? active
              ? `التسعير من «${label}» — اكتب سعرها فتُحسب بقية الوحدات`
              : `سعّر من «${label}»`
            : active
              ? `Pricing from "${label}"`
              : `Price from "${label}"`
        }
        className={cn(
          "grid size-5 shrink-0 place-items-center rounded transition",
          active
            ? "bg-amber-500 text-white shadow-sm"
            : "text-muted-foreground/50 hover:bg-amber-500/15 hover:text-amber-600",
          !enabled && "pointer-events-none opacity-30",
        )}
      >
        <Calculator className="size-3" />
      </button>
    );
  };

  const usagePills = (
    rowIndex: number,
    sell: boolean,
    buy: boolean,
    onToggle: ((flag: "can_sell" | "can_purchase") => void) | null,
    isDefaultSale: boolean,
    isDefaultPurchase: boolean,
  ) => (
    <div data-grid-row={rowIndex} data-grid-col="usage" className="min-w-0">
      <CellLabel L={L}>{ar ? "الاستخدام" : "Used for"}</CellLabel>
      <div className="flex h-8 items-center justify-center gap-1">
        {(
          [
            {
              flag: "can_sell" as const,
              on: sell && canSell,
              allowed: canSell,
              label: ar ? "بيع" : "Sell",
              icon: <ShoppingCart className="size-3.5" />,
              isDefault: isDefaultSale,
              tone: "border-emerald-500/45 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
            },
            {
              flag: "can_purchase" as const,
              on: buy && canPurchase,
              allowed: canPurchase,
              label: ar ? "شراء" : "Buy",
              icon: <ShoppingBag className="size-3.5" />,
              isDefault: isDefaultPurchase,
              tone: "border-sky-500/45 bg-sky-500/12 text-sky-600 dark:text-sky-300",
            },
          ] as const
        ).map((pill) => (
          <button
            key={pill.flag}
            type="button"
            data-form-nav=""
            aria-pressed={pill.on}
            aria-label={pill.label}
            disabled={disabled || !pill.allowed || !onToggle}
            onClick={() => onToggle?.(pill.flag)}
            title={
              pill.isDefault
                ? `${pill.label} — ${ar ? "الوحدة الافتراضية" : "default"}`
                : pill.label
            }
            className={cn(
              "relative grid size-7 shrink-0 place-items-center rounded-full border text-[10px] font-bold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
              pill.on
                ? cn(pill.tone, "shadow-xs")
                : "border-dashed border-border/80 bg-transparent text-muted-foreground/45 hover:text-muted-foreground",
              onToggle && pill.allowed && "hover:scale-105 active:scale-95",
              !onToggle && "cursor-default",
              !pill.allowed && "opacity-40",
            )}
          >
            {pill.icon}
            {pill.isDefault && pill.on && (
              <span className="absolute -top-1 -end-1 grid size-3.5 place-items-center rounded-full bg-amber-400 text-white ring-2 ring-card">
                <Crown className="size-2" aria-hidden />
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );

  const barcodeInput =
    "h-8 w-full min-w-0 rounded-md border border-border/70 bg-background px-1.5 font-mono text-[11px] outline-none transition placeholder:font-sans placeholder:text-[10px] placeholder:text-muted-foreground/50 focus:border-primary focus:ring-2 focus:ring-primary/15";

  return (
    <div className="@container space-y-2">
      {/* شريط «التسعير من وحدة» — يظهر عند اختيار وحدة غير الأساس */}
      {anchorActive && anchorRow ? (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-2 py-1.5 text-[11px] text-amber-800 animate-in fade-in slide-in-from-top-1 duration-200 dark:text-amber-200">
          <Calculator className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {ar ? (
              <>
                التسعير من{" "}
                <b>
                  «
                  {unitName(
                    units.find((u) => u.id === anchorRow.unit_id),
                    ar,
                  )}
                  »
                </b>
                {" — "}اكتب سعر شرائها أو بيعها فيُقسَم على{" "}
                <b className="font-mono">{fmtNumber(anchorFactor)}</b> {baseLabel} لسعر الأساس، ثم
                تُحسب بقية الوحدات.
              </>
            ) : (
              <>
                Pricing from{" "}
                <b>
                  {unitName(
                    units.find((u) => u.id === anchorRow.unit_id),
                    ar,
                  )}
                </b>{" "}
                — its price ÷ {fmtNumber(anchorFactor)} {baseLabel} sets the base price; every other
                unit follows.
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => setAnchor("base")}
            className="grid size-5 shrink-0 place-items-center rounded hover:bg-amber-500/20"
            aria-label={ar ? "العودة للتسعير من وحدة الأساس" : "Back to base-unit pricing"}
          >
            <X className="size-3" />
          </button>
        </div>
      ) : null}

      {/* رأس الجدول — حين تتسع الحاوية للسطر الواحد */}
      <div
        className={cn(
          "hidden items-center gap-1.5 rounded-xl border border-border/60 bg-gradient-to-b from-muted/50 to-muted/25 px-1.5 py-1.5 text-[10px] font-bold text-muted-foreground",
          L.show,
          L.grid,
        )}
      >
        <span className="text-center">#</span>
        <span>{ar ? "الوحدة" : "Unit"}</span>
        <span className="text-center">{ar ? "المحتوى" : "Contains"}</span>
        <span className="truncate text-center">
          {ar ? "الشراء" : "Purchase"} <span className="font-normal">({currencySymbol})</span>
        </span>
        <span className="truncate text-center">
          {ar ? "البيع" : "Sale"} <span className="font-normal">({currencySymbol})</span>
        </span>
        <span className="text-center">{ar ? "الهامش" : "Margin"}</span>
        {showBarcode && <span className="text-center">{ar ? "الباركود" : "Barcode"}</span>}
        <span className="text-center">{ar ? "الاستخدام" : "Use"}</span>
        <span />
      </div>

      <div ref={gridRef} onKeyDown={onGridKeyDown} className="space-y-1" data-units-grid>
        {/* ═══ صف وحدة الأساس ═══ */}
        <div
          className={cn(
            "grid grid-cols-2 items-end gap-1.5 rounded-xl border border-primary/25 bg-gradient-to-l from-primary/[0.07] via-card to-card p-1.5 shadow-xs @md:grid-cols-4",
            L.center,
            L.grid,
          )}
        >
          <span
            className={cn("col-span-2 flex items-center gap-1 @md:col-span-4", L.one, L.justify)}
          >
            <span className="grid size-6 place-items-center rounded-full bg-gradient-to-br from-primary to-primary/75 text-[10px] font-black text-primary-foreground shadow-sm ring-2 ring-primary/15">
              {toSystemDigits(1)}
            </span>
            <span className={cn("flex-1 text-[11px] font-bold text-primary", L.hide)}>
              {ar ? "وحدة الأساس — يُحفظ بها المخزون والتكلفة" : "Base unit — stock & cost"}
            </span>
            {rows.length > 0 && (
              <span className={L.hide}>{anchorButton("base", baseLabel, Boolean(baseUnitId))}</span>
            )}
          </span>

          <div data-grid-row={0} data-grid-col="unit" className={cn("col-span-2 min-w-0", L.one)}>
            <CellLabel L={L}>{ar ? "وحدة الأساس" : "Base unit"}</CellLabel>
            <div className="flex items-center gap-1">
              <div className={cn("min-w-0 flex-1", L.compact)}>
                <FormCombobox
                  title={ar ? "وحدة الأساس" : "Base unit"}
                  subtitle={
                    ar ? "يُحفظ بها رصيد المخزون والتكلفة" : "Stock and cost are kept in this unit"
                  }
                  value={baseUnitId}
                  onChange={onBaseUnitChange}
                  placeholder={ar ? "اختر وحدة الأساس" : "Choose base unit"}
                  clearable={false}
                  lang={ar ? "ar" : "en"}
                  options={baseOptions}
                  filters={unitDimensionFilters(ar)}
                  onAddNew={onCreateUnit ? () => onCreateUnit() : undefined}
                  addNewLabel={ar ? "إضافة وحدة قياس جديدة" : "Create a unit"}
                  disabled={disabled}
                  className="h-8 rounded-lg text-[12px]"
                />
              </div>
              {rows.length > 0 && (
                <span className={cn("hidden", L.block)}>
                  {anchorButton("base", baseLabel, Boolean(baseUnitId))}
                </span>
              )}
            </div>
          </div>

          <div className="min-w-0">
            <CellLabel L={L}>{ar ? "المحتوى" : "Contains"}</CellLabel>
            <span className="flex h-8 items-center justify-center gap-1 rounded-md border border-primary/20 bg-primary/[0.05] font-mono text-[12px] font-black text-primary">
              <Lock className="size-2.5 opacity-70" />
              {toSystemDigits(1)}
            </span>
          </div>

          {priceCell(
            0,
            "purchase",
            baseCostPrice,
            (v) => {
              if (anchorActive) setAnchor("base");
              onBaseCostPriceChange(v);
            },
            null,
            true,
            false,
          )}
          {priceCell(
            0,
            "sale",
            baseSalePrice,
            (v) => {
              if (anchorActive) setAnchor("base");
              onBaseSalePriceChange(v);
            },
            null,
            canSell,
            false,
          )}

          <MarginCell
            sale={baseSalePrice}
            cost={canViewCost ? baseCostPrice : null}
            ar={ar}
            L={L}
          />

          {showBarcode && (
            <div data-grid-row={0} data-grid-col="barcode" className="min-w-0">
              <CellLabel L={L}>{ar ? "الباركود" : "Barcode"}</CellLabel>
              <div className="relative">
                <input
                  data-form-nav=""
                  dir="ltr"
                  value={baseBarcode}
                  onChange={(e) => onBaseBarcodeChange(e.target.value)}
                  placeholder="628100…"
                  disabled={disabled}
                  aria-label={ar ? "باركود وحدة الأساس" : "Base unit barcode"}
                  className={cn(barcodeInput, onScanBaseBarcode && "pe-7")}
                />
                {onScanBaseBarcode && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={onScanBaseBarcode}
                    title={ar ? "مسح بالكاميرا" : "Scan with camera"}
                    className="absolute inset-y-0 end-0 grid w-7 place-items-center text-muted-foreground transition hover:text-primary"
                  >
                    <ScanBarcode className="size-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {usagePills(
            0,
            canSell,
            canPurchase,
            null,
            salesUnitId === baseUnitId,
            purchaseUnitId === baseUnitId,
          )}
          <span className={cn("hidden", L.block)} />
        </div>

        {/* ═══ الوحدات الإضافية ═══ */}
        {rows.map((row, index) => {
          const rowIndex = index + 1;
          const unit = units.find((u) => u.id === row.unit_id);
          const label = unitName(unit, ar);
          const factor = Number(row.factor_to_base) || 0;
          const locked = row.conversion_basis === "STANDARD" && Boolean(row.unit_id);
          const isAnchor = anchorActive && anchor === row.key;
          const sale = row.sale_price.trim() === "" ? null : Number(row.sale_price);
          const purchase = row.purchase_price.trim() === "" ? null : Number(row.purchase_price);
          const suggestedSale =
            baseSalePrice != null && factor > 0 ? roundPrice(baseSalePrice * factor) : null;
          const suggestedCost =
            baseCostPrice != null && factor > 0 ? roundPrice(baseCostPrice * factor) : null;
          const conversionText =
            row.unit_id && factor > 0
              ? `${toSystemDigits(1)} ${label} = ${fmtNumber(factor, 12)} ${baseLabel}`
              : undefined;
          const options = compatible
            .filter((u) => u.id === row.unit_id || !used.has(u.id))
            .map((u) => {
              const conv = deriveConversion(u, baseUnit);
              return unitOption(u, ar, {
                badge:
                  conv?.basis === "STANDARD"
                    ? ar
                      ? "قياسي"
                      : "Std"
                    : conv?.basis === "FIXED_PACKAGE"
                      ? ar
                        ? "عبوة"
                        : "Pack"
                      : ar
                        ? "خاص"
                        : "Custom",
              });
            });
          const canAnchor = Boolean(row.unit_id) && factor > 0;
          return (
            <div
              key={row.key}
              className={cn(
                "group grid grid-cols-2 items-end gap-1.5 rounded-xl border bg-card p-1.5 transition @md:grid-cols-4",
                isAnchor
                  ? "border-amber-500/45 bg-amber-500/[0.04]"
                  : "border-border/70 hover:border-primary/25",
                "animate-in fade-in slide-in-from-top-1 duration-200",
                L.center,
                L.grid,
              )}
            >
              <span
                className={cn(
                  "col-span-1 flex items-center gap-1 @md:col-span-3",
                  L.one,
                  L.justify,
                )}
              >
                <span
                  className={cn(
                    "grid size-6 place-items-center rounded-full bg-violet-500/12 font-mono text-[10px] font-black text-violet-600 ring-1 ring-violet-500/25 dark:text-violet-300",
                    "hidden",
                    L.show,
                    "mx-auto",
                  )}
                >
                  {toSystemDigits(rowIndex + 1)}
                </span>
                <span className={cn("flex items-center gap-1", L.hide)}>
                  <span className="grid size-6 place-items-center rounded-full bg-violet-500/12 font-mono text-[10px] font-black text-violet-600 ring-1 ring-violet-500/25 dark:text-violet-300">
                    {toSystemDigits(rowIndex + 1)}
                  </span>
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    {ar ? "وحدة إضافية" : "Extra unit"}
                  </span>
                  {anchorButton(row.key, label, canAnchor)}
                </span>
              </span>
              <span className={cn("flex justify-end @md:col-span-1", L.hide)}>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => removeRow(row.key)}
                  aria-label={ar ? "حذف الوحدة" : "Remove unit"}
                  className="grid size-7 place-items-center rounded-md text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </span>

              <div
                data-grid-row={rowIndex}
                data-grid-col="unit"
                className={cn("col-span-2 min-w-0", L.one)}
              >
                <CellLabel L={L}>{ar ? "الوحدة" : "Unit"}</CellLabel>
                <div className="flex items-center gap-1">
                  <div className={cn("min-w-0 flex-1", L.compact)}>
                    <FormCombobox
                      title={ar ? "وحدة إضافية" : "Extra unit"}
                      subtitle={
                        ar
                          ? `الوحدات المتوافقة مع «${baseLabel}»`
                          : `Units compatible with "${baseLabel}"`
                      }
                      value={row.unit_id}
                      onChange={(value) => changeUnit(row.key, value)}
                      placeholder={ar ? "اختر الوحدة" : "Choose unit"}
                      clearable={false}
                      lang={ar ? "ar" : "en"}
                      options={options}
                      filters={unitDimensionFilters(ar)}
                      onAddNew={onCreateUnit ? () => onCreateUnit() : undefined}
                      addNewLabel={ar ? "إضافة وحدة قياس جديدة" : "Create a unit"}
                      disabled={disabled}
                      className="h-8 rounded-lg text-[12px]"
                    />
                  </div>
                  <span className={cn("hidden", L.block)}>
                    {anchorButton(row.key, label, canAnchor)}
                  </span>
                </div>
              </div>

              <div
                data-grid-row={rowIndex}
                data-grid-col="factor"
                className="min-w-0"
                title={conversionText}
              >
                <CellLabel L={L}>
                  {ar ? `المحتوى (${baseLabel || "أساس"})` : `Contains (${baseLabel || "base"})`}
                </CellLabel>
                {locked ? (
                  <span className="flex h-8 min-w-0 items-center justify-center gap-1 overflow-hidden rounded-md border border-sky-500/25 bg-sky-500/[0.06] px-1 font-mono text-[12px] font-black text-sky-700 dark:text-sky-300">
                    <Lock className="size-2.5 shrink-0 opacity-70" />
                    <span className="truncate">{fmtNumber(factor, 12)}</span>
                  </span>
                ) : (
                  <QuantityInput
                    data-form-nav=""
                    value={row.factor_to_base === "" ? null : Number(row.factor_to_base)}
                    onValueChange={(v) => {
                      const f = v == null ? "" : String(v);
                      update(row.key, {
                        factor_to_base: f,
                        quantity_increment: defaultQuantityIncrement(unit, f || "1"),
                      });
                    }}
                    decimals={6}
                    min={0}
                    disabled={disabled || !row.unit_id}
                    placeholder="24"
                    aria-label={ar ? `محتوى الصف ${rowIndex + 1}` : `Factor, row ${rowIndex + 1}`}
                    className={cn(CELL_INPUT, "border-amber-500/30 bg-amber-500/[0.04]")}
                    containerClassName="min-w-0 w-full"
                  />
                )}
              </div>

              {priceCell(
                rowIndex,
                "purchase",
                purchase,
                (v) =>
                  isAnchor
                    ? applyAnchor(row.key, { purchase: v })
                    : update(row.key, { purchase_price: v == null ? "" : String(v) }),
                canViewCost ? suggestedCost : null,
                canPurchase && row.can_purchase,
                isAnchor,
              )}
              {priceCell(
                rowIndex,
                "sale",
                sale,
                (v) =>
                  isAnchor
                    ? applyAnchor(row.key, { sale: v })
                    : update(row.key, { sale_price: v == null ? "" : String(v) }),
                suggestedSale,
                canSell && row.can_sell,
                isAnchor,
              )}

              <MarginCell
                sale={sale ?? suggestedSale}
                cost={canViewCost ? (purchase ?? suggestedCost) : null}
                ar={ar}
                L={L}
              />

              {showBarcode && (
                <div data-grid-row={rowIndex} data-grid-col="barcode" className="min-w-0">
                  <CellLabel L={L}>{ar ? "الباركود" : "Barcode"}</CellLabel>
                  <input
                    data-form-nav=""
                    dir="ltr"
                    value={row.barcodes}
                    onChange={(e) => update(row.key, { barcodes: e.target.value })}
                    placeholder={ar ? "باركود، أو أكثر بفاصلة" : "Comma separated"}
                    title={row.barcodes || undefined}
                    disabled={disabled || !row.unit_id}
                    aria-label={ar ? `باركود الصف ${rowIndex + 1}` : `Barcode, row ${rowIndex + 1}`}
                    className={barcodeInput}
                  />
                </div>
              )}

              {usagePills(
                rowIndex,
                row.can_sell,
                row.can_purchase,
                (flag) => update(row.key, { [flag]: !row[flag] } as Partial<UnitDraft>),
                Boolean(row.unit_id) && salesUnitId === row.unit_id,
                Boolean(row.unit_id) && purchaseUnitId === row.unit_id,
              )}

              <span className={cn("hidden justify-center", L.flex)}>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => removeRow(row.key)}
                  aria-label={ar ? "حذف الوحدة" : "Remove unit"}
                  title="Alt+Delete"
                  className="grid size-6 place-items-center rounded-full text-muted-foreground/60 opacity-60 transition hover:bg-rose-500/10 hover:text-rose-500 group-hover:opacity-100"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </span>

              {conversionText && (
                <p
                  className={cn(
                    "col-span-full -mt-0.5 flex items-center gap-1.5 ps-1 text-[10px] text-muted-foreground",
                    L.hide,
                  )}
                >
                  <ArrowLeftRight className="size-3 text-primary/70" />
                  <span className="font-semibold text-foreground/80">{conversionText}</span>
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* ═══ إضافة وحدة + اقتراحات سريعة ═══ */}
      {allowAlternates ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-dashed border-border/80 bg-surface/40 px-2 py-1.5">
          <button
            type="button"
            data-form-nav=""
            data-add-unit
            onClick={() => onAddUnit()}
            disabled={disabled || !baseUnitId || compatible.length <= rows.length}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-2.5 text-[11px] font-bold text-primary transition hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="size-3.5" />
            {ar ? "إضافة وحدة" : "Add unit"}
            <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-70 sm:inline">
              Alt+N
            </kbd>
          </button>
          {baseUnitId && suggestions.length > 0 && (
            <>
              <span className="flex items-center gap-1 px-1 text-[10px] text-muted-foreground">
                <Sparkles className="size-3 text-primary" />
                {ar ? "سريع:" : "Quick:"}
              </span>
              {suggestions.map((u) => {
                const dim = unitDimensionMeta(u.dimension_code);
                return (
                  <button
                    key={u.id}
                    type="button"
                    tabIndex={-1}
                    onClick={() => onAddUnit(u.id)}
                    disabled={disabled}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-bold transition hover:scale-[1.03] active:scale-95",
                      dim.chip,
                    )}
                  >
                    {dim.icon("size-3")}
                    {unitName(u, ar)}
                  </button>
                );
              })}
            </>
          )}
          {rows.length > 0 && baseUnitId && (
            <span className="ms-auto hidden items-center gap-1 text-[10px] text-muted-foreground sm:flex">
              <Calculator className="size-3 text-amber-600" />
              {ar ? "سعّر من أي وحدة بزر الحاسبة" : "Use the calculator to price from any unit"}
            </span>
          )}
          {!baseUnitId && (
            <span className="text-[10px] text-amber-600 dark:text-amber-400">
              {ar
                ? "اختر وحدة الأساس أولاً لإضافة الكرتون أو الدرزن وغيرها"
                : "Pick the base unit first"}
            </span>
          )}
        </div>
      ) : (
        <p className="flex items-center gap-1.5 rounded-lg border border-dashed border-border/70 px-3 py-2 text-[10px] text-muted-foreground">
          <Barcode className="size-3" />
          {ar
            ? "إدارة الوحدات الإضافية متاحة للمالك والمدير فقط."
            : "Extra units can be managed by owners and managers."}
        </p>
      )}
    </div>
  );
}

function MarginCell({
  sale,
  cost,
  ar,
  L,
}: {
  sale: number | null;
  cost: number | null;
  ar: boolean;
  L: Layout;
}) {
  const margin = marginOf(sale, cost);
  return (
    <div className="min-w-0">
      <CellLabel L={L}>{ar ? "الهامش" : "Margin"}</CellLabel>
      <span
        title={
          margin != null && sale != null && cost != null
            ? `${sale - cost >= 0 ? "+" : "−"}${fmtNumber(Math.abs(sale - cost))}`
            : undefined
        }
        className={cn(
          "flex h-8 items-center justify-center rounded-md bg-muted/30 font-mono text-[11px] font-black leading-none tabular-nums",
          marginTone(margin),
        )}
      >
        {margin == null ? "—" : `${fmtNumber(margin, 1)}%`}
      </span>
    </div>
  );
}
