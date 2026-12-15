import React, { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Scale,
  CheckCircle2,
  ShieldCheck,
  Zap,
  Building2,
  Fuel,
  Save,
  Sparkles,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useMillingMode, MILLING_MODES, type MillingMode } from "@/lib/milling-mode";

interface MillingModeSectionProps {
  canEdit?: boolean;
  lang: string;
}

interface ConsumableProductRow {
  id: string;
  sku: string | null;
  name: string;
  name_ar: string | null;
  unit_id: string | null;
  units: { id: string; name: string; name_ar: string | null; short_name: string | null } | null;
  product_uoms: Array<{
    unit_id: string;
    factor_to_base: number;
    is_base: boolean;
    units: { id: string; name: string; name_ar: string | null; short_name: string | null } | null;
  }>;
}

export function MillingModeSection({ canEdit, lang }: MillingModeSectionProps) {
  const isAr = lang === "ar";
  const { isPlatformSuperadmin } = useAuth();
  const editable = canEdit ?? isPlatformSuperadmin;
  const qc = useQueryClient();
  const { mode, setMode, isMillingActive } = useMillingMode();
  const [isSaving, setIsSaving] = useState(false);

  const [trackConsumables, setTrackConsumables] = useState(false);
  const [defaultItemId, setDefaultItemId] = useState("");
  const [defaultUomId, setDefaultUomId] = useState("");
  const [defaultBasis, setDefaultBasis] = useState<"" | "PER_BAG" | "PER_KG">("");
  const [defaultRate, setDefaultRate] = useState("");

  const settingsQuery = useQuery({
    queryKey: ["milling", "settings-consumables"],
    enabled: isMillingActive && isPlatformSuperadmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_settings")
        .select(
          "milling_track_consumables, milling_default_consumable_item_id, milling_default_consumable_uom_id, milling_default_consumable_basis, milling_default_consumable_rate",
        )
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const consumableItemsQuery = useQuery({
    queryKey: ["milling", "settings-consumables-items"],
    enabled: isMillingActive && isPlatformSuperadmin,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("products")
        .select(
          "id, sku, name, name_ar, unit_id, units(id, name, name_ar, short_name), product_uoms(unit_id, factor_to_base, is_base, units(id, name, name_ar, short_name))",
        )
        .eq("is_active", true)
        .eq("is_custody_item", false)
        .neq("item_nature", "SERVICE")
        .neq("item_class", "SERVICE")
        .eq("inventory_policy", "TRACKED")
        .order("name_ar", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ConsumableProductRow[];
    },
  });

  useEffect(() => {
    const s = settingsQuery.data;
    if (!s) return;
    setTrackConsumables(Boolean(s.milling_track_consumables));
    setDefaultItemId(s.milling_default_consumable_item_id ?? "");
    setDefaultUomId(s.milling_default_consumable_uom_id ?? "");
    setDefaultBasis(
      s.milling_default_consumable_basis === "PER_BAG" ||
        s.milling_default_consumable_basis === "PER_KG"
        ? s.milling_default_consumable_basis
        : "",
    );
    setDefaultRate(
      s.milling_default_consumable_rate !== null && s.milling_default_consumable_rate !== undefined
        ? String(s.milling_default_consumable_rate)
        : "",
    );
  }, [settingsQuery.data]);

  const selectedProduct = useMemo(
    () => (consumableItemsQuery.data ?? []).find((p) => p.id === defaultItemId) ?? null,
    [consumableItemsQuery.data, defaultItemId],
  );

  const availableUoms = useMemo(() => {
    if (!selectedProduct) return [];
    const list: Array<{ id: string; label: string }> = [];
    const seen = new Set<string>();
    for (const pu of selectedProduct.product_uoms ?? []) {
      const uid = pu.unit_id;
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      list.push({
        id: uid,
        label: pu.units?.name_ar || pu.units?.name || pu.units?.short_name || "وحدة",
      });
    }
    if (selectedProduct.unit_id && !seen.has(selectedProduct.unit_id)) {
      list.unshift({
        id: selectedProduct.unit_id,
        label:
          selectedProduct.units?.name_ar ||
          selectedProduct.units?.name ||
          selectedProduct.units?.short_name ||
          "وحدة أساسية",
      });
    }
    return list;
  }, [selectedProduct]);

  const toggleTrackMutation = useMutation({
    mutationFn: async (nextVal: boolean) => {
      const { error } = await supabase
        .from("company_settings")
        .update({ milling_track_consumables: nextVal })
        .eq("id", 1);
      if (error) throw error;
      return nextVal;
    },
    onSuccess: (nextVal) => {
      setTrackConsumables(nextVal);
      void qc.invalidateQueries({ queryKey: ["milling", "settings-consumables"] });
      void qc.invalidateQueries({ queryKey: ["milling", "consumables-lookups"] });
      toast.success(
        isAr
          ? nextVal
            ? "تم تفعيل تتبع المواد التشغيلية وتكاليف الطحن."
            : "تم إخفاء قسم المواد التشغيلية من شاشة الطحن."
          : nextVal
            ? "Milling operational materials tracking enabled."
            : "Milling operational materials tracking disabled.",
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : isAr ? "تعذر حفظ الإعداد" : "Save failed");
    },
  });

  const saveDefaultsMutation = useMutation({
    mutationFn: async () => {
      const parsedRate = defaultRate.trim() ? Number(defaultRate) : null;
      if (parsedRate !== null && (!Number.isFinite(parsedRate) || parsedRate < 0)) {
        throw new Error(isAr ? "معدل الاستهلاك يجب أن يكون رقماً غير سالب" : "Invalid rate");
      }
      const { error } = await supabase
        .from("company_settings")
        .update({
          milling_track_consumables: trackConsumables,
          milling_default_consumable_item_id: defaultItemId || null,
          milling_default_consumable_uom_id: defaultItemId ? defaultUomId || null : null,
          milling_default_consumable_basis: defaultBasis || null,
          milling_default_consumable_rate: parsedRate,
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["milling", "settings-consumables"] });
      void qc.invalidateQueries({ queryKey: ["milling", "consumables-lookups"] });
      toast.success(
        isAr
          ? "تم حفظ إعدادات المواد التشغيلية الافتراضية للمطحنة."
          : "Milling consumable defaults saved.",
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : isAr ? "تعذر حفظ الإعدادات" : "Save failed");
    },
  });

  if (!isPlatformSuperadmin) {
    return null;
  }

  const handleSelectMode = async (newMode: MillingMode) => {
    if (isSaving || newMode === mode) return;
    setIsSaving(true);
    try {
      await setMode(newMode);
      await qc.invalidateQueries();
      toast.success(
        isAr ? "تم تحديث نمط تشغيل المنشأة بنجاح." : "Operational mode updated successfully.",
      );
    } catch (err: any) {
      toast.error(
        err?.message ||
          (isAr
            ? "عذراً، هذا الإجراء متاح فقط لمدير النظام (Super Admin)."
            : "Only Super Admin can change this setting."),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const getModeIcon = (id: MillingMode) => {
    switch (id) {
      case "none":
        return <Building2 className="h-5 w-5 text-slate-500" />;
      case "simplified":
        return <Zap className="h-5 w-5 text-amber-500" />;
    }
  };

  return (
    <div className="space-y-6">
      <Card className="rounded-3xl border-amber-500/30 bg-gradient-to-r from-amber-500/5 via-card to-card shadow-xs overflow-hidden">
        <CardHeader className="border-b border-border/40 pb-4">
          <CardTitle className="text-base font-bold flex items-center justify-between gap-3">
            <span className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Scale className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span>
                    {isAr ? "نمط نشاط المنشأة وإدارة المطحنة" : "Business Type & Milling Mode"}
                  </span>
                  <span className="rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold">
                    Super Admin
                  </span>
                </div>
                <div className="text-xs text-muted-foreground font-normal mt-0.5">
                  {isAr
                    ? "تحديد ما إذا كانت المؤسسة سوبرماركت/متجر عام (إخفاء المطحنة تماماً) أو مطحنة تعمل بالخطة المبسطة الموحدة."
                    : "Configure store identity: General Store/Supermarket or Simplified Mill."}
                </div>
              </div>
            </span>
          </CardTitle>
        </CardHeader>

        <CardContent className="p-6 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {MILLING_MODES.map((item) => {
              const isSelected = mode === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => void handleSelectMode(item.id)}
                  className={`relative cursor-pointer rounded-2xl border-2 p-5 transition-all text-right flex flex-col justify-between ${
                    isSelected
                      ? "border-amber-500 bg-amber-500/10 shadow-md shadow-amber-500/10"
                      : "border-border/80 bg-surface/80 hover:bg-surface-2 hover:border-border"
                  } ${isSaving ? "opacity-60 pointer-events-none" : ""}`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`p-2 rounded-xl ${isSelected ? "bg-amber-500/20 text-amber-600 dark:text-amber-300" : "bg-muted text-muted-foreground"}`}
                        >
                          {getModeIcon(item.id)}
                        </div>
                        <div>
                          <h4 className="text-sm font-bold text-foreground">
                            {isAr ? item.titleAr : item.titleEn}
                          </h4>
                          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                            {isAr ? item.badgeAr : item.badgeEn}
                          </span>
                        </div>
                      </div>

                      {isSelected && (
                        <div className="p-1 rounded-full bg-amber-500 text-white shrink-0 shadow-xs">
                          <CheckCircle2 className="h-4 w-4" />
                        </div>
                      )}
                    </div>

                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {isAr ? item.descriptionAr : item.descriptionEn}
                    </p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-border/50 text-[11px] text-muted-foreground font-medium">
                    <span className="font-bold text-foreground">الاستخدام المثالي: </span>
                    {item.suitableForAr}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2.5 p-3 rounded-2xl bg-muted/40 border border-border text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
            <span>
              {isAr
                ? "التغيير يُطبق فوراً على القوائم والمسارات وشاشات النظام دون الحاجة لإعادة تسجيل الدخول أو فقدان أي بيانات سابقة."
                : "Changes take effect immediately across all navigation items and routes."}
            </span>
          </div>
        </CardContent>
      </Card>

      {isMillingActive && (
        <Card className="rounded-3xl border-border/80 bg-card shadow-xs overflow-hidden">
          <CardHeader className="border-b border-border/50 pb-4">
            <CardTitle className="text-base font-bold flex items-center justify-between gap-3">
              <span className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-2xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                  <Fuel className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-base font-bold">
                    {isAr
                      ? "المواد التشغيلية وتكاليف الطحن (الديزل والعمالة)"
                      : "Milling Operational Materials & Direct Costs"}
                  </div>
                  <div className="text-xs text-muted-foreground font-normal mt-0.5">
                    {isAr
                      ? "خصم الديزل والمواد التشغيلية من مخزون المنشأة عند تنفيذ الطحن دون دمجها مع فاتورة أجور العميل."
                      : "Deduct diesel/fuel from company inventory per milling run separately from customer fee invoices."}
                  </div>
                </div>
              </span>
              <Switch
                checked={trackConsumables}
                disabled={!editable || toggleTrackMutation.isPending}
                onCheckedChange={(val) => toggleTrackMutation.mutate(val)}
              />
            </CardTitle>
          </CardHeader>

          <CardContent className="p-6 space-y-4">
            {!trackConsumables ? (
              <p className="text-xs text-muted-foreground leading-relaxed">
                {isAr
                  ? "هذا القسم مخفي حالياً في شاشة الطحن. فعّل الزر أعلاه لإتاحة تسجيل الديزل المصروف من المخزون وأجور عمالة الطحن أثناء التشغيل."
                  : "Currently hidden in the Milling screen. Enable above to deduct fuel/consumables and record direct milling labor per operation."}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start gap-2 rounded-2xl border border-sky-500/20 bg-sky-500/[0.04] p-3.5 text-xs text-muted-foreground">
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>
                    {isAr
                      ? "إعدادات الاقتراح التلقائي التالية اختيارية بالكامل — في حال تركها فارغة يختار المشغّل الصنف والكمية يدوياً في شاشة الطحن، وتبقى أي كمية مقترحة قابلة للتعديل قبل الاعتماد."
                      : "Default rate auto-suggestion below is strictly optional and always remains editable per milling operation."}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-muted-foreground">
                      {isAr ? "الصنف الافتراضي (مثلاً ديزل)" : "Default consumable item"}
                    </label>
                    <select
                      disabled={!editable}
                      value={defaultItemId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setDefaultItemId(nextId);
                        const item = (consumableItemsQuery.data ?? []).find((p) => p.id === nextId);
                        setDefaultUomId(item?.unit_id ?? "");
                      }}
                      className="h-10 w-full rounded-xl border border-border bg-background px-3 text-xs font-medium text-foreground outline-none focus:border-primary"
                    >
                      <option value="">
                        {isAr ? "بدون صنف افتراضي (اختيار يدوي)" : "None (manual selection)"}
                      </option>
                      {(consumableItemsQuery.data ?? []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name_ar || p.name}
                          {p.sku ? ` (${p.sku})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-muted-foreground">
                      {isAr ? "وحدة القياس الافتراضية" : "Default unit"}
                    </label>
                    <select
                      disabled={!editable || !defaultItemId}
                      value={defaultUomId}
                      onChange={(e) => setDefaultUomId(e.target.value)}
                      className="h-10 w-full rounded-xl border border-border bg-background px-3 text-xs font-medium text-foreground outline-none focus:border-primary disabled:opacity-50"
                    >
                      <option value="">{isAr ? "الوحدة الأساسية للصنف" : "Base unit"}</option>
                      {availableUoms.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-muted-foreground">
                      {isAr ? "أساس احتساب الاقتراح" : "Suggestion basis"}
                    </label>
                    <select
                      disabled={!editable}
                      value={defaultBasis}
                      onChange={(e) => setDefaultBasis(e.target.value as "" | "PER_BAG" | "PER_KG")}
                      className="h-10 w-full rounded-xl border border-border bg-background px-3 text-xs font-medium text-foreground outline-none focus:border-primary"
                    >
                      <option value="">{isAr ? "بدون اقتراح تلقائي" : "No auto-suggestion"}</option>
                      <option value="PER_BAG">{isAr ? "لكل كيس مطحون" : "Per bag milled"}</option>
                      <option value="PER_KG">{isAr ? "لكل كجم مطحون" : "Per kg milled"}</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-muted-foreground">
                      {isAr ? "معدل الاستهلاك المقترح" : "Suggested rate"}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={!editable || !defaultBasis}
                      value={defaultRate}
                      onChange={(e) => setDefaultRate(e.target.value.replace(/[^0-9.]/g, ""))}
                      placeholder={isAr ? "اختياري (مثلاً 0.5)" : "Optional e.g. 0.5"}
                      className="h-10 w-full rounded-xl border border-border bg-background px-3 text-xs font-bold text-foreground outline-none focus:border-primary disabled:opacity-50"
                    />
                  </div>
                </div>

                {editable && (
                  <div className="flex items-center justify-end">
                    <Button
                      type="button"
                      size="sm"
                      disabled={saveDefaultsMutation.isPending}
                      onClick={() => saveDefaultsMutation.mutate()}
                      className="h-9 gap-1.5 rounded-xl px-4 text-xs font-bold"
                    >
                      <Save className="size-3.5" />
                      <span>
                        {saveDefaultsMutation.isPending
                          ? isAr
                            ? "جارٍ الحفظ..."
                            : "Saving..."
                          : isAr
                            ? "حفظ إعدادات المواد التشغيلية"
                            : "Save consumable settings"}
                      </span>
                    </Button>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
