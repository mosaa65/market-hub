/**
 * واجهة التسوية الجردية الكاملة — نفس تسلسل وأسلوب شاشة استلام الحبوب:
 *
 *   يمين (7 أعمدة): المستودع (WarehousePicker) + سطور الأصناف والجرد الفعلي
 *   يسار (5 أعمدة): التاريخ (PosDatePicker) + سبب التسوية + الملخص (PosTotalsCard)
 *                   + القيد المحاسبي المتوقع + زر الاعتماد
 *
 * ملاحظات التصميم: بلا رأس وصف كبير وبلا شريط مراحل — اللوحة الرئيسية هي النموذج
 * والشريط الجانبي هو "سلة الاعتماد" تمامًا كنمط الكاونتر في نقطة البيع/الاستلام.
 * الاعتماد يعبر postStockAdjustment (معاملة واحدة: حركة مخزون + قيد أستاذ موزون).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { postStockAdjustment } from "@/lib/items/stock-operations";
import { toast } from "@/components/ui/sonner";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { QuantityInput } from "@/components/ui/quantity-input";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import {
  MillingPanel,
  MillingSectionTitle,
  MillingField,
  MillingInput,
  fmtNum,
} from "@/components/milling/milling-ui";
import { getCompanyCurrencySymbol } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  Scale,
  Warehouse as WarehouseIcon,
  TrendingDown,
  TrendingUp,
  CheckCircle2,
  ClipboardCheck,
  RotateCcw,
  Trash2,
  Check,
  Landmark,
  Sparkles,
} from "lucide-react";

type ProductItem = {
  id: string;
  name: string;
  name_ar: string | null;
  sku: string | null;
  barcode: string | null;
  cost_price: number;
};

type WarehouseItem = {
  id: string;
  name: string;
  name_ar: string | null;
  code: string | null;
  is_default: boolean;
};

type LineDraft = {
  productId: string;
  name: string;
  sku: string | null;
  costPrice: number;
  ledgerQty: number;
  actualQty: number | null;
  unitCost: number | null;
};

const REASONS = [
  { value: "shortfall", ar: "عجز جردي", en: "Shortfall" },
  { value: "surplus", ar: "فائض جردي", en: "Surplus" },
  { value: "damaged", ar: "تلف / كسر", en: "Damaged" },
  { value: "expiry", ar: "نافذة", en: "Expired" },
  { value: "stocktake", ar: "جرد دوري", en: "Stocktake" },
  { value: "other", ar: "سبب آخر", en: "Other" },
] as const;

function diffOf(line: LineDraft): number | null {
  if (line.actualQty === null) return null;
  return line.actualQty - line.ledgerQty;
}

export interface StockSettlementFormProps {
  initialWarehouseId?: string;
  initialProductId?: string;
}

export function StockSettlementForm({
  initialWarehouseId,
  initialProductId,
}: StockSettlementFormProps) {
  const { lang, dir } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currencySymbol = getCompanyCurrencySymbol();

  /* ── الحالة ───────────────────────────────────────────────────── */
  const [warehouseId, setWarehouseId] = useState<string>(initialWarehouseId ?? "");
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [reason, setReason] = useState<string>("");
  const [note, setNote] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [saving, setSaving] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  /* ── المستودعات ───────────────────────────────────────────────── */
  const { data: warehouses = [] } = useQuery<WarehouseItem[]>({
    queryKey: ["warehouses_settlement"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("warehouses")
        .select("id, name, name_ar, code, is_default")
        .eq("is_active", true)
        .order("is_default", { ascending: false });
      if (error) throw error;
      return (data ?? []) as WarehouseItem[];
    },
  });

  useEffect(() => {
    if (!warehouseId && warehouses.length > 0) {
      setWarehouseId((warehouses.find((w) => w.is_default) ?? warehouses[0]).id);
    }
  }, [warehouses, warehouseId]);

  /* ── الأصناف (بضائع متتبعة فقط) ───────────────────────────────── */
  const { data: products = [] } = useQuery<ProductItem[]>({
    queryKey: ["products_settlement_list"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("products")
        .select("id, name, name_ar, sku, barcode, cost_price, item_nature, inventory_policy")
        .eq("is_active", true)
        .eq("item_nature", "GOOD")
        .eq("inventory_policy", "TRACKED")
        .order("name");
      if (error) throw error;
      return (data ?? []) as ProductItem[];
    },
  });

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 12);
    return products
      .filter((p) =>
        `${p.name} ${p.name_ar ?? ""} ${p.sku ?? ""} ${p.barcode ?? ""}`.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [products, productSearch]);

  /* ── أرصدة النظام للسطور في المستودع المحدد ───────────────────── */
  const productIdsKey = lines.map((l) => l.productId).join(",");
  const { data: balances = {}, isFetching: balancesFetching } = useQuery<Record<string, number>>({
    queryKey: ["settlement_balances", warehouseId, productIdsKey],
    queryFn: async () => {
      if (!warehouseId || productIdsKey === "") return {};
      const ids = productIdsKey.split(",");
      const { data, error } = await (supabase as any)
        .from("inventory")
        .select("product_id, quantity")
        .eq("warehouse_id", warehouseId)
        .in("product_id", ids);
      if (error) throw error;
      const map: Record<string, number> = {};
      for (const row of (data ?? []) as Array<{ product_id: string; quantity: number }>) {
        map[row.product_id] = Number(row.quantity ?? 0);
      }
      return map;
    },
    enabled: Boolean(warehouseId) && productIdsKey !== "",
  });

  /* تكلفة التسوية = المتوسط المرجح في المستودع المحدد، ثم تكلفة بطاقة الصنف كاحتياط. */
  const {
    data: costLayers = [],
    isFetching: costLayersFetching,
    isFetched: costLayersFetched,
  } = useQuery<{ product_id: string; quantity: number | string; total_value: number | string }[]>({
    queryKey: ["settlement_cost_layers", warehouseId],
    queryFn: async () => {
      if (!warehouseId) return [];
      const { data, error } = await (supabase.from("item_cost_layers" as never) as any)
        .select("product_id, quantity, total_value")
        .eq("warehouse_id", warehouseId)
        .eq("owner_type", "COMPANY")
        .limit(20000);
      if (error) throw error;
      return (data ?? []) as {
        product_id: string;
        quantity: number | string;
        total_value: number | string;
      }[];
    },
    enabled: Boolean(warehouseId),
    staleTime: 60_000,
  });

  const costByProduct = useMemo(() => {
    const totals = new Map<string, { quantity: number; value: number }>();
    for (const layer of costLayers) {
      const total = totals.get(layer.product_id) ?? { quantity: 0, value: 0 };
      total.quantity += Number(layer.quantity ?? 0);
      total.value += Number(layer.total_value ?? 0);
      totals.set(layer.product_id, total);
    }
    return new Map<string, number>(
      products.map((product): [string, number] => {
        const total = totals.get(product.id);
        const average = total && total.quantity > 0 ? total.value / total.quantity : null;
        return [
          product.id,
          average !== null && Number.isFinite(average) ? average : Number(product.cost_price ?? 0),
        ];
      }),
    );
  }, [costLayers, products]);

  useEffect(() => {
    if (!costLayersFetched || costLayersFetching) return;
    setLines((previous) =>
      previous.map((line) => ({
        ...line,
        unitCost: costByProduct.get(line.productId) ?? line.costPrice,
      })),
    );
  }, [costLayersFetched, costLayersFetching, costByProduct]);

  /* تحديث السطور عند وصول الأرصدة أو تغيّر المستودع */
  useEffect(() => {
    if (!warehouseId || Object.keys(balances).length === 0) return;
    setLines((prev) =>
      prev.map((l) =>
        balances[l.productId] !== undefined ? { ...l, ledgerQty: balances[l.productId] } : l,
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balances]);

  /* ── إضافة/إزالة أصناف ────────────────────────────────────────── */
  const addProduct = (p: ProductItem) => {
    if (lines.some((l) => l.productId === p.id)) {
      toast.info(isAr ? "الصنف مضاف بالفعل في السطور" : "Item already added");
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        productId: p.id,
        name: isAr ? p.name_ar || p.name : p.name,
        sku: p.sku,
        costPrice: Number(p.cost_price ?? 0),
        ledgerQty: 0,
        actualQty: null,
        unitCost: costByProduct.get(p.id) ?? Number(p.cost_price ?? 0),
      },
    ]);
    setProductSearch("");
  };

  /* صنف محدد مسبقًا من صفحة المخزون: يُضاف تلقائيًا مرة واحدة */
  const initialAppliedRef = useRef(false);
  useEffect(() => {
    if (initialAppliedRef.current || !initialProductId || products.length === 0) return;
    const p = products.find((x) => x.id === initialProductId);
    if (p) {
      initialAppliedRef.current = true;
      setLines([
        {
          productId: p.id,
          name: isAr ? p.name_ar || p.name : p.name,
          sku: p.sku,
          costPrice: Number(p.cost_price ?? 0),
          ledgerQty: 0,
          actualQty: null,
          unitCost: costByProduct.get(p.id) ?? Number(p.cost_price ?? 0),
        },
      ]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, initialProductId]);

  /* ── الإحصاءات والسبب المقترح ─────────────────────────────────── */
  const stats = useMemo(() => {
    let surplusQty = 0,
      shortfallQty = 0,
      surplusValue = 0,
      shortfallValue = 0,
      diffs = 0;
    for (const l of lines) {
      const d = diffOf(l);
      if (d === null || Math.abs(d) < 0.0001) continue;
      diffs++;
      const cost = l.unitCost ?? l.costPrice ?? 0;
      if (d > 0) {
        surplusQty += d;
        surplusValue += d * cost;
      } else {
        shortfallQty += Math.abs(d);
        shortfallValue += Math.abs(d) * cost;
      }
    }
    return {
      diffs,
      surplusQty,
      shortfallQty,
      surplusValue,
      shortfallValue,
      net: surplusValue - shortfallValue,
    };
  }, [lines]);

  useEffect(() => {
    if (reason) return;
    if (stats.shortfallQty > 0 && stats.surplusQty > 0) setReason("stocktake");
    else if (stats.shortfallQty > 0) setReason("shortfall");
    else if (stats.surplusQty > 0) setReason("surplus");
  }, [stats.shortfallQty, stats.surplusQty, reason]);

  const validLines = lines
    .map((l) => ({ l, d: diffOf(l) }))
    .filter(({ d }) => d !== null && Math.abs(d) >= 0.0001);

  const canSubmit = Boolean(warehouseId) && validLines.length > 0 && Boolean(reason) && !saving;

  async function handleSubmit() {
    if (!canSubmit) return;
    setSaving(true);
    try {
      const result = await postStockAdjustment({
        warehouseId,
        reason,
        note: note.trim() || undefined,
        effectiveDate,
        lines: validLines.map(({ l, d }) => ({
          productId: l.productId,
          quantity: d as number,
          unitCost: l.unitCost ?? l.costPrice ?? 0,
          note: note.trim() || undefined,
        })),
      });
      if (!result.ok)
        throw new Error(
          result.message || (isAr ? "فشل تنفيذ التسوية" : "Failed to apply adjustment"),
        );
      toast.success(
        isAr
          ? "تم اعتماد التسوية وترحيل قيدها المحاسبي"
          : "Settlement posted with its journal entry",
      );
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({ queryKey: ["settlements"] });
      navigate({ to: "/settlements" });
    } catch (err) {
      toast.error(
        (err as Error).message || (isAr ? "فشل تنفيذ التسوية" : "Failed to apply adjustment"),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-form-nav-scope className="mx-auto max-w-7xl space-y-4 p-4" dir={dir}>
      {/* شريط العنوان الرسمي — بنفس نمط شاشة الاستلام */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
            <Scale className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-foreground">
              {isAr ? "التسوية الجردية للمخزون" : "Stock Settlement"}
            </h1>
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "جرد فعلي، فروقات، واعتماد بقيد محاسبي موزون في معاملة واحدة."
                : "Physical counts, differences, and a balanced journal post in one transaction."}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => navigate({ to: "/settlements" })}
          className="h-9 gap-1.5 rounded-xl border-border bg-card px-3 text-xs font-bold shadow-xs hover:bg-muted"
        >
          {isAr ? "حركة المخزون" : "Movements"}
        </Button>
      </div>

      {/* الكاونتر: النموذج يمين + سلة الاعتماد يسار */}
      <div className="grid gap-4 lg:grid-cols-12 lg:items-start">
        {/* ══ اللوحة الرئيسية (يمين — 7 أعمدة) ══ */}
        <MillingPanel className="lg:col-span-7">
          <MillingSectionTitle
            icon={<WarehouseIcon className="h-4 w-4" />}
            title={isAr ? "بيانات التسوية الجردية" : "Settlement details"}
            subtitle={
              isAr
                ? "المستودع المستهدف وسطور الجرد الفعلي للأصناف."
                : "Target warehouse and per-item physical counts."
            }
          />

          <div className="space-y-4 p-4">
            {/* المستودع — نفس مكوّن شاشة الاستلام بنفس الحجم */}
            <MillingField label={isAr ? "المستودع / المخزن *" : "Warehouse *"}>
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <WarehousePicker
                  options={warehouses.map((w) => ({
                    id: w.id,
                    name: w.name,
                    name_ar: w.name_ar,
                    is_default: Boolean(w.is_default),
                  }))}
                  value={warehouseId}
                  onChange={setWarehouseId}
                  lang={lang}
                  className="h-10 min-w-0 flex-1 rounded-2xl border-sky-500/20 bg-sky-500/[0.035] text-xs hover:border-sky-500/50 hover:bg-sky-500/[0.07]"
                />
              </div>
            </MillingField>

            {/* سطور الجرد */}
            <div className="space-y-2.5 rounded-2xl border border-border/80 bg-surface-2/30 p-3">
              <div className="min-w-0">
                <h4 className="text-xs font-bold text-foreground">
                  {isAr ? "أصناف الجرد الفعلي" : "Counted items"}
                </h4>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {isAr
                    ? "أضف صنفًا، ثم أدخل الجرد الفعلي على الرف — الفرق يُحسب تلقائيًا مقابل رصيد النظام."
                    : "Add an item, enter the shelf count — the difference computes automatically against the ledger."}
                </p>
              </div>

              {/* بحث وإضافة صنف */}
              <div ref={searchBoxRef} className="relative">
                <SearchInput
                  value={productSearch}
                  onValueChange={setProductSearch}
                  placeholder={isAr ? "ابحث وأضف صنفًا للتسوية..." : "Search and add an item..."}
                  size="sm"
                  resultCount={filteredProducts.length}
                />
                {productSearch.trim() !== "" && filteredProducts.length > 0 && (
                  <div className="absolute inset-x-0 z-30 mt-1.5 max-h-52 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-xl">
                    {filteredProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => addProduct(p)}
                        className="group flex w-full items-center justify-between gap-2 rounded-lg p-2 text-start text-xs transition hover:bg-accent"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold text-foreground">
                            {isAr ? p.name_ar || p.name : p.name}
                          </div>
                          {p.sku && (
                            <div className="font-mono text-[10px] text-muted-foreground">
                              SKU: {p.sku}
                            </div>
                          )}
                        </div>
                        <Check className="size-3.5 shrink-0 text-primary opacity-0 transition group-hover:opacity-100" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {lines.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-border/80 bg-muted/20 p-6 text-center">
                  <Sparkles className="size-5 text-muted-foreground" />
                  <p className="text-xs font-semibold text-foreground">
                    {isAr ? "لا أصناف بعد" : "No items yet"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {isAr
                      ? "ابحث في الحقل أعلاه لإضافة أول صنف"
                      : "Search above to add the first item"}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {lines.map((line, idx) => {
                    const ledger = balances[line.productId] ?? line.ledgerQty;
                    const diff = diffOf(line);
                    const isMatch = diff !== null && Math.abs(diff) < 0.0001;
                    const isShort = diff !== null && diff < -0.0001;
                    const isSurp = diff !== null && diff > 0.0001;
                    return (
                      <div
                        key={line.productId}
                        className="rounded-xl border border-border/80 bg-card p-2.5"
                      >
                        {/* ترويسة السطر */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted font-mono text-[10px] font-bold text-muted-foreground">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-bold text-foreground">
                                {line.name}
                              </div>
                              {line.sku && (
                                <div className="font-mono text-[10px] text-muted-foreground">
                                  SKU: {line.sku}
                                </div>
                              )}
                              <div className="mt-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                {isAr ? "متوسط تكلفة الوحدة:" : "Weighted unit cost:"}{" "}
                                {fmtNum(line.unitCost ?? line.costPrice)} {currencySymbol}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setLines((prev) => prev.filter((x) => x.productId !== line.productId))
                            }
                            className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-rose-500/10 hover:text-rose-600"
                            aria-label={isAr ? "إزالة الصنف" : "Remove item"}
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>

                        {/* رصيد النظام ← الجرد الفعلي ← الفرق */}
                        <div className="mt-2 grid grid-cols-3 items-center gap-1.5">
                          <div className="flex flex-col items-center gap-0.5 rounded-lg bg-muted/50 px-1.5 py-1.5 text-center">
                            <span className="text-[9px] font-semibold text-muted-foreground">
                              {isAr ? "رصيد النظام" : "System"}
                            </span>
                            <span className="font-mono text-xs font-extrabold text-foreground">
                              {balancesFetching ? "…" : fmtNum(ledger)}
                            </span>
                          </div>
                          <div className="flex flex-col items-center gap-0.5">
                            <span className="text-[9px] font-semibold text-primary">
                              {isAr ? "الجرد الفعلي" : "Actual"}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                title={isAr ? "مطابقة رصيد النظام" : "Match system"}
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((x) =>
                                      x.productId === line.productId
                                        ? {
                                            ...x,
                                            actualQty: ledger,
                                            unitCost: x.unitCost ?? x.costPrice,
                                          }
                                        : x,
                                    ),
                                  )
                                }
                                className="grid size-6 place-items-center rounded-md border border-border bg-surface text-muted-foreground transition hover:bg-accent hover:text-foreground"
                              >
                                <RotateCcw className="size-3" />
                              </button>
                              <div className="w-16">
                                <QuantityInput
                                  decimals={0}
                                  min={0}
                                  aria-label={isAr ? "الكمية الفعلية" : "Actual quantity"}
                                  value={line.actualQty}
                                  onValueChange={(v) =>
                                    setLines((prev) =>
                                      prev.map((x) =>
                                        x.productId === line.productId ? { ...x, actualQty: v } : x,
                                      ),
                                    )
                                  }
                                  placeholder="0"
                                  className="h-8 text-center text-xs font-bold"
                                />
                              </div>
                            </div>
                          </div>
                          <div
                            className={cn(
                              "flex flex-col items-center gap-0.5 rounded-lg px-1.5 py-1.5 text-center transition",
                              diff === null && "bg-muted/30",
                              isMatch && "bg-sky-500/12",
                              isShort && "bg-rose-500/12",
                              isSurp && "bg-emerald-500/12",
                            )}
                          >
                            <span
                              className={cn(
                                "flex items-center gap-0.5 text-[9px] font-semibold",
                                diff === null && "text-muted-foreground",
                                isMatch && "text-sky-600 dark:text-sky-400",
                                isShort && "text-rose-600 dark:text-rose-400",
                                isSurp && "text-emerald-600 dark:text-emerald-400",
                              )}
                            >
                              {diff === null ? (
                                isAr ? (
                                  "الفرق"
                                ) : (
                                  "Diff"
                                )
                              ) : isShort ? (
                                <TrendingDown className="size-3" />
                              ) : isSurp ? (
                                <TrendingUp className="size-3" />
                              ) : (
                                <CheckCircle2 className="size-3" />
                              )}
                              {diff !== null &&
                                (isMatch
                                  ? isAr
                                    ? "مطابق"
                                    : "Match"
                                  : isShort
                                    ? isAr
                                      ? "عجز"
                                      : "Short"
                                    : isAr
                                      ? "فائض"
                                      : "Surplus")}
                            </span>
                            <span
                              className={cn(
                                "font-mono text-xs font-extrabold",
                                diff === null && "text-muted-foreground",
                                isMatch && "text-sky-600 dark:text-sky-400",
                                isShort && "text-rose-600 dark:text-rose-400",
                                isSurp && "text-emerald-600 dark:text-emerald-400",
                              )}
                            >
                              {diff === null ? "—" : `${diff > 0 ? "+" : ""}${fmtNum(diff)}`}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ملاحظات */}
            <MillingField
              label={isAr ? "ملاحظات التسوية" : "Notes"}
              hint={
                isAr ? "اختيارية — مبررات أو تفاصيل الجرد." : "Optional — justification or details."
              }
            >
              <MillingInput
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  isAr
                    ? "مثال: جرد نهاية الشهر — تلف بسيط بالرف الشرقي"
                    : "e.g. Month-end count — minor damage, east shelf"
                }
              />
            </MillingField>
          </div>
        </MillingPanel>

        {/* ══ سلة الاعتماد (يسار — 5 أعمدة) ══ */}
        <div className="space-y-3 lg:sticky lg:top-4 lg:col-span-5">
          {/* التاريخ — نفس فورم/زر نقطة البيع */}
          <MillingPanel>
            <div className="flex items-center justify-between p-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
                  <ClipboardCheck className="size-4" />
                </span>
                <div>
                  <h3 className="text-xs font-bold text-foreground">
                    {isAr ? "تاريخ التسوية" : "Settlement date"}
                  </h3>
                  <p className="text-[10px] text-muted-foreground">
                    {isAr
                      ? "يُوثق على حركات المخزون والقيد"
                      : "Stamped on movements and the journal entry"}
                  </p>
                </div>
              </div>
              <PosDatePicker
                value={effectiveDate}
                onChange={setEffectiveDate}
                lang={lang}
                label={isAr ? "تاريخ التسوية" : "Settlement date"}
              />
            </div>
          </MillingPanel>

          {/* سبب التسوية — قائمة جانبية */}
          <MillingPanel>
            <MillingSectionTitle
              icon={<Check className="h-4 w-4" />}
              title={isAr ? "سبب التسوية *" : "Reason *"}
              subtitle={isAr ? "إلزامي — يوثق على كل حركة" : "Required — stamped on every movement"}
            />
            <div className="flex flex-wrap gap-1.5 p-3.5">
              {REASONS.map((r) => {
                const active = reason === r.value;
                return (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => setReason(r.value)}
                    className={cn(
                      "rounded-xl px-3 py-1.5 text-xs font-semibold transition",
                      active
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "border border-border bg-surface text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {isAr ? r.ar : r.en}
                  </button>
                );
              })}
            </div>
          </MillingPanel>

          {/* الملخص — نفس بطاقة نقطة البيع */}
          <PosTotalsCard
            countLabel={isAr ? "أصناف مُجردة" : "Items counted"}
            count={lines.length}
            rows={[
              {
                label: isAr ? "فائض (كمية)" : "Surplus (qty)",
                value: fmtNum(stats.surplusQty),
                className: stats.surplusQty > 0 ? "text-emerald-600 dark:text-emerald-400" : "",
              },
              {
                label: isAr ? "عجز (كمية)" : "Shortage (qty)",
                value: fmtNum(stats.shortfallQty),
                className: stats.shortfallQty > 0 ? "text-rose-600 dark:text-rose-400" : "",
              },
              {
                label: isAr ? "فروقات قابلة للاعتماد" : "Postable differences",
                value: String(validLines.length),
              },
              {
                label: isAr ? "صافي أثر القيمة" : "Net value impact",
                value: `${fmtNum(stats.net)} ${currencySymbol}`,
              },
            ]}
            totalLabel={isAr ? "إجمالي قيمة التسوية" : "Settlement value"}
            total={`${fmtNum(stats.surplusValue + stats.shortfallValue)} ${currencySymbol}`}
          />

          {/* القيد المحاسبي المتوقع */}
          {validLines.length > 0 && (
            <div className="rounded-2xl border border-border/70 bg-surface-1/80 p-3.5">
              <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                <Landmark className="size-4 text-primary" />
                {isAr ? "القيد المحاسبي المتوقع" : "Expected journal entry"}
              </div>
              <div className="mt-2 space-y-1 font-mono text-[11px]">
                {stats.shortfallValue > 0 && (
                  <>
                    <div className="flex justify-between rounded-lg bg-rose-500/8 px-2.5 py-1.5">
                      <span>{isAr ? "مدين · عجز الجرد (5921)" : "Dr · Shortage 5921"}</span>
                      <span className="font-bold">{fmtNum(stats.shortfallValue)}</span>
                    </div>
                    <div className="flex justify-between rounded-lg bg-muted/40 px-2.5 py-1.5">
                      <span>{isAr ? "دائن · المخزون" : "Cr · Stock"}</span>
                      <span className="font-bold">{fmtNum(stats.shortfallValue)}</span>
                    </div>
                  </>
                )}
                {stats.surplusValue > 0 && (
                  <>
                    <div className="flex justify-between rounded-lg bg-muted/40 px-2.5 py-1.5">
                      <span>{isAr ? "مدين · المخزون" : "Dr · Stock"}</span>
                      <span className="font-bold">{fmtNum(stats.surplusValue)}</span>
                    </div>
                    <div className="flex justify-between rounded-lg bg-emerald-500/8 px-2.5 py-1.5">
                      <span>{isAr ? "دائن · فائض الجرد (5911)" : "Cr · Surplus 5911"}</span>
                      <span className="font-bold">{fmtNum(stats.surplusValue)}</span>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* زر الاعتماد */}
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={cn(
              "h-12 w-full gap-2 rounded-2xl text-sm font-bold shadow-lg transition",
              canSubmit && "active:scale-[0.99]",
            )}
          >
            {saving ? (
              <span>{isAr ? "جارٍ الاعتماد والترحيل..." : "Posting..."}</span>
            ) : (
              <>
                <CheckCircle2 className="size-4" />
                {isAr
                  ? `اعتماد التسوية${validLines.length > 0 ? ` (${validLines.length})` : ""}`
                  : `Post settlement${validLines.length > 0 ? ` (${validLines.length})` : ""}`}
              </>
            )}
          </Button>
          {!reason && validLines.length > 0 && (
            <p className="text-center text-[10px] text-amber-600 dark:text-amber-400">
              {isAr
                ? "اختر سبب التسوية من القائمة أعلاه لتفعيل الاعتماد"
                : "Pick a reason above to enable posting"}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
