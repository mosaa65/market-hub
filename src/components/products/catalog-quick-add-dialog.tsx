"use client";

/**
 * CatalogQuickAddDialog — نافذة الإضافة السريعة لبيانات الأصناف المرجعية.
 *
 * تُفتح من نموذج الصنف لإضافة (مجموعة/تصنيف، علامة تجارية، وحدة قياس، بلد منشأ،
 * درجة جودة، نوع عبوة) ثم تختار العنصر الجديد مباشرة في النموذج.
 *
 * قواعد التصميم:
 *   • عربية بالكامل: لا حقول إنجليزية ولا اختصارات ولا رموز يكتبها المستخدم.
 *     الأعمدة الإلزامية في القاعدة (`name`, `short_name`, `code`) تُملأ تلقائيًا
 *     من الاسم العربي أو برمز داخلي فريد، فلا يتغير شكل البيانات المخزنة.
 *   • وحدة القياس تُشرح بنوعها: عبوة/مخصصة لا تحتاج معاملًا الآن (يُحدد محتواها
 *     لكل صنف)، والوحدات القياسية تُعرّف بجملة مفهومة «1 طن = 1000 كيلوجرام»
 *     محسوبة من وحدة موجودة من النوع نفسه، لا برقم مرجعي مجهول.
 *   • تعمل بلوحة المفاتيح: Enter للتالي، Ctrl+Enter للحفظ، Esc للإغلاق.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  Award,
  Bookmark,
  Check,
  Clock,
  Droplets,
  Globe2,
  Hash,
  Info,
  Layers,
  Loader2,
  Package,
  Ruler,
  Scale,
  Sparkles,
  Square,
  Tag,
} from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";
import { Modal } from "@/components/ui/modal";
import { QuantityInput } from "@/components/ui/quantity-input";
import { FormCombobox } from "@/components/products/product-form-combobox";
import { attachFormNavigation } from "@/lib/keyboard/form-navigation";
import { COUNTRIES } from "@/lib/country-data";
import { toSystemDigits } from "@/lib/format-preferences";

export type CatalogQuickAddKind =
  "category" | "brand" | "unit" | "origin" | "quality" | "packagingType";

export type UnitDimension =
  "PACKAGING" | "COUNT" | "MASS" | "VOLUME" | "LENGTH" | "AREA" | "TIME" | "CUSTOM";

export interface QuickAddUnitRef {
  id: string;
  name: string;
  name_ar: string | null;
  short_name?: string | null;
  dimension_code?: string | null;
  factor_to_reference?: number | null;
}

export interface CatalogQuickAddContext {
  units: QuickAddUnitRef[];
  origins: { id: string; code: string }[];
  qualities: { sort_order?: number | null }[];
  packagingTypes: { sort_order?: number | null }[];
}

export interface CatalogQuickAddDialogProps {
  kind: CatalogQuickAddKind | null;
  onClose: () => void;
  context: CatalogQuickAddContext;
  /** يُستدعى بالصف المُدرج (أو المُحدَّث في وضع التعديل) كما أعادته القاعدة. */
  onCreated: (kind: CatalogQuickAddKind, row: Record<string, any>) => void;
  /**
   * وضع التعديل لوحدة قياس قائمة (kind = "unit"). النموذج نفسه في نموذج الصنف وفي
   * شاشة الوحدات، فيظهر النوع والتحويل «1 وحدة = س وحدة مرجعية» عند التعديل أيضاً.
   */
  editingUnit?: QuickAddUnitRef | null;
}

/* ─────────────────────────────────────────────────────────── metadata ── */

const KIND_META: Record<
  CatalogQuickAddKind,
  {
    title: string;
    subtitle: string;
    nameLabel: string;
    placeholder: string;
    icon: typeof Tag;
    tone: string;
    table: string;
  }
