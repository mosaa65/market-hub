import { withCurrencySymbol } from "@/lib/format";
import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Package2, Trash2, Wand2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import { Switch } from "@/components/ui/switch";
import { PackagingBillingPicker } from "@/components/milling/packaging-billing-picker";
import type { ProductPickerItem } from "@/components/products/product-picker";
import type { SellableProduct } from "@/lib/sales-invoice";
import { InvoiceProductFinder } from "@/components/sales/invoice-product-finder";
import type { MillingBagExchangePayload, MillingPackagingLinePayload } from "@/lib/milling/custody";
import { cn } from "@/lib/utils";

/** سطر مادة تعبئة كما يُحرَّر في الشاشة (نصوص حتى لا تقفز الأرقام أثناء الكتابة). */
export interface PackagingLineDraft {
  productId: string;
  quantity: string;
  billing: "BILLED" | "INCLUDED";
  unitPrice: string;
}

export interface BagExchangeDraft {
  enabled: boolean;
  productId: string;
  quantity: string;
  unitValue: string;
}

export interface MillingPackagingState {
  lines: PackagingLineDraft[];
  exchange: BagExchangeDraft;
}

export const EMPTY_PACKAGING: MillingPackagingState = {
  lines: [],
  exchange: { enabled: false, productId: "", quantity: "", unitValue: "" },
};

