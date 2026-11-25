import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  Scale,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  FileText,
  ArrowRight,
  ArrowLeft,
  Check,
  RotateCcw,
  Sparkles,
  Layers,
  Calculator,
  BellRing,
  QrCode,
  Info,
  CheckCircle2,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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

interface StockSettingsSectionProps {
  canEdit?: boolean;
  lang?: string;
}

const REORDER_PRESETS = [5, 10, 20, 50, 100];

export function StockSettingsSection({ canEdit = true, lang = "ar" }: StockSettingsSectionProps) {
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Local storage settings
  const [settings, setSettings] = useState<StockSettings>(() => getStockSettings());
  const [savedSnapshot, setSavedSnapshot] = useState(() => getStockSettings());

  // Database company_settings
  const [allowNegativeSales, setAllowNegativeSales] = useState(false);
  const [savedAllowNegativeSales, setSavedAllowNegativeSales] = useState(false);
  const [allowNegativeCustodyDelivery, setAllowNegativeCustodyDelivery] = useState(false);
  const [savedAllowNegativeCustodyDelivery, setSavedAllowNegativeCustodyDelivery] = useState(false);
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
      allowNegativeCustodyDelivery !== savedAllowNegativeCustodyDelivery,
    [
      settings,
      savedSnapshot,
      allowNegativeSales,
      savedAllowNegativeSales,
      allowNegativeCustodyDelivery,
      savedAllowNegativeCustodyDelivery,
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
        .select("allow_negative_sales, allow_negative_custody_delivery")
        .eq("id", 1)
        .maybeSingle();
      if (!active || error) return;
      const enabled = Boolean(data?.allow_negative_sales);
      setAllowNegativeSales(enabled);
      setSavedAllowNegativeSales(enabled);
      const custodyEnabled = Boolean(data?.allow_negative_custody_delivery);
      setAllowNegativeCustodyDelivery(custodyEnabled);
      setSavedAllowNegativeCustodyDelivery(custodyEnabled);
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
          allow_negative_custody_delivery: allowNegativeCustodyDelivery,
        },
        { onConflict: "id" },
      );
      if (error) throw error;
      const saved = saveStockSettings(settings);
      setSettings(saved);
      setSavedSnapshot(saved);
      setSavedAllowNegativeSales(allowNegativeSales);
      setSavedAllowNegativeCustodyDelivery(allowNegativeCustodyDelivery);
      await queryClient.invalidateQueries({
        queryKey: ["company-settings", "allow-negative-sales"],
      });
      await queryClient.invalidateQueries({
        queryKey: ["company-settings", "allow-negative-custody-delivery"],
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
    toast.info(isAr ? "تم استرجاع الإعدادات السابقة" : "Changes reverted");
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

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl border border-border/80 bg-gradient-to-br from-surface to-surface-2 p-6 shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="rounded-2xl bg-primary/10 p-3 text-primary ring-1 ring-primary/20">
              <Boxes className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-foreground">
                  {isAr ? "إعدادات وسياسات المخزون والتقييم" : "Inventory & Valuation Settings"}
                </h2>
                <Badge
                  variant="outline"
                  className="gap-1 border-primary/30 bg-primary/5 text-primary text-xs"
                >
                  <Sparkles className="h-3 w-3" />
                  IAS 2
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground leading-relaxed max-w-2xl">
                {isAr
                  ? "التحكم في طريقة تقييم التكلفة المركزية، سياسات البيع بالسالب والرقابة الصارمة، وحدود الأمان لإعادة الطلب وتوليد رموز الأصناف."
                  : "Configure central inventory costing (IAS 2), negative sales safeguards, reorder alert thresholds, and product code generation."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                navigate({
                  to: "/settings",
                  search: { section: "document-numbering" } as any,
                });
              }}
              className="h-9 gap-2 rounded-xl border-border/80 bg-background/80 text-xs font-semibold hover:border-primary/40 hover:bg-muted/50"
            >
              <FileText className="h-4 w-4 text-primary" />
              <span>{isAr ? "ترقيم مستندات المخزون" : "Document Numbering"}</span>
              {isAr ? (
                <ArrowLeft className="h-3.5 w-3.5 text-muted-foreground" />
              ) : (
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
              )}
            </Button>
          </div>
        </div>

        {/* Quick status pill bar */}
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border/60 pt-4 text-xs">
          <div className="flex items-center gap-2 rounded-xl bg-background/60 px-3 py-1.5 border border-border/50">
            <Scale className="h-3.5 w-3.5 text-primary" />
            <span className="text-muted-foreground">{isAr ? "طريقة التقييم:" : "Valuation:"}</span>
            <span className="font-bold text-foreground">
              {COSTING_METHOD_LABELS[costingMethod]?.[isAr ? "ar" : "en"] || costingMethod}
            </span>
          </div>

          <div className="flex items-center gap-2 rounded-xl bg-background/60 px-3 py-1.5 border border-border/50">
            {allowNegativeSales ? (
              <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            )}
            <span className="text-muted-foreground">
              {isAr ? "البيع بالسالب:" : "Negative Sales:"}
            </span>
            <span
              className={cn(
                "font-bold",
                allowNegativeSales
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-emerald-600 dark:text-emerald-400",
              )}
            >
              {allowNegativeSales
                ? isAr
                  ? "مسموح (استثنائي)"
                  : "Allowed (Permissive)"
                : isAr
                  ? "ممنوع (رقابة صارمة)"
                  : "Forbidden (Strict)"}
            </span>
          </div>

          <div className="flex items-center gap-2 rounded-xl bg-background/60 px-3 py-1.5 border border-border/50">
            <BellRing className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">
              {isAr ? "حد التنبيه الافتراضي:" : "Default Alert:"}
            </span>
            <span className="font-bold text-foreground">
              {settings.defaultMinStock} {isAr ? "وحدة" : "units"}
            </span>
          </div>
        </div>
      </div>

      {/* Tabs navigation */}
      <Tabs defaultValue="valuation" className="space-y-6">
        <TabsList className="grid w-full grid-cols-3 rounded-2xl bg-muted/60 p-1.5 h-auto">
          <TabsTrigger
            value="valuation"
            className="flex items-center gap-2 rounded-xl py-2.5 text-xs font-bold transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
          >
            <Scale className="h-4 w-4" />
            <span>{isAr ? "التقييم والتكلفة" : "Valuation & Costing"}</span>
          </TabsTrigger>
          <TabsTrigger
            value="safeguards"
            className="flex items-center gap-2 rounded-xl py-2.5 text-xs font-bold transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{isAr ? "سياسات ورقابة الحركة" : "Safeguards & Policies"}</span>
          </TabsTrigger>
          <TabsTrigger
            value="thresholds"
            className="flex items-center gap-2 rounded-xl py-2.5 text-xs font-bold transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
          >
            <BellRing className="h-4 w-4" />
            <span>{isAr ? "حدود الأمان والترميز" : "Alerts & SKU"}</span>
          </TabsTrigger>
        </TabsList>

        {/* ========================================================================= */}
        {/* TAB 1: VALUATION & COSTING                                                */}
        {/* ========================================================================= */}
        <TabsContent value="valuation" className="space-y-6 outline-none">
          {/* Methods comparison card */}
          <Card className="overflow-hidden rounded-3xl border border-border/80 bg-card shadow-sm">
            <CardHeader className="border-b border-border/80 bg-muted/30 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="rounded-2xl bg-primary/10 p-2 text-primary">
                    <Scale className="h-5 w-5" />
                  </div>
                  <div>
                    <CardTitle className="text-base font-bold">
                      {isAr
                        ? "طريقة تقييم تكلفة المخزون للمنشأة"
                        : "Company Inventory Valuation Method"}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {isAr
                        ? "تحدد كيفية احتساب تكلفة الوحدة المخزنية عند الاستلام وترحيل تكلفة البضاعة المباعة (COGS) في القيود المحاسبية."
                        : "Defines inventory unit cost recalculation on receipt and Cost of Goods Sold (COGS) in accounting entries."}
                    </CardDescription>
                  </div>
                </div>

                {canEdit && costingMethod !== savedCostingMethod && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={saveCostingMethod}
                    disabled={costingLoadState !== "ready" || costingSaveState === "saving"}
                    className="h-8 gap-1.5 rounded-xl text-xs font-bold shadow-sm"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {costingSaveState === "saving"
                      ? isAr
                        ? "جارٍ الحفظ..."
                        : "Saving..."
                      : isAr
                        ? "حفظ طريقة التقييم"
                        : "Save Valuation Method"}
                  </Button>
                )}
              </div>
            </CardHeader>

            <CardContent className="space-y-6 pt-6">
              {/* Cards Grid */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {/* 1. MOVING AVERAGE */}
                <div
                  onClick={() => canEdit && setCostingMethod("MOVING_AVERAGE")}
                  className={cn(
                    "relative flex cursor-pointer flex-col justify-between rounded-2xl border p-5 transition-all",
                    costingMethod === "MOVING_AVERAGE"
                      ? "border-primary bg-primary/[0.04] shadow-sm ring-1 ring-primary/30"
                      : "border-border/70 bg-surface hover:border-primary/40 hover:bg-muted/30",
                  )}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-foreground">
                        {COSTING_METHOD_LABELS.MOVING_AVERAGE[isAr ? "ar" : "en"]}
                      </span>
                      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 text-[10px]">
                        {isAr ? "معتمد ونشط" : "Active & Certified"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {isAr
                        ? "يعيد حساب تكلفة الوحدة تلقائياً مع كل استلام أو شراء جديد: (قيمة الرصيد الحالي + قيمة الوارد الجديد) ÷ (الكمية الإجمالية الجديدة)."
                        : "Recalculates unit cost automatically on each receipt: (current stock value + new receipt value) ÷ (new total quantity)."}
                    </p>
                    <div className="rounded-xl bg-background/80 p-3 font-mono text-[11px] text-muted-foreground border border-border/60">
                      <div className="font-semibold text-foreground mb-1">
                        {isAr ? "معادلة التقييم (IAS 2):" : "Valuation Formula (IAS 2):"}
                      </div>
                      Avg Cost = (V₀ + V₁) / (Q₀ + Q₁)
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-border/50 flex items-center justify-between text-xs">
                    <span className="text-emerald-600 font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" />
                      {isAr ? "الخيار الموصى به" : "Recommended"}
                    </span>
                    {costingMethod === "MOVING_AVERAGE" && (
                      <span className="font-bold text-primary">
                        {isAr ? "محدد حالياً" : "Selected"}
                      </span>
                    )}
                  </div>
                </div>

                {/* 2. FIFO */}
                <div
                  className={cn(
                    "relative flex flex-col justify-between rounded-2xl border p-5 opacity-80",
                    costingMethod === "FIFO"
                      ? "border-amber-500 bg-amber-500/5 ring-1 ring-amber-500/30"
                      : "border-border/60 bg-muted/20",
                  )}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-foreground">
                        {COSTING_METHOD_LABELS.FIFO[isAr ? "ar" : "en"]}
                      </span>
                      <Badge
                        variant="outline"
                        className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[10px]"
                      >
                        {isAr ? "قيد التطوير المحاسبي" : "In Development"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {isAr
                        ? "يصرف التكلفة من أقدم طبقات الاستلام أولاً. ملاحظة: الصرف المادي للدفعات المنتهية (FEFO/FIFO) متاح بالفعل، أما تقييم التكلفة الدفترية فجارٍ استكماله."
                        : "Issues cost from oldest receipt layers. Note: physical batch expiry dispatch (FEFO/FIFO) is supported; ledger layer costing is in progress."}
                    </p>
                    <div className="rounded-xl bg-background/50 p-3 text-[11px] text-muted-foreground border border-border/40">
                      {isAr
                        ? "لا يُنصح باعتماده محاسبياً حتى اكتمال ترحيل طبقات القيود المرجحة."
                        : "Not recommended for accounting until receipt-layer ledger posting is complete."}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-border/40 text-[11px] text-muted-foreground">
                    {isAr
                      ? "غير متاح كتقييم تكلفة دفترية حالياً"
                      : "Not available as ledger costing yet"}
                  </div>
                </div>

                {/* 3. STANDARD */}
                <div
                  className={cn(
                    "relative flex flex-col justify-between rounded-2xl border p-5 opacity-80",
                    costingMethod === "STANDARD"
                      ? "border-amber-500 bg-amber-500/5 ring-1 ring-amber-500/30"
                      : "border-border/60 bg-muted/20",
                  )}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-foreground">
                        {COSTING_METHOD_LABELS.STANDARD[isAr ? "ar" : "en"]}
                      </span>
                      <Badge
                        variant="outline"
                        className="border-border text-muted-foreground text-[10px]"
                      >
                        {isAr ? "مستقبلي" : "Roadmap"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {isAr
                        ? "يستخدم تكلفة معيارية محددة مسبقاً، ويتطلب ترحيل فروقات أسعار الشراء الفعلية (PPV) إلى حسابات انحراف التكلفة في دليل الحسابات."
                        : "Uses predetermined standard cost; requires purchase price variance (PPV) posting to variance accounts in the chart of accounts."}
                    </p>
                    <div className="rounded-xl bg-background/50 p-3 text-[11px] text-muted-foreground border border-border/40">
                      {isAr
                        ? "مخصص للمنشآت الصناعية الكبرى ذات المعايير الثابتة."
                        : "Designed for large manufacturing enterprises with fixed standards."}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-border/40 text-[11px] text-muted-foreground">
                    {isAr ? "غير مفعل في هذا الإصدار" : "Disabled in current release"}
                  </div>
                </div>
              </div>

              {/* Interactive Cost Simulator */}
              <div className="rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/[0.03] to-surface p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-foreground">
                    <Calculator className="h-4 w-4 text-primary" />
                    <span>
                      {isAr
                        ? "محاكي احتساب المتوسط المرجح التفاعلي (IAS 2)"
                        : "Interactive IAS 2 Cost Simulator"}
                    </span>
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {isAr
                      ? "جرب بنفسك كيف تتغير التكلفة وقيمة المخزون"
                      : "Simulate how unit cost adjusts with new purchases"}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      {isAr ? "الرصيد الحالي بالمخزن" : "Current Stock Qty"}
                    </Label>
                    <QuantityInput
                      min={0}
                      value={simCurrentQty}
                      onValueChange={(v) => setSimCurrentQty(v ?? 0)}
                      className="h-9 font-mono text-xs font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      {isAr ? "متوسط التكلفة الحالي" : "Current Avg Cost"}
                    </Label>
                    <AmountInput
                      min={0}
                      value={simCurrentCost}
                      onValueChange={(v) => setSimCurrentCost(v ?? 0)}
                      className="h-9 font-mono text-xs font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      {isAr ? "الكمية المشتراة الجديدة" : "New Inbound Qty"}
                    </Label>
                    <QuantityInput
                      min={0}
                      value={simInboundQty}
                      onValueChange={(v) => setSimInboundQty(v ?? 0)}
                      className="h-9 font-mono text-xs font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      {isAr ? "سعر شراء الوحدة الجديدة" : "New Purchase Price"}
                    </Label>
                    <AmountInput
                      min={0}
                      value={simInboundCost}
                      onValueChange={(v) => setSimInboundCost(v ?? 0)}
                      className="h-9 font-mono text-xs font-bold"
                    />
                  </div>
                </div>

                {/* Simulator Result Banner */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary/25 bg-background/80 p-4">
                  <div className="space-y-0.5">
                    <div className="text-[11px] text-muted-foreground">
                      {isAr ? "المتوسط المرجح الجديد المحسوب:" : "Recalculated Weighted Average:"}
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-xl font-extrabold text-primary">
                        {simResult.newAvg}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {isAr ? "ر.ي / وحدة" : "YER / unit"}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    <div className="text-[11px] text-muted-foreground">
                      {isAr ? "إجمالي قيمة أصل المخزون:" : "Total Inventory Asset Value:"}
                    </div>
                    <div className="font-mono text-sm font-bold text-foreground">
                      {simResult.totalVal.toLocaleString()} {isAr ? "ر.ي" : "YER"}
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    <div className="text-[11px] text-muted-foreground">
                      {isAr ? "التغير في تكلفة الوحدة:" : "Unit Cost Drift:"}
                    </div>
                    <div className="flex items-center gap-1 font-mono text-xs font-bold">
                      <TrendingUp
                        className={cn(
                          "h-3.5 w-3.5",
                          simResult.driftPercent >= 0 ? "text-amber-500" : "text-emerald-500",
                        )}
                      />
                      <span
                        className={
                          simResult.driftPercent >= 0
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        }
                      >
                        {simResult.driftPercent > 0
                          ? `+${simResult.driftPercent}%`
                          : `${simResult.driftPercent}%`}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ========================================================================= */}
        {/* TAB 2: SAFEGUARDS & POLICIES                                              */}
        {/* ========================================================================= */}
        <TabsContent value="safeguards" className="space-y-6 outline-none">
          {/* Negative Sales Policy Card */}
          <Card
            className={cn(
              "overflow-hidden rounded-3xl border transition-all shadow-sm",
              allowNegativeSales
                ? "border-amber-500/40 bg-amber-500/[0.02]"
                : "border-emerald-500/40 bg-emerald-500/[0.02]",
            )}
          >
            <CardHeader className="border-b border-border/80 bg-muted/30 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div
                    className={cn(
                      "rounded-2xl p-2",
                      allowNegativeSales
                        ? "bg-amber-500/10 text-amber-500"
                        : "bg-emerald-500/10 text-emerald-600",
                    )}
                  >
                    {allowNegativeSales ? (
                      <ShieldAlert className="h-5 w-5" />
                    ) : (
                      <ShieldCheck className="h-5 w-5" />
                    )}
                  </div>
                  <div>
                    <CardTitle className="text-base font-bold">
                      {isAr
                        ? "سياسة البيع بالسالب (Negative Stock Sales)"
                        : "Negative Stock Sales Policy"}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {isAr
                        ? "تحديد ما إذا كان يُسمح لفواتير البيع ونقاط البيع بالصرف وتجاوز الرصيد المتاح عند عدم توفره بالمستودع."
                        : "Controls whether sales invoices and POS can complete sales when on-hand stock is insufficient."}
                    </CardDescription>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span
                    className={cn(
                      "text-xs font-bold",
                      allowNegativeSales
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-emerald-600 dark:text-emerald-400",
                    )}
                  >
                    {allowNegativeSales
                      ? isAr
                        ? "السماح الاستثنائي مُفعّل"
                        : "Permissive Mode ON"
                      : isAr
                        ? "الرقابة الصارمة مُفعّلة (آمن)"
                        : "Strict Protection ON"}
                  </span>
                  <Switch
                    checked={allowNegativeSales}
                    onCheckedChange={setAllowNegativeSales}
                    disabled={!canEdit}
                  />
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-6 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Safe Mode Card */}
                <div
                  className={cn(
                    "rounded-2xl border p-4 transition-all",
                    !allowNegativeSales
                      ? "border-emerald-500/50 bg-emerald-500/10 shadow-sm"
                      : "border-border/60 bg-surface/50 opacity-60",
                  )}
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-foreground mb-1.5">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    <span>
                      {isAr
                        ? "وضع الرقابة الصارمة (موصى به)"
                        : "Strict Safeguard Mode (Recommended)"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {isAr
                      ? "يمنع تماماً إصدار أي فاتورة بيع أو بيع POS إذا كانت الكمية غير متوفرة فعلياً في المستودع. يضمن هذا صحة تكلفة المبيعات (COGS) ودقة الجرد الدفوري."
                      : "Completely prevents sales invoices or POS checkouts if physical quantity is insufficient. Guarantees accurate COGS and audit compliance."}
                  </p>
                </div>

                {/* Permissive Mode Card */}
                <div
                  className={cn(
                    "rounded-2xl border p-4 transition-all",
                    allowNegativeSales
                      ? "border-amber-500/50 bg-amber-500/10 shadow-sm"
                      : "border-border/60 bg-surface/50 opacity-60",
                  )}
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-400 mb-1.5">
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                    <span>
                      {isAr ? "وضع السماح الاستثنائي (تحذير)" : "Permissive Sales Mode (Warning)"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {isAr
                      ? "يسمح باستكمال البيع حتى مع نفاد الرصيد (مفيد للمتاجر السريعة عند تأخر تسجيل استلام البضاعة الواردة). يتم تسجيل الرصيد بالسالب لحين إدخال فاتورة الشراء."
                      : "Allows sales when stock is depleted (useful for retail if receipt entry is delayed). Inventory will turn negative until the purchase invoice is entered."}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-border/70 bg-surface/60 p-4 text-xs text-muted-foreground flex items-start gap-2.5">
                <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <span className="font-bold text-foreground">
                    {isAr ? "نطاق الحماية المحاسبية:" : "Accounting Scope:"}{" "}
                  </span>
                  {isAr
                    ? "هذا الخيار ينطبق حصراً على فواتير المبيعات ونقاط البيع. أوامر التحويل بين المستودعات، سندات الصرف، التسويات الجردية، وعمليات المطحنة والإنتاج تظل محمية وصارمة دائماً ولا تتأثر بهذا التبديل."
                    : "This setting applies exclusively to sales invoices and POS. Warehouse transfers, manual stock issues, inventory adjustments, and production still strictly require on-hand stock."}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Negative Custody Delivery Card */}
          <Card className="overflow-hidden rounded-3xl border border-border/80 bg-card shadow-sm">
            <CardHeader className="border-b border-border/80 bg-muted/30 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="rounded-2xl bg-amber-500/10 p-2 text-amber-500">
                    <Layers className="h-5 w-5" />
                  </div>
                  <div>
                    <CardTitle className="text-base font-bold">
                      {isAr
                        ? "تسليم أمانات المطحنة بالسالب"
                        : "Negative Custody Delivery (Milling)"}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {isAr
                        ? "خاص بحسابات أمانات الحبوب والعملاء في المطحنة (Custody Output Delivery)."
                        : "Specific to customer grain custody balances and milling outputs."}
                    </CardDescription>
                  </div>
                </div>

                <Switch
                  checked={allowNegativeCustodyDelivery}
                  onCheckedChange={setAllowNegativeCustodyDelivery}
                  disabled={!canEdit}
                />
              </div>
            </CardHeader>
            <CardContent className="pt-5">
              <p className="text-xs text-muted-foreground leading-relaxed">
                {isAr
                  ? "يسمح بتسليم نواتج طحن أكثر من رصيد الأمانة المسجل للعميل. يظهر الفرق كرصيد أمانة سالب على ذمة العميل. هذا الإعداد معزول تماماً ولا يؤثر إطلاقاً على مخزون السلع التجارية التابع للمنشأة."
                  : "Allows delivering milled output exceeding customer custody balance. The difference remains as negative customer custody. This is completely isolated and never affects commercial company stock."}
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ========================================================================= */}
        {/* TAB 3: ALERTS & SKU AUTOMATION                                            */}
        {/* ========================================================================= */}
        <TabsContent value="thresholds" className="space-y-6 outline-none">
          {/* Reorder Alerts */}
          <Card className="overflow-hidden rounded-3xl border border-border/80 bg-card shadow-sm">
            <CardHeader className="border-b border-border/80 bg-muted/30 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="rounded-2xl bg-primary/10 p-2 text-primary">
                  <BellRing className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold">
                    {isAr
                      ? "حدود الأمان وإعادة الطلب الافتراضية"
                      : "Default Safety Stock & Reorder Thresholds"}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {isAr
                      ? "القيمة الافتراضية للحد الأدنى للمخزون التي تُعيّن تلقائياً للأصناف الجديدة."
                      : "Default minimum stock threshold automatically assigned to newly created products."}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-6 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                <div className="space-y-3">
                  <Label className="text-xs font-bold text-foreground">
                    {isAr
                      ? "حد التنبيه الافتراضي (الكمية بالوحدة الأساسية)"
                      : "Default Minimum Alert Threshold (Base Qty)"}
                  </Label>
                  <QuantityInput
                    decimals={3}
                    min={0}
                    value={settings.defaultMinStock}
                    disabled={!canEdit}
                    onValueChange={(v) => setSettings({ ...settings, defaultMinStock: v ?? 0 })}
                    aria-label={
                      isAr
                        ? "حد التنبيه الافتراضي للمخزون"
                        : "Default minimum stock alert threshold"
                    }
                    className="h-10 text-sm font-bold"
                  />

                  {/* Preset chips */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-muted-foreground me-1">
                      {isAr ? "اختيارات سريعة:" : "Presets:"}
                    </span>
                    {REORDER_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setSettings({ ...settings, defaultMinStock: preset })}
                        className={cn(
                          "rounded-lg border px-2.5 py-1 text-xs font-mono font-semibold transition-colors",
                          settings.defaultMinStock === preset
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border/60 bg-surface text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-border/70 bg-surface/60 p-4 space-y-2">
                  <div className="text-xs font-bold text-foreground">
                    {isAr ? "أين يظهر تنبيه نقص المخزون؟" : "Where do low-stock alerts appear?"}
                  </div>
                  <ul className="text-xs text-muted-foreground space-y-1.5 list-disc list-inside leading-relaxed">
                    <li>
                      {isAr
                        ? "لوحة التحكم: مؤشر النواقص والأصناف الحرجة"
                        : "Dashboard: Critical shortages vitals"}
                    </li>
                    <li>
                      {isAr
                        ? "شاشة نقاط البيع (POS): إشارة تحذير عند قرب نفاد الصنف"
                        : "POS screen: Real-time stock shortage warning badge"}
                    </li>
                    <li>
                      {isAr
                        ? "مسودة المشتريات: اقتراح تلقائي بالكميات المطلوبة للتعزيز"
                        : "Purchasing composer: Auto-suggest reorder quantities"}
                    </li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Product SKU Automation */}
          <Card className="overflow-hidden rounded-3xl border border-border/80 bg-card shadow-sm">
            <CardHeader className="border-b border-border/80 bg-muted/30 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="rounded-2xl bg-primary/10 p-2 text-primary">
                  <QrCode className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold">
                    {isAr
                      ? "الترميز التلقائي لرمز الصنف (Product Auto-SKU)"
                      : "Automated Product SKU Generation"}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {isAr
                      ? "توليد تلقائي لرموز الأصناف الجديدة عند إنشائها دون الحاجة للإدخال اليدوي."
                      : "Automatically compose unique product SKU codes when new items are added without one."}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-6 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-center justify-between p-4 rounded-2xl border border-border/70 bg-surface/60">
                  <div className="space-y-0.5 me-2">
                    <div className="text-xs font-bold text-foreground">
                      {isAr ? "التوليد التلقائي لرمز الصنف (Auto SKU)" : "Auto-generate SKU Code"}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {isAr
                        ? "تأليف رمز تسلسلي تلقائياً عند إضافة منتج جديد إذا تُرِك الحقل فارغاً"
                        : "Generate SKU automatically when creating an item if field is left blank"}
                    </div>
                  </div>
                  <Switch
                    checked={settings.autoGenerateSku}
                    onCheckedChange={(val) => setSettings({ ...settings, autoGenerateSku: val })}
                    disabled={!canEdit}
                  />
                </div>

                <div className="space-y-1.5 rounded-2xl border border-border/70 bg-surface/60 p-4">
                  <Label className="text-xs font-bold text-foreground">
                    {isAr ? "بادئة رمز الصنف (SKU Prefix)" : "SKU Prefix"}
                  </Label>
                  <div className="flex items-center gap-2">
                    <Input
                      value={settings.skuPrefix}
                      disabled={!canEdit}
                      onChange={(e) => setSettings({ ...settings, skuPrefix: e.target.value })}
                      placeholder="PRD-"
                      className="h-10 rounded-xl font-mono text-xs font-bold"
                    />
                    <div className="flex items-center gap-1.5 shrink-0 rounded-xl bg-muted/60 px-3 py-2 border border-border/60">
                      <span className="text-[11px] text-muted-foreground">
                        {isAr ? "مثال:" : "Sample:"}
                      </span>
                      <span className="font-mono text-xs font-bold text-primary">{previewSku}</span>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Central Document Numbering Link Banner */}
      <Card className="overflow-hidden rounded-3xl border border-primary/20 bg-gradient-to-r from-primary/[0.04] via-surface to-background shadow-sm">
        <CardContent className="flex flex-col sm:flex-row items-center justify-between gap-4 p-5">
          <div className="flex items-center gap-3.5">
            <div className="rounded-2xl bg-primary/10 p-3 text-primary ring-1 ring-primary/20">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-foreground">
                {isAr
                  ? "ترقيم مستندات المخزون (سندات الاستلام، التحويل، والجرد)"
                  : "Inventory Document Numbering"}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                {isAr
                  ? "تُدار وتُهيّأ قوالب ترقيم كافة مستندات المستودعات والمخزون مركزياً عبر شاشة ترقيم المستندات الموحدة."
                  : "All inventory receipts, stock transfers, and stocktaking vouchers are configured centrally in Document Numbering."}
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => {
              navigate({
                to: "/settings",
                search: { section: "document-numbering" } as any,
              });
            }}
            className="h-9 gap-2 rounded-xl text-xs font-bold shrink-0 shadow-sm"
          >
            <span>{isAr ? "فتح إدارة ترقيم المستندات" : "Open Document Numbering"}</span>
            {isAr ? <ArrowLeft className="h-3.5 w-3.5" /> : <ArrowRight className="h-3.5 w-3.5" />}
          </Button>
        </CardContent>
      </Card>

      {/* Sticky Bottom Save Bar */}
      {canEdit && (
        <div
          className={cn(
            "sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-xl backdrop-blur transition-all",
            isDirty
              ? "border-primary/40 bg-background/95 ring-1 ring-primary/20"
              : "border-border/60 bg-background/80 opacity-90",
          )}
        >
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {isDirty
                ? isAr
                  ? "لديك تعديلات غير محفوظة في إعدادات وسياسات المخزون"
                  : "You have unsaved changes in inventory settings"
                : isAr
                  ? "جميع إعدادات وسياسات المخزون محفوظة"
                  : "All inventory settings are saved"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isDirty && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleReset}
                disabled={isSaving}
                className="h-8 gap-1.5 rounded-xl text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {isAr ? "تراجع" : "Revert"}
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={!isDirty || isSaving}
              className="h-8 gap-1.5 rounded-xl text-xs font-bold shadow-sm"
            >
              <Check className="h-4 w-4" />
              {isSaving
                ? isAr
                  ? "جارٍ الحفظ..."
                  : "Saving..."
                : isAr
                  ? "حفظ التعديلات"
                  : "Save Changes"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