> = {
  category: {
    title: "إضافة مجموعة أو تصنيف",
    subtitle: "رتّب أصنافك في مجموعات تسهّل البحث والتقارير",
    nameLabel: "اسم المجموعة أو التصنيف",
    placeholder: "مثال: مواد غذائية، منظفات، مشروبات",
    icon: Layers,
    tone: "from-violet-500/20 to-fuchsia-500/10 text-violet-600 dark:text-violet-300 ring-violet-500/25",
    table: "categories",
  },
  brand: {
    title: "إضافة علامة تجارية",
    subtitle: "اسم الشركة أو الماركة المصنّعة للصنف",
    nameLabel: "اسم العلامة التجارية",
    placeholder: "مثال: المراعي، نادك",
    icon: Bookmark,
    tone: "from-sky-500/20 to-cyan-500/10 text-sky-600 dark:text-sky-300 ring-sky-500/25",
    table: "brands",
  },
  unit: {
    title: "إضافة وحدة قياس",
    subtitle: "حدّد اسم الوحدة ونوعها، ويتولى النظام التحويل",
    nameLabel: "اسم الوحدة",
    placeholder: "مثال: كرتون، طن، لتر",
    icon: Scale,
    tone: "from-emerald-500/20 to-teal-500/10 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25",
    table: "units",
  },
  origin: {
    title: "إضافة بلد منشأ",
    subtitle: "اختر البلد من القائمة ليُضاف إلى بلدان المنشأ",
    nameLabel: "البلد",
    placeholder: "اختر البلد",
    icon: Globe2,
    tone: "from-amber-500/20 to-orange-500/10 text-amber-600 dark:text-amber-300 ring-amber-500/25",
    table: "countries_of_origin",
  },
  quality: {
    title: "إضافة درجة جودة",
    subtitle: "تُرتَّب الدرجات حسب ترتيب إضافتها",
    nameLabel: "اسم درجة الجودة",
    placeholder: "مثال: ممتاز، درجة أولى",
    icon: Award,
    tone: "from-rose-500/20 to-pink-500/10 text-rose-600 dark:text-rose-300 ring-rose-500/25",
    table: "quality_grades",
  },
  packagingType: {
    title: "إضافة نوع عبوة",
    subtitle: "شكل تغليف الصنف عند التخزين أو البيع",
    nameLabel: "اسم نوع العبوة",
    placeholder: "مثال: كيس، كرتون، جالون",
    icon: Package,
    tone: "from-orange-500/20 to-amber-500/10 text-orange-600 dark:text-orange-300 ring-orange-500/25",
    table: "packaging_types",
  },
};

export const UNIT_DIMENSIONS: {
  id: UnitDimension;
  label: string;
  examples: string;
  icon: typeof Tag;
  standard: boolean;
}[] = [
  { id: "PACKAGING", label: "عبوة", examples: "كرتون، كيس، علبة", icon: Package, standard: false },
  { id: "COUNT", label: "عدد", examples: "حبة، دستة، طقم", icon: Hash, standard: true },
  { id: "MASS", label: "وزن", examples: "كيلوجرام، جرام، طن", icon: Scale, standard: true },
  { id: "VOLUME", label: "حجم", examples: "لتر، مليلتر، جالون", icon: Droplets, standard: true },
  { id: "LENGTH", label: "طول", examples: "متر، سنتيمتر", icon: Ruler, standard: true },
  { id: "AREA", label: "مساحة", examples: "متر مربع", icon: Square, standard: true },
  { id: "TIME", label: "زمن", examples: "ساعة، يوم", icon: Clock, standard: true },
  { id: "CUSTOM", label: "مخصصة", examples: "ربطة، حزمة، طبق", icon: Sparkles, standard: false },
];

const DIMENSION_EXPLANATION: Record<UnitDimension, string> = {
  PACKAGING:
    "العبوة تحتوي كمية تختلف من صنف لآخر: كرتون العصير قد يحوي 24 حبة وكرتون الحليب 12. لذلك لا يُكتب محتواها هنا، بل داخل كل صنف في قسم «وحدات البيع والشراء».",
  CUSTOM:
    "وحدة خاصة لا تنتمي لوزن أو حجم أو عدد قياسي. تحويلها يُكتب لكل صنف على حدة مع بيان مختصر، مثل: الربطة = 10 حبات.",
  COUNT: "وحدة عدّ ثابتة لكل الأصناف، تتحول تلقائيًا إلى وحدات العد الأخرى.",
  MASS: "وحدة وزن ثابتة لكل الأصناف، تتحول تلقائيًا إلى وحدات الوزن الأخرى.",
  VOLUME: "وحدة حجم ثابتة لكل الأصناف، تتحول تلقائيًا إلى وحدات الحجم الأخرى.",
  LENGTH: "وحدة طول ثابتة لكل الأصناف، تتحول تلقائيًا إلى وحدات الطول الأخرى.",
  AREA: "وحدة مساحة ثابتة لكل الأصناف، تتحول تلقائيًا إلى وحدات المساحة الأخرى.",
  TIME: "وحدة زمن ثابتة لكل الأصناف، تتحول تلقائيًا إلى وحدات الزمن الأخرى.",
};

