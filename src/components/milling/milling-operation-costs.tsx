import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { Fuel, Users, Wand2, Info } from "lucide-react";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import { ProductPicker } from "@/components/products/product-picker";
import { MillingField } from "@/components/milling/milling-ui";
import { supabase } from "@/integrations/supabase/client";

export interface MillingOperationCostInput {
  dieselProductId: string;
  dieselQuantity: string;
  directLaborCost: string;
}

const EMPTY_COSTS: MillingOperationCostInput = {
  dieselProductId: "",
  dieselQuantity: "",
  directLaborCost: "",
};
const DIESEL_LITERS_PER_BAG = 0.7;
const DEFAULT_DIRECT_LABOR_COST = 100;

export function MillingOperationCosts({
  warehouseId,
  milledBags = 0,
  value = EMPTY_COSTS,
  onChange,
}: {
  warehouseId: string;
  /** عدد أكياس الحبوب المطحونة في العملية الحالية — أساس الاحتساب التلقائي. */
  milledBags?: number;
  value?: MillingOperationCostInput;
  onChange: (value: MillingOperationCostInput) => void;
}) {
  const { currencySymbol: currency } = useCompanyCurrency();
  const autoValues = useRef({ dieselQuantity: "", directLaborCost: "" });
  const manuallyEdited = useRef({ dieselQuantity: false, directLaborCost: false });
  const products = useQuery({
    queryKey: ["milling", "tracked-fuel-products"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("products")
        .select(
          "id, sku, name, name_ar, item_class, cost_price, inventory_policy, is_custody_item, base_uom_id, unit_id",
        )
        .eq("is_active", true)
        .eq("item_nature", "GOOD")
        .eq("inventory_policy", "TRACKED")
        .eq("item_class", "RAW_MATERIAL")
        .eq("is_custody_item", false)
        .order("name_ar", { ascending: true, nullsFirst: false });
      if (error) throw error;
      return (data ?? []).filter(
        (product: any) =>
          !product.is_custody_item &&
          /ديزل|سولار|وقود|diesel|fuel/i.test(
            `${product.name_ar ?? ""} ${product.name ?? ""} ${product.sku ?? ""}`,
          ),
      );
    },
    staleTime: 60_000,
  });
  const units = useQuery({
    queryKey: [
      "milling",
      "fuel-units",
      (products.data ?? []).map((product: any) => product.base_uom_id || product.unit_id).join(","),
    ],
    enabled: (products.data ?? []).length > 0,
    queryFn: async () => {
      const ids = [
        ...new Set(
          (products.data ?? [])
            .map((product: any) => product.base_uom_id || product.unit_id)
            .filter(Boolean),
        ),
      ];
      if (ids.length === 0) return [];
      const { data, error } = await (supabase as any)
        .from("units")
        .select("id, name, name_ar, short_name")
        .in("id", ids);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
  });
  const unitById = useMemo(
    () => new Map((units.data ?? []).map((unit: any) => [unit.id, unit])),
    [units.data],
  );
  const inventory = useQuery({
    queryKey: ["milling", "fuel-inventory", warehouseId],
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
  const inventoryByProduct = useMemo(
    () =>
      new Map(
        (inventory.data ?? []).map((row: any) => [row.product_id, Number(row.quantity ?? 0)]),
      ),
    [inventory.data],
  );
  const fuelItems = useMemo(
    () =>
      (products.data ?? []).map((product: any) => ({
        id: product.id,
        sku: product.sku,
        nameAr: product.name_ar || product.name,
        item_class: product.item_class,
        baseUnit: (() => {
          const unit: any = unitById.get(product.base_uom_id || product.unit_id);
          return unit?.short_name || unit?.name_ar || unit?.name || "وحدة";
        })(),
        balanceKg: inventoryByProduct.get(product.id) ?? 0,
        price: Number(product.cost_price ?? 0),
      })),
    [products.data, inventoryByProduct, unitById],
  );
  const selectedFuel = fuelItems.find((item: any) => item.id === value.dieselProductId);
  const millingRate = useQuery({
    queryKey: ["company-settings", "milling-costs"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("company_settings")
        .select("milling_costs_enabled")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return { enabled: data?.milling_costs_enabled !== false };
    },
    staleTime: 30_000,
  });
  const millingCostsEnabled = millingRate.data?.enabled !== false;
  /** الكمية الافتراضية: 0.7 لتر لكل كيس حبوب في العملية. */
  const autoQuantity = useMemo(() => {
    if (!value.dieselProductId || milledBags <= 0) return 0;
    return Math.round(milledBags * DIESEL_LITERS_PER_BAG * 1000) / 1000;
  }, [value.dieselProductId, milledBags]);

  // عند بدء عملية جديدة، أعد تفعيل التعبئة التلقائية للقيم الافتراضية.
  useEffect(() => {
    if (milledBags > 0 || value.dieselProductId || value.dieselQuantity || value.directLaborCost) {
      return;
    }
    autoValues.current = { dieselQuantity: "", directLaborCost: "" };
    manuallyEdited.current = { dieselQuantity: false, directLaborCost: false };
  }, [milledBags, value.dieselProductId, value.dieselQuantity, value.directLaborCost]);

  // أعد الحساب مع تغيّر كمية الأكياس ما دام المستخدم لم يغيّر قيمة الديزل يدويًا.
  useEffect(() => {
    if (autoQuantity <= 0 || manuallyEdited.current.dieselQuantity) return;
    const currentQuantity = Number(value.dieselQuantity);
    const previousAutoQuantity = Number(autoValues.current.dieselQuantity);
    if (!value.dieselQuantity || currentQuantity === previousAutoQuantity) {
      const nextQuantity = String(autoQuantity);
      autoValues.current.dieselQuantity = nextQuantity;
      if (value.dieselQuantity !== nextQuantity) {
        onChange({ ...value, dieselQuantity: nextQuantity });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoQuantity, value.dieselQuantity]);

  // أجر افتراضي للعملية: 100، ويظل قابلًا للتعديل يدويًا.
  useEffect(() => {
    if (milledBags <= 0 || manuallyEdited.current.directLaborCost) return;
    const currentLaborCost = Number(value.directLaborCost);
    const previousAutoLaborCost = Number(autoValues.current.directLaborCost);
    if (!value.directLaborCost || currentLaborCost === previousAutoLaborCost) {
      const nextLaborCost = String(DEFAULT_DIRECT_LABOR_COST);
      autoValues.current.directLaborCost = nextLaborCost;
      if (value.directLaborCost !== nextLaborCost) {
        onChange({ ...value, directLaborCost: nextLaborCost });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [milledBags, value.directLaborCost]);

  const estimatedDieselCost =
    selectedFuel && Number(value.dieselQuantity) > 0
      ? Math.round(selectedFuel.price * Number(value.dieselQuantity) * 100) / 100
      : 0;
  const estimatedOperationCost =
    estimatedDieselCost + (Number(value.directLaborCost) > 0 ? Number(value.directLaborCost) : 0);
  const fuelShort = selectedFuel && Number(value.dieselQuantity) > selectedFuel.balanceKg + 0.0005;

  if (!millingCostsEnabled) return null;

  return (
    <div className="grid gap-3 rounded-xl border-amber-500/20 bg-amber-500/5 p-3 sm:grid-cols-2">
      <MillingField
        label="وقود/ديزل مخزني *"
        hint="يُصرف من مستودع العملية عند اعتماد كل عملية طحن."
      >
        <div className="space-y-2">
          <ProductPicker
            value={value.dieselProductId}
            items={fuelItems}
            classes={["RAW_MATERIAL"]}
            loading={products.isLoading}
            onChange={(item) => {
              manuallyEdited.current.dieselQuantity = false;
              autoValues.current.dieselQuantity = "";
              onChange({
                ...value,
                dieselProductId: item.id,
                dieselQuantity: "",
              });
            }}
            placeholder="اختر صنف الديزل…"
            ariaLabel="صنف الديزل المصروف للطحن"
            showBalance
            nextFocusId="milling-diesel-quantity"
          />
          {value.dieselProductId && (
            <div className="flex items-center gap-2">
              <Fuel className="size-4 text-amber-600" />
              <QuantityInput
                id="milling-diesel-quantity"
                value={value.dieselQuantity === "" ? null : Number(value.dieselQuantity)}
                onValueChange={(quantity) => {
                  manuallyEdited.current.dieselQuantity = true;
                  onChange({ ...value, dieselQuantity: quantity == null ? "" : String(quantity) });
                }}
                decimals={3}
                min={0.001}
                placeholder={`الكمية (${fuelItems.find((item: any) => item.id === value.dieselProductId)?.baseUnit || "وحدة"})`}
                aria-label="كمية الديزل"
              />
              <span className="shrink-0 text-xs text-muted-foreground">
                {fuelItems.find((item: any) => item.id === value.dieselProductId)?.baseUnit ||
                  "الوحدة"}
              </span>
            </div>
          )}
          {products.isSuccess && fuelItems.length === 0 && (
            <p className="text-xs text-destructive">
              لم أجد صنفًا خامًا مخزنيًا اسمه يتضمن ديزل أو سولار أو وقود. أضف/فعّل صنف الديزل
              أولاً.
            </p>
          )}
        </div>
      </MillingField>
      <MillingField
        label="أجور عمال طحن مباشرة (اختياري)"
        hint="تُعبأ افتراضيًا بـ 100 للعملية، ويمكن تعديلها؛ تسجل كتكلفة 5351 ومستحق أجور 2221."
      >
        <div className="relative">
          <Users className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <AmountInput
            value={value.directLaborCost === "" ? null : Number(value.directLaborCost)}
            onValueChange={(amount) => {
              manuallyEdited.current.directLaborCost = true;
              onChange({ ...value, directLaborCost: amount == null ? "" : String(amount) });
            }}
            min={0}
            currencySymbol=""
            showInWords={false}
            placeholder={`0.00 ${currency}`}
            className="h-11 w-full rounded-xl border-border/80 bg-background ps-9 pe-3 text-sm"
            aria-label="أجور عمال الطحن المباشرة"
          />
        </div>
      </MillingField>
      <div className="sm:col-span-2 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            تقدير هذه العملية (الديزل بحسب تكلفة الصنف الحالية + العمالة المدخلة):
          </span>
          <strong className="tabular-nums">
            {estimatedOperationCost.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}{" "}
            {currency}
          </strong>
        </div>
        <p className="flex items-start gap-1.5 text-[10px] leading-4 text-muted-foreground">
          <Info className="mt-0.5 size-3 shrink-0 text-amber-500" />
          <span>
            المبلغ المعروض <strong className="text-foreground">تقديري</strong>؛ التكلفة النهائية
            تُحسم من محرك تقييم المخزون عند اعتماد العملية وقد تختلف قليلاً. راجع رصيد الوقود أعلاه
            قبل الاعتماد.
          </span>
        </p>
        {fuelShort && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[10px] font-semibold text-destructive">
            الكمية المطلوبة أعلى من رصيد الوقود في هذا المستودع ({selectedFuel?.balanceKg}{" "}
            {selectedFuel?.baseUnit}) — يتطلب تفعيل «السماح بصرف ديزل الطحن بالسالب» أو تعديل
            الكمية.
          </p>
        )}
        {autoQuantity > 0 && (
          <button
            type="button"
            onClick={() => onChange({ ...value, dieselQuantity: String(autoQuantity) })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10px] font-bold text-amber-700 transition hover:bg-amber-500/20 active:scale-95 dark:text-amber-300 cursor-pointer"
          >
            <Wand2 className="size-3" />
            <span>
              احتساب تلقائي: {autoQuantity} {selectedFuel?.baseUnit || "لتر"} (
              {DIESEL_LITERS_PER_BAG} لتر/كيس × {milledBags} كيس)
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
