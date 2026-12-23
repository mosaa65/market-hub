/**
 * StockSettlementForm — واجهة التسوية الجردية بتصميم إنشاء الفاتورة الموحد.
 *
 * مطابقة لشاشات إنشاء فاتورة المبيعات والمرتجعات والقيود الافتتاحية:
 *   - بلا ترويسة علوية أو أزرار اختصارات أعلى الصفحة.
 *   - عمود المستند: ترويسة مدمجة (المستودع · تفريغ) + بحث الأصناف الموحد + جدول بنود الجرد.
 *   - سلة جانبية ثابتة (360px): التاريخ + السبب + ملخص الفروقات + القيد المتوقع + الاعتماد.
 * الاعتماد يعبر postStockAdjustment (معاملة واحدة: حركة مخزون + قيد أستاذ موزون).
 */
import { AutoFitText } from "@/components/ui/auto-fit-text";
import { isDocumentFinderSlash } from "@/lib/keyboard/document-shortcuts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Plus, Scale, Trash2 } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { postStockAdjustment } from "@/lib/items/stock-operations";
import { fetchCompanyCostLayerTotals } from "@/domains/stock/services/cost-layer-summary";
import {
  fetchStockableItems,
  fetchStockWarehouses,
  type StockableItem,
} from "@/lib/opening-balances";
import { playSuccessChime } from "@/lib/communication/audio";
import { toast } from "@/components/ui/sonner";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { InvoiceProductFinder } from "@/components/sales/invoice-product-finder";
import { stockableToFinderProduct } from "@/components/opening-balances/stock-finder-adapter";
import { FinderLoadingRows } from "@/components/documents/finder-loading-rows";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { productCatalogKeys } from "@/hooks/use-product-catalog";
import { fetchWarehouseOnHand } from "@/lib/sales-invoice";
import { SettlementLinesGrid, type SettlementGridLine } from "./settlement-lines-grid";
import { SettlementSummaryPanel, type SettlementStats } from "./settlement-summary-panel";

const EPS = 0.0001;