export interface PackagingItem extends ProductPickerItem {
  salePrice: number;
  costPrice: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (v: number, d?: number) => formatAmountNumber(v, { maxDecimals: d });

/** أصناف التعبئة المخزنية المملوكة للمنشأة مع رصيدها في المستودع. */
export function usePackagingItems(warehouseId?: string) {
  const products = useQuery({
    queryKey: ["milling", "packaging-products", "packaging-only"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("products")
        .select("id, sku, name, name_ar, item_class, sale_price, cost_price, package_weight_kg")
        .eq("is_active", true)
        .eq("item_nature", "GOOD")
        .eq("inventory_policy", "TRACKED")
        .eq("is_custody_item", false)
        // دور الصنف «مواد تعبئة» فقط — الحبوب والمواد الأولية لا تُصرف كأكياس.
        .eq("item_class", "PACKAGING")
        .order("name_ar", { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
  });
  const inventory = useQuery({
    queryKey: ["milling", "packaging-inventory", warehouseId ?? ""],
    enabled: Boolean(warehouseId),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("inventory")
        .select("product_id, quantity")
        .eq("warehouse_id", warehouseId)
        .eq("owner_type", "COMPANY")
        .is("owner_id", null);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 15_000,
  });
  // تكلفة «ضمن الخدمة» المعروضة = متوسط طبقة التكلفة في المستودع (ما يصرف به المحرك فعلاً).
  const costLayers = useQuery({
    queryKey: ["milling", "packaging-cost-layers", warehouseId ?? ""],
    enabled: Boolean(warehouseId),
    queryFn: async () => {
      const { data, error } = await (supabase.from("item_cost_layers" as never) as any)
        .select("product_id, quantity, total_value")
        .eq("warehouse_id", warehouseId)
        .eq("owner_type", "COMPANY")
        .is("owner_id", null);
      if (error) return [];
      return (data ?? []) as Array<{
        product_id: string;
        quantity: number | string | null;
        total_value: number | string | null;
      }>;
    },
    staleTime: 15_000,
  });
  const items = useMemo<PackagingItem[]>(() => {
    const layerCost = new Map<string, number>();
    for (const layer of costLayers.data ?? []) {
      const qty = Number(layer.quantity ?? 0);
      const value = Number(layer.total_value ?? 0);
      if (qty > 0 && value >= 0) layerCost.set(layer.product_id, value / qty);
    }
    const bal = new Map<string, number>(
      (inventory.data ?? []).map(
        (r: any) => [r.product_id, Number(r.quantity ?? 0)] as [string, number],
      ),
    );
    return (products.data ?? []).map((p: any) => ({
      id: p.id,
      sku: p.sku,
      nameAr: p.name_ar || p.name,
      name: p.name,
      item_class: p.item_class,
      package_weight_kg: p.package_weight_kg,
      balanceBags: bal.get(p.id) ?? 0,
      price: Number(p.sale_price ?? 0),
      salePrice: Number(p.sale_price ?? 0),
      costPrice: layerCost.get(p.id) ?? Number(p.cost_price ?? 0),
    }));
  }, [products.data, inventory.data, costLayers.data]);
  return { items, isLoading: products.isLoading, isSuccess: products.isSuccess };
}

/** إجماليات قسم التعبئة لاستخدامها في السلة والفاتورة. */
export function packagingTotals(state: MillingPackagingState, items: PackagingItem[]) {
  const billed = state.lines.filter((l) => l.billing === "BILLED");
  const billedTotal = round2(
    billed.reduce((a, l) => a + round2((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)), 0),
  );
  const includedQty = state.lines
    .filter((l) => l.billing === "INCLUDED")
    .reduce((a, l) => a + (Number(l.quantity) || 0), 0);
  const includedCost = round2(
    state.lines
      .filter((l) => l.billing === "INCLUDED")
      .reduce((a, l) => {
        const it = items.find((i) => i.id === l.productId);
        return a + (Number(l.quantity) || 0) * (it?.costPrice ?? 0);
      }, 0),
  );
  const ex = state.exchange;
  const exchangeValue =
    ex.enabled && ex.productId
      ? round2((Number(ex.quantity) || 0) * (Number(ex.unitValue) || 0))
      : 0;
  const issuedQty = state.lines.reduce((a, l) => a + (Number(l.quantity) || 0), 0);
  return { billedTotal, includedQty, includedCost, exchangeValue, issuedQty };
}

export function packagingPayload(state: MillingPackagingState): {
  packaging: MillingPackagingLinePayload[];
  bagExchange: MillingBagExchangePayload | null;
} {
  const packaging = state.lines
    .filter((l) => l.productId && Number(l.quantity) > 0)
    .map((l) => ({
      productId: l.productId,
      quantity: Number(l.quantity),
      billing: l.billing,
      unitPrice: l.billing === "INCLUDED" ? 0 : Number(l.unitPrice) || 0,
    }));
  const ex = state.exchange;
  const bagExchange =
    ex.enabled && ex.productId && Number(ex.quantity) > 0 && Number(ex.unitValue) > 0
      ? { productId: ex.productId, quantity: Number(ex.quantity), unitValue: Number(ex.unitValue) }
      : null;
  return { packaging, bagExchange };
}

/** سبب يمنع الحفظ (سعر مفوتر صفري، رصيد غير كافٍ…) أو null. */
export function packagingBlockingReason(
  state: MillingPackagingState,
  items: PackagingItem[],
  billingAllowed: boolean,
  billingLocked = false,
): string | null {
  for (const l of state.lines) {
    if (!l.productId || !(Number(l.quantity) > 0)) continue;
    const it = items.find((i) => i.id === l.productId);
    // في التعديل: السطر المفوتر (أصلاً) يُعكس ثم يعاد صرفُه بنفسه ولا يُفوتر مرة ثانية.
    if (l.billing === "BILLED" && billingLocked) continue;
    if (l.billing === "BILLED" && !billingAllowed)
      return "فوترة مواد التعبئة غير متاحة هنا — اجعلها «ضمن الخدمة».";
    if (l.billing === "BILLED" && !(Number(l.unitPrice) > 0))
      return `أدخل سعر «${it?.nameAr ?? "مادة التعبئة"}» أو اجعلها «ضمن الخدمة».`;
  }
  const ex = state.exchange;
  if (ex.enabled) {
    if (!billingAllowed) return "مقايضة الأكياس متاحة فقط مع فاتورة أجور الطحن.";
    if (!ex.productId) return "اختر صنف الأكياس المستلمة من العميل.";
    if (!(Number(ex.quantity) > 0)) return "حدد عدد الأكياس المستلمة من العميل.";
    if (!(Number(ex.unitValue) > 0)) return "حدد قيمة الكيس المستلم من العميل.";
  }
  return null;
}

function PackagingAvatar({
  tone = "violet",
  active,
}: {
  tone?: "violet" | "sky";
  active?: boolean;
}) {
  const Icon = tone === "sky" ? ArrowLeftRight : Package2;
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-xl ring-1 transition",
        tone === "sky"
          ? "bg-gradient-to-br from-sky-400/25 to-sky-500/5 text-sky-600 ring-sky-500/25 dark:text-sky-300"
          : "bg-gradient-to-br from-violet-400/25 to-violet-500/5 text-violet-600 ring-violet-500/25 dark:text-violet-300",
        active && "scale-105 shadow-sm",
      )}
    >
      <Icon className="size-4" strokeWidth={2.2} />
    </span>
  );
}

function toFinderProduct(item: PackagingItem): SellableProduct {
  return {
    id: item.id,
    name_ar: item.nameAr,
    name: item.nameAr || item.name || "",
    base_unit_label: "وحدة",
    default_unit_label: "وحدة",
    default_sales_factor: 1,
    sale_uoms: [],
    sku: item.sku || null,
    barcode: null,
    sale_price: item.salePrice,
    cost_price: item.costPrice,
    unit_id: null,
    base_uom_id: null,
    on_hand: item.balanceBags ?? 0,
    item_class: item.item_class ?? "PACKAGING",
    item_nature: null,
    inventory_policy: null,
    tracking: null,
  } as unknown as SellableProduct;
}

/**
 * باحث مواد التعبئة — نفس محرك باحث الاستلام/التسليم (↑/↓، Enter، كاش React Query)
 * بلون بنفسجي، يعرض رصيد مخزون المنشأة وسعر البيع لكل صنف.
 */
function PackagingFinder({
  items,
  addedIds,
  loading,
  disabled,
  listId,
  placeholder,
  ariaLabel,
  tone = "packaging",
  onPick,
  inputRef,
}: {
  items: PackagingItem[];
  addedIds?: Set<string>;
  loading?: boolean;
  disabled?: boolean;
  listId: string;
  placeholder: string;
  ariaLabel: string;
  tone?: "packaging" | "delivery";
  onPick: (item: PackagingItem) => void;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const products = useMemo(() => items.map(toFinderProduct), [items]);
  return (
    <InvoiceProductFinder
      products={products}
      isRtl
      tone={tone}
      searchIcon={tone === "delivery" ? ArrowLeftRight : Package2}
      hideRoleBadge
      showStock={false}
      loading={loading}
      disabled={disabled}
      listId={listId}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      inputRef={inputRef}
      advanceOnEmptyEnter
      emptyTitle={items.length === 0 ? "لا توجد مواد تعبئة مخزنية" : "لا يوجد صنف مطابق"}
      emptyHint={
        items.length === 0
          ? "أضف صنفاً بدور «مواد تعبئة» مع تتبع المخزون (أكياس، شوالات، خيوط…)."
          : "جرّب اسماً آخر (كيس، شوال، خيط…)."
      }
      onPick={(product) => {
        const item = byId.get(product.id);
        if (item) onPick(item);
      }}
      renderLeading={(_p, active) => (
        <PackagingAvatar tone={tone === "delivery" ? "sky" : "violet"} active={active} />
      )}
      renderMeta={(product) => {
        const item = byId.get(product.id);
        const bal = item?.balanceBags ?? 0;
        return (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <span>
              الرصيد:{" "}
              <strong
                className={cn(
                  "font-mono font-semibold",
                  bal <= 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground/85",
                )}
              >
                {fmt(bal, 3)}
              </strong>
            </span>
            {addedIds?.has(product.id) && (
              <span className="rounded-md bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                في الطحنة
              </span>
            )}
          </div>
        );
      }}
      renderTrailing={(product, active) => {
        const item = byId.get(product.id);
        return (
          <div className="shrink-0 text-end">
            <div
              className={cn(
                "font-mono text-sm font-bold tabular-nums",
                active ? "text-violet-700 dark:text-violet-300" : "text-foreground",
              )}
            >
              {item && item.salePrice > 0 ? fmt(item.salePrice) : "—"}
            </div>
            <div className="text-[10px] text-muted-foreground">سعر الوحدة</div>
          </div>
        );
      }}
    />
  );
}

const EXCHANGE_QTY_ID = "milling-bag-exchange-qty";
const pkgQtyId = (productId: string) => `milling-pkg-qty-${productId}`;

const cellInput =
  "h-8 rounded-lg border-border/70 bg-surface px-2 text-center text-xs font-bold tabular-nums [text-align:center] [direction:ltr] focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/15";

/**
 * القسم الثالث في شاشة الطحن: «مواد التعبئة» — تحت النواتج لأن الأكياس تعبّئ النواتج.
 * بنفس هوية بنود الاستلام/التسليم: باحث موحّد ثم بنود مدمجة، ومقايضة أكياس العميل
 * بطاقة مستقلة خلف مفتاح.
 */
export function MillingPackagingSection({
  warehouseId,
  outputBags,
  value,
  onChange,
  billingAllowed,
  billingLocked,
  currency,
  disabled,
  finderInputRef,
}: {
  warehouseId: string;
  /** عدد أكياس النواتج — اقتراح سريع لعدد الأكياس المصروفة. */
  outputBags: number;
  value: MillingPackagingState;
  onChange: (next: MillingPackagingState) => void;
  /** false في مرحلة أجور الاستلام أو التعديل: المواد «ضمن الخدمة» فقط. */
  billingAllowed: boolean;
  /** في وضع التعديل: نوع الفوترة السابق يُعرض للاطلاع فقط ولا يُغيَّر. */
  billingLocked?: boolean;
  currency: string;
  disabled?: boolean;
  /** مرجع حقل بحث مواد التعبئة — تنتقل إليه لوحة المفاتيح بعد آخر ناتج. */
  finderInputRef?: React.Ref<HTMLInputElement>;
}) {
  const pk = usePackagingItems(warehouseId);
  // بعد اختيار صنف ينتقل التركيز إلى عدده مباشرة (ثم Enter → السعر → التالي).
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  useEffect(() => {
    if (!focusTarget) return;
    const id = window.requestAnimationFrame(() => {
      const el = document.getElementById(focusTarget) as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.select?.();
      }
      setFocusTarget(null);
    });
    return () => window.cancelAnimationFrame(id);
  }, [focusTarget]);
  const totals = packagingTotals(value, pk.items);
  const addedIds = useMemo(() => new Set(value.lines.map((l) => l.productId)), [value.lines]);

  const setLine = (idx: number, patch: Partial<PackagingLineDraft>) =>
    onChange({
      ...value,
      lines: value.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    });
  const removeLine = (idx: number) =>
    onChange({ ...value, lines: value.lines.filter((_, i) => i !== idx) });
  const addLine = (item: PackagingItem) => {
    if (value.lines.some((l) => l.productId === item.id)) return;
    onChange({
      ...value,
      lines: [
        ...value.lines,
        {
          productId: item.id,
          quantity: outputBags > 0 ? String(outputBags) : "",
          billing: billingAllowed && !billingLocked && item.salePrice > 0 ? "BILLED" : "INCLUDED",
          unitPrice: item.salePrice > 0 ? String(item.salePrice) : "",
        },
      ],
    });
    setFocusTarget(pkgQtyId(item.id));
  };
  const setExchange = (patch: Partial<BagExchangeDraft>) =>
    onChange({ ...value, exchange: { ...value.exchange, ...patch } });
  const exchangeItem = pk.items.find((i) => i.id === value.exchange.productId);

  const billingToggle = (line: PackagingLineDraft, idx: number) => (
    <PackagingBillingPicker
      value={line.billing}
      billingAllowed={billingAllowed && !billingLocked}
      disabled={disabled || billingLocked}
      onChange={(billing) => setLine(idx, { billing })}
    />
  );

  return (
    <div className="space-y-2.5">
      <PackagingFinder
        items={pk.items}
        addedIds={addedIds}
        loading={pk.isLoading}
        disabled={disabled || !warehouseId}
        listId="milling-packaging-results"
        placeholder="ابحث في مواد التعبئة (كيس، شوال، خيط…)"
        ariaLabel="إضافة مادة تعبئة من مخزون المنشأة"
        onPick={addLine}
        inputRef={finderInputRef}
      />

      {value.lines.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs">
          <ul className="divide-y divide-border/60">
            {value.lines.map((line, idx) => {
              const it = pk.items.find((i) => i.id === line.productId);
              const qty = Number(line.quantity) || 0;
              const short = Boolean(it && qty > (it.balanceBags ?? 0) + 0.0005);
              const billed = line.billing === "BILLED";
              const unit = billed ? Number(line.unitPrice) || 0 : (it?.costPrice ?? 0);
              const lineTotal = round2(qty * unit);
              return (
                <li
                  key={line.productId}
                  className="group relative flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 animate-in fade-in-0 duration-200 hover:bg-muted/25"
                >
                  <span
                    aria-hidden
                    className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-violet-500/0 transition group-hover:bg-violet-500/40"
                  />
                  <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5">
                    <span className="w-4 shrink-0 text-center font-mono text-[11px] text-muted-foreground">
                      {toSystemDigits(idx + 1)}
                    </span>
                    <PackagingAvatar />
                    <div className="min-w-0">
                      <span className="block truncate text-[13px] font-bold text-foreground">
                        {it?.nameAr ?? "مادة تعبئة"}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                        <span className={cn("tabular-nums", short && "font-bold text-destructive")}>
                          الرصيد {fmt(it?.balanceBags ?? 0, 3)}
                          {short ? " — أقل من المطلوب" : ""}
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {billingToggle(line, idx)}
                    <div className="relative w-24">
                      <QuantityInput
                        value={line.quantity === "" ? null : Number(line.quantity)}
                        onValueChange={(n) =>
                          setLine(idx, { quantity: n == null ? "" : String(n) })
                        }
                        decimals={3}
                        min={0}
                        placeholder="العدد"
                        disabled={disabled}
                        id={pkgQtyId(line.productId)}
                        data-form-nav
                        aria-label="عدد مواد التعبئة المصروفة"
                        className={cn(cellInput, short && "border-destructive/60 text-destructive")}
                      />
                      {outputBags > 0 && qty !== outputBags && (
                        <button
                          type="button"
                          onClick={() => setLine(idx, { quantity: String(outputBags) })}
                          className="absolute -top-2 end-1 inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-violet-600 px-1.5 text-[9px] font-bold leading-4 text-white shadow-xs"
                          title="مطابقة عدد أكياس النواتج"
                        >
                          <Wand2 className="size-2.5" /> {fmt(outputBags, 3)}
                        </button>
                      )}
                    </div>
                    {/* السعر ظاهر دائماً حتى تبقى أعمدة البنود متطابقة؛
                        «ضمن الخدمة» يقفله على صفر (مجاني للعميل). */}
                    <div className="w-24" title={billed ? undefined : "ضمن الخدمة — مجاني للعميل"}>
                      <AmountInput
                        value={billed ? (line.unitPrice === "" ? null : Number(line.unitPrice)) : 0}
                        onValueChange={(n) =>
                          setLine(idx, { unitPrice: n == null ? "" : String(n) })
                        }
                        min={0}
                        currencySymbol=""
                        showInWords={false}
                        placeholder="السعر"
                        disabled={disabled || !billed}
                        readOnly={!billed}
                        data-form-nav
                        aria-label="سعر بيع مادة التعبئة"
                        className={cn(
                          cellInput,
                          !billed && "cursor-not-allowed bg-muted/50 text-muted-foreground",
                        )}
                      />
                    </div>
                    <div className="min-w-[4.5rem] text-end">
                      <span
                        className={cn(
                          "block font-mono text-[13px] font-bold tabular-nums",
                          billed ? "text-violet-700 dark:text-violet-300" : "text-muted-foreground",
                        )}
                      >
                        {fmt(lineTotal)}
                      </span>
                      <span className="block text-[9.5px] text-muted-foreground">
                        {billed ? "على العميل" : "تكلفة على الخدمة"}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeLine(idx)}
                      disabled={disabled}
                      title="حذف البند"
                      aria-label="حذف مادة التعبئة"
                      className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/60 px-3 py-1.5 text-[11px] font-semibold text-muted-foreground">
            <span>
              مصروف من مخزوننا:{" "}
              <strong className="font-mono text-foreground">{fmt(totals.issuedQty, 3)}</strong>
            </span>
            {totals.billedTotal > 0 && (
              <span>
                مفوتر:{" "}
                <strong className="font-mono text-violet-700 dark:text-violet-300">
                  {withCurrencySymbol(fmt(totals.billedTotal), currency)}
                </strong>
              </span>
            )}
          </div>
        </div>
      )}

      {/* مقايضة أكياس العميل — بطاقة مستقلة خلف مفتاح */}
      <div
        className={cn(
          "rounded-2xl border transition",
          value.exchange.enabled
            ? "border-sky-500/35 bg-sky-500/[0.05]"
            : "border-dashed border-border/70 bg-muted/15",
        )}
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="flex min-w-0 items-center gap-2.5">
            <PackagingAvatar tone="sky" />
            <span className="min-w-0">
              <span className="block text-xs font-bold text-foreground">مقايضة أكياس العميل</span>
              <span className="block truncate text-[10.5px] text-muted-foreground">
                {billingAllowed
                  ? "أكياس فارغة (مواد تعبئة) من العميل تدخل مخزوننا وتُخصم قيمتها من فاتورته"
                  : "متاحة عند حساب أجور الطحن على عملية الطحن الجديدة"}
              </span>
            </span>
          </span>
          <Switch
            checked={value.exchange.enabled}
            disabled={disabled || !billingAllowed}
            onCheckedChange={(checked) =>
              // المقايضة تبدأ فارغة دائماً: المستخدم يختار صنف أكياس العميل بنفسه
              // (لا يُستنتج من مواد التعبئة المصروفة — صنفان مختلفان في الغالب).
              setExchange(
                checked
                  ? { enabled: true }
                  : { enabled: false, productId: "", quantity: "", unitValue: "" },
              )
            }
            aria-label="تفعيل مقايضة أكياس العميل"
          />
        </div>

        {value.exchange.enabled && (
          <div className="animate-in fade-in-0 space-y-2 border-t border-sky-500/20 p-3 duration-200">
            {!exchangeItem ? (
              <PackagingFinder
                items={pk.items}
                loading={pk.isLoading}
                disabled={disabled}
                tone="delivery"
                listId="milling-bag-exchange-results"
                placeholder="ابحث عن صنف الأكياس التي يسلّمها العميل…"
                ariaLabel="صنف أكياس العميل"
                onPick={(item) => {
                  setExchange({
                    productId: item.id,
                    unitValue:
                      value.exchange.unitValue ||
                      (item.salePrice > 0 ? String(item.salePrice) : ""),
                  });
                  setFocusTarget(EXCHANGE_QTY_ID);
                }}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-sky-500/25 bg-card px-3 py-2 shadow-2xs">
                <div className="flex min-w-0 flex-1 basis-44 items-center gap-2.5">
                  <PackagingAvatar tone="sky" />
                  <div className="min-w-0">
                    <span className="block truncate text-[13px] font-bold text-foreground">
                      {exchangeItem.nameAr}
                    </span>
                    <span className="text-[10.5px] text-muted-foreground">
                      يدخل مخزوننا · تسوية عينية لا نقد مقبوض
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-24">
                    <QuantityInput
                      value={
                        value.exchange.quantity === "" ? null : Number(value.exchange.quantity)
                      }
                      onValueChange={(n) => setExchange({ quantity: n == null ? "" : String(n) })}
                      decimals={3}
                      min={0}
                      placeholder="العدد"
                      disabled={disabled}
                      id={EXCHANGE_QTY_ID}
                      data-form-nav
                      aria-label="عدد أكياس العميل"
                      className={cellInput}
                    />
                  </div>
                  <span className="text-[11px] text-muted-foreground">×</span>
                  <div className="w-24">
                    <AmountInput
                      value={
                        value.exchange.unitValue === "" ? null : Number(value.exchange.unitValue)
                      }
                      onValueChange={(n) => setExchange({ unitValue: n == null ? "" : String(n) })}
                      min={0}
                      currencySymbol=""
                      showInWords={false}
                      placeholder="قيمة الكيس"
                      disabled={disabled}
                      data-form-nav
                      aria-label="قيمة الكيس المستلم"
                      className={cellInput}
                    />
                  </div>
                  <div className="min-w-[4.5rem] text-end">
                    <span className="block font-mono text-[13px] font-bold tabular-nums text-sky-700 dark:text-sky-300">
                      − {fmt(totals.exchangeValue)}
                    </span>
                    <span className="block text-[9.5px] text-muted-foreground">
                      يُخصم {currency}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExchange({ productId: "" })}
                    disabled={disabled}
                    title="تغيير صنف الأكياس"
                    aria-label="تغيير صنف الأكياس"
                    className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
