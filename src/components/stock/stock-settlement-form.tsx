/**
 * StockSettlementForm — واجهة التسوية الجردية بتصميم إنشاء الفاتورة الموحد.
 *
 * مطابقة لشاشات إنشاء فاتورة المبيعات والمرتجعات والقيود الافتتاحية:
 *   - بلا ترويسة علوية أو أزرار اختصارات أعلى الصفحة.
 *   - عمود المستند: ترويسة مدمجة (المستودع · تفريغ) + بحث الأصناف الموحد + جدول بنود الجرد.
 *   - سلة جانبية ثابتة (360px): التاريخ + السبب + ملخص الفروقات + القيد المتوقع + الاعتماد.
 * الاعتماد يعبر postStockAdjustment (معاملة واحدة: حركة مخزون + قيد أستاذ موزون).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CheckCircle2, Loader2, Plus, Receipt, Scale, Trash2 } from "lucide-react";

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
import { OpeningItemFinder } from "@/components/opening-balances/opening-item-finder";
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
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const rootRef = useFormNavigationScope<HTMLDivElement>();

  /* ── الحالة ───────────────────────────────────────────────────── */
  const [warehouseId, setWarehouseId] = useState<string>(initialWarehouseId ?? "");
  const [lines, setLines] = useState<SettlementGridLine[]>([]);
  const [reason, setReason] = useState<string>("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [note, setNote] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayIso);
  const [saving, setSaving] = useState(false);
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const [focusProductId, setFocusProductId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const [lastPosted, setLastPosted] = useState<number | null>(null);

  /* ── البيانات المرجعية (نفس مصادر شاشة القيود الافتتاحية) ─────── */
  const warehousesQ = useQuery({
    queryKey: ["opening", "warehouses"],
    queryFn: fetchStockWarehouses,
    staleTime: 60_000,
  });
  const stockItemsQ = useQuery({
    queryKey: ["opening", "stock-items"],
    queryFn: fetchStockableItems,
    staleTime: 60_000,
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
      rootRef.current?.querySelector<HTMLInputElement>("[data-opening-finder]")?.focus();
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
    const postable: { productId: string; quantity: number; unitCost: number }[] = [];
    for (const l of lines) {
      const ledger = ledgerOf(l.productId);
      if (l.actualQty === null || ledger === null) continue;
      s.counted += 1;
      const d = l.actualQty - ledger;
      if (Math.abs(d) < EPS) continue;
      const cost = unitCostOf(l.productId);
      postable.push({ productId: l.productId, quantity: d, unitCost: cost });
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

  /* السبب المقترح تلقائياً ما لم يختره المستخدم */
  useEffect(() => {
    if (reasonTouched) return;
    if (stats.shortfallQty > 0 && stats.surplusQty > 0) setReason("stocktake");
    else if (stats.shortfallQty > 0) setReason("shortfall");
    else if (stats.surplusQty > 0) setReason("surplus");
    else setReason("");
  }, [stats.shortfallQty, stats.surplusQty, reasonTouched]);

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
        effectiveDate,
        lines: postableLines.map((l) => ({ ...l, note: trimmed })),
      });
      if (!result.ok)
        throw new Error(
          result.message || (isRtl ? "فشل تنفيذ التسوية" : "Failed to apply adjustment"),
        );
      playSuccessChime({ volume: 0.2 });
      setLastPosted(postableLines.length);
      toast.success(
        isRtl
          ? "تم اعتماد التسوية وترحيل قيدها المحاسبي"
          : "Settlement posted with its journal entry",
      );
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({ queryKey: ["settlements"] });
      queryClient.invalidateQueries({ queryKey: ["settlement_balances"] });
      queryClient.invalidateQueries({ queryKey: ["settlement_cost_layers"] });
      navigate({ to: "/settlements" });
    } catch (err) {
      toast.error(
        (err as Error).message || (isRtl ? "فشل تنفيذ التسوية" : "Failed to apply adjustment"),
      );
    } finally {
      setSaving(false);
    }
  }, [
    canSubmit,
    lines.length,
    postableLines,
    reason,
    note,
    warehouseId,
    effectiveDate,
    isRtl,
    queryClient,
    navigate,
  ]);

  /* اختصارات لوحة المفاتيح المطابقة لشاشات الفاتورة */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const isEditing =
        target instanceof HTMLElement &&
        (target.isContentEditable || target.matches("input, textarea, select, [role='combobox']"));
      if (
        (event.key === "/" && !isEditing && !event.ctrlKey && !event.metaKey && !event.altKey) ||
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
                    {lastPosted !== null && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => navigate({ to: "/settlements" })}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary transition hover:bg-primary/20"
                      >
                        <Receipt className="size-3" />
                        <span>{isRtl ? "آخر تسوية ✓" : "Last posted ✓"}</span>
                      </button>
                    )}

                    {warehouses.length > 0 && (
                      <select
                        value={warehouseId}
                        onChange={(e) => setWarehouseId(e.target.value)}
                        data-form-nav
                        aria-label={isRtl ? "المستودع" : "Warehouse"}
                        className="max-w-40 rounded-md border border-border/70 bg-surface px-1.5 py-0.5 text-[11px] text-foreground outline-none focus:border-primary"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {isRtl ? w.name_ar || w.name : w.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setWarehouseDialogOpen(true)}
                      className="grid size-6 cursor-pointer place-items-center rounded-md border border-border/70 bg-surface text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                      title={isRtl ? "إضافة مستودع جديد" : "New warehouse"}
                      aria-label={isRtl ? "إضافة مستودع جديد" : "New warehouse"}
                    >
                      <Plus className="size-3.5" />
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
                    <OpeningItemFinder
                      category="STOCK"
                      onCategoryChange={() => undefined}
                      categories={["STOCK"]}
                      stockItems={products}
                      customers={[]}
                      suppliers={[]}
                      cashboxes={[]}
                      bankAccounts={[]}
                      accounts={[]}
                      isRtl={isRtl}
                      disabled={dataLoading || !warehouseId}
                      stockCostOf={(p) => unitCostOf(p.id)}
                      stockCostLabel={isRtl ? "متوسط التكلفة" : "Avg. cost"}
                      onPick={(sel) => {
                        if (sel.category === "STOCK") addProduct(sel.product);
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
                      <div className="flex min-h-[240px] items-center justify-center gap-3 rounded-xl border border-border/70 bg-surface/50 text-muted-foreground">
                        <Loader2 className="size-5 animate-spin text-primary" />
                        <span className="text-sm">
                          {isRtl ? "جارٍ تحميل البيانات…" : "Loading data…"}
                        </span>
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
                            ?.querySelector<HTMLElement>("[data-summary-submit]")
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
            <span className="block truncate font-mono text-base font-black tabular-nums text-foreground">
              {net > 0 ? "+" : net < 0 ? "−" : ""}
              {toSystemDigits(money(Math.abs(net)))}
            </span>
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