export function unitDimensionLabel(code?: string | null): string {
  return UNIT_DIMENSIONS.find((d) => d.id === code)?.label ?? "مخصصة";
}

/** رمز داخلي فريد للأعمدة الإلزامية التي لا يحتاج المستخدم رؤيتها. */
function internalCode(prefix: string, max = 20): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `${prefix}-${stamp}${rand}`.slice(0, max);
}

const unitLabel = (u: QuickAddUnitRef) => u.name_ar || u.name;

/** يحوّل معاملاً مرجعياً إلى رقم مقروء دون أصفار زائدة (12.000000 ← 12). */
function cleanNumber(value: number): number {
  return Number(value.toPrecision(12));
}

/**
 * وصف تحويل الوحدة بالنسبة للوحدة المرجعية في نوعها (المعامل 1)، مثل «1 دستة = 12 حبة».
 * يُستخدم في شاشة الوحدات ونموذج التعديل. يعيد null للعبوات والوحدات المخصصة.
 */
export function describeUnitConversion(
  unit: QuickAddUnitRef,
  all: QuickAddUnitRef[],
): string | null {
  const factor = Number(unit.factor_to_reference);
  if (!unit.dimension_code || !(factor > 0)) return null;
  const peers = all.filter(
    (u) => u.dimension_code === unit.dimension_code && Number(u.factor_to_reference) > 0,
  );
  const reference =
    peers.find((u) => Number(u.factor_to_reference) === 1) ??
    [...peers].sort((a, b) => Number(a.factor_to_reference) - Number(b.factor_to_reference))[0];
  if (!reference || reference.id === unit.id) return "وحدة مرجعية";
  const ratio = cleanNumber(factor / Number(reference.factor_to_reference));
  return `1 ${unitLabel(unit)} = ${toSystemDigits(String(ratio))} ${unitLabel(reference)}`;
}

/* ────────────────────────────────────────────────────────── component ── */

