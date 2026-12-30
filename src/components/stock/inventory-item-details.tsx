/**
 * تفاصيل صنف المخزون — مكون موحد بنفس هيكل «تفاصيل فاتورة المبيعات»
 * (VortexInvoiceDetailsSheet): ترويسة، شريط حالة، بطاقات مؤشرات، بطاقتا بيانات
 * متجاورتان، جدول حركات، وتذييل إجراءات — وبنفس العرض والارتفاع.
 *
 * يُستخدم في شاشة المخزون كشيت جانبي، وفي تفاصيل المنتج كمعاينة داخلية
 * متحركة (InventoryItemPreview) دون مغادرة شاشة المنتجات.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpDown,
  Boxes,
  Check,
  Copy,
  ExternalLink,
  History,
  Layers,
  Package,
  RefreshCw,
  Tag,
  Warehouse,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { QUERY_KEYS } from "@/lib/query-keys";
import { useI18n } from "@/lib/i18n";
import { ProductInvoiceActions } from "@/components/products/product-invoice-actions";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { money as formatMoney, qtyCell } from "@/lib/format";
import { formatFormalDateTime } from "@/lib/format-preferences";
import { decomposeStock, formatDecomposed } from "@/lib/stock-decompose";
import {
  fetchInventoryItemRow,
  uomLabel,
  type InventoryItemRow,
} from "@/components/stock/inventory-item-data";
import { buildStockDisplayUnits } from "@/lib/units/display-units";
import {
  isMissingMovementUnitSchema,
  MOVEMENT_UNIT_SELECT,
  resolveMovementUnit,
} from "@/lib/units/movement-unit";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ItemRoleBadge } from "@/components/item-role-badge";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";

type MovementLite = {
  id: string;
  movement_type: string;
  quantity: number;
  unit_cost: number | null;
  total_cost: number | null;
  note: string | null;
  created_at: string;
  warehouses: { name: string; name_ar: string | null } | null;
  entered_quantity?: number | null;
  uom_conversion_factor?: number | null;
  uom?: { name: string | null; name_ar: string | null; short_name: string | null } | null;
};

const MOVEMENT_LABELS: Record<string, { ar: string; en: string }> = {
  purchase: { ar: "شراء / توريد", en: "Purchase" },
  sale: { ar: "بيع / صرف", en: "Sale" },
  adjustment: { ar: "تسوية جردية", en: "Adjustment" },
  opening: { ar: "رصيد أول المدة", en: "Opening" },
  transfer_in: { ar: "تحويل وارد", en: "Transfer in" },
  transfer_out: { ar: "تحويل صادر", en: "Transfer out" },
  return_in: { ar: "مرتجع وارد", en: "Return in" },
  return_out: { ar: "مرتجع صادر", en: "Return out" },
  purchase_return: { ar: "مرتجع مشتريات", en: "Purchase return" },
  sale_return: { ar: "مرتجع مبيعات", en: "Sales return" },
  production_in: { ar: "ناتج إنتاج", en: "Production output" },
  production_out: { ar: "صرف إنتاج", en: "Production issue" },
};

function useCanSeeCost() {
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  return (
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant")
  );
}

/** نفس مفتاح ودالة منتقي المستودعات في شاشة المخزون، فتُشارك الذاكرة المؤقتة. */
function useInventoryWarehouses() {
  return useQuery({
    queryKey: QUERY_KEYS.warehousePicker("inventory"),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("warehouses")
        .select("id, name, name_ar, code, is_default")
        .eq("is_active", true)
        .order("is_default", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
  });
}

/** سطر بيانات داخل بطاقة — نفس سطور بطاقات تفاصيل الفاتورة. */
function InfoLine({
  label,
  value,
  mono,
  first,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  first?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2 text-xs text-muted-foreground",
        !first && "border-t border-border/40 pt-2",
      )}
    >
      <span className="shrink-0">{label}</span>
      <span
        className={cn("max-w-[60%] truncate font-semibold text-foreground", mono && "font-mono")}
        dir="auto"
      >
        {value || "—"}
      </span>
    </div>
  );
}

/* ────────────────────────────── Shared view ────────────────────────────── */

