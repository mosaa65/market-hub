import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  ChevronDown,
  Package2,
  Plus,
  Trash2,
  Wand2,
  Receipt,
  Gift,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { formatAmountNumber } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import { Switch } from "@/components/ui/switch";
import { ProductPicker, type ProductPickerItem } from "@/components/products/product-picker";
import type {
  MillingBagExchangePayload,
  MillingPackagingLinePayload,
} from "@/lib/milling/custody";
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
const fmt = (v: number, d = 9) => formatAmountNumber(v, { maxDecimals: d });

/** أصناف التعبئة المخزنية المملوكة للمنشأة مع رصيدها في المستودع. */
export function usePackagingItems(warehouseId?: string) {
  const products = useQuery({
    queryKey: ["milling", "packaging-products"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("products")
        .select("id, sku, name, name_ar, item_class, sale_price, cost_price, package_weight_kg")
        .eq("is_active", true)
        .eq("item_nature", "GOOD")
        .eq("inventory_policy", "TRACKED")
        .eq("is_custody_item", false)
        .in("item_class", ["PACKAGING", "RAW_MATERIAL"])
        .order("name_ar", { ascending: true, nullsFirst: false });
      if (error) throw error;
      // مواد التعبئة أولاً، ثم المواد الخام التي تبدو أكياساً/شوالات/خيوطاً.
      const BAG = /كيس|اكياس|أكياس|شوال|جوال|خيط|قطن|تعبئ|bag|sack/i;
      return (data ?? []).filter(
        (p: any) =>
          p.item_class === "PACKAGING" || BAG.test(`${p.name_ar ?? ""} ${p.name ?? ""}`),
      );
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
  const items = useMemo<PackagingItem[]>(() => {
    const bal = new Map(
      (inventory.data ?? []).map((r: any) => [r.product_id, Number(r.quantity ?? 0)]),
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
      costPrice: Number(p.cost_price ?? 0),
    }));
  }, [products.data, inventory.data]);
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
): string | null {
  for (const l of state.lines) {
    if (!l.productId || !(Number(l.quantity) > 0)) continue;
    const it = items.find((i) => i.id === l.productId);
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

/**
 * القسم الثالث في شاشة الطحن: «مواد التعبئة» — تحت النواتج لأن الأكياس تعبّئ النواتج.
 * مطوي افتراضياً بسطر ملخص واحد حتى لا يزدحم الكاونتر؛ ومقايضة أكياس العميل خلف مفتاح.
 */
export function MillingPackagingSection({
  warehouseId,
  outputBags,
  value,
  onChange,
  billingAllowed,
  currency,
  disabled,
}: {
  warehouseId: string;
  /** عدد أكياس النواتج — اقتراح سريع لعدد الأكياس المصروفة. */
  outputBags: number;
  value: MillingPackagingState;
  onChange: (next: MillingPackagingState) => void;
  /** false في مرحلة أجور الاستلام أو التعديل: المواد «ضمن الخدمة» فقط. */
  billingAllowed: boolean;
  currency: string;
  disabled?: boolean;
}) {
  const pk = usePackagingItems(warehouseId);
  const [open, setOpen] = useState(value.lines.length > 0 || value.exchange.enabled);
  const [adding, setAdding] = useState(false);
  const totals = packagingTotals(value, pk.items);
  const hasContent = value.lines.length > 0 || value.exchange.enabled;

  const setLine = (idx: number, patch: Partial<PackagingLineDraft>) =>
    onChange({
      ...value,
      lines: value.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    });
  const removeLine = (idx: number) =>
    onChange({ ...value, lines: value.lines.filter((_, i) => i !== idx) });
  const addLine = (item: PackagingItem) => {
    setAdding(false);
    const already = value.lines.findIndex((l) => l.productId === item.id);
    if (already >= 0) return;
    onChange({
      ...value,
      lines: [
        ...value.lines,
        {
          productId: item.id,
          quantity: outputBags > 0 ? String(outputBags) : "",
          billing: billingAllowed && item.salePrice > 0 ? "BILLED" : "INCLUDED",
          unitPrice: item.salePrice > 0 ? String(item.salePrice) : "",
        },
      ],
    });
  };
  const setExchange = (patch: Partial<BagExchangeDraft>) =>
    onChange({ ...value, exchange: { ...value.exchange, ...patch } });

  const exchangeItem = pk.items.find((i) => i.id === value.exchange.productId);

  return (
    <div className="rounded-2xl border border-violet-500/25 bg-violet-500/[0.03] shadow-2xs dark:border-violet-400/25 dark:bg-violet-400/[0.05]">
      {/* الترويسة: سطر ملخص قابل للطي */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-start"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300">
            <Package2 className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-bold text-foreground">
              3. مواد التعبئة{" "}
              <span className="font-semibold text-muted-foreground">(أكياس، شوالات، خيوط…)</span>
            </span>
            <span className="block truncate text-[10px] font-semibold text-violet-700 dark:text-violet-300">
              {hasContent
                ? [
                    totals.issuedQty > 0 ? `${fmt(totals.issuedQty, 3)} مصروفة من مخزوننا` : null,
                    totals.billedTotal > 0 ? `مفوترة ${fmt(totals.billedTotal)} ${currency}` : null,
                    totals.exchangeValue > 0
                      ? `خصم أكياس العميل ${fmt(totals.exchangeValue)} ${currency}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "أضف صنفاً"
                : "اختياري — تُخصم من مخزون المنشأة مثل الديزل"}
            </span>
          </span>
        </span>
        <ChevronDown
          className={cn("size-4 shrink-0 text-muted-foreground transition", open && "rotate-180")}
        />
      </button>

      {open && (
        <div className="animate-in fade-in space-y-2.5 border-t border-violet-500/15 p-3 duration-200">
          {/* السطور */}
          {value.lines.map((line, idx) => {
            const it = pk.items.find((i) => i.id === line.productId);
            const qty = Number(line.quantity) || 0;
            const short = Boolean(it && qty > (it.balanceBags ?? 0) + 0.0005);
            const lineTotal = round2(qty * (Number(line.unitPrice) || 0));
            return (
              <div
                key={line.productId}
                className="space-y-2 rounded-xl border border-border/70 bg-card p-2.5 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-foreground">
                      {it?.nameAr ?? "مادة تعبئة"}
                    </div>
                    <div
                      className={cn(
                        "text-[10px] tabular-nums",
                        short ? "font-bold text-destructive" : "text-muted-foreground",
                      )}
                    >
                      الرصيد {fmt(it?.balanceBags ?? 0, 3)}
                      {short ? " — أقل من المطلوب" : ""}
                    </div>
                  </div>
                  {/* نوع الفوترة: مفوتر / ضمن الخدمة */}
                  <div className="flex shrink-0 items-center gap-1">
                    <div className="inline-flex rounded-lg border border-border/70 bg-muted/40 p-0.5 text-[10px] font-bold">
                      <button
                        type="button"
                        disabled={disabled || !billingAllowed}
                        onClick={() => setLine(idx, { billing: "BILLED" })}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 transition disabled:cursor-not-allowed disabled:opacity-40",
                          line.billing === "BILLED"
                            ? "bg-violet-600 text-white shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        title="يُضاف بنداً في فاتورة العميل"
                      >
                        <Receipt className="size-3" /> مفوتر
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => setLine(idx, { billing: "INCLUDED" })}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 transition",
                          line.billing === "INCLUDED"
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        title="مجاني للعميل — تكلفته تُحمَّل على خدمة الطحن"
                      >
                        <Gift className="size-3" /> ضمن الخدمة
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeLine(idx)}
                      disabled={disabled}
                      title="حذف"
                      className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
                <div className={cn("grid gap-2", line.billing === "BILLED" ? "grid-cols-3" : "grid-cols-1")}>
                  <div>
                    <label className="mb-1 flex items-center justify-between text-[10px] font-semibold text-muted-foreground">
                      <span>العدد</span>
                      {outputBags > 0 && qty !== outputBags && (
                        <button
                          type="button"
                          onClick={() => setLine(idx, { quantity: String(outputBags) })}
                          className="inline-flex cursor-pointer items-center gap-0.5 text-violet-600 hover:underline dark:text-violet-300"
                          title="مطابقة عدد أكياس النواتج"
                        >
                          <Wand2 className="size-2.5" /> {fmt(outputBags, 3)}
                        </button>
                      )}
                    </label>
                    <QuantityInput
                      value={line.quantity === "" ? null : Number(line.quantity)}
                      onValueChange={(n) => setLine(idx, { quantity: n == null ? "" : String(n) })}
                      decimals={3}
                      min={0}
                      placeholder="0"
                      disabled={disabled}
                      aria-label="عدد مواد التعبئة المصروفة"
                      className={cn(
                        "h-8 rounded-lg text-xs font-bold",
                        short && "border-destructive/60 text-destructive",
                      )}
                    />
                  </div>
                  {line.billing === "BILLED" && (
                    <>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                          سعر الوحدة
                        </label>
                        <AmountInput
                          value={line.unitPrice === "" ? null : Number(line.unitPrice)}
                          onValueChange={(n) =>
                            setLine(idx, { unitPrice: n == null ? "" : String(n) })
                          }
                          min={0}
                          currencySymbol=""
                          showInWords={false}
                          placeholder="0"
                          disabled={disabled}
                          aria-label="سعر بيع مادة التعبئة"
                          className="h-8 rounded-lg text-xs font-bold"
                        />
                      </div>
                      <div>
                        <span className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                          الإجمالي
                        </span>
                        <div className="flex h-8 items-center justify-center rounded-lg bg-violet-500/10 text-xs font-bold tabular-nums text-violet-700 dark:text-violet-300">
                          {fmt(lineTotal)}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {/* إضافة صنف */}
          {adding || value.lines.length === 0 ? (
            <ProductPicker
              value={null}
              items={pk.items}
              loading={pk.isLoading}
              onChange={addLine}
              placeholder="ابحث عن كيس أو شوال أو خيط…"
              ariaLabel="إضافة مادة تعبئة"
              showBalance
              disabled={disabled || !warehouseId}
            />
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              disabled={disabled}
              className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-dashed border-violet-500/40 py-1.5 text-[11px] font-bold text-violet-700 transition hover:bg-violet-500/10 dark:text-violet-300"
            >
              <Plus className="size-3.5" /> إضافة مادة تعبئة أخرى
            </button>
          )}
          {pk.isSuccess && pk.items.length === 0 && (
            <p className="text-[11px] font-semibold text-muted-foreground">
              لا توجد أصناف تعبئة مخزنية. أضف صنفاً بفئة «مواد تعبئة» مع تتبع المخزون.
            </p>
          )}

          {/* مقايضة أكياس العميل — مخفية خلف مفتاح */}
          <div
            className={cn(
              "rounded-xl border p-2.5 transition",
              value.exchange.enabled
                ? "border-sky-500/35 bg-sky-500/[0.06]"
                : "border-border/60 bg-muted/20",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <ArrowLeftRight className="size-3.5 shrink-0 text-sky-600 dark:text-sky-300" />
                <span className="min-w-0">
                  <span className="block text-[11px] font-bold text-foreground">
                    مقايضة أكياس العميل
                  </span>
                  <span className="block text-[10px] text-muted-foreground">
                    أكياس فارغة يسلّمها العميل تدخل مخزوننا وتُخصم قيمتها من فاتورته
                  </span>
                </span>
              </span>
              <Switch
                checked={value.exchange.enabled}
                disabled={disabled || !billingAllowed}
                onCheckedChange={(checked) =>
                  setExchange({
                    enabled: checked,
                    productId:
                      value.exchange.productId ||
                      value.lines.find((l) => l.billing === "BILLED")?.productId ||
                      value.lines[0]?.productId ||
                      "",
                    unitValue:
                      value.exchange.unitValue ||
                      value.lines.find((l) => l.billing === "BILLED")?.unitPrice ||
                      "",
                  })
                }
                aria-label="تفعيل مقايضة أكياس العميل"
              />
            </div>
            {value.exchange.enabled && (
              <div className="mt-2.5 space-y-2">
                <ProductPicker
                  value={value.exchange.productId || null}
                  items={pk.items}
                  loading={pk.isLoading}
                  onChange={(item) =>
                    setExchange({
                      productId: item.id,
                      unitValue: value.exchange.unitValue || (item.salePrice > 0 ? String(item.salePrice) : ""),
                    })
                  }
                  placeholder="صنف الأكياس المستلمة…"
                  ariaLabel="صنف أكياس العميل"
                  disabled={disabled}
                />
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                      عدد المستلم
                    </label>
                    <QuantityInput
                      value={value.exchange.quantity === "" ? null : Number(value.exchange.quantity)}
                      onValueChange={(n) => setExchange({ quantity: n == null ? "" : String(n) })}
                      decimals={3}
                      min={0}
                      placeholder="0"
                      disabled={disabled}
                      aria-label="عدد أكياس العميل"
                      className="h-8 rounded-lg text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                      قيمة الكيس
                    </label>
                    <AmountInput
                      value={value.exchange.unitValue === "" ? null : Number(value.exchange.unitValue)}
                      onValueChange={(n) => setExchange({ unitValue: n == null ? "" : String(n) })}
                      min={0}
                      currencySymbol=""
                      showInWords={false}
                      placeholder="0"
                      disabled={disabled}
                      aria-label="قيمة الكيس المستلم"
                      className="h-8 rounded-lg text-xs font-bold"
                    />
                  </div>
                  <div>
                    <span className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                      يُخصم
                    </span>
                    <div className="flex h-8 items-center justify-center rounded-lg bg-sky-500/10 text-xs font-bold tabular-nums text-sky-700 dark:text-sky-300">
                      − {fmt(totals.exchangeValue)}
                    </div>
                  </div>
                </div>
                {exchangeItem && totals.exchangeValue > 0 && (
                  <p className="text-[10px] leading-relaxed text-muted-foreground">
                    تدخل {fmt(Number(value.exchange.quantity) || 0, 3)} من «{exchangeItem.nameAr}»
                    مخزون المستودع بقيمة {fmt(totals.exchangeValue)} {currency}، وتُخصم من صافي
                    الفاتورة كتسوية عينية لا كنقد مقبوض.
                  </p>
                )}
              </div>
            )}
            {!billingAllowed && (
              <p className="mt-1.5 text-[10px] text-muted-foreground">
                متاحة عند حساب أجور الطحن على عملية الطحن الجديدة.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