export interface StockSettlementFormProps {
  initialWarehouseId?: string;
  initialProductId?: string;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function StockSettlementForm({
  initialWarehouseId,
  initialProductId,
}: StockSettlementFormProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const queryClient = useQueryClient();
  const rootRef = useFormNavigationScope<HTMLDivElement>();

  /* ── الحالة ───────────────────────────────────────────────────── */
  const [warehouseId, setWarehouseId] = useState<string>(initialWarehouseId ?? "");
  const [lines, setLines] = useState<SettlementGridLine[]>([]);
  const [reason, setReason] = useState<string>("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [note, setNote] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayIso);
  /* مفتاح منع التكرار لهذا المستند: يبقى ثابتاً عند إعادة المحاولة (انقطاع الشبكة أو
     ضغطتين)، ويتجدد بعد نجاح الترحيل فقط. */
  const idempotencyKeyRef = useRef<string>(crypto.randomUUID());
  const [saving, setSaving] = useState(false);
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const [focusProductId, setFocusProductId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);

  /* ── البيانات المرجعية (نفس مصادر شاشة القيود الافتتاحية) ─────── */
  const warehousesQ = useQuery({
    queryKey: ["opening", "warehouses"],
    queryFn: fetchStockWarehouses,
    staleTime: 5 * 60_000,
  });
  const stockItemsQ = useQuery({
    queryKey: ["opening", "stock-items"],
    queryFn: fetchStockableItems,
    staleTime: 5 * 60_000,
  });

  const warehouses = useMemo(() => warehousesQ.data ?? [], [warehousesQ.data]);
  /* بضائع متتبعة فقط — كما في منطق التسوية السابق */
  const products = useMemo(
    () => (stockItemsQ.data ?? []).filter((p) => (p.item_nature ?? "GOOD") === "GOOD"),
    [stockItemsQ.data],
  );
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  useEffect(() => {
    if (!warehouseId && warehouses.length > 0) {
      setWarehouseId((warehouses.find((w) => w.is_default) ?? warehouses[0]).id);
    }
  }, [warehouses, warehouseId]);

  /* ── أرصدة النظام في المستودع المحدد ──────────────────────────── */
  const productIdsKey = lines.map((l) => l.productId).join(",");
  const balancesQ = useQuery<{ warehouseId: string; map: Record<string, number> }>({
    queryKey: ["settlement_balances", warehouseId, productIdsKey],
    queryFn: async () => {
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
      return { warehouseId, map };
    },
    enabled: Boolean(warehouseId) && productIdsKey !== "",
    placeholderData: keepPreviousData,
  });

  /*
   * رصيد المستودع كاملاً للباحث (نفس كاش فاتورة المبيعات المشترك)، وتحديث لحظي:
   * أي بيع أو شراء أو تحويل في المستودع المفتوح يحدّث «رصيد النظام» في الباحث
   * وفي بنود الجرد فوراً، وأي صنف جديد يظهر في البحث دون إعادة فتح الشاشة.
   */
  const finderStockQ = useQuery({
    queryKey: productCatalogKeys.stock(warehouseId || null),
    queryFn: () => fetchWarehouseOnHand(warehouseId),
    enabled: Boolean(warehouseId),
    staleTime: 20_000,
  });
  useRealtimeInvalidate(
    "settlement:inventory",
    ["inventory"],
    [productCatalogKeys.stock(warehouseId || null), ["settlement_balances", warehouseId]],
    { enabled: Boolean(warehouseId), filter: `warehouse_id=eq.${warehouseId}` },
  );
  useRealtimeInvalidate("settlement:products", ["products", "units"], [["opening", "stock-items"]]);
  useRealtimeInvalidate("settlement:warehouses", ["warehouses"], [["opening", "warehouses"]]);

  const finderProducts = useMemo(
    () =>
      products.map((p) => {
        const product = stockableToFinderProduct(p, isRtl, finderStockQ.data?.[p.id] ?? 0);
        return product;
      }),
    [products, isRtl, finderStockQ.data],
  );

  /* الرصيد معروف فقط إذا جاءت البيانات لنفس المستودع ولم تكن قيد التحديث */
  const balancesReady =
    !balancesQ.isFetching && balancesQ.data?.warehouseId === warehouseId && !balancesQ.isError;
  const ledgerOf = useCallback(
    (productId: string): number | null => {
      if (!balancesReady || !balancesQ.data) return null;
      return balancesQ.data.map[productId] ?? 0;
    },
    [balancesReady, balancesQ.data],
  );

  /* ── تكلفة التسوية = المتوسط المرجح في المستودع ثم تكلفة بطاقة الصنف ── */
  const costLayersQ = useQuery<
    { product_id: string; quantity: number | string; total_value: number | string }[]
  >({
    queryKey: ["settlement_cost_layers", warehouseId],
    queryFn: () => fetchCompanyCostLayerTotals(warehouseId),
    enabled: Boolean(warehouseId),
    staleTime: 60_000,
  });

  const costByProduct = useMemo(() => {
    const totals = new Map<string, { quantity: number; value: number }>();
    for (const layer of costLayersQ.data ?? []) {
      const t = totals.get(layer.product_id) ?? { quantity: 0, value: 0 };
      t.quantity += Number(layer.quantity ?? 0);
      t.value += Number(layer.total_value ?? 0);
      totals.set(layer.product_id, t);
    }
    const map = new Map<string, number>();
    for (const [id, t] of totals) {
      const avg = t.quantity > 0 ? t.value / t.quantity : NaN;
      if (Number.isFinite(avg)) map.set(id, avg);
    }
    return map;
  }, [costLayersQ.data]);

  const unitCostOf = useCallback(
    (productId: string) =>
      costByProduct.get(productId) ?? Number(productById.get(productId)?.cost_price ?? 0),
    [costByProduct, productById],
  );

  /* ── إضافة / تعديل / إزالة البنود ─────────────────────────────── */
  const requestFocus = useCallback((productId: string) => {
    setFocusProductId(productId);
    setFocusRequest((n) => n + 1);
  }, []);

  const addProduct = useCallback(
    (p: StockableItem) => {
      setLines((prev) => {
        if (prev.some((l) => l.productId === p.id)) return prev;
        return [
          ...prev,
          {
            productId: p.id,
            name: (isRtl ? p.name_ar || p.name : p.name) || p.name,
            sku: p.sku || null,
            actualQty: null,
          },
        ];
      });
      requestFocus(p.id);
    },
    [isRtl, requestFocus],
  );

  const focusFinder = useCallback(() => {
    window.setTimeout(() => {
      rootRef.current?.querySelector<HTMLInputElement>("[data-document-finder]")?.focus();
    }, 30);
  }, [rootRef]);

  /* صنف محدد مسبقاً من صفحة المخزون: يُضاف تلقائياً مرة واحدة */
  const initialAppliedRef = useRef(false);
  useEffect(() => {
    if (initialAppliedRef.current || !initialProductId || products.length === 0) return;
    const p = productById.get(initialProductId);
    if (p) {
      initialAppliedRef.current = true;
      addProduct(p);
    }
  }, [products, productById, initialProductId, addProduct]);

  const setActual = useCallback((productId: string, value: number | null) => {
    setLines((prev) =>
      prev.map((l) => (l.productId === productId ? { ...l, actualQty: value } : l)),
    );
  }, []);
  const removeLine = useCallback((productId: string) => {
    setLines((prev) => prev.filter((l) => l.productId !== productId));
  }, []);

  /* ── الإحصاءات ────────────────────────────────────────────────── */
  const { stats, postableLines } = useMemo(() => {
    const s: SettlementStats = {
      lines: lines.length,
      counted: 0,
      postable: 0,
      surplusQty: 0,
      shortfallQty: 0,
      surplusValue: 0,
      shortfallValue: 0,
    };
    /* يُرسل للخادم المعدود ورصيد النظام الذي رآه المستخدم؛ الفرق والتكلفة يحسبهما
       الخادم تحت قفل الرصيد. الفرق والقيمة هنا للعرض فقط. */
    const postable: { productId: string; countedQty: number; expectedQty: number }[] = [];
    for (const l of lines) {
      const ledger = ledgerOf(l.productId);
      if (l.actualQty === null || ledger === null) continue;
      s.counted += 1;
      const d = l.actualQty - ledger;
      if (Math.abs(d) < EPS) continue;
      const cost = unitCostOf(l.productId);
      postable.push({ productId: l.productId, countedQty: l.actualQty, expectedQty: ledger });
      if (d > 0) {
        s.surplusQty += d;
        s.surplusValue += d * cost;
      } else {
        s.shortfallQty += -d;
        s.shortfallValue += -d * cost;
      }
    }
    s.postable = postable.length;
    return { stats: s, postableLines: postable };
  }, [lines, ledgerOf, unitCostOf]);

  const reasonOptions = useMemo(() => {
    if (stats.shortfallQty > 0 && stats.surplusQty > 0) return ["mixed", "other"];
    if (stats.shortfallQty > 0) return ["shortfall", "damaged", "expiry", "other"];
    if (stats.surplusQty > 0) return ["surplus", "stocktake", "other"];
    return [];
  }, [stats.shortfallQty, stats.surplusQty]);

  /* السبب المقترح يتبع اتجاه الفرق ما لم يختره المستخدم. */
  useEffect(() => {
    if (reason && !reasonOptions.includes(reason)) {
      setReasonTouched(false);
      setReason("");
      return;
    }
    if (reasonTouched) return;
    if (stats.shortfallQty > 0 && stats.surplusQty > 0) setReason("mixed");
    else if (stats.shortfallQty > 0) setReason("shortfall");
    else if (stats.surplusQty > 0) setReason("surplus");
    else setReason("");
  }, [stats.shortfallQty, stats.surplusQty, reasonTouched, reason, reasonOptions]);

  const costsReady = !costLayersQ.isFetching;
  const canSubmit =
    Boolean(warehouseId) &&
    postableLines.length > 0 &&
    Boolean(reason) &&
    balancesReady &&
    costsReady &&
    !saving;

  const blockedHint =
    lines.length > 0 && !balancesReady
      ? isRtl
        ? "جارٍ تحميل أرصدة النظام…"
        : "Loading system balances…"
      : postableLines.length > 0 && !reason
        ? isRtl
          ? "اختر سبب التسوية لتفعيل الاعتماد"
          : "Pick a reason to enable posting"
        : null;

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) {
      if (lines.length === 0)
        toast.error(isRtl ? "أضف صنفاً واحداً على الأقل" : "Add at least one item");
      else if (postableLines.length === 0)
        toast.error(isRtl ? "لا توجد فروقات جردية للاعتماد" : "No differences to post");
      else if (!reason) toast.error(isRtl ? "اختر سبب التسوية" : "Pick a reason");
      return;
    }
    setSaving(true);
    try {
      const trimmed = note.trim() || undefined;
      const result = await postStockAdjustment({
        warehouseId,
        reason,
        note: trimmed,
        idempotencyKey: idempotencyKeyRef.current,
        lines: postableLines.map((l) => ({ ...l, note: trimmed })),
      });
      if (!result.ok) {
        /* قد يكون الرصيد تغيّر منذ الجرد: نحدّث أرصدة النظام ليراجعها المستخدم. */
        queryClient.invalidateQueries({ queryKey: ["settlement_balances"] });
        queryClient.invalidateQueries({ queryKey: ["settlement_cost_layers"] });
        throw new Error(
          result.message || (isRtl ? "فشل تنفيذ التسوية" : "Failed to apply adjustment"),
        );
      }
      idempotencyKeyRef.current = crypto.randomUUID();
      playSuccessChime({ volume: 0.2 });
      toast.success(
        isRtl
          ? "تم اعتماد التسوية وترحيل قيدها المحاسبي"
          : "Settlement posted with its journal entry",
      );
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({ queryKey: ["settlements"] });
      queryClient.invalidateQueries({ queryKey: ["settlement_balances"] });
      queryClient.invalidateQueries({ queryKey: ["settlement_cost_layers"] });
      setLines([]);
      setReason("");
      setReasonTouched(false);
      setNote("");
    } catch (err) {
      toast.error(
        (err as Error).message || (isRtl ? "فشل تنفيذ التسوية" : "Failed to apply adjustment"),
      );
    } finally {
      setSaving(false);
    }
  }, [canSubmit, lines.length, postableLines, reason, note, warehouseId, isRtl, queryClient]);

  /* اختصارات لوحة المفاتيح المطابقة لشاشات الفاتورة */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        isDocumentFinderSlash(
          event,
          rootRef.current?.querySelector<HTMLElement>("[data-document-finder]") ?? null,
        ) ||
        event.key === "F2"
      ) {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void handleSubmit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusFinder, handleSubmit]);

  const selectedWarehouse = warehouses.find((w) => w.id === warehouseId);
  const warehouseLabel =
    (isRtl ? selectedWarehouse?.name_ar || selectedWarehouse?.name : selectedWarehouse?.name) ||
    (isRtl ? "اختر المستودع" : "Select warehouse");
  const dataLoading = warehousesQ.isLoading || stockItemsQ.isLoading;
  const net = stats.surplusValue - stats.shortfallValue;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          <div
            ref={rootRef}
            data-form-nav-scope
            dir={isRtl ? "rtl" : "ltr"}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-visible lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-0 lg:overflow-hidden"
          >
            {/* ───────────── عمود المستند والبنود */}
            <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 pb-app-safe lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0">
              <div className="flex min-h-0 flex-1 flex-col overflow-visible rounded-2xl border border-border/80 bg-card shadow-sm lg:overflow-hidden">
                {/* ترويسة المستند المدمجة */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="grid size-7 place-items-center rounded-lg border border-border/70 bg-surface text-primary">
                      <Scale className="size-3.5" />
                    </span>
                    <h2 className="text-xs font-bold text-foreground">
                      {isRtl ? "بنود التسوية الجردية" : "Stock count lines"}
                    </h2>
                    <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                      {toSystemDigits(lines.length)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {warehouses.length > 0 && (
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
                        dataFormNav
                        onAddNew={() => setWarehouseDialogOpen(true)}
                        className="h-9 w-auto min-w-36 rounded-xl border-amber-500/20 bg-amber-500/[0.035] text-xs hover:border-amber-500/50 hover:bg-amber-500/[0.07]"
                      />
                    )}

                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setWarehouseDialogOpen(true)}
                      className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full border border-amber-500/25 bg-amber-500/10 text-amber-600 shadow-xs transition hover:border-amber-500/40 hover:bg-amber-500/15 active:scale-95 dark:text-amber-400"
                      title={isRtl ? "إضافة مستودع جديد" : "Add warehouse"}
                      aria-label={isRtl ? "إضافة مستودع جديد" : "Add warehouse"}
                    >
                      <Plus className="size-4" />
                    </button>

                    {lines.length > 0 && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => setLines([])}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-semibold text-muted-foreground transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600"
                        title={isRtl ? "تفريغ كل البنود" : "Clear all lines"}
                      >
                        <Trash2 className="size-3" />
                        <span className="hidden sm:inline">{isRtl ? "تفريغ" : "Clear"}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* البحث + جدول البنود */}
                <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
                  <div className="shrink-0">
                    <InvoiceProductFinder
                      products={finderProducts}
                      isRtl={isRtl}
                      loading={stockItemsQ.isPending}
                      disabled={!warehouseId}
                      listId="settlement-product-results"
                      placeholder={
                        isRtl
                          ? "ابحث باسم الصنف أو الكود أو الباركود… ( / )"
                          : "Search item, SKU or barcode… ( / )"
                      }
                      stockLabel={isRtl ? "رصيد النظام:" : "System:"}
                      priceOf={(product) => unitCostOf(product.id)}
                      priceHint={isRtl ? "متوسط التكلفة" : "Avg. cost"}
                      onPick={(product) => {
                        const item = productById.get(product.id);
                        if (item) addProduct(item);
                      }}
                      onTabForward={() =>
                        rootRef.current
                          ?.querySelector<HTMLInputElement>("[data-line-grid] input")
                          ?.focus()
                      }
                    />
                  </div>

                  <div
                    className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar"
                    data-line-grid
                  >
                    {dataLoading ? (
                      <div className="rounded-2xl border border-border/80 bg-surface shadow-xs">
                        <FinderLoadingRows
                          isRtl={isRtl}
                          rows={4}
                          label={isRtl ? "جارٍ تحميل البيانات…" : "Loading data…"}
                        />
                      </div>
                    ) : (
                      <SettlementLinesGrid
                        lines={lines}
                        isRtl={isRtl}
                        productById={productById}
                        ledgerOf={ledgerOf}
                        unitCostOf={unitCostOf}
                        focusProductId={focusProductId}
                        focusRequest={focusRequest}
                        onActualChange={setActual}
                        onRemove={removeLine}
                        onRequestAdd={focusFinder}
                        onExitForward={() =>
                          rootRef.current
                            ?.querySelector<HTMLElement>("[data-settlement-reason]")
                            ?.focus()
                        }
                      />
                    )}
                  </div>

                  <p className="hidden shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground md:flex">
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↑↓</kbd>
                      {isRtl ? "بين البنود" : "lines"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                      {isRtl ? "البند التالي" : "next line"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">Alt+Del</kbd>
                      {isRtl ? "حذف" : "remove"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">/</kbd>
                      {isRtl ? "بحث سريع" : "quick find"}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* ───────────── السلة الجانبية الثابتة */}
            <div className="w-full shrink-0 overflow-visible bg-background/95 pb-24 lg:sticky lg:top-0 lg:h-full lg:min-h-0 lg:overflow-hidden lg:pb-0">
              <div data-summary-panel className="flex h-full min-h-0 flex-col">
                <SettlementSummaryPanel
                  isRtl={isRtl}
                  stats={stats}
                  effectiveDate={effectiveDate}
                  onEffectiveDateChange={setEffectiveDate}
                  warehouseLabel={warehouseLabel}
                  reason={reason}
                  onReasonChange={(v) => {
                    setReasonTouched(true);
                    setReason(v);
                  }}
                  note={note}
                  onNoteChange={setNote}
                  saving={saving}
                  canSubmit={canSubmit}
                  blockedHint={blockedHint}
                  onSubmit={() => void handleSubmit()}
                />
              </div>
            </div>
          </div>
        </div>

        {/* شريط الإجراء المثبت للجوال */}
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-border/80 bg-card/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur lg:hidden">
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] text-muted-foreground">
              {isRtl ? "صافي أثر التسوية" : "Net impact"}
            </span>
            <AutoFitText className="font-mono text-base font-black tabular-nums text-foreground">
              {`${net > 0 ? "+" : net < 0 ? "−" : ""}${toSystemDigits(money(Math.abs(net)))}`}
            </AutoFitText>
          </div>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={!canSubmit}
            className="inline-flex h-11 min-w-40 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition active:scale-[0.99] disabled:opacity-45"
          >
            {saving ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            <span>
              {isRtl
                ? `اعتماد${stats.postable > 0 ? ` (${toSystemDigits(stats.postable)})` : ""}`
                : `Post${stats.postable > 0 ? ` (${stats.postable})` : ""}`}
            </span>
          </button>
        </div>

        <WarehouseFormDialog
          open={warehouseDialogOpen}
          onClose={() => setWarehouseDialogOpen(false)}
          onSaved={(created) => {
            setWarehouseId(created.id);
            void queryClient.invalidateQueries({ queryKey: ["opening", "warehouses"] });
          }}
        />
      </div>
    </div>
  );
}
