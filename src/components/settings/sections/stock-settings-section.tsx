import { formatAmountNumber } from "@/lib/format-preferences";
import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  Calculator,
  Check,
  FileText,
  Info,
  Layers,
  QrCode,
  Scale,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { Input } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import { Label } from "@/components/ui/label";
import {
  SettingsPanel,
  SettingsReadOnlyNote,
  SettingsSaveBar,
  SettingsStat,
  SettingsSwitchRow,
  toneClass,
} from "@/components/settings/settings-blocks";
import { supabase } from "@/integrations/supabase/client";
import { setCompanyCostingMethodFn } from "@/functions/stock/set-company-costing-method";
import { COSTING_METHOD_LABELS, type CostingMethod } from "@/lib/items";
import {
  getStockSettings,
  saveStockSettings,
  generateSkuCode,
  type StockSettings,
} from "@/lib/stock-settings";
import { cn } from "@/lib/utils";
import { useMillingMode } from "@/lib/milling-mode";
import { ProductPicker } from "@/components/products/product-picker";
import { MILLING_COSTS_SETTINGS_KEY, useFuelProducts } from "@/hooks/use-milling-costs-settings";

interface StockSettingsSectionProps {
  canEdit?: boolean;
  lang?: string;
}

const REORDER_PRESETS = [5, 10, 20, 50, 100];