export function CatalogQuickAddDialog({
  kind,
  onClose,
  context,
  onCreated,
  editingUnit = null,
}: CatalogQuickAddDialogProps) {
  const open = kind !== null;
  const isEdit = kind === "unit" && Boolean(editingUnit?.id);
  const baseMeta = kind ? KIND_META[kind] : KIND_META.category;
  const meta = isEdit
    ? {
        ...baseMeta,
        title: "تعديل وحدة القياس",
        subtitle: "عدّل الاسم والنوع وكم تساوي الوحدة",
      }
    : baseMeta;
  const Icon = meta.icon;

  const formRef = useRef<HTMLFormElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState("");
  const [dimension, setDimension] = useState<UnitDimension>("PACKAGING");
  const [refUnitId, setRefUnitId] = useState("");
  const [factor, setFactor] = useState<number | null>(null);
  /**
   * وحدة مرجعية جديدة تُضاف مع هذه الوحدة عندما لا تكون المرجع المطلوب في القائمة:
   * «1 الوحدة = factor × newRef» و«1 newRef = newRef.factor × refUnit».
   */
  const [newRef, setNewRef] = useState<{ name: string; factor: number | null } | null>(null);
  /** اسم الوحدة المرجعية الجديدة إن حُفظت فعلاً، حتى لا تُكرَّر عند إعادة المحاولة. */
  const savedNewRefRef = useRef<string | null>(null);
  const [countryCode, setCountryCode] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (isEdit && editingUnit) {
      const dim = (UNIT_DIMENSIONS.find((d) => d.id === editingUnit.dimension_code)?.id ??
        "CUSTOM") as UnitDimension;
      setName(editingUnit.name_ar || editingUnit.name || "");
      setDimension(dim);
      // التحويل الحالي يُعرض بالنسبة للوحدة المرجعية (أو أصغر وحدة) من النوع نفسه.
      const own = Number(editingUnit.factor_to_reference);
      const peers = context.units
        .filter(
          (u) =>
            u.id !== editingUnit.id &&
            u.dimension_code === dim &&
            Number(u.factor_to_reference) > 0,
        )
        .sort((a, b) => Number(a.factor_to_reference) - Number(b.factor_to_reference));
      const ref = peers.find((u) => Number(u.factor_to_reference) === 1) ?? peers[0];
      setRefUnitId(ref?.id ?? "");
      setFactor(ref && own > 0 ? cleanNumber(own / Number(ref.factor_to_reference)) : null);
      setCountryCode("");
      setNewRef(null);
      savedNewRefRef.current = null;
      setSaving(false);
      const raf = requestAnimationFrame(() => nameRef.current?.focus());
      return () => cancelAnimationFrame(raf);
    }
    setName("");
    setDimension("PACKAGING");
    setRefUnitId("");
    setFactor(null);
    setCountryCode("");
    setNewRef(null);
    savedNewRefRef.current = null;
    setSaving(false);
    const raf = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, editingUnit?.id]);

  useEffect(() => {
    if (!open || !formRef.current) return;
    return attachFormNavigation(formRef.current);
  }, [open, kind]);

  const dimensionMeta = UNIT_DIMENSIONS.find((d) => d.id === dimension)!;
  /** وحدات موجودة من النوع نفسه ولها معامل مرجعي — نعرّف الجديدة بالنسبة لها. */
  const sameDimensionUnits = useMemo(
    () =>
      context.units.filter(
        (u) =>
          u.id !== editingUnit?.id &&
          u.dimension_code === dimension &&
          u.factor_to_reference != null &&
          Number(u.factor_to_reference) > 0,
      ),
    [context.units, dimension, editingUnit?.id],
  );
  const isFirstOfDimension = dimensionMeta.standard && sameDimensionUnits.length === 0;

  useEffect(() => {
    if (!dimensionMeta.standard) return;
    setRefUnitId((current) =>
      sameDimensionUnits.some((u) => u.id === current)
        ? current
        : (sameDimensionUnits[0]?.id ?? ""),
    );
  }, [dimensionMeta.standard, sameDimensionUnits]);

  const refUnit = sameDimensionUnits.find((u) => u.id === refUnitId);
  const computedFactor = !dimensionMeta.standard
    ? null
    : isFirstOfDimension
      ? isEdit && Number(editingUnit?.factor_to_reference) > 0
        ? Number(editingUnit?.factor_to_reference)
        : 1
      : newRef
        ? refUnit && factor && factor > 0 && newRef.factor && newRef.factor > 0
          ? Number(refUnit.factor_to_reference) * newRef.factor * factor
          : null
        : refUnit && factor && factor > 0
          ? Number(refUnit.factor_to_reference) * factor
          : null;
  const newRefName = newRef?.name.trim() ?? "";
  const newRefFactor =
    newRef && refUnit && newRef.factor && newRef.factor > 0
      ? Number(refUnit.factor_to_reference) * newRef.factor
      : null;

  const usedCountryCodes = useMemo(
    () => new Set(context.origins.map((o) => String(o.code).toUpperCase())),
    [context.origins],
  );
  const selectedCountry = COUNTRIES.find((c) => c.code === countryCode);
  const trimmedName = kind === "origin" ? (selectedCountry?.nameAr ?? "") : name.trim();

  const canSave =
    !saving &&
    trimmedName.length > 0 &&
    (kind !== "packagingType" || trimmedName.length <= 60) &&
    (kind !== "unit" || !dimensionMeta.standard || computedFactor != null) &&
    (kind !== "unit" || !newRef || (newRefName.length > 0 && newRefFactor != null));

  async function save() {
    if (!kind || saving) return;
    if (!trimmedName) {
      toast.error(kind === "origin" ? "اختر البلد أولًا" : "أدخل الاسم أولًا");
      (kind === "origin" ? null : nameRef.current)?.focus();
      return;
    }
    if (kind === "unit" && dimensionMeta.standard && computedFactor == null) {
      toast.error("حدد كم تساوي هذه الوحدة من الوحدة المرجعية");
      return;
    }
    if (kind === "unit" && newRef && (!newRefName || newRefFactor == null)) {
      toast.error("أكمل اسم الوحدة المرجعية الجديدة وكم تساوي");
      return;
    }
    if (
      kind === "unit" &&
      newRef &&
      savedNewRefRef.current !== newRefName &&
      context.units.some((u) => (u.name_ar || u.name) === newRefName || u.name === newRefName)
    ) {
      toast.error(`الوحدة «${newRefName}» موجودة مسبقًا، اخترها من القائمة`);
      return;
    }
    if (kind === "packagingType" && trimmedName.length > 60) {
      toast.error("يجب ألا يتجاوز اسم نوع العبوة 60 حرفًا");
      return;
    }

    let payload: Record<string, unknown>;
    switch (kind) {
      case "unit":
        payload = {
          name: trimmedName,
          name_ar: trimmedName,
          short_name: trimmedName,
          dimension_code: dimension,
          factor_to_reference: dimensionMeta.standard ? computedFactor : null,
        };
        break;
      case "origin":
        payload = {
          code: selectedCountry!.code.toUpperCase(),
          name: selectedCountry!.nameEn,
          name_ar: selectedCountry!.nameAr,
        };
        break;
      case "quality":
        payload = {
          code: internalCode("Q", 30),
          name: trimmedName,
          name_ar: trimmedName,
          sort_order: Math.max(0, ...context.qualities.map((q) => Number(q.sort_order ?? 0))) + 1,
        };
        break;
      case "packagingType":
        payload = {
          code: internalCode("PKG"),
          name_ar: trimmedName,
          name_en: null,
          is_active: true,
          sort_order:
            Math.max(0, ...context.packagingTypes.map((p) => Number(p.sort_order ?? 0))) + 1,
        };
        break;
      default:
        payload = { name: trimmedName, name_ar: trimmedName };
    }

    setSaving(true);
    try {
      const table = KIND_META[kind].table;
      // الوحدة المرجعية الجديدة تُحفظ أولاً، ثم تُعرَّف هذه الوحدة بالنسبة لها.
      if (
        kind === "unit" &&
        newRef &&
        dimensionMeta.standard &&
        newRefFactor != null &&
        savedNewRefRef.current !== newRefName
      ) {
        const { data: refRow, error: refError } = await (supabase as any)
          .from("units")
          .insert({
            name: newRefName,
            name_ar: newRefName,
            short_name: newRefName,
            dimension_code: dimension,
            factor_to_reference: newRefFactor,
          })
          .select("*")
          .single();
        if (refError) throw refError;
        savedNewRefRef.current = newRefName;
        onCreated("unit", refRow as Record<string, any>);
      }
      if (isEdit && editingUnit) {
        // لا يُغيَّر الاسم اللاتيني أو الرمز المختصر المستخدم في الطباعة إلا إذا كانا
        // مطابقين للاسم العربي القديم (أي مولّدين تلقائياً).
        const oldLabel = editingUnit.name_ar || editingUnit.name;
        payload = {
          name_ar: trimmedName,
          dimension_code: dimension,
          factor_to_reference: dimensionMeta.standard ? computedFactor : null,
          ...(editingUnit.name === oldLabel ? { name: trimmedName } : {}),
          ...(editingUnit.short_name === oldLabel ? { short_name: trimmedName } : {}),
        };
      }
      const writer = (supabase as any).from(table);
      let { data, error } = await (
        isEdit && editingUnit
          ? writer.update(payload).eq("id", editingUnit.id)
          : writer.insert(payload)
      )
        .select("*")
        .single();
      // قواعد قديمة بلا أعمدة نوع الوحدة: نحفظ الوحدة بدونها بدل أن يفشل الحفظ.
      if (
        error &&
        kind === "unit" &&
        /dimension_code|factor_to_reference|42703/.test(String(error.message ?? error.code))
      ) {
        const { dimension_code: _d, factor_to_reference: _f, ...legacy } = payload;
        const legacyWriter = (supabase as any).from(table);
        ({ data, error } = await (
          isEdit && editingUnit
            ? legacyWriter.update(legacy).eq("id", editingUnit.id)
            : legacyWriter.insert(legacy)
        )
          .select("*")
          .single());
      }
      if (error) throw error;
      onCreated(kind, data as Record<string, any>);
      toast.success(isEdit ? "تم تحديث الوحدة" : "تمت الإضافة واختيار العنصر في النموذج");
      onClose();
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (e?.code === "23505" || /duplicate|unique/i.test(e?.message ?? "")) {
        toast.error(
          kind === "origin" ? "هذا البلد مضاف مسبقًا" : "هذا الاسم موجود مسبقًا، اختره من القائمة",
        );
      } else if (e?.code === "42501" || /permission|row-level security/i.test(e?.message ?? "")) {
        toast.error("لا تملك صلاحية إضافة هذا العنصر");
      } else {
        toast.error("تعذرت الإضافة. تحقق من الاتصال ثم أعد المحاولة");
      }
    } finally {
      setSaving(false);
    }
  }

  const footer = (
    <div className="flex w-full items-center gap-2">
      <button
        type="submit"
        form="catalog-quick-add-form"
        data-form-nav=""
        disabled={!canSave}
        className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-foreground text-xs font-bold text-background shadow-lg shadow-foreground/15 transition hover:opacity-95 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
      >
        {saving ? (
          <Loader2 className="size-4 animate-spin text-primary" />
        ) : (
          <Check className="size-4 text-primary" />
        )}
        <span>{saving ? "جارٍ الحفظ..." : isEdit ? "حفظ التعديل" : "إضافة واختيار"}</span>
        <kbd className="ms-1 hidden rounded-md border border-background/25 px-1.5 py-0.5 font-sans text-[10px] font-semibold opacity-70 sm:inline">
          Ctrl + Enter
        </kbd>
      </button>
      <button
        type="button"
        onClick={onClose}
        disabled={saving}
        className="flex h-12 items-center justify-center rounded-2xl bg-muted/80 px-5 text-xs font-bold text-muted-foreground transition hover:text-foreground active:scale-[0.98] sm:px-6 sm:text-sm"
      >
        إلغاء
      </button>
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      size={kind === "unit" ? "md" : "sm"}
      dismissible={!saving}
      footer={footer}
      title={
        <span className="flex items-center gap-3">
          <span
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-full bg-gradient-to-br ring-1 shadow-sm",
              meta.tone,
            )}
          >
            <Icon className="size-5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-base font-black tracking-tight">{meta.title}</span>
            <span className="mt-0.5 block truncate text-[11px] font-medium text-muted-foreground">
              {meta.subtitle}
            </span>
          </span>
        </span>
      }
    >
      <div dir="rtl">
        <form
          id="catalog-quick-add-form"
          ref={formRef}
          data-form-nav-scope=""
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void save();
          }}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void save();
            }
          }}
          className="space-y-4"
        >
          {kind === "origin" ? (
            <Field label={meta.nameLabel} required>
              <FormCombobox
                title={meta.nameLabel}
                value={countryCode}
                onChange={setCountryCode}
                placeholder={meta.placeholder}
                searchPlaceholder="ابحث باسم البلد"
                emptyText="لا يوجد بلد بهذا الاسم"
                clearable={false}
                icon={<Globe2 className="size-4" />}
                lang="ar"
                options={COUNTRIES.map((c) => ({
                  id: c.code,
                  label: `${c.flag} ${c.nameAr}`,
                  disabled: usedCountryCodes.has(c.code.toUpperCase()),
                  sublabel: usedCountryCodes.has(c.code.toUpperCase()) ? "مضاف مسبقًا" : null,
                }))}
                className="h-12"
              />
            </Field>
          ) : (
            <Field
              label={meta.nameLabel}
              required
              hint={
                kind === "packagingType"
                  ? `${toSystemDigits(String(name.trim().length))} / ${toSystemDigits("60")}`
                  : undefined
              }
            >
              <div className="relative">
                <Icon className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  ref={nameRef}
                  data-form-nav=""
                  dir="rtl"
                  value={name}
                  maxLength={kind === "packagingType" ? 60 : 120}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={meta.placeholder}
                  aria-label={meta.nameLabel}
                  className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 ps-11 pe-4 text-sm font-semibold transition placeholder:font-normal placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                />
              </div>
            </Field>
          )}

          {kind === "unit" && (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-foreground">نوع الوحدة</span>
                  <span className="text-[10px] text-muted-foreground">يحدد طريقة التحويل</span>
                </div>
                <div
                  role="radiogroup"
                  aria-label="نوع الوحدة"
                  className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                >
                  {UNIT_DIMENSIONS.map((d) => {
                    const selected = d.id === dimension;
                    const DIcon = d.icon;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-form-nav=""
                        onClick={() => setDimension(d.id)}
                        className={cn(
                          "group relative flex min-h-[4.25rem] flex-col items-start justify-center gap-1 rounded-2xl border px-3 py-2 text-start transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                          selected
                            ? "border-primary/60 bg-primary/[0.07] shadow-sm shadow-primary/10"
                            : "border-border/70 bg-surface/60 hover:border-primary/30 hover:bg-surface",
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "grid size-6 place-items-center rounded-full transition",
                              selected
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-muted-foreground",
                            )}
                          >
                            <DIcon className="size-3.5" />
                          </span>
                          <span
                            className={cn(
                              "text-xs font-black",
                              selected ? "text-primary" : "text-foreground",
                            )}
                          >
                            {d.label}
                          </span>
                        </span>
                        <span className="line-clamp-1 text-[10px] text-muted-foreground">
                          {d.examples}
                        </span>
                        {selected && (
                          <Check className="absolute end-2 top-2 size-3.5 text-primary" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex gap-2.5 rounded-2xl border border-border/60 bg-muted/25 p-3 text-[11px] leading-5 text-muted-foreground">
                <Info className="mt-0.5 size-4 shrink-0 text-primary" />
                <p>{DIMENSION_EXPLANATION[dimension]}</p>
              </div>

              {dimensionMeta.standard &&
                (isFirstOfDimension ? (
                  <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.07] p-3 text-[11px] leading-5 text-emerald-700 dark:text-emerald-300">
                    {isEdit
                      ? `هذه الوحدة هي المرجع الوحيد لنوع «${dimensionMeta.label}»، وتُحسب بها بقية وحداته.`
                      : `هذه أول وحدة من نوع «${dimensionMeta.label}»، وستُعتمد وحدةً مرجعية تُحسب بها وحدات هذا النوع التي تضيفها لاحقًا.`}
                  </div>
                ) : (
                  <div className="space-y-2 rounded-2xl border border-primary/20 bg-primary/[0.04] p-3">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <ArrowLeftRight className="size-3.5 text-primary" />
                      كم تساوي هذه الوحدة؟
                    </span>
                    <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2">
                      <span className="whitespace-nowrap rounded-xl bg-background px-3 py-2.5 text-xs font-bold text-foreground ring-1 ring-border/70">
                        {toSystemDigits("1")} {name.trim() || "الوحدة"} =
                      </span>
                      <QuantityInput
                        value={factor}
                        onValueChange={setFactor}
                        decimals={6}
                        min={0.000001}
                        data-form-nav=""
                        placeholder="الكمية"
                        aria-label="كم تساوي هذه الوحدة"
                        className="h-11 rounded-xl"
                      />
                      {newRef ? (
                        <input
                          value={newRef.name}
                          onChange={(e) => setNewRef({ ...newRef, name: e.target.value })}
                          placeholder="اسم الوحدة المرجعية"
                          aria-label="اسم الوحدة المرجعية الجديدة"
                          data-form-nav=""
                          className="h-11 w-full min-w-0 rounded-xl border border-primary/40 bg-background px-3 text-xs font-bold text-foreground outline-none focus:border-primary"
                        />
                      ) : (
                        <FormCombobox
                          title="الوحدة المرجعية"
                          value={refUnitId}
                          onChange={setRefUnitId}
                          clearable={false}
                          lang="ar"
                          placeholder="اختر الوحدة"
                          searchPlaceholder="ابحث عن وحدة"
                          emptyText="لا توجد وحدة من هذا النوع"
                          options={sameDimensionUnits.map((u) => ({
                            id: u.id,
                            label: unitLabel(u),
                            sublabel: describeUnitConversion(u, context.units),
                          }))}
                          createAction={{
                            label: (q) =>
                              q ? `إضافة «${q}» كوحدة مرجعية جديدة` : "إضافة وحدة مرجعية جديدة",
                            onCreate: (q) => setNewRef({ name: q, factor: null }),
                          }}
                          className="h-11"
                        />
                      )}
                    </div>
                    {newRef && (
                      <div className="space-y-1.5 rounded-xl border border-dashed border-primary/30 bg-background/60 p-2">
                        <div className="flex items-center justify-between text-[11px] font-bold text-foreground">
                          <span>وحدة مرجعية جديدة: كم تساوي؟</span>
                          <button
                            type="button"
                            onClick={() => setNewRef(null)}
                            className="cursor-pointer text-[10px] font-semibold text-muted-foreground hover:text-foreground"
                          >
                            إلغاء والاختيار من القائمة
                          </button>
                        </div>
                        <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2">
                          <span className="whitespace-nowrap rounded-xl bg-muted/40 px-3 py-2.5 text-xs font-bold text-foreground">
                            {toSystemDigits("1")} {newRefName || "المرجعية"} =
                          </span>
                          <QuantityInput
                            value={newRef.factor}
                            onValueChange={(v) => setNewRef({ ...newRef, factor: v })}
                            decimals={6}
                            min={0.000001}
                            data-form-nav=""
                            placeholder="الكمية"
                            aria-label="كم تساوي الوحدة المرجعية الجديدة"
                            className="h-10 rounded-xl"
                          />
                          <FormCombobox
                            title="تساوي من"
                            value={refUnitId}
                            onChange={setRefUnitId}
                            clearable={false}
                            lang="ar"
                            placeholder="اختر الوحدة"
                            searchPlaceholder="ابحث عن وحدة"
                            emptyText="لا توجد وحدة من هذا النوع"
                            options={sameDimensionUnits.map((u) => ({
                              id: u.id,
                              label: unitLabel(u),
                              sublabel: describeUnitConversion(u, context.units),
                            }))}
                            className="h-10"
                          />
                        </div>
                        <p className="text-[10px] text-muted-foreground">
                          تُضاف الوحدتان معًا عند الحفظ، وتظهر الجديدة في قائمة الوحدات.
                        </p>
                      </div>
                    )}
                    <p className="text-[10px] text-muted-foreground">
                      {dimension === "COUNT"
                        ? "مثال: 1 دستة = 12 حبة، 1 طقم = 6 حبات. وحدة العدد تُعرَّف بعدد الحبات التي تساويها."
                        : "مثال: 1 طن = 1000 كيلوجرام. يستخدم النظام هذا الرقم لتحويل الكميات تلقائيًا."}
                    </p>
                    {isEdit && (
                      <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        تغيير التحويل يطبَّق على الأصناف الجديدة فقط؛ تحويلات الأصناف الحالية محفوظة
                        داخل كل صنف.
                      </p>
                    )}
                  </div>
                ))}
            </>
          )}

          {/* معاينة حيّة لما سيُضاف */}
          <Preview>
            {trimmedName ? (
              <>
                <span className="font-black text-foreground">{trimmedName}</span>
                {kind === "unit" && (
                  <>
                    <Dot />
                    <span>{dimensionMeta.label}</span>
                    {dimensionMeta.standard && !isFirstOfDimension && refUnit && factor ? (
                      <>
                        <Dot />
                        <span dir="rtl">
                          {toSystemDigits("1")} {trimmedName} = {toSystemDigits(String(factor))}{" "}
                          {newRef ? newRefName || "المرجعية" : unitLabel(refUnit)}
                        </span>
                      </>
                    ) : null}
                  </>
                )}
              </>
            ) : (
              <span>ستظهر هنا معاينة العنصر قبل إضافته</span>
            )}
          </Preview>
        </form>
      </div>
    </Modal>
  );
}

function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-foreground">
          {label} {required && <span className="text-rose-500">*</span>}
        </span>
        {hint && <span className="text-[10px] tabular-nums text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Preview({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-2xl border border-dashed border-border/80 bg-surface/50 px-3.5 py-2.5 text-[11px] text-muted-foreground">
      <Sparkles className="size-3.5 shrink-0 text-primary" />
      {children}
    </div>
  );
}

function Dot() {
  return <span className="size-1 rounded-full bg-muted-foreground/40" />;
}