export interface InventoryItemDetailsViewProps {
  row: InventoryItemRow;
  /** "" = كل المستودعات. */
  warehouseId: string;
  onClose: () => void;
  onAdjust?: () => void;
  /** فتح الصنف في شاشة المخزون (يظهر عند العرض من خارجها). */
  onOpenInInventory?: () => void;
  /** الرجوع إلى العرض السابق (معاينة داخل تفاصيل المنتج). */
  onBack?: () => void;
  backLabel?: string;
}

/**
 * محتوى تفاصيل الصنف: ترويسة + جسم قابل للتمرير + تذييل.
 * يجب أن يوضع داخل حاوية `flex flex-col h-full` (مثل SheetContent).
 */
export function InventoryItemDetailsView({
  row,
  warehouseId,
  onClose,
  onAdjust,
  onOpenInInventory,
  onBack,
  backLabel,
}: InventoryItemDetailsViewProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const canSeeCost = useCanSeeCost();
  const warehouses = useInventoryWarehouses();
  const [copied, setCopied] = useState(false);
  const [displayUnitId, setDisplayUnitId] = useState<string | null>(null);

  const qty = warehouseId
    ? (row.byWarehouse[warehouseId] ?? 0)
    : Object.values(row.byWarehouse).reduce((sum, v) => sum + v, 0);

  /* التكلفة الذكية: المتوسط المرجح من طبقات التكلفة، مع سعر التكلفة كاحتياط. */
  const avgCost = useQuery<{ avg_cost: number | null; fallback: number | null }>({
    queryKey: [...QUERY_KEYS.costLayers, "item", row.id],
    queryFn: async () => {
      const { data, error } = await (supabase.from("item_cost_layers" as never) as any)
        .select("quantity, total_value")
        .eq("product_id", row.id)
        .eq("owner_type", "COMPANY");
      if (error) throw error;
      let totalQty = 0;
      let totalValue = 0;
      for (const layer of (data ?? []) as { quantity: unknown; total_value: unknown }[]) {
        totalQty += Number(layer.quantity ?? 0);
        totalValue += Number(layer.total_value ?? 0);
      }
      return {
        avg_cost: totalQty > 0 ? totalValue / totalQty : null,
        fallback: Number(row.cost_price) || null,
      };
    },
    enabled: canSeeCost,
    staleTime: 15_000,
  });

  const movements = useQuery<MovementLite[]>({
    queryKey: ["inventory", "item-movements", row.id, warehouseId],
    queryFn: async () => {
      const baseSelect =
        "id, movement_type, quantity, unit_cost, total_cost, note, created_at, warehouses(name, name_ar)";
      const load = (select: string) => {
        let q = (supabase.from("stock_movements") as any)
          .select(select)
          .eq("product_id", row.id)
          .order("created_at", { ascending: false })
          .limit(12);
        if (warehouseId) q = q.eq("warehouse_id", warehouseId);
        return q;
      };
      let { data, error } = await load(`${baseSelect}, ${MOVEMENT_UNIT_SELECT}`);
      // قاعدة لم يُطبَّق عليها ترحيل وحدة الحركة: تُعرض الحركات بوحدة الأساس.
      if (error && isMissingMovementUnitSchema(error)) ({ data, error } = await load(baseSelect));
      if (error) throw error;
      return (data ?? []) as MovementLite[];
    },
    staleTime: 10_000,
  });

  const name = isRtl ? row.name_ar || row.name : row.name || row.name_ar;
  const unitLabel = uomLabel(row.unit ?? null, lang);
  const units = buildStockDisplayUnits(row.uoms, unitLabel, row.unit_id);
  const baseLabel = units[0].label || (isRtl ? "الوحدة الأساسية" : "Base unit");
  const packaging = units.filter((u) => !u.isBase);
  const parts = packaging.length
    ? decomposeStock(
        qty,
        packaging.map((u) => ({ unit_id: u.id, label: u.label, factor_to_base: u.factor })),
        baseLabel,
      )
    : [];
  const hasPackaging = parts.length > 1 || (parts.length === 1 && parts[0].factor > 1);
  const selectedUnit = displayUnitId != null ? units.find((u) => u.id === displayUnitId) : null;
  const baseText = `${qtyCell(qty)} ${baseLabel}`;
  const primaryText = selectedUnit
    ? selectedUnit.isBase
      ? baseText
      : `${qtyCell(Math.round((qty / selectedUnit.factor) * 1e6) / 1e6)} ${selectedUnit.label}`
    : hasPackaging
      ? formatDecomposed(parts, isRtl ? "ar" : "en")
      : baseText;
  const showBaseEquivalent = selectedUnit ? !selectedUnit.isBase : hasPackaging;

  const minimum = Number(row.min_stock) || 0;
  const stockTone =
    qty <= 0 ? "danger" : minimum > 0 && qty <= minimum * 1.2 ? "warning" : "success";
  const stockLabel =
    qty < 0
      ? isRtl
        ? "رصيد سالب"
        : "Negative stock"
      : qty === 0
        ? isRtl
          ? "نفد المخزون"
          : "Out of stock"
        : minimum > 0 && qty <= minimum
          ? isRtl
            ? "أقل من الحد الأدنى"
            : "Below minimum"
          : minimum > 0 && qty <= minimum * 1.2
            ? isRtl
              ? "قريب من الحد الأدنى"
              : "Near minimum"
            : isRtl
              ? "متوفر"
              : "In stock";

  const smartCost = canSeeCost ? (avgCost.data?.avg_cost ?? avgCost.data?.fallback ?? null) : null;
  const stockValue = smartCost != null ? qty * smartCost : null;

  const warehouseList = warehouses.data ?? [];
  const warehouseName = (id: string) => {
    const w = warehouseList.find((item) => item.id === id);
    if (!w) return isRtl ? "مستودع" : "Warehouse";
    return (isRtl ? w.name_ar || w.name : w.name || w.name_ar) ?? "—";
  };
  const scopeLabel = warehouseId
    ? warehouseName(warehouseId)
    : isRtl
      ? "كل المستودعات"
      : "All warehouses";
  const warehouseBalances = Object.entries(row.byWarehouse)
    .filter(([, value]) => Number(value) !== 0)
    .sort((a, b) => b[1] - a[1]);

  const pick = (ref: InventoryItemRow["category"]) =>
    (isRtl ? ref?.name_ar || ref?.name : ref?.name || ref?.name_ar) || null;

  const copySku = async () => {
    if (!row.sku) return;
    try {
      await navigator.clipboard.writeText(row.sku);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // الحافظة غير متاحة — لا شيء.
    }
  };

  const movementLabel = (type: string) => {
    const entry = MOVEMENT_LABELS[type];
    return entry ? (isRtl ? entry.ar : entry.en) : type;
  };

  const movementColumns = canSeeCost ? 5 : 4;

  return (
    <>
      <div className="pointer-events-none absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl" />

      {/* ─── Header ─── */}
      <div className="shrink-0 border-b border-border/60 bg-muted/20 p-5 pe-12 sm:p-6 sm:pe-14">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="mb-3 inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-card px-2.5 py-1 text-[11px] font-bold text-muted-foreground transition hover:border-primary/40 hover:text-primary"
          >
            <ArrowLeft className={cn("size-3.5", isRtl ? "rotate-180" : "")} />
            {backLabel ?? (isRtl ? "رجوع" : "Back")}
          </button>
        ) : null}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-primary/30 bg-primary/10 text-primary shadow-xs">
              <Package className="size-6 stroke-[2.2]" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="min-w-0 text-lg font-black tracking-tight text-foreground sm:text-xl">
                  {name}
                </SheetTitle>
                {row.sku ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={copySku}
                    className="h-7 gap-1 rounded-lg px-2 text-[11px]"
                    title={isRtl ? "نسخ الرمز" : "Copy SKU"}
                  >
                    {copied ? (
                      <>
                        <Check className="size-3 stroke-[3] text-emerald-500" />
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          {isRtl ? "تم النسخ" : "Copied"}
                        </span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3 text-muted-foreground" />
                        <span className="font-mono">{row.sku}</span>
                      </>
                    )}
                  </Button>
                ) : null}
              </div>
              <SheetDescription className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">
                  {isRtl ? "صنف مخزني" : "Stock item"}
                </span>
                {row.barcode ? (
                  <>
                    <span>•</span>
                    <span className="font-mono">{row.barcode}</span>
                  </>
                ) : null}
                <span>•</span>
                <span>{scopeLabel}</span>
              </SheetDescription>
              <ProductInvoiceActions productId={row.id} />
            </div>
          </div>
        </div>
      </div>

      {/* ─── Scrollable Body ─── */}
      <div className="custom-scrollbar min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
        {/* شريط الحالة */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border/70 bg-card/80 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-muted-foreground">
                {isRtl ? "حالة المخزون:" : "Stock:"}
              </span>
              <StatusBadge tone={stockTone} dot>
                {stockLabel}
              </StatusBadge>
            </div>
            {/* في التفاصيل المساحة كافية: يظهر نص الدور كاملًا لا الرمز وحده. */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-muted-foreground">
                {isRtl ? "دور الصنف:" : "Role:"}
              </span>
              <ItemRoleBadge
                itemClass={row.item_class}
                itemNature={row.item_nature}
                inventoryPolicy={row.inventory_policy}
                isRtl={isRtl}
              />
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
            <Warehouse className="size-3.5 text-primary" />
            {scopeLabel}
          </span>
        </div>

        {/* الرصيد المتاح + وحدات العرض */}
        <div className="space-y-2.5 rounded-2xl border border-primary/20 bg-primary/[0.045] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <span className="block text-[11px] font-bold text-muted-foreground">
                {isRtl ? "الرصيد المتاح" : "Available stock"}
              </span>
              <p
                className={cn(
                  "font-mono text-xl font-black tabular-nums sm:text-2xl",
                  qty < 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground",
                )}
                dir="rtl"
              >
                {primaryText}
              </p>
              {showBaseEquivalent ? (
                <p className="font-mono text-[11px] text-muted-foreground" dir="rtl">
                  = {baseText}
                </p>
              ) : null}
            </div>
            <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/15 bg-background/70 text-primary">
              <Boxes className="size-5" />
            </div>
          </div>
          {packaging.length ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-primary/10 pt-2.5">
              <span className="text-[10px] font-semibold text-muted-foreground">
                {isRtl ? "عرض بالوحدة:" : "Show in:"}
              </span>
              {units.map((u) => {
                const active = displayUnitId === u.id;
                return (
                  <button
                    key={u.id || "base"}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setDisplayUnitId((prev) => (prev === u.id ? null : u.id))}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
                      active
                        ? "border-primary/50 bg-primary/15 text-primary"
                        : "border-border/70 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground",
                    )}
                  >
                    {u.label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* بطاقات المؤشرات */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <div className="space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5">
            <span className="block text-[11px] font-bold text-muted-foreground">
              {isRtl ? "الحد الأدنى" : "Minimum level"}
            </span>
            <p className="font-mono text-base font-black text-amber-500 sm:text-lg" dir="rtl">
              {minimum > 0 ? `${qtyCell(minimum)} ${baseLabel}` : isRtl ? "غير محدد" : "Not set"}
            </p>
          </div>
          {canSeeCost ? (
            <>
              <div className="space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5">
                <span className="block text-[11px] font-bold text-muted-foreground">
                  {isRtl ? "متوسط تكلفة الوحدة" : "Weighted unit cost"}
                </span>
                <p className="font-mono text-base font-black text-foreground sm:text-lg">
                  {avgCost.isLoading ? "…" : smartCost != null ? formatMoney(smartCost) : "—"}
                </p>
                <span className="block text-[10px] text-muted-foreground">
                  {isRtl ? `لكل ${baseLabel}` : `per ${baseLabel}`}
                </span>
              </div>
              <div className="col-span-2 space-y-0.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 sm:col-span-1">
                <span className="block text-[11px] font-bold text-muted-foreground">
                  {isRtl ? "قيمة الرصيد" : "Stock value"}
                </span>
                <p className="font-mono text-base font-black text-emerald-600 sm:text-lg dark:text-emerald-400">
                  {stockValue != null ? formatMoney(stockValue) : "—"}
                </p>
              </div>
            </>
          ) : (
            <div className="space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5 sm:col-span-2">
              <span className="block text-[11px] font-bold text-muted-foreground">
                {isRtl ? "موقع الرف" : "Shelf"}
              </span>
              <p className="font-mono text-base font-black text-foreground sm:text-lg">
                {row.shelf_location || "—"}
              </p>
            </div>
          )}
        </div>

        {/* بطاقتا البيانات */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
            <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <Tag className="size-4 text-primary" />
              {isRtl ? "بيانات الصنف" : "Item information"}
            </span>
            <div className="space-y-2 pt-1">
              <InfoLine first label={isRtl ? "الرمز (SKU)" : "SKU"} value={row.sku} mono />
              <InfoLine label={isRtl ? "الباركود" : "Barcode"} value={row.barcode} mono />
              <InfoLine label={isRtl ? "التصنيف" : "Category"} value={pick(row.category)} />
              <InfoLine label={isRtl ? "الماركة" : "Brand"} value={pick(row.brand)} />
            </div>
          </div>
          <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
            <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <Layers className="size-4 text-primary" />
              {isRtl ? "الوحدات والتخزين" : "Units & storage"}
            </span>
            <div className="space-y-2 pt-1">
              <InfoLine first label={isRtl ? "الوحدة الأساسية" : "Base unit"} value={baseLabel} />
              {packaging.map((u) => (
                <InfoLine
                  key={u.id}
                  label={u.label}
                  value={`= ${qtyCell(u.factor)} ${baseLabel}`}
                />
              ))}
              <InfoLine label={isRtl ? "موقع الرف" : "Shelf"} value={row.shelf_location} mono />
            </div>
          </div>
        </div>

        {/* الأرصدة حسب المستودع (عند عرض كل المستودعات) */}
        {!warehouseId && warehouseBalances.length > 0 ? (
          <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
            <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <Warehouse className="size-4 text-primary" />
              {isRtl ? "الرصيد حسب المستودع" : "Balance by warehouse"}
            </span>
            <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
              {warehouseBalances.map(([id, value]) => (
                <div
                  key={id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 px-3 py-2 text-xs"
                >
                  <span className="truncate text-muted-foreground">{warehouseName(id)}</span>
                  <span
                    className={cn(
                      "shrink-0 font-mono font-bold",
                      value < 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground",
                    )}
                    dir="rtl"
                  >
                    {qtyCell(value)} {baseLabel}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* جدول آخر الحركات — بنفس جدول أصناف الفاتورة */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <History className="size-4 text-primary" />
              {isRtl ? "آخر الحركات" : "Recent movements"}
            </span>
            <span className="rounded-md border border-border/50 bg-muted/50 px-2 py-0.5 font-mono text-[11px] font-bold text-muted-foreground">
              {movements.data?.length ?? 0} {isRtl ? "حركة" : "moves"}
            </span>
          </div>
          <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-border/60 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-3.5 py-2.5 text-start font-semibold">
                      {isRtl ? "الحركة" : "Movement"}
                    </th>
                    <th className="px-3.5 py-2.5 text-start font-semibold">
                      {isRtl ? "المستودع" : "Warehouse"}
                    </th>
                    <th className="px-3.5 py-2.5 text-center font-semibold">
                      {isRtl ? "الكمية" : "Qty"}
                    </th>
                    <th className="px-3.5 py-2.5 text-center font-semibold">
                      {isRtl ? "الوحدة" : "Unit"}
                    </th>
                    {canSeeCost ? (
                      <th className="px-3.5 py-2.5 text-end font-semibold">
                        {isRtl ? "التكلفة" : "Cost"}
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {movements.isLoading ? (
                    <tr>
                      <td
                        colSpan={movementColumns}
                        className="py-8 text-center text-muted-foreground"
                      >
                        <RefreshCw className="mx-auto mb-1.5 size-4 animate-spin text-primary" />
                        <span>{isRtl ? "جاري جلب الحركات..." : "Loading movements..."}</span>
                      </td>
                    </tr>
                  ) : movements.isError ? (
                    <tr>
                      <td
                        colSpan={movementColumns}
                        className="py-8 text-center text-muted-foreground"
                      >
                        <span>{isRtl ? "تعذّر جلب الحركات." : "Couldn't load movements."}</span>
                        <button
                          type="button"
                          onClick={() => void movements.refetch()}
                          className="ms-2 font-bold text-primary hover:underline"
                        >
                          {isRtl ? "إعادة المحاولة" : "Retry"}
                        </button>
                      </td>
                    </tr>
                  ) : !movements.data?.length ? (
                    <tr>
                      <td
                        colSpan={movementColumns}
                        className="py-8 text-center text-muted-foreground"
                      >
                        <Package className="mx-auto mb-1 size-6 opacity-40" />
                        <span>
                          {isRtl ? "لا توجد حركات مسجلة لهذا الصنف بعد." : "No movements yet."}
                        </span>
                      </td>
                    </tr>
                  ) : (
                    movements.data.map((movement) => {
                      const quantity = Number(movement.quantity);
                      const positive = quantity >= 0;
                      const total =
                        movement.total_cost != null
                          ? Math.abs(Number(movement.total_cost))
                          : movement.unit_cost != null
                            ? Math.abs(quantity * Number(movement.unit_cost))
                            : null;
                      const unit = resolveMovementUnit(movement, isRtl, row.unit ?? null);
                      const movementWarehouse = isRtl
                        ? movement.warehouses?.name_ar || movement.warehouses?.name
                        : movement.warehouses?.name || movement.warehouses?.name_ar;
                      return (
                        <tr key={movement.id} className="transition-colors hover:bg-muted/20">
                          <td className="px-3.5 py-2.5">
                            <span
                              className={cn(
                                "inline-flex whitespace-nowrap rounded-md px-2 py-0.5 text-[10px] font-bold",
                                positive
                                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
                              )}
                            >
                              {movementLabel(movement.movement_type)}
                            </span>
                            <span className="mt-0.5 block whitespace-nowrap text-[10px] text-muted-foreground">
                              {formatFormalDateTime(movement.created_at, { isRtl }).full}
                            </span>
                          </td>
                          <td className="max-w-[140px] truncate px-3.5 py-2.5 text-muted-foreground">
                            {movementWarehouse ?? "—"}
                          </td>
                          <td className="px-3.5 py-2.5 text-center" dir="ltr">
                            <span
                              className={cn(
                                "font-mono font-bold tabular-nums",
                                positive
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400",
                              )}
                            >
                              {positive && quantity > 0 ? "+" : ""}
                              {qtyCell(quantity)}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-center">
                            <MovementUnitCell unit={unit} />
                          </td>
                          {canSeeCost ? (
                            <td className="px-3.5 py-2.5 text-end font-mono font-bold text-foreground">
                              {total != null ? formatMoney(total) : "—"}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <p className="px-1 text-[10px] text-muted-foreground">
            {isRtl
              ? `الكمية بالوحدة الأساسية (${baseLabel})؛ عمود الوحدة يبيّن الوحدة التي سُجّلت بها الحركة في المستند.`
              : `Quantity is in the base unit (${baseLabel}); the unit column shows the unit used on the document.`}
          </p>
        </div>
      </div>

      {/* ─── Footer ─── */}
      <div className="shrink-0 border-t border-border/60 bg-muted/20 p-4">
        <div className="flex flex-col items-stretch justify-between gap-2.5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            {onOpenInInventory ? (
              <Button
                variant="outline"
                size="sm"
                onClick={onOpenInInventory}
                className="h-9 flex-1 gap-1.5 rounded-xl text-xs sm:flex-initial"
              >
                <ExternalLink className="size-3.5 shrink-0 text-primary" />
                <span>{isRtl ? "فتح في شاشة المخزون" : "Open in Inventory"}</span>
              </Button>
            ) : null}
          </div>
          <div className="flex items-center justify-end gap-2">
            {onAdjust ? (
              <Button
                size="sm"
                onClick={onAdjust}
                className="h-9 flex-1 gap-1.5 rounded-xl text-xs font-bold sm:flex-initial"
              >
                <ArrowUpDown className="size-3.5 shrink-0" />
                <span>{isRtl ? "تسوية المخزون" : "Adjust stock"}</span>
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={onClose}
              className="h-9 rounded-xl text-xs"
            >
              {isRtl ? "إغلاق" : "Close"}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

/** خلية «الوحدة»: اسم الوحدة، وتحته «2 × 12» عند الحركة بوحدة تعبئة. */
export function MovementUnitCell({
  unit,
  className,
}: {
  unit: ReturnType<typeof resolveMovementUnit>;
  className?: string;
}) {
  if (!unit) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn("inline-flex flex-col items-center leading-tight", className)}>
      <span
        className={cn(
          "inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold",
          unit.fromSnapshot && unit.factor
            ? "border-primary/30 bg-primary/10 text-primary"
            : "border-border/70 bg-muted/40 text-muted-foreground",
        )}
      >
        {unit.unitName}
      </span>
      {unit.enteredQuantity != null && unit.factor != null ? (
        <span
          className="mt-0.5 whitespace-nowrap font-mono text-[10px] text-muted-foreground"
          dir="ltr"
        >
          {qtyCell(unit.enteredQuantity)} × {qtyCell(unit.factor)}
        </span>
      ) : null}
    </span>
  );
}

/* ────────────────────────────── Containers ────────────────────────────── */

/** نفس قياسات شيت تفاصيل فاتورة المبيعات تمامًا. */
export const DETAILS_SHEET_CLASS =
  "w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col gap-0 h-full bg-background/95 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden";

export function InventoryItemDetailsSheet(
  props: Omit<InventoryItemDetailsViewProps, "onBack" | "backLabel">,
) {
  const { lang } = useI18n();
  return (
    <Sheet open onOpenChange={(open) => !open && props.onClose()}>
      <SheetContent side="left" dir={lang === "ar" ? "rtl" : "ltr"} className={DETAILS_SHEET_CLASS}>
        <InventoryItemDetailsView {...props} />
      </SheetContent>
    </Sheet>
  );
}

/**
 * معاينة مخزون الصنف داخل شيت آخر (تفاصيل المنتج): تجلب الصنف كاملًا
 * وتعرض نفس التفاصيل. الحاوية الأم مسؤولة عن الحركة الانتقالية.
 */
export function InventoryItemPreview({
  productId,
  onBack,
  onClose,
  onOpenInInventory,
  backLabel,
}: {
  productId: string;
  onBack: () => void;
  onClose: () => void;
  onOpenInInventory?: () => void;
  backLabel?: string;
}) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const item = useQuery({
    queryKey: ["inventory", "item-preview", productId, lang],
    queryFn: () => fetchInventoryItemRow(productId, lang),
    staleTime: 10_000,
  });

  if (item.data) {
    return (
      <InventoryItemDetailsView
        row={item.data}
        warehouseId=""
        onBack={onBack}
        backLabel={backLabel}
        onClose={onClose}
        onOpenInInventory={onOpenInInventory}
      />
    );
  }

  return (
    <>
      <div className="shrink-0 border-b border-border/60 bg-muted/20 p-5 pe-12 sm:p-6 sm:pe-14">
        <button
          type="button"
          onClick={onBack}
          className="mb-3 inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-card px-2.5 py-1 text-[11px] font-bold text-muted-foreground transition hover:border-primary/40 hover:text-primary"
        >
          <ArrowLeft className={cn("size-3.5", isRtl ? "rotate-180" : "")} />
          {backLabel ?? (isRtl ? "رجوع" : "Back")}
        </button>
        <SheetTitle className="text-lg font-black text-foreground">
          {isRtl ? "تفاصيل المخزون" : "Inventory details"}
        </SheetTitle>
        <SheetDescription className="mt-1 text-xs text-muted-foreground">
          {item.isLoading
            ? isRtl
              ? "جاري جلب الرصيد والحركات..."
              : "Loading stock and movements..."
            : item.isError
              ? isRtl
                ? "تعذّر جلب بيانات المخزون."
                : "Couldn't load inventory data."
              : isRtl
                ? "الصنف غير موجود أو لا تملك صلاحية عرضه."
                : "Item not found or not accessible."}
        </SheetDescription>
      </div>
      <div className="min-h-0 flex-1 space-y-3 p-5 sm:p-6">
        {item.isLoading ? (
          <>
            <div className="h-11 animate-pulse rounded-2xl bg-muted/60" />
            <div className="h-28 animate-pulse rounded-2xl bg-muted/60" />
            <div className="grid grid-cols-3 gap-2.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted/60" />
              ))}
            </div>
            <div className="h-40 animate-pulse rounded-2xl bg-muted/60" />
          </>
        ) : item.isError ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void item.refetch()}
            className="rounded-xl"
          >
            <RefreshCw className="size-3.5" />
            {isRtl ? "إعادة المحاولة" : "Retry"}
          </Button>
        ) : null}
      </div>
      <div className="shrink-0 border-t border-border/60 bg-muted/20 p-4">
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose} className="h-9 rounded-xl text-xs">
            {isRtl ? "إغلاق" : "Close"}
          </Button>
        </div>
      </div>
    </>
  );
}