export function StockSettingsSection({ canEdit = true, lang = "ar" }: StockSettingsSectionProps) {
  const isAr = lang === "ar";
  const { isMillingActive } = useMillingMode();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Local storage settings
  const [settings, setSettings] = useState<StockSettings>(() => getStockSettings());
  const [savedSnapshot, setSavedSnapshot] = useState(() => getStockSettings());

  // Database company_settings
  const [allowNegativeSales, setAllowNegativeSales] = useState(false);
  const [savedAllowNegativeSales, setSavedAllowNegativeSales] = useState(false);
  const [allowNegativeProduction, setAllowNegativeProduction] = useState(false);
  const [savedAllowNegativeProduction, setSavedAllowNegativeProduction] = useState(false);
  const [allowNegativeCustodyDelivery, setAllowNegativeCustodyDelivery] = useState(false);
  const [savedAllowNegativeCustodyDelivery, setSavedAllowNegativeCustodyDelivery] = useState(false);
  const [allowNegativeMillingFuel, setAllowNegativeMillingFuel] = useState(false);
  const [savedAllowNegativeMillingFuel, setSavedAllowNegativeMillingFuel] = useState(false);
  const [millingCostsEnabled, setMillingCostsEnabled] = useState(true);
  const [savedMillingCostsEnabled, setSavedMillingCostsEnabled] = useState(true);
  /** مرحلة فاتورة أجور الطحن: true = عند الطحن (الافتراضي)، false = عند الاستلام (السلوك القديم). */
  const [feesOnMilling, setFeesOnMilling] = useState(true);
  const [savedFeesOnMilling, setSavedFeesOnMilling] = useState(true);
  const [millingFuelRatePerBag, setMillingFuelRatePerBag] = useState("0.700");
  const [savedMillingFuelRatePerBag, setSavedMillingFuelRatePerBag] = useState("0.700");
  // القيم الافتراضية الموحدة لتكاليف التشغيل (الطحن + الإنتاج)
  const [costDefaults, setCostDefaults] = useState({
    millingLabor: "100",
    dieselProductId: "",
    productionFuelRate: "0.700",
    productionFuelReferenceKg: "50",
    productionLabor: "100",
  });
  /** عمود وزن الكيس المرجعي موجود (بعد تطبيق ترحيل 20261231000042)؟ */
  const [hasFuelReferenceColumn, setHasFuelReferenceColumn] = useState(false);
  const [savedCostDefaults, setSavedCostDefaults] = useState(costDefaults);
  const fuelProducts = useFuelProducts();
  const [isSaving, setIsSaving] = useState(false);

  // Costing method state
  const [costingMethod, setCostingMethod] = useState<CostingMethod>("MOVING_AVERAGE");
  const [savedCostingMethod, setSavedCostingMethod] = useState<CostingMethod>("MOVING_AVERAGE");
  const [costingLoadState, setCostingLoadState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [costingSaveState, setCostingSaveState] = useState<"idle" | "saving">("idle");

  // Interactive IAS 2 simulator state
  const [simCurrentQty, setSimCurrentQty] = useState<number>(100);
  const [simCurrentCost, setSimCurrentCost] = useState<number>(50);
  const [simInboundQty, setSimInboundQty] = useState<number>(50);
  const [simInboundCost, setSimInboundCost] = useState<number>(65);

  const isDirty = useMemo(
    () =>
      JSON.stringify(settings) !== JSON.stringify(savedSnapshot) ||
      allowNegativeSales !== savedAllowNegativeSales ||
      allowNegativeProduction !== savedAllowNegativeProduction ||
      allowNegativeCustodyDelivery !== savedAllowNegativeCustodyDelivery ||
      allowNegativeMillingFuel !== savedAllowNegativeMillingFuel ||
      millingCostsEnabled !== savedMillingCostsEnabled ||
      feesOnMilling !== savedFeesOnMilling ||
      millingFuelRatePerBag !== savedMillingFuelRatePerBag ||
      JSON.stringify(costDefaults) !== JSON.stringify(savedCostDefaults),
    [
      costDefaults,
      savedCostDefaults,
      settings,
      savedSnapshot,
      allowNegativeSales,
      savedAllowNegativeSales,
      allowNegativeProduction,
      savedAllowNegativeProduction,
      allowNegativeCustodyDelivery,
      savedAllowNegativeCustodyDelivery,
      allowNegativeMillingFuel,
      savedAllowNegativeMillingFuel,
      millingCostsEnabled,
      savedMillingCostsEnabled,
      feesOnMilling,
      savedFeesOnMilling,
      millingFuelRatePerBag,
      savedMillingFuelRatePerBag,
    ],
  );

  useEffect(() => {
    const s = getStockSettings();
    setSettings(s);
    setSavedSnapshot(s);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error } = await (supabase as any)
        .from("company_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();
      if (!active || error) return;
      const enabled = Boolean(data?.allow_negative_sales);
      setAllowNegativeSales(enabled);
      setSavedAllowNegativeSales(enabled);
      const productionEnabled = Boolean(data?.allow_negative_production);
      setAllowNegativeProduction(productionEnabled);
      setSavedAllowNegativeProduction(productionEnabled);
      const custodyEnabled = Boolean(data?.allow_negative_custody_delivery);
      setAllowNegativeCustodyDelivery(custodyEnabled);
      setSavedAllowNegativeCustodyDelivery(custodyEnabled);
      const millingFuelEnabled = Boolean(data?.allow_negative_milling_fuel);
      setAllowNegativeMillingFuel(millingFuelEnabled);
      setSavedAllowNegativeMillingFuel(millingFuelEnabled);
      const costsEnabled = data?.milling_costs_enabled !== false;
      setMillingCostsEnabled(costsEnabled);
      setSavedMillingCostsEnabled(costsEnabled);
      const onMilling = data?.milling_fee_stage !== "intake";
      setFeesOnMilling(onMilling);
      setSavedFeesOnMilling(onMilling);
      const rate = Number(data?.milling_fuel_rate_per_bag ?? 0.7);
      setMillingFuelRatePerBag(String(rate));
      setSavedMillingFuelRatePerBag(String(rate));
      const defaults = {
        millingLabor: String(Number(data?.milling_direct_labor_default ?? 100)),
        dieselProductId: data?.milling_default_diesel_product_id ?? "",
        productionFuelRate: String(Number(data?.production_fuel_rate_per_bag ?? rate)),
        productionFuelReferenceKg: String(Number(data?.production_fuel_reference_kg ?? 50)),
        productionLabor: String(Number(data?.production_direct_labor_default ?? 100)),
      };
      setHasFuelReferenceColumn(Boolean(data && "production_fuel_reference_kg" in data));
      setCostDefaults(defaults);
      setSavedCostDefaults(defaults);
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await (supabase as any)
          .from("company_costing_settings")
          .select("costing_method")
          .eq("id", 1)
          .maybeSingle();
        if (!active) return;
        if (error) {
          setCostingLoadState("error");
          return;
        }
        const method = (data?.costing_method ?? "MOVING_AVERAGE") as CostingMethod;
        setCostingMethod(method);
        setSavedCostingMethod(method);
        setCostingLoadState("ready");
      } catch {
        if (active) setCostingLoadState("error");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Save company_settings & local settings
  async function handleSave() {
    if (!canEdit || !isDirty) return;
    setIsSaving(true);
    try {
      const { error } = await (supabase as any).from("company_settings").upsert(
        {
          id: 1,
          allow_negative_sales: allowNegativeSales,
          allow_negative_production: allowNegativeProduction,
          allow_negative_custody_delivery: allowNegativeCustodyDelivery,
          allow_negative_milling_fuel: allowNegativeMillingFuel,
          milling_costs_enabled: millingCostsEnabled,
          milling_fee_stage: feesOnMilling ? "milling" : "intake",
          milling_fuel_rate_per_bag: Number(millingFuelRatePerBag) || 0,
          milling_fuel_auto_calculate: (Number(millingFuelRatePerBag) || 0) > 0,
          milling_direct_labor_default: Number(costDefaults.millingLabor) || 0,
          milling_default_diesel_product_id: costDefaults.dieselProductId || null,
          production_fuel_rate_per_bag: Number(costDefaults.productionFuelRate) || 0,
          production_direct_labor_default: Number(costDefaults.productionLabor) || 0,
          ...(hasFuelReferenceColumn
            ? {
                production_fuel_reference_kg:
                  Number(costDefaults.productionFuelReferenceKg) > 0
                    ? Number(costDefaults.productionFuelReferenceKg)
                    : 50,
              }
            : {}),
        },
        { onConflict: "id" },
      );
      if (error) throw error;
      const saved = saveStockSettings(settings);
      setSettings(saved);
      setSavedSnapshot(saved);
      setSavedAllowNegativeSales(allowNegativeSales);
      setSavedAllowNegativeProduction(allowNegativeProduction);
      setSavedAllowNegativeCustodyDelivery(allowNegativeCustodyDelivery);
      setSavedAllowNegativeMillingFuel(allowNegativeMillingFuel);
      setSavedMillingCostsEnabled(millingCostsEnabled);
      setSavedFeesOnMilling(feesOnMilling);
      setSavedMillingFuelRatePerBag(millingFuelRatePerBag);
      setSavedCostDefaults(costDefaults);
      await queryClient.invalidateQueries({
        queryKey: ["company-settings", "allow-negative-sales"],
      });
      await queryClient.invalidateQueries({
        queryKey: ["company-settings", "allow-negative-production"],
      });
      await queryClient.invalidateQueries({
        queryKey: ["company-settings", "allow-negative-custody-delivery"],
      });
      await queryClient.invalidateQueries({
        queryKey: MILLING_COSTS_SETTINGS_KEY,
      });
      toast.success(
        isAr ? "تم حفظ إعدادات وسياسات المخزون بنجاح" : "Stock settings saved successfully",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : isAr
            ? "تعذر حفظ إعدادات المخزون"
            : "Could not save stock settings",
      );
    } finally {
      setIsSaving(false);
    }
  }

  function handleReset() {
    setSettings(savedSnapshot);
    setAllowNegativeSales(savedAllowNegativeSales);
    setAllowNegativeCustodyDelivery(savedAllowNegativeCustodyDelivery);
    setCostingMethod(savedCostingMethod);
  }

  async function saveCostingMethod() {
    if (!canEdit || costingLoadState !== "ready" || costingSaveState === "saving") return;
    if (costingMethod !== "MOVING_AVERAGE") {
      toast.error(
        isAr
          ? "طريقة التقييم هذه غير مدعومة بالكامل حاليًا. اختر المتوسط المرجح المتحرك حتى يكتمل ربط FIFO والتكلفة المعيارية بالمحاسبة."
          : "This valuation method is not fully supported yet. Choose moving weighted average until FIFO and standard costing are integrated with accounting.",
      );
      return;
    }
    if (costingMethod === savedCostingMethod) return;
    setCostingSaveState("saving");
    try {
      await setCompanyCostingMethodFn({
        data: {
          method: costingMethod,
          source: "stock_settings",
          notes: "Changed from company stock settings",
        },
      });
      setSavedCostingMethod(costingMethod);
      await queryClient.invalidateQueries({ queryKey: ["company-costing-method"] });
      toast.success(isAr ? "تم حفظ طريقة تقييم المخزون" : "Inventory valuation method saved");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(
        message || (isAr ? "تعذر حفظ طريقة تقييم المخزون" : "Could not save valuation method"),
      );
    } finally {
      setCostingSaveState("idle");
    }
  }

  // Cost simulator calculation
  const simResult = useMemo(() => {
    const totalQty = simCurrentQty + simInboundQty;
    const totalVal = simCurrentQty * simCurrentCost + simInboundQty * simInboundCost;
    const newAvg = totalQty > 0 ? totalVal / totalQty : 0;
    const driftPercent =
      simCurrentCost > 0 ? ((newAvg - simCurrentCost) / simCurrentCost) * 100 : 0;
    return {
      totalQty,
      totalVal,
      newAvg: Math.round(newAvg * 100) / 100,
      driftPercent: Math.round(driftPercent * 10) / 10,
    };
  }, [simCurrentQty, simCurrentCost, simInboundQty, simInboundCost]);

  const previewSku = useMemo(() => generateSkuCode(101, settings), [settings]);

  const costingDirty = costingLoadState === "ready" && costingMethod !== savedCostingMethod;
  const anyDirty = isDirty || costingDirty;
  const anySaving = isSaving || costingSaveState === "saving";

  /** One save for the whole screen: valuation method first, then policies. */
  async function handleSaveAll() {
    if (costingDirty) await saveCostingMethod();
    if (isDirty) await handleSave();
  }

  const t = (ar: string, en: string) => (isAr ? ar : en);
  const Arrow = isAr ? ArrowLeft : ArrowRight;
  const openDocumentNumbering = () =>
    navigate({ to: "/settings", search: { section: "document-numbering" } as any });

  const methods: {
    id: CostingMethod;
    hint: string;
    badge: string;
    tone: "success" | "warning" | "neutral";
    available: boolean;
  }[] = [
    {
      id: "MOVING_AVERAGE",
      hint: t(
        "يعيد حساب تكلفة الوحدة مع كل استلام: (V₀ + V₁) ÷ (Q₀ + Q₁)",
        "Recalculates unit cost on every receipt: (V₀ + V₁) ÷ (Q₀ + Q₁)",
      ),
      badge: t("موصى به", "Recommended"),
      tone: "success",
      available: true,
    },
    {
      id: "FIFO",
      hint: t(
        "الصرف من أقدم طبقات الاستلام. ترحيل الطبقات محاسبياً قيد التطوير.",
        "Issues from the oldest receipt layers. Ledger layer posting is in progress.",
      ),
      badge: t("قيد التطوير", "In development"),
      tone: "warning",
      available: false,
    },
    {
      id: "STANDARD",
      hint: t(
        "تكلفة معيارية محددة مسبقاً مع ترحيل فروقات الشراء (PPV).",
        "Predetermined standard cost with purchase price variance (PPV) posting.",
      ),
      badge: t("مستقبلي", "Roadmap"),
      tone: "neutral",
      available: false,
    },
  ];

  return (
    <div className="space-y-3">
      {!canEdit && (
        <SettingsReadOnlyNote>
          {t(
            "عرض فقط — تحتاج صلاحية المالك أو المدير لتعديل إعدادات المخزون.",
            "View only — owner or manager access is required to edit inventory settings.",
          )}
        </SettingsReadOnlyNote>
      )}

      {/* Status strip */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <SettingsStat
          icon={<Scale />}
          tone="primary"
          label={t("طريقة التقييم", "Valuation method")}
          value={COSTING_METHOD_LABELS[costingMethod]?.[isAr ? "ar" : "en"] || costingMethod}
        />
        <SettingsStat
          icon={allowNegativeSales ? <ShieldAlert /> : <ShieldCheck />}
          tone={allowNegativeSales ? "warning" : "success"}
          label={t("البيع بالسالب", "Negative sales")}
          value={allowNegativeSales ? t("مسموح", "Allowed") : t("ممنوع", "Blocked")}
        />
        <SettingsStat
          icon={<BellRing />}
          tone="info"
          label={t("حد التنبيه الافتراضي", "Default alert level")}
          value={`${settings.defaultMinStock} ${t("وحدة", "units")}`}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* 1. Valuation method */}
        <SettingsPanel
          icon={<Scale />}
          title={t("طريقة تقييم المخزون", "Inventory valuation")}
          meta={
            <span className="rounded-md border border-primary/20 bg-primary/5 px-1.5 py-0.5 text-[10px] font-bold text-primary">
              IAS 2
            </span>
          }
          bodyClassName="space-y-1.5"
        >
          {costingLoadState === "error" && (
            <p className="rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
              {t(
                "تعذر تحميل طريقة التقييم الحالية.",
                "Could not load the current valuation method.",
              )}
            </p>
          )}
          <div
            role="radiogroup"
            aria-label={t("طريقة التقييم", "Valuation method")}
            className="space-y-1.5"
          >
            {methods.map((method) => {
              const selected = costingMethod === method.id;
              const selectable = canEdit && method.available && costingLoadState === "ready";
              return (
                <button
                  key={method.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!selectable}
                  onClick={() => setCostingMethod(method.id)}
                  className={cn(
                    "flex w-full min-w-0 items-start gap-2.5 rounded-lg border px-2.5 py-2 text-start transition-colors",
                    selected
                      ? "border-primary/50 bg-primary/[0.05]"
                      : "border-border/60 hover:bg-muted/40",
                    !method.available && "opacity-60",
                    "disabled:cursor-not-allowed",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                      selected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border",
                    )}
                  >
                    {selected && <Check className="size-2.5" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {COSTING_METHOD_LABELS[method.id][isAr ? "ar" : "en"]}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded px-1.5 py-px text-[10px] font-semibold",
                          toneClass(method.tone),
                        )}
                      >
                        {method.badge}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                      {method.hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </SettingsPanel>

        {/* 2. Movement policies */}
        <SettingsPanel
          icon={<ShieldCheck />}
          tone={allowNegativeSales ? "warning" : "success"}
          title={t("سياسات حركة المخزون", "Stock movement policies")}
          bodyClassName="space-y-1"
        >
          <SettingsSwitchRow
            id="allow-negative-sales"
            icon={allowNegativeSales ? <ShieldAlert /> : <ShieldCheck />}
            tone={allowNegativeSales ? "warning" : "success"}
            label={t("السماح بالبيع بالسالب", "Allow negative stock sales")}
            hint={
              allowNegativeSales
                ? t(
                    "تكتمل الفاتورة ونقطة البيع حتى مع نفاد الرصيد، ويصبح المخزون سالباً حتى تسجيل الشراء.",
                    "Invoices and POS complete even when stock runs out; stock goes negative until the purchase is entered.",
                  )
                : t(
                    "رقابة صارمة (موصى به): تُمنع الفاتورة إذا لم تتوفر الكمية فعلياً.",
                    "Strict (recommended): a sale is blocked when the quantity isn't on hand.",
                  )
            }
            checked={allowNegativeSales}
            disabled={!canEdit}
            onChange={setAllowNegativeSales}
          />
          <SettingsSwitchRow
            id="allow-negative-production"
            icon={allowNegativeProduction ? <ShieldAlert /> : <ShieldCheck />}
            tone={allowNegativeProduction ? "warning" : "success"}
            label={t(
              "السماح بصرف مواد الإنتاج بالسالب",
              "Allow negative production material stock",
            )}
            hint={t(
              "يسمح بترحيل مواد الإنتاج المخزنية المتتبعة دون رصيد كافٍ. لا يشمل أصناف الأمانة أو غير المخزنية أو المواد المتتبعة بأرقام دفعات؛ تبقى الدفعات مطالبة برصيد فعلي، ويلزم وجود تكلفة مسجلة للصنف عند خلو الرصيد.",
              "Allows tracked company production materials to post below zero. Customer-owned and untracked items are excluded, batch-tracked materials still require available batch quantities, and an item cost is required when stock is empty.",
            )}
            checked={allowNegativeProduction}
            disabled={!canEdit}
            onChange={setAllowNegativeProduction}
          />
          {isMillingActive && (
            <SettingsSwitchRow
              id="allow-negative-custody"
              icon={<Layers />}
              tone="warning"
              label={t("تسليم نواتج المطحنة بالسالب", "Negative milling delivery")}
              hint={t(
                "تسليم نواتج طحن أكثر من رصيد العميل، ويبقى الفرق رصيداً سالباً عليه.",
                "Deliver milled output above the customer's available balance; the difference stays as a negative balance.",
              )}
              checked={allowNegativeCustodyDelivery}
              disabled={!canEdit}
              onChange={setAllowNegativeCustodyDelivery}
            />
          )}
          {isMillingActive && (
            <>
              <SettingsSwitchRow
                id="milling-fees-on-milling"
                icon={<Layers />}
                tone={feesOnMilling ? "success" : "neutral"}
                label={t("أجور الطحن والدفع في شاشة الطحن", "Milling fees billed at milling")}
                hint={t(
                  "عند التفعيل يصدر سند الاستلام بالكميات فقط، وتُحتسب أجور الطحن والتجهيز والدفع في شاشة طحن الحبوب على الكمية المطحونة. عند الإيقاف تعود الأجور إلى سند الاستلام.",
                  "When on, intake records quantities only and milling fees and payment are billed on the milling screen for the milled quantity. When off, fees return to the intake document.",
                )}
                checked={feesOnMilling}
                disabled={!canEdit}
                onChange={setFeesOnMilling}
              />
              <SettingsSwitchRow
                id="milling-costs-enabled"
                icon={<Layers />}
                tone={millingCostsEnabled ? "success" : "neutral"}
                label={t("تفعيل تكاليف الطحن", "Milling operation costs")}
                hint={t(
                  "عند الإيقاف تُخفى بطاقة الوقود والأجور من شاشات الطحن ولا يُرحّل أي صرف وقود أو قيد تكلفة مع العمليات.",
                  "When off, the fuel and labor card is hidden from milling screens and no fuel issue or cost entry is posted.",
                )}
                checked={millingCostsEnabled}
                disabled={!canEdit}
                onChange={setMillingCostsEnabled}
              />
              {millingCostsEnabled && (
                <div className="grid gap-1.5 px-2 pt-1">
                  <Label htmlFor="milling-fuel-rate" className="text-xs font-semibold">
                    {t(
                      "معدل ديزل الطحن (لتر لكل كيس مرجعي)",
                      "Milling diesel (liters per reference bag)",
                    )}
                  </Label>
                  <QuantityInput
                    id="milling-fuel-rate"
                    decimals={3}
                    min={0}
                    value={Number(millingFuelRatePerBag) || 0}
                    disabled={!canEdit}
                    onValueChange={(v) => setMillingFuelRatePerBag(String(v ?? 0))}
                    className="h-9 font-mono text-xs font-bold"
                  />
                  <p className="text-[10px] leading-4 text-muted-foreground">
                    {t(
                      "يعبئ كمية الوقود تلقائياً في طحن العملاء بالوزن: (الكيلوغرامات ÷ وزن الكيس المرجعي) × المعدل — فكيس 25 كجم يأخذ نصف ديزل كيس 50 كجم وكيس 10 كجم خُمسه. تبقى الكمية قابلة للتعديل قبل الاعتماد، وضع 0 لإيقاف الاحتساب.",
                      "Pre-fills customer-milling fuel by weight: (kg ÷ reference bag weight) × rate — a 25 kg bag uses half of a 50 kg bag, a 10 kg bag a fifth. Editable before posting; set 0 to turn auto-fill off.",
                    )}
                  </p>
                  <div className="grid gap-3 pt-2 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label className="text-xs font-semibold">
                        {t(
                          "أجر العمالة المباشرة لكل كيس مرجعي (50 كجم)",
                          "Direct labor per 50 kg reference bag",
                        )}
                      </Label>
                      <AmountInput
                        min={0}
                        showInWords={false}
                        currencySymbol=""
                        disabled={!canEdit}
                        value={Number(costDefaults.millingLabor) || 0}
                        onValueChange={(v) =>
                          setCostDefaults((c) => ({ ...c, millingLabor: String(v ?? 0) }))
                        }
                        className="h-9 font-mono text-xs font-bold"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs font-semibold">
                        {t("صنف الديزل الافتراضي", "Default diesel item")}
                      </Label>
                      <ProductPicker
                        value={costDefaults.dieselProductId}
                        items={fuelProducts.items}
                        classes={["RAW_MATERIAL"]}
                        loading={fuelProducts.isLoading}
                        disabled={!canEdit}
                        onChange={(item) =>
                          setCostDefaults((c) => ({ ...c, dieselProductId: item.id }))
                        }
                        placeholder={t("تلقائي (الصنف الوحيد أو الأعلى رصيداً)", "Automatic")}
                        ariaLabel={t("صنف الديزل الافتراضي", "Default diesel item")}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs font-semibold">
                        {t(
                          "ديزل الإنتاج (لتر لكل كيس مرجعي)",
                          "Production diesel (liters per reference bag)",
                        )}
                      </Label>
                      <QuantityInput
                        decimals={3}
                        min={0}
                        disabled={!canEdit}
                        value={Number(costDefaults.productionFuelRate) || 0}
                        onValueChange={(v) =>
                          setCostDefaults((c) => ({ ...c, productionFuelRate: String(v ?? 0) }))
                        }
                        className="h-9 font-mono text-xs font-bold"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs font-semibold">
                        {t("وزن الكيس المرجعي للديزل (كجم)", "Diesel reference bag weight (kg)")}
                      </Label>
                      <QuantityInput
                        decimals={3}
                        min={0}
                        disabled={!canEdit || !hasFuelReferenceColumn}
                        value={Number(costDefaults.productionFuelReferenceKg) || 0}
                        onValueChange={(v) =>
                          setCostDefaults((c) => ({
                            ...c,
                            productionFuelReferenceKg: String(v ?? 0),
                          }))
                        }
                        className="h-9 font-mono text-xs font-bold"
                      />
                      <span className="text-[10px] leading-4 text-muted-foreground">
                        {hasFuelReferenceColumn
                          ? t(
                              "مشترك بين الطحن والإنتاج: كيس 25 كجم يأخذ نصف ديزل كيس 50 كجم.",
                              "Shared by milling and production: a 25 kg bag uses half of a 50 kg bag.",
                            )
                          : t(
                              "يتطلب تطبيق ترحيل قاعدة البيانات الأخير؛ القيمة الحالية 50 كجم.",
                              "Requires the latest database migration; 50 kg is used meanwhile.",
                            )}
                      </span>
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs font-semibold">
                        {t(
                          "أجر العمالة المباشرة لكل كيس مادة خام",
                          "Direct labor per raw-material bag",
                        )}
                      </Label>
                      <AmountInput
                        min={0}
                        showInWords={false}
                        currencySymbol=""
                        disabled={!canEdit}
                        value={Number(costDefaults.productionLabor) || 0}
                        onValueChange={(v) =>
                          setCostDefaults((c) => ({ ...c, productionLabor: String(v ?? 0) }))
                        }
                        className="h-9 font-mono text-xs font-bold"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] leading-4 text-muted-foreground">
                    {t(
                      "الطحن: الديزل يُرحّل 5352 مقابل مخزون الديزل، والعمالة 5351 مقابل 2221. الإنتاج: الديزل يُصرف كمادة من المخزون ضمن تكلفة التشغيلة، والعمالة على 5251.",
                      "Milling: diesel posts to 5352 against diesel stock, labor to 5351 against 2221. Production: diesel is issued from stock into the batch cost, labor posts to 5251.",
                    )}
                  </p>
                </div>
              )}
            </>
          )}
          <p className="flex items-start gap-1.5 px-2 pt-1 text-[11px] leading-4 text-muted-foreground">
            <Info className="mt-0.5 size-3 shrink-0 text-primary" />
            {t(
              "لكل نوع حركة سماحه المستقل: البيع للمبيعات، والإنتاج لمواد الإنتاج غير المتتبعة بالدفعات، والوقود لصرف وقود الطحن فقط. التحويلات والتسويات وأصناف الأمانة تبقى مقيدة بأرصدتها.",
              "Each negative-stock permission is separate: sales for invoices, production for non-batch-tracked production materials, and fuel for milling fuel only. Transfers, adjustments, and customer-owned stock remain balance-limited.",
            )}
          </p>
        </SettingsPanel>

        {/* 3. Low-stock alerts */}
        <SettingsPanel
          icon={<BellRing />}
          tone="info"
          title={t("تنبيه نقص المخزون", "Low-stock alert")}
          bodyClassName="space-y-2"
        >
          <div className="grid gap-1.5">
            <Label htmlFor="default-min-stock" className="text-xs font-semibold">
              {t("الحد الأدنى الافتراضي للأصناف الجديدة", "Default minimum for new items")}
            </Label>
            <QuantityInput
              id="default-min-stock"
              decimals={3}
              min={0}
              value={settings.defaultMinStock}
              disabled={!canEdit}
              onValueChange={(v) => setSettings({ ...settings, defaultMinStock: v ?? 0 })}
              className="h-9 text-xs font-bold"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">{t("سريع:", "Quick:")}</span>
            {REORDER_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={!canEdit}
                onClick={() => setSettings({ ...settings, defaultMinStock: preset })}
                className={cn(
                  "rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors",
                  settings.defaultMinStock === preset
                    ? "border-primary/50 bg-primary/10 text-primary"
                    : "border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                  "disabled:pointer-events-none disabled:opacity-50",
                )}
              >
                {preset}
              </button>
            ))}
          </div>
          <p className="text-[11px] leading-4 text-muted-foreground">
            {t(
              "يظهر التنبيه في لوحة التحكم ونقطة البيع واقتراحات الشراء.",
              "Alerts show on the dashboard, in POS and in purchase suggestions.",
            )}
          </p>
        </SettingsPanel>

        {/* 4. Item codes */}
        <SettingsPanel
          icon={<QrCode />}
          title={t("ترميز الأصناف (SKU)", "Item codes (SKU)")}
          bodyClassName="space-y-2"
        >
          <SettingsSwitchRow
            id="auto-generate-sku"
            label={t("توليد رمز الصنف تلقائياً", "Auto-generate item code")}
            hint={t(
              "عند إضافة صنف جديد وترك الرمز فارغاً.",
              "When a new item is added with an empty code.",
            )}
            checked={settings.autoGenerateSku}
            disabled={!canEdit}
            onChange={(val) => setSettings({ ...settings, autoGenerateSku: val })}
          />
          <div className="grid gap-1.5 px-2">
            <Label htmlFor="sku-prefix" className="text-xs font-semibold">
              {t("البادئة", "Prefix")}
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id="sku-prefix"
                value={settings.skuPrefix}
                disabled={!canEdit}
                onChange={(e) => setSettings({ ...settings, skuPrefix: e.target.value })}
                placeholder="PRD-"
                className="h-9 rounded-lg font-mono text-xs font-bold"
              />
              <span className="shrink-0 rounded-lg border border-border/60 bg-muted/50 px-2.5 py-1.5 font-mono text-xs font-bold text-primary">
                {previewSku}
              </span>
            </div>
          </div>
        </SettingsPanel>
      </div>

      {/* 5. Weighted-average simulator (read-only helper, never saved) */}
      <SettingsPanel
        icon={<Calculator />}
        title={t("محاكي المتوسط المرجح", "Weighted-average simulator")}
        meta={
          <span className="hidden truncate text-[11px] text-muted-foreground sm:inline">
            {t("للتجربة فقط — لا يُحفظ", "Try it out — not saved")}
          </span>
        }
        bodyClassName="space-y-2.5"
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="grid gap-1">
            <Label className="text-[11px] text-muted-foreground">
              {t("الرصيد الحالي", "Current qty")}
            </Label>
            <QuantityInput
              min={0}
              value={simCurrentQty}
              onValueChange={(v) => setSimCurrentQty(v ?? 0)}
              className="h-9 font-mono text-xs font-bold"
            />
          </div>
          <div className="grid gap-1">
            <Label className="text-[11px] text-muted-foreground">
              {t("متوسط التكلفة", "Current avg cost")}
            </Label>
            <AmountInput
              min={0}
              value={simCurrentCost}
              onValueChange={(v) => setSimCurrentCost(v ?? 0)}
              className="h-9 font-mono text-xs font-bold"
            />
          </div>
          <div className="grid gap-1">
            <Label className="text-[11px] text-muted-foreground">
              {t("كمية الشراء", "Inbound qty")}
            </Label>
            <QuantityInput
              min={0}
              value={simInboundQty}
              onValueChange={(v) => setSimInboundQty(v ?? 0)}
              className="h-9 font-mono text-xs font-bold"
            />
          </div>
          <div className="grid gap-1">
            <Label className="text-[11px] text-muted-foreground">
              {t("سعر الشراء", "Purchase price")}
            </Label>
            <AmountInput
              min={0}
              value={simInboundCost}
              onValueChange={(v) => setSimInboundCost(v ?? 0)}
              className="h-9 font-mono text-xs font-bold"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg bg-muted/40 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            {t("المتوسط الجديد", "New average")}:{" "}
            <b className="font-mono text-sm text-primary">{simResult.newAvg}</b>
          </span>
          <span className="text-muted-foreground">
            {t("قيمة المخزون", "Stock value")}:{" "}
            <b className="font-mono text-foreground">{formatAmountNumber(simResult.totalVal)}</b>
          </span>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            {t("التغير", "Change")}:
            <TrendingUp
              className={cn(
                "size-3.5",
                simResult.driftPercent >= 0 ? "text-amber-500" : "text-emerald-500",
              )}
            />
            <b
              className={cn(
                "font-mono",
                simResult.driftPercent >= 0
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-emerald-600 dark:text-emerald-400",
              )}
            >
              {simResult.driftPercent > 0
                ? `+${simResult.driftPercent}%`
                : `${simResult.driftPercent}%`}
            </b>
          </span>
        </div>
      </SettingsPanel>

      {/* Document numbering shortcut */}
      <button
        type="button"
        onClick={() => void openDocumentNumbering()}
        className="flex w-full items-center gap-2.5 rounded-xl border border-border/60 bg-card px-3 py-2 text-start shadow-sm transition-colors hover:bg-muted/40"
      >
        <span
          className={cn("grid size-7 shrink-0 place-items-center rounded-md", toneClass("primary"))}
        >
          <FileText className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-foreground">
            {t("ترقيم مستندات المخزون", "Inventory document numbering")}
          </span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {t(
              "سندات الاستلام والتحويل والجرد تُدار من ترقيم المستندات.",
              "Receipts, transfers and stock counts are set in Document Numbering.",
            )}
          </span>
        </span>
        <Arrow className="size-4 shrink-0 text-muted-foreground" />
      </button>

      {canEdit && (
        <SettingsSaveBar
          lang={lang}
          dirty={anyDirty}
          saving={anySaving}
          onSave={handleSaveAll}
          onDiscard={handleReset}
        />
      )}
    </div>
  );
}
