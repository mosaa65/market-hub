/**
 * نموذج التسوية الجردية — الواجهة الكاملة (ليست dialog).
 *
 * تجربة الاستخدام:
 *  1. المستودع: بطاقات أنيقة، اختيار بنقرة.
 *  2. اختيار الأصناف: بحث ذكي + شارات حالة (يتجاهل غير المتتبع والخدمات تلقائيًا).
 *  3. الجرد الفعلي: لكل صنف رصيد النظام جاهز، والإدخال يتحدث فورًا، والفرق
 *     محسوب ملونًا (فائض أخضر / عجز أحمر / مطابق سماوي) مع سبب مقترح تلقائيًا.
 *  4. الملخص والاعتماد: بطاقة قيمة التسوية + ربطها بالقيد المحاسبي (فائض → 5911،
 *     عجز → 5921 عبر post_stock_adjustment على السيرفر — نفس المنطق بدون تكرار).
 *
 * لا يكتب على inventory أو stock_movements مباشرة — يعبر `postStockAdjustment`
 * (Transport → usecase → معاملة واحدة → حركة المخزون + قيد الأستاذ معًا).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { postStockAdjustment } from "@/lib/items/stock-operations";
import { QUERY_KEYS } from "@/lib/query-keys";
import { toast } from "sonner";
import { SearchInput } from "@/components/ui/search-input";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  Scale,
  Warehouse as WarehouseIcon,
  Package,
  TrendingDown,
  TrendingUp,
  CheckCircle2,
  ClipboardCheck,
  Boxes,
  RotateCcw,
  Sparkles,
  Trash2,
  Check,
  ArrowLeft,
  CircleAlert,
  Landmark,
  Coins,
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
  barcode: string | null;
  costPrice: number;
  ledgerQty: number;
  actualQty: number | null;
  unitCost: number | null;
};

const db = supabase as any;

const REASONS = [
  { value: "shortfall", ar: "عجز جردي", en: "Shortfall" },
  { value: "surplus", ar: "فائض جردي", en: "Surplus" },
  { value: "damaged", ar: "تلف / كسر", en: "Damaged" },
  { value: "expiry", ar: "نافذة", en: "Expired" },
  { value: "stocktake", ar: "تسوية جرد دوري", en: "Stocktake" },
  { value: "other", ar: "سبب آخر", en: "Other" },
] as const;

function normalizeSearchText(text: string): string {
  if (!text) return "";
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ک/g, "ك")
    .replace(/ی/g, "ي")
    .trim();
}

function fmtQty(val: number | null | undefined): string {
  if (val === null || val === undefined || isNaN(val)) return "0";
  const n = Math.round(val * 1000) / 1000;
  return Number.isInteger(n) ? String(n) : String(n);
}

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

  /* ── حالة النموذج ─────────────────────────────────────────────── */
  const [warehouseId, setWarehouseId] = useState<string>(initialWarehouseId ?? "");
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [reason, setReason] = useState<string>("");
  const [note, setNote] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  /* ── المستودعات ───────────────────────────────────────────────── */
  const { data: warehouses = [], isLoading: warehousesLoading } = useQuery<WarehouseItem[]>({
    queryKey: ["warehouses_settlement"],
    queryFn: async () => {
      const { data, error } = await supabase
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
      const def = warehouses.find((w) => w.is_default) ?? warehouses[0];
      setWarehouseId(def.id);
    }
  }, [warehouses, warehouseId]);

  /* ── المنتجات (متبّعة فقط) ────────────────────────────────────── */
  const { data: products = [] } = useQuery<ProductItem[]>({
    queryKey: ["products_settlement_list"],
    queryFn: async () => {
      const { data, error } = await db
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
    const q = normalizeSearchText(productSearch);
    if (!q) return products.slice(0, 40);
    const tokens = q.split(/\s+/).filter(Boolean);
    return products
      .filter((p) => {
        const hay = normalizeSearchText(
          `${p.name} ${p.name_ar ?? ""} ${p.sku ?? ""} ${p.barcode ?? ""}`,
        );
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 40);
  }, [products, productSearch]);

  /* ── أرصدة النظام للسطور المختارة في المستودع المحدد ─────────── */
  const productIds = lines.map((l) => l.productId);
  const { data: balances = {}, isLoading: balancesLoading } = useQuery<Record<string, number>>({
    queryKey: ["settlement_balances", warehouseId, productIds.join(",")],
    queryFn: async () => {
      if (!warehouseId || productIds.length === 0) return {};
      const { data, error } = await supabase
        .from("inventory")
        .select("product_id, quantity")
        .eq("warehouse_id", warehouseId)
        .in("product_id", productIds);
      if (error) throw error;
      const map: Record<string, number> = {};
      for (const row of (data ?? []) as Array<{ product_id: string; quantity: number }>) {
        map[row.product_id] = Number(row.quantity ?? 0);
      }
      return map;
    },
    enabled: Boolean(warehouseId) && productIds.length > 0,
  });

  /* عند تغيير المستودع: أعد تحميل الأرصدة داخل السطور الموجودة */
  useEffect(() => {
    if (!warehouseId || lines.length === 0) return;
    setLines((prev) =>
      prev.map((l) => ({ ...l, ledgerQty: balances[l.productId] ?? l.ledgerQty })),
    );
    // balances تعتمد على productIds لذا لا تضمنها هنا لتجنب الحلقة
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balances]);

  /* ── إضافة صنف من البحث ─────────────────────────────────────── */
  const addProduct = (p: ProductItem) => {
    if (lines.some((l) => l.productId === p.id)) {
      toast.info(isAr ? "الصنف مضاف بالفعل" : "Item already added");
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        productId: p.id,
        name: isAr ? p.name_ar || p.name : p.name,
        sku: p.sku,
        barcode: p.barcode,
        costPrice: Number(p.cost_price ?? 0),
        ledgerQty: 0, // يُملأ من balances بعد الإضافة
        actualQty: null,
        unitCost: null,
      },
    ]);
    setProductSearch("");
  };

  /* صنف محدد مسبقًا (قادم من صفحة المخزون): أضفه تلقائيًا عند توفر القائمة */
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
          barcode: p.barcode,
          costPrice: Number(p.cost_price ?? 0),
          ledgerQty: 0,
          actualQty: null,
          unitCost: null,
        },
      ]);
      setSearchOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, initialProductId]);

  /* ── إحصاءات الفروقات ───────────────────────────────────────── */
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

  /* اقتراح ذكي للسبب من إحصاءات الفروقات */
  useEffect(() => {
    if (reason) return;
    if (stats.shortfallQty > 0 && stats.surplusQty > 0) setReason("stocktake");
    else if (stats.shortfallQty > 0) setReason("shortfall");
    else if (stats.surplusQty > 0) setReason("surplus");
  }, [stats.shortfallQty, stats.surplusQty, reason]);

  /* ── الإرسال ────────────────────────────────────────────────── */
  const validLines = lines
    .map((l) => ({ l, d: diffOf(l) }))
    .filter(({ d }) => d !== null && Math.abs(d) >= 0.0001);

  const canSubmit = Boolean(warehouseId) && validLines.length > 0 && Boolean(reason) && !saving;

  async function handleSubmit() {
    if (!warehouseId) {
      toast.error(isAr ? "اختر المستودع أولًا" : "Select a warehouse first");
      return;
    }
    if (validLines.length === 0) {
      toast.error(isAr ? "لا توجد فروقات للتسوية" : "No differences to adjust");
      return;
    }
    if (!reason) {
      toast.error(isAr ? "حدد سبب التسوية" : "Select an adjustment reason");
      return;
    }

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
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.settlements }),
        queryClient.invalidateQueries({ queryKey: ["inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["settlement_balances"] }),
      ]);
      toast.success(
        isAr
          ? "تم اعتماد التسوية وترحيل قيدها المحاسبي"
          : "Settlement posted with its journal entry",
      );
      navigate({ to: "/settlements" });
    } catch (err) {
      toast.error(
        (err as Error).message || (isAr ? "فشل تنفيذ التسوية" : "Failed to apply adjustment"),
      );
    } finally {
      setSaving(false);
    }
  }

  const selectedWarehouse = warehouses.find((w) => w.id === warehouseId) ?? null;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 pb-24" dir={dir}>
      {/* ── رأس الصفحة ── */}
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-gradient-to-l from-primary/8 via-transparent to-transparent p-4">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/12 text-primary shadow-sm">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-foreground">
                  {isAr ? "التسوية الجردية للمخزون" : "Stock Settlement"}
                </h1>
                <Badge
                  variant="outline"
                  className="border-primary/30 bg-primary/10 text-[10px] font-semibold text-primary"
                >
                  {isAr ? "موثقة ومحاسَبة" : "Documented & posted"}
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {isAr
                  ? "قارن الجرد الفعلي برصيد النظام، واحتسب الفروقات، واعتمدها بقيد محاسبي موزون في معاملة واحدة."
                  : "Compare actual counts with system balances, compute differences, and post a balanced journal entry atomically."}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate({ to: "/settlements" })}
            className="h-9 gap-1.5 rounded-xl text-xs"
          >
            <ArrowLeft className="size-4 rtl:rotate-180" />
            {isAr ? "حركة المخزون" : "Movements"}
          </Button>
        </div>

        {/* شريط المراحل */}
        <div className="grid grid-cols-3 divide-x divide-border/60 rtl:divide-x-reverse text-center">
          {[
            { n: 1, labelAr: "المستودع", done: Boolean(warehouseId) },
            {
              n: 2,
              labelAr: "الأصناف والجرد الفعلي",
              done: lines.length > 0 && lines.every((l) => l.actualQty !== null),
            },
            { n: 3, labelAr: "الملخص والاعتماد", done: false },
          ].map((step, i) => (
            <div
              key={step.n}
              className={cn(
                "flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold",
                i > 0 && "border-s border-border/60",
              )}
            >
              <span
                className={cn(
                  "grid size-6 place-items-center rounded-full text-[11px] font-bold",
                  step.done
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : "bg-primary/10 text-primary",
                )}
              >
                {step.done ? <Check className="size-3.5" /> : step.n}
              </span>
              {isAr ? step.labelAr : ["Warehouse", "Items & counts", "Summary & post"][i]}
            </div>
          ))}
        </div>
      </div>

      {/* ── 1) المستودع ── */}
      <section className="overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-sm">
        <div className="flex items-center gap-2.5 border-b border-border/70 p-4">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
            <WarehouseIcon className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-foreground">
              {isAr ? "١ · المستودع" : "1 · Warehouse"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "ستُطبق حركات التسوية على المستودع المحدد حصراً"
                : "Adjustments apply to the selected warehouse only"}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2.5 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {warehousesLoading && (
            <div className="col-span-full p-4 text-center text-xs text-muted-foreground">
              {isAr ? "جارٍ التحميل..." : "Loading..."}
            </div>
          )}
          {warehouses.map((w) => {
            const active = w.id === warehouseId;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => setWarehouseId(w.id)}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-xl border p-3 text-start transition",
                  active
                    ? "border-primary/50 bg-primary/8 ring-2 ring-primary/20"
                    : "border-border/70 bg-surface-2/40 hover:border-primary/30 hover:bg-muted/40",
                )}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      "grid size-8 shrink-0 place-items-center rounded-lg",
                      active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                    )}
                  >
                    <Boxes className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-foreground">
                      {isAr ? w.name_ar || w.name : w.name || w.name_ar}
                    </div>
                    {w.code && (
                      <div className="font-mono text-[10px] text-muted-foreground">{w.code}</div>
                    )}
                  </div>
                </div>
                {w.is_default && (
                  <Badge variant="outline" className="shrink-0 text-[9px]">
                    {isAr ? "افتراضي" : "Default"}
                  </Badge>
                )}
                {active && <CheckCircle2 className="size-4 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      </section>

      {/* ── 2) الأصناف والجرد الفعلي ── */}
      <section className="overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-sm">
        <div className="flex items-center gap-2.5 border-b border-border/70 p-4">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <Package className="h-4 w-4" />
          </div>
          <div className="flex-1">
            <h2 className="text-sm font-bold text-foreground">
              {isAr ? "٢ · الأصناف والجرد الفعلي" : "2 · Items & actual counts"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "أضف الأصناف المراد جردَها ثم أدخل الكمية الفعلية على الرف لكل صنف"
                : "Add items to count, then enter the actual shelf quantity for each"}
            </p>
          </div>
          {lines.length > 0 && (
            <Badge variant="outline" className="text-[10px] font-semibold">
              {lines.length} {isAr ? "صنف" : "items"}
            </Badge>
          )}
        </div>

        {/* بحث الأصناف */}
        <div className="relative border-b border-border/60 p-4" ref={searchContainerRef}>
          <SearchInput
            value={productSearch}
            onValueChange={(v) => {
              setProductSearch(v);
              setSearchOpen(true);
            }}
            onFocus={() => setSearchOpen(true)}
            placeholder={
              isAr
                ? "ابحث باسم الصنف أو الكود أو الباركود لإضافته..."
                : "Search name, SKU or barcode to add..."
            }
            resultCount={filteredProducts.length}
            size="sm"
          />
          {searchOpen && filteredProducts.length > 0 && (
            <div className="absolute inset-x-4 z-30 mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-xl">
              {filteredProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    addProduct(p);
                    setSearchOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg p-2 text-start text-xs transition hover:bg-accent"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-foreground">
                      {isAr ? p.name_ar || p.name : p.name}
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      {[p.sku && `SKU: ${p.sku}`, p.barcode].filter(Boolean).join(" • ")}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                    {fmtQty(p.cost_price ?? 0)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* سطور التسوية */}
        {lines.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-8 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <Sparkles className="size-5" />
            </span>
            <p className="text-sm font-semibold text-foreground">
              {isAr ? "لم تُضف أصناف بعد" : "No items yet"}
            </p>
            <p className="max-w-sm text-xs text-muted-foreground">
              {isAr
                ? "ابحث في الحقل أعلاه وأضف الأصناف المراد تسويتها — أرصدة النظام ستُجلب تلقائيًا من المستودع المحدد."
                : "Search above to add items — system balances load automatically from the selected warehouse."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border/50">
            {lines.map((line, idx) => {
              const ledger = balances[line.productId] ?? line.ledgerQty;
              const diff = line.actualQty === null ? null : line.actualQty - ledger;
              const isMatch = diff !== null && Math.abs(diff) < 0.0001;
              const isShort = diff !== null && diff < -0.0001;
              const isSurp = diff !== null && diff > 0.0001;
              return (
                <div key={line.productId} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    {/* هوية الصنف */}
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted font-mono text-[10px] font-bold text-muted-foreground">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-foreground">
                          {line.name}
                        </div>
                        <div className="font-mono text-[10px] text-muted-foreground">
                          {[line.sku && `SKU: ${line.sku}`, line.barcode]
                            .filter(Boolean)
                            .join(" • ")}
                        </div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setLines((prev) => prev.filter((x) => x.productId !== line.productId))
                      }
                      className="h-7 gap-1 rounded-lg px-2 text-[11px] text-rose-600 hover:bg-rose-500/10 hover:text-rose-700"
                    >
                      <Trash2 className="size-3.5" />
                      {isAr ? "إزالة" : "Remove"}
                    </Button>
                  </div>

                  {/* رصيد النظام + الجرد الفعلي + الفرق */}
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {/* رصيد النظام */}
                    <div className="flex items-center justify-between rounded-xl border border-border/70 bg-surface-2/40 px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="grid size-8 place-items-center rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400">
                          <Boxes className="size-4" />
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold text-foreground">
                            {isAr ? "رصيد النظام" : "System balance"}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {isAr ? "الدفتري" : "Ledger"}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-base font-extrabold text-foreground">
                        {balancesLoading ? "…" : fmtQty(ledger)}
                      </span>
                    </div>

                    {/* الجرد الفعلي */}
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/5 px-3.5 py-2 transition focus-within:ring-2 focus-within:ring-primary/20">
                      <div className="flex items-center gap-2">
                        <div className="grid size-8 place-items-center rounded-lg bg-primary/12 text-primary">
                          <ClipboardCheck className="size-4" />
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold text-primary">
                            {isAr ? "الجرد الفعلي" : "Actual count"}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {isAr ? "على الرف" : "On shelf"}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          title={isAr ? "مطابقة رصيد النظام" : "Match system balance"}
                          onClick={() =>
                            setLines((prev) =>
                              prev.map((x) =>
                                x.productId === line.productId
                                  ? { ...x, actualQty: ledger, unitCost: x.unitCost ?? x.costPrice }
                                  : x,
                              ),
                            )
                          }
                          className="grid size-7 place-items-center rounded-lg border border-border bg-surface text-muted-foreground transition hover:bg-accent hover:text-foreground"
                        >
                          <RotateCcw className="size-3.5" />
                        </button>
                        <div className="w-20">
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
                            className="text-center text-sm font-bold"
                          />
                        </div>
                      </div>
                    </div>

                    {/* الفرق */}
                    <div
                      className={cn(
                        "flex items-center justify-between rounded-xl border px-3.5 py-2.5 transition",
                        diff === null && "border-border/70 bg-muted/20",
                        isMatch && "border-sky-500/30 bg-sky-500/10",
                        isShort && "border-rose-500/30 bg-rose-500/10",
                        isSurp && "border-emerald-500/30 bg-emerald-500/10",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <div
                          className={cn(
                            "grid size-8 place-items-center rounded-lg",
                            diff === null && "bg-muted text-muted-foreground",
                            isMatch && "bg-sky-500/15 text-sky-600 dark:text-sky-400",
                            isShort && "bg-rose-500/15 text-rose-600 dark:text-rose-400",
                            isSurp && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                          )}
                        >
                          {diff === null ? (
                            <Scale className="size-4" />
                          ) : isShort ? (
                            <TrendingDown className="size-4" />
                          ) : isSurp ? (
                            <TrendingUp className="size-4" />
                          ) : (
                            <CheckCircle2 className="size-4" />
                          )}
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold text-foreground">
                            {diff === null
                              ? isAr
                                ? "الفرق"
                                : "Difference"
                              : isMatch
                                ? isAr
                                  ? "مطابق"
                                  : "Matching"
                                : isShort
                                  ? isAr
                                    ? "عجز"
                                    : "Shortage"
                                  : isAr
                                    ? "فائض"
                                    : "Surplus"}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {isAr
                              ? diff === null
                                ? "أدخل الجرد الفعلي"
                                : isMatch
                                  ? "لا حركة مطلوبة"
                                  : isShort
                                    ? "سيُخفَّض الرصيد"
                                    : "سيُرفع الرصيد"
                              : diff === null
                                ? "Enter actual count"
                                : isMatch
                                  ? "No movement"
                                  : isShort
                                    ? "Will decrease"
                                    : "Will increase"}
                          </div>
                        </div>
                      </div>
                      <span
                        className={cn(
                          "font-mono text-base font-extrabold",
                          diff === null && "text-muted-foreground",
                          isMatch && "text-sky-600 dark:text-sky-400",
                          isShort && "text-rose-600 dark:text-rose-400",
                          isSurp && "text-emerald-600 dark:text-emerald-400",
                        )}
                      >
                        {diff === null ? "—" : `${diff > 0 ? "+" : ""}${fmtQty(diff)}`}
                      </span>
                    </div>
                  </div>

                  {/* تكلفة الوحدة (تظهر فقط عند وجود فرق) */}
                  {diff !== null && !isMatch && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                        <Coins className="size-3.5 text-amber-500" />
                        {isAr ? "تكلفة الوحدة للتقييم:" : "Unit cost:"}
                      </label>
                      <div className="w-32">
                        <AmountInput
                          value={line.unitCost ?? line.costPrice}
                          onValueChange={(v) =>
                            setLines((prev) =>
                              prev.map((x) =>
                                x.productId === line.productId ? { ...x, unitCost: v ?? 0 } : x,
                              ),
                            )
                          }
                          min={0}
                          showInWords={false}
                          className="text-xs"
                        />
                      </div>
                      <span className="text-[10px] text-muted-foreground">
                        {isAr
                          ? `قيمة سطر التسوية: ${fmtQty(Math.abs(diff) * (line.unitCost ?? line.costPrice))}`
                          : `Line value: ${fmtQty(Math.abs(diff) * (line.unitCost ?? line.costPrice))}`}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ── 3) الملخص والاعتماد ── */}
      <section className="overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-sm">
        <div className="flex items-center gap-2.5 border-b border-border/70 p-4">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <Landmark className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-foreground">
              {isAr ? "٣ · الملخص والاعتماد" : "3 · Summary & post"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "السبب إلزامي، والقيد المحاسبي يُنشأ تلقائياً موزونًا"
                : "Reason is required; a balanced journal entry is created automatically"}
            </p>
          </div>
        </div>

        <div className="space-y-4 p-4">
          {/* بطاقات الإحصاء */}
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/8 p-3">
              <div className="text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                {isAr ? "عجز (كمية)" : "Shortage (qty)"}
              </div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-rose-600 dark:text-rose-400">
                {fmtQty(stats.shortfallQty)}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3">
              <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                {isAr ? "فائض (كمية)" : "Surplus (qty)"}
              </div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                {fmtQty(stats.surplusQty)}
              </div>
            </div>
            <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
              <div className="text-[10px] font-semibold text-muted-foreground">
                {isAr ? "عدد الفروقات" : "Differences"}
              </div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-foreground">
                {stats.diffs}
              </div>
            </div>
            <div className="rounded-xl border border-primary/25 bg-primary/8 p-3">
              <div className="text-[10px] font-semibold text-primary">
                {isAr ? "صافي أثر القيمة" : "Net value impact"}
              </div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-foreground">
                {fmtQty(stats.net)}
              </div>
            </div>
          </div>

          {/* أثر الترحيل المحاسبي */}
          {stats.diffs > 0 && (
            <div className="rounded-xl border border-border/70 bg-surface-2/40 p-3.5">
              <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                <Landmark className="size-4 text-primary" />
                {isAr ? "القيد المحاسبي المتوقع" : "Expected journal entry"}
              </div>
              <div className="mt-2 grid grid-cols-1 gap-1.5 font-mono text-[11px] sm:grid-cols-2">
                {stats.shortfallValue > 0 && (
                  <>
                    <div className="flex justify-between rounded-lg bg-rose-500/8 px-2.5 py-1.5">
                      <span>
                        {isAr ? "مدين · حـ/ عجز الجرد (5921)" : "Dr · Stock shortage 5921"}
                      </span>
                      <span className="font-bold">{fmtQty(stats.shortfallValue)}</span>
                    </div>
                    <div className="flex justify-between rounded-lg bg-muted/40 px-2.5 py-1.5">
                      <span>{isAr ? "دائن · حـ/ المخزون" : "Cr · Stock"}</span>
                      <span className="font-bold">{fmtQty(stats.shortfallValue)}</span>
                    </div>
                  </>
                )}
                {stats.surplusValue > 0 && (
                  <>
                    <div className="flex justify-between rounded-lg bg-muted/40 px-2.5 py-1.5">
                      <span>{isAr ? "مدين · حـ/ المخزون" : "Dr · Stock"}</span>
                      <span className="font-bold">{fmtQty(stats.surplusValue)}</span>
                    </div>
                    <div className="flex justify-between rounded-lg bg-emerald-500/8 px-2.5 py-1.5">
                      <span>
                        {isAr ? "دائن · حـ/ فائض الجرد (5911)" : "Cr · Stock surplus 5911"}
                      </span>
                      <span className="font-bold">{fmtQty(stats.surplusValue)}</span>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* السبب + التاريخ */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <CircleAlert className="size-3.5 text-primary" />
                {isAr ? "سبب التسوية *" : "Reason *"}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {REASONS.map((r) => {
                  const active = reason === r.value;
                  return (
                    <button
                      key={r.value}
                      type="button"
                      onClick={() => setReason(r.value)}
                      className={cn(
                        "rounded-lg px-2.5 py-1.5 text-xs font-semibold transition",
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
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                {isAr ? "تاريخ التسوية" : "Effective date"}
              </label>
              <input
                type="date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
                data-form-nav=""
                className="h-10 w-full rounded-xl border border-border/70 bg-surface-2/50 px-3 text-sm text-foreground outline-none transition focus:border-primary/50 focus:ring-2 focus:ring-primary/20"
              />
            </div>
          </div>

          {/* الملاحظات */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground">
              {isAr ? "ملاحظات (اختياري)" : "Notes (optional)"}
            </label>
            <Textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              enableVoice
              voiceLabel={isAr ? "ملاحظات التسوية" : "Settlement notes"}
              onVoiceInput={(t) => setNote(t)}
              placeholder={
                isAr
                  ? "أرقام محاضر الجرد، مبررات التسوية، أو أي تفاصيل إضافية..."
                  : "Stocktake report numbers, justification, or extra details..."
              }
              className="resize-none rounded-xl p-2.5 text-xs"
            />
          </div>
        </div>
      </section>

      {/* ── شريط الاعتماد الثابت ── */}
      <div className="sticky bottom-3 z-20 mx-auto w-full max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-surface/95 p-3.5 shadow-xl backdrop-blur">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "grid size-9 place-items-center rounded-xl",
                validLines.length > 0
                  ? "bg-primary/12 text-primary"
                  : "bg-muted text-muted-foreground",
              )}
            >
              <Scale className="size-4.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-foreground">
                {selectedWarehouse
                  ? isAr
                    ? `${selectedWarehouse.name_ar || selectedWarehouse.name} · ${validLines.length} ${isAr ? "فرق" : "diffs"}`
                    : `${selectedWarehouse.name || selectedWarehouse.name_ar} · ${validLines.length} diffs`
                  : isAr
                    ? "اختر المستودع"
                    : "Select a warehouse"}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {isAr
                  ? `فائض ${fmtQty(stats.surplusQty)} · عجز ${fmtQty(stats.shortfallQty)}`
                  : `Surplus ${fmtQty(stats.surplusQty)} · Shortage ${fmtQty(stats.shortfallQty)}`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate({ to: "/settlements" })}
              className="h-10 rounded-xl px-4 text-xs font-semibold"
            >
              {isAr ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={!canSubmit}
              className="h-10 gap-2 rounded-xl px-6 text-xs font-bold"
            >
              {saving ? (
                <span>{isAr ? "جارٍ الاعتماد والترحيل..." : "Posting..."}</span>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  {isAr
                    ? `اعتماد التسوية${validLines.length > 0 ? ` (${validLines.length})` : ""}`
                    : `Post settlement${validLines.length > 0 ? ` (${validLines.length})` : ""}`}
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
