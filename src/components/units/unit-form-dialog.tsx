"use client";

/**
 * UnitFormDialog — النموذج الموحّد لوحدات القياس.
 *
 * يُفتح من شاشة «وحدات القياس» ومن نموذج الصنف، ويفصل بوضوح بين ثلاث طرق:
 *   1. من كتالوج النظام: الوحدات المعيارية مضافة مسبقًا وغير مفعّلة؛ تُفعَّل بنقرة.
 *   2. مبنية على مرجع: وحدة جديدة بمعامل ثابت «1 شوال = 50 كيلوجرام»، ويحسب النظام
 *      معاملها إلى الوحدة المرجعية للنوع (جرام) تلقائيًا.
 *   3. تعبئة أو مخصصة: كرتون، ربطة… بلا معامل عام؛ محتواها يُحدَّد داخل كل صنف.
 *
 * الوحدات المرجعية يضعها النظام (واحدة لكل نوع) ولا يُنشئها المستخدم، حتى لا
 * يتعدد «المرجع» في النوع الواحد. الوحدة النظامية تقبل تعديل الاسم والرمز فقط.
 * يكشف النموذج التكرار قبل الحفظ: الاسم نفسه، الرمز نفسه، أو وحدة تساويها تمامًا.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Library,
  Loader2,
  Lock,
  Package,
  Power,
  Scale,
  Search,
  Sparkles,
  Workflow,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/components/ui/sonner";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/ui/status-badge";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { QuantityInput } from "@/components/ui/quantity-input";
import { FormCombobox } from "@/components/products/product-form-combobox";
import {
  UNIT_DIMENSION_META,
  UNIT_DIMENSION_ORDER,
  type UnitDimensionCode,
} from "@/components/products/unit-dimensions";
import { attachFormNavigation } from "@/lib/keyboard/form-navigation";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  STANDARD_DIMENSIONS,
  UNIT_ROLE_META,
  UNITS_QUERY_KEY,
  cleanFactor,
  describeUnitAgainstReference,
  dimensionOf,
  explainUnitError,
  fetchUnitsRegistry,
  invalidateUnitQueries,
  findUnitConflicts,
  isStandardDimension,
  isUnitActive,
  normalizeUnitText,
  referenceUnitOf,
  setUnitsActive,
  unitLabel,
  unitRole,
  writeUnit,
  type UnitRecord,
} from "@/lib/units/unit-registry";

export type UnitFormMode = "catalog" | "derived" | "packaging";

export interface UnitFormDialogProps {
  open: boolean;
  onClose: () => void;
  /** وحدة للتعديل؛ بدونها يعمل النموذج للإضافة والتفعيل. */
  editing?: UnitRecord | null;
  initialMode?: UnitFormMode;
  initialDimension?: UnitDimensionCode | null;
  /** عدد الأصناف التي تستخدم الوحدة المعدَّلة (يقفل تغيير النوع عند الاستخدام). */
  usage?: number;
  /**
   * وضع الاختيار من نموذج الصنف: تفعيل وحدة أو إنشاؤها يختارها في الحقل ويغلق النموذج.
   */
  pickMode?: boolean;
  onSaved?: (unit: UnitRecord) => void;
}

const inputClass =
  "h-11 w-full rounded-xl border border-border/80 bg-surface/80 px-3 text-sm font-semibold transition placeholder:font-normal placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60";

export function UnitFormDialog({
  open,
  onClose,
  editing = null,
  initialMode,
  initialDimension = null,
  usage = 0,
  pickMode = false,
  onSaved,
}: UnitFormDialogProps) {
  const { lang } = useI18n();
  const ar = lang !== "en";
  const tr = (arText: string, enText: string) => (ar ? arText : enText);
  const qc = useQueryClient();

  const { data: units = [], isLoading } = useQuery({
    queryKey: UNITS_QUERY_KEY,
    queryFn: fetchUnitsRegistry,
    enabled: open,
    staleTime: 30_000,
  });

  const isEdit = Boolean(editing?.id);
  const editingRole = editing ? unitRole(editing) : null;
  const systemLocked = Boolean(editing?.is_system);

  const [mode, setMode] = useState<UnitFormMode>("catalog");
  const [dimension, setDimension] = useState<UnitDimensionCode>("MASS");
  const [nameAr, setNameAr] = useState("");
  const [nameLatin, setNameLatin] = useState("");
  const [shortName, setShortName] = useState("");
  const [quantity, setQuantity] = useState<number | null>(null);
  const [relativeToId, setRelativeToId] = useState("");
  const [baseEligible, setBaseEligible] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogDimension, setCatalogDimension] = useState<UnitDimensionCode | "ALL">("ALL");
  const formRef = useRef<HTMLFormElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  /* ── تهيئة عند الفتح ─────────────────────────────────────────────── */
  useEffect(() => {
    if (!open) return;
    setSaving(false);
    setActivatingId(null);
    setCatalogQuery("");
    if (editing) {
      const dim = dimensionOf(editing);
      const role = unitRole(editing);
      setMode(role === "packaging" || role === "custom" ? "packaging" : "derived");
      setDimension(dim);
      setNameAr(editing.name_ar || editing.name || "");
      setNameLatin(editing.name && editing.name !== editing.name_ar ? editing.name : "");
      setShortName(editing.short_name || "");
      setBaseEligible(editing.is_base_eligible !== false && isStandardDimension(dim));
      setRelativeToId("");
      setQuantity(null);
      setCatalogDimension("ALL");
    } else {
      const dim = initialDimension ?? "MASS";
      setMode(initialMode ?? "catalog");
      setDimension(
        initialMode === "packaging"
          ? isStandardDimension(dim)
            ? "PACKAGING"
            : dim
          : isStandardDimension(dim)
            ? dim
            : "MASS",
      );
      setCatalogDimension(initialDimension ?? "ALL");
      setNameAr("");
      setNameLatin("");
      setShortName("");
      setQuantity(null);
      setRelativeToId("");
      setBaseEligible(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  useEffect(() => {
    if (!open || mode === "catalog") return;
    const raf = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open, mode]);

  useEffect(() => {
    if (!open || !formRef.current || mode === "catalog") return;
    return attachFormNavigation(formRef.current);
  }, [open, mode]);

  /* ── الوحدات القابلة لأن تُبنى عليها الوحدة ─────────────────────── */
  const reference = useMemo(() => referenceUnitOf(dimension, units), [dimension, units]);
  const relativeCandidates = useMemo(
    () =>
      units.filter(
        (u) =>
          u.id !== editing?.id &&
          u.dimension_code === dimension &&
          Number(u.factor_to_reference) > 0,
      ),
    [units, dimension, editing?.id],
  );

  // الوحدة التي يُكتب بها التحويل: المرجع افتراضيًا، أو أقرب وحدة عند التعديل.
  useEffect(() => {
    if (!open || mode !== "derived") return;
    setRelativeToId((current) => {
      if (relativeCandidates.some((u) => u.id === current)) return current;
      return reference && reference.id !== editing?.id
        ? reference.id
        : (relativeCandidates[0]?.id ?? "");
    });
  }, [open, mode, relativeCandidates, reference, editing?.id]);

  // عند التعديل: اعرض التحويل الحالي بالنسبة للوحدة المختارة.
  const initialisedQuantity = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      initialisedQuantity.current = null;
      return;
    }
    if (!editing || mode !== "derived" || !relativeToId) return;
    if (initialisedQuantity.current === editing.id) return;
    const rel = relativeCandidates.find((u) => u.id === relativeToId);
    const own = Number(editing.factor_to_reference);
    if (rel && own > 0) {
      setQuantity(cleanFactor(own / Number(rel.factor_to_reference)));
      initialisedQuantity.current = editing.id;
    }
  }, [open, editing, mode, relativeToId, relativeCandidates]);

  const relativeUnit = relativeCandidates.find((u) => u.id === relativeToId);
  const computedFactor =
    mode === "derived" && relativeUnit && quantity && quantity > 0
      ? cleanFactor(Number(relativeUnit.factor_to_reference) * quantity)
      : null;
  const referenceFactor = Number(reference?.factor_to_reference) || 1;

  const trimmedName = nameAr.trim();
  const trimmedShort = shortName.trim();
  const trimmedLatin = nameLatin.trim();

  const conflicts = useMemo(() => {
    if (mode === "catalog" || !trimmedName) return {};
    return findUnitConflicts(
      {
        id: editing?.id,
        name_ar: trimmedName,
        name: trimmedLatin || null,
        short_name: trimmedShort,
        dimension_code: dimension,
        factor_to_reference: mode === "derived" ? computedFactor : null,
      },
      units,
    );
  }, [
    mode,
    trimmedName,
    trimmedLatin,
    trimmedShort,
    dimension,
    computedFactor,
    units,
    editing?.id,
  ]);

  const dimensionLocked = isEdit && (systemLocked || usage > 0);
  const blocking = Boolean(conflicts.sameName || conflicts.sameShort);
  const canSave =
    mode !== "catalog" &&
    !saving &&
    trimmedName.length > 0 &&
    trimmedShort.length > 0 &&
    !blocking &&
    (systemLocked || mode !== "derived" || computedFactor != null);

  /* ── تفعيل من الكتالوج ─────────────────────────────────────────── */
  async function activate(unit: UnitRecord) {
    if (isUnitActive(unit)) {
      if (pickMode) {
        onSaved?.(unit);
        onClose();
      }
      return;
    }
    setActivatingId(unit.id);
    try {
      await setUnitsActive([unit.id], true);
      const next = { ...unit, is_active: true };
      qc.setQueryData<UnitRecord[]>(UNITS_QUERY_KEY, (rows) =>
        rows?.map((row) => (row.id === unit.id ? next : row)),
      );
      invalidateUnitQueries(qc);
      toast.success(tr(`تم تفعيل «${unitLabel(unit)}»`, `Activated "${unitLabel(unit, false)}"`));
      if (pickMode) {
        onSaved?.(next);
        onClose();
      }
    } catch (error) {
      toast.error(explainUnitError(error, ar));
    } finally {
      setActivatingId(null);
    }
  }

  const catalogRows = useMemo(() => {
    const q = normalizeUnitText(catalogQuery);
    return units.filter((u) => {
      if (!u.is_system && u.is_system !== undefined) return false;
      if (catalogDimension !== "ALL" && dimensionOf(u) !== catalogDimension) return false;
      if (!q) return true;
      return [u.name_ar, u.name, u.short_name].some((v) => normalizeUnitText(v).includes(q));
    });
  }, [units, catalogQuery, catalogDimension]);
  const catalogInactive = catalogRows.filter((u) => !isUnitActive(u));

  async function activateAllShown() {
    if (catalogInactive.length === 0) return;
    setActivatingId("__all__");
    try {
      await setUnitsActive(
        catalogInactive.map((u) => u.id),
        true,
      );
      invalidateUnitQueries(qc);
      toast.success(
        tr(
          `تم تفعيل ${toSystemDigits(catalogInactive.length)} وحدة`,
          `Activated ${catalogInactive.length} units`,
        ),
      );
    } catch (error) {
      toast.error(explainUnitError(error, ar));
    } finally {
      setActivatingId(null);
    }
  }

  /* ── حفظ وحدة جديدة أو معدّلة ───────────────────────────────────── */
  async function save() {
    if (!canSave) {
      if (!trimmedName) toast.error(tr("أدخل اسم الوحدة", "Enter the unit name"));
      else if (!trimmedShort) toast.error(tr("أدخل الرمز المختصر", "Enter the short code"));
      else if (blocking) toast.error(tr("عالج التكرار أولاً", "Resolve the duplicate first"));
      else if (mode === "derived" && computedFactor == null)
        toast.error(tr("حدد كم تساوي الوحدة", "Enter what the unit equals"));
      return;
    }
    setSaving(true);
    try {
      let row: Record<string, unknown>;
      if (isEdit && editing && systemLocked) {
        row = { name_ar: trimmedName, short_name: trimmedShort };
      } else {
        const derived = mode === "derived";
        row = {
          name_ar: trimmedName,
          short_name: trimmedShort,
          dimension_code: dimension,
          factor_to_reference: derived ? computedFactor : null,
          is_base_eligible: derived ? baseEligible : false,
        };
        if (isEdit && editing) {
          const oldLabel = editing.name_ar || editing.name;
          if (trimmedLatin) row.name = trimmedLatin;
          else if (editing.name === oldLabel) row.name = trimmedName;
        } else {
          row.name = trimmedLatin || trimmedName;
          row.is_active = true;
          row.sort_order =
            1000 + units.filter((u) => u.dimension_code === dimension && !u.is_system).length + 1;
        }
      }
      const saved = await writeUnit(row, editing?.id);
      invalidateUnitQueries(qc);
      toast.success(
        isEdit
          ? tr("تم تحديث الوحدة", "Unit updated")
          : pickMode
            ? tr("تمت إضافة الوحدة واختيارها", "Unit added and selected")
            : tr("تمت إضافة الوحدة", "Unit added"),
      );
      onSaved?.(saved);
      onClose();
    } catch (error) {
      toast.error(explainUnitError(error, ar));
    } finally {
      setSaving(false);
    }
  }

  /* ── العرض ─────────────────────────────────────────────────────── */
  const dimMeta = UNIT_DIMENSION_META[dimension];
  const title = isEdit
    ? tr("تعديل وحدة القياس", "Edit unit")
    : pickMode
      ? tr("اختيار أو إضافة وحدة قياس", "Pick or add a unit")
      : tr("إضافة وحدة قياس", "Add a unit");
  const subtitle = isEdit
    ? systemLocked
      ? tr("وحدة نظامية: يُعدَّل الاسم والرمز فقط", "System unit: only name and code are editable")
      : tr("عدّل الاسم والرمز والتحويل", "Edit name, code and conversion")
    : tr(
        "فعّل وحدة من النظام أو أنشئ وحدة مبنية على مرجع",
        "Activate a system unit or build one on a reference",
      );

  const footer =
    mode === "catalog" && !isEdit ? (
      <div className="flex w-full items-center gap-2">
        {!pickMode && (
          <button
            type="button"
            onClick={() => void activateAllShown()}
            disabled={catalogInactive.length === 0 || activatingId !== null}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-foreground text-xs font-bold text-background shadow-lg shadow-foreground/15 transition hover:opacity-95 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
          >
            {activatingId === "__all__" ? (
              <Loader2 className="size-4 animate-spin text-primary" />
            ) : (
              <Power className="size-4 text-primary" />
            )}
            <span>
              {tr("تفعيل المعروض", "Activate shown")} ({toSystemDigits(catalogInactive.length)})
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className={cn(
            "flex h-12 items-center justify-center rounded-2xl bg-muted/80 px-6 text-xs font-bold text-muted-foreground transition hover:text-foreground active:scale-[0.98] sm:text-sm",
            pickMode && "flex-1",
          )}
        >
          {tr("إغلاق", "Close")}
        </button>
      </div>
    ) : (
      <div className="flex w-full items-center gap-2">
        <button
          type="submit"
          form="unit-form"
          data-form-nav=""
          disabled={!canSave}
          className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-foreground text-xs font-bold text-background shadow-lg shadow-foreground/15 transition hover:opacity-95 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin text-primary" />
          ) : (
            <Check className="size-4 text-primary" />
          )}
          <span>
            {saving
              ? tr("جارٍ الحفظ...", "Saving...")
              : isEdit
                ? tr("حفظ التعديل", "Save changes")
                : pickMode
                  ? tr("إضافة واختيار", "Add & select")
                  : tr("إضافة الوحدة", "Add unit")}
          </span>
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
          {tr("إلغاء", "Cancel")}
        </button>
      </div>
    );

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      size="lg"
      dismissible={!saving}
      footer={footer}
      title={
        <span className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-500/20 to-teal-500/10 text-emerald-600 shadow-sm ring-1 ring-emerald-500/25 dark:text-emerald-300">
            <Scale className="size-5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-base font-black tracking-tight">{title}</span>
            <span className="mt-0.5 block truncate text-[11px] font-medium text-muted-foreground">
              {subtitle}
            </span>
          </span>
        </span>
      }
    >
      <div dir={ar ? "rtl" : "ltr"} className="space-y-4">
        {!isEdit && (
          <SegmentedTabs<UnitFormMode>
            value={mode}
            onChange={(next) => {
              setMode(next);
              if (next === "packaging" && isStandardDimension(dimension)) setDimension("PACKAGING");
              if (next === "derived" && !isStandardDimension(dimension)) setDimension("MASS");
            }}
            ariaLabel={tr("طريقة الإضافة", "How to add")}
            items={[
              {
                value: "catalog",
                label: tr("من كتالوج النظام", "System catalogue"),
                icon: <Library className="size-3.5" />,
              },
              {
                value: "derived",
                label: tr("مبنية على مرجع", "Built on reference"),
                icon: <Workflow className="size-3.5" />,
              },
              {
                value: "packaging",
                label: tr("تعبئة أو مخصصة", "Packaging / custom"),
                icon: <Package className="size-3.5" />,
              },
            ]}
          />
        )}

        {mode === "catalog" && !isEdit ? (
          <CatalogPicker
            ar={ar}
            loading={isLoading}
            rows={catalogRows}
            all={units}
            query={catalogQuery}
            onQueryChange={setCatalogQuery}
            dimension={catalogDimension}
            onDimensionChange={setCatalogDimension}
            activatingId={activatingId}
            pickMode={pickMode}
            onActivate={(unit) => void activate(unit)}
          />
        ) : (
          <form
            id="unit-form"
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
            {systemLocked && editing && (
              <div className="flex gap-2.5 rounded-2xl border border-sky-500/30 bg-sky-500/[0.07] p-3 text-[11px] leading-5 text-sky-800 dark:text-sky-200">
                <Lock className="mt-0.5 size-4 shrink-0" />
                <p>
                  {tr(
                    "هذه وحدة من كتالوج النظام. نوعها وتحويلها ثابتان حتى تبقى الكميات صحيحة في كل الأصناف؛ يمكنك تعديل الاسم العربي والرمز، أو إلغاء تفعيلها إن لم تكن مستخدمة.",
                    "This is a system unit. Its type and conversion are fixed; you can edit the Arabic name and the code, or deactivate it when unused.",
                  )}
                </p>
              </div>
            )}

            {/* النوع */}
            {!systemLocked && (
              <Section
                title={
                  mode === "derived"
                    ? tr("نوع القياس", "Measurement type")
                    : tr("نوع الوحدة", "Unit kind")
                }
                hint={
                  dimensionLocked
                    ? tr("مقفل: الوحدة مستخدمة في أصناف", "Locked: unit is used by items")
                    : undefined
                }
              >
                <div
                  role="radiogroup"
                  className={cn(
                    "grid gap-2",
                    mode === "derived" ? "grid-cols-3 sm:grid-cols-6" : "grid-cols-2",
                  )}
                >
                  {(mode === "derived"
                    ? STANDARD_DIMENSIONS
                    : (["PACKAGING", "CUSTOM"] as const)
                  ).map((code) => {
                    const meta = UNIT_DIMENSION_META[code];
                    const selected = code === dimension;
                    return (
                      <button
                        key={code}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-form-nav=""
                        disabled={dimensionLocked && !selected}
                        onClick={() => setDimension(code)}
                        className={cn(
                          "relative flex min-h-[3.5rem] flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-2 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-40",
                          selected
                            ? "border-primary/60 bg-primary/[0.07] shadow-sm shadow-primary/10"
                            : "border-border/70 bg-surface/60 hover:border-primary/30",
                        )}
                      >
                        <span
                          className={cn("grid size-7 place-items-center rounded-full", meta.tone)}
                        >
                          {meta.icon("size-3.5")}
                        </span>
                        <span className={cn("text-[11px] font-black", selected && "text-primary")}>
                          {ar ? meta.labelAr : meta.labelEn}
                        </span>
                        {mode !== "derived" && (
                          <span className="line-clamp-1 text-[10px] text-muted-foreground">
                            {meta.hintAr}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </Section>
            )}

            {mode === "derived" && !systemLocked && (
              <div className="flex items-center gap-2.5 rounded-2xl border border-primary/20 bg-primary/[0.04] px-3 py-2.5 text-[11px] text-muted-foreground">
                <span
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-full",
                    dimMeta.tone,
                  )}
                >
                  {dimMeta.icon("size-3.5")}
                </span>
                <p className="min-w-0 flex-1 leading-5">
                  {reference ? (
                    <>
                      {tr("الوحدة المرجعية لنوع", "Reference unit for")}{" "}
                      <b className="text-foreground">{ar ? dimMeta.labelAr : dimMeta.labelEn}</b>:{" "}
                      <b className="text-foreground">
                        {unitLabel(reference, ar)} ({reference.short_name})
                      </b>
                      {" — "}
                      {tr("تُحسب بها كل التحويلات.", "every conversion goes through it.")}
                    </>
                  ) : (
                    tr(
                      "لا توجد وحدة مرجعية لهذا النوع بعد؛ طبّق ترحيل كتالوج الوحدات.",
                      "No reference unit for this type yet; apply the units catalogue migration.",
                    )
                  )}
                </p>
                {reference && !isUnitActive(reference) && (
                  <StatusBadge tone="neutral">{tr("غير مفعّلة", "Inactive")}</StatusBadge>
                )}
              </div>
            )}

            {/* الأسماء */}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={tr("اسم الوحدة", "Unit name")} required>
                <input
                  ref={nameRef}
                  data-form-nav=""
                  dir="rtl"
                  value={nameAr}
                  maxLength={120}
                  onChange={(event) => setNameAr(event.target.value)}
                  placeholder={
                    mode === "derived"
                      ? tr("مثال: شوال 50 كجم، كيلو", "e.g. 50 kg sack")
                      : tr("مثال: كرتون، ربطة", "e.g. carton, bundle")
                  }
                  className={cn(inputClass, conflicts.sameName && "border-rose-500/60")}
                />
              </Field>
              <Field
                label={tr("الرمز المختصر", "Short code")}
                required
                hint={tr("يظهر في الفواتير", "Shown on invoices")}
              >
                <input
                  data-form-nav=""
                  dir="auto"
                  value={shortName}
                  maxLength={20}
                  onChange={(event) => setShortName(event.target.value)}
                  placeholder={mode === "derived" ? "kg, L, m" : tr("كرتون", "ctn")}
                  className={cn(inputClass, conflicts.sameShort && "border-rose-500/60")}
                />
              </Field>
              {!systemLocked && (
                <Field
                  label={tr("الاسم اللاتيني", "Latin name")}
                  hint={tr("اختياري", "Optional")}
                  className="sm:col-span-2"
                >
                  <input
                    data-form-nav=""
                    dir="ltr"
                    value={nameLatin}
                    maxLength={120}
                    onChange={(event) => setNameLatin(event.target.value)}
                    placeholder="Sack 50 kg"
                    className={inputClass}
                  />
                </Field>
              )}
            </div>

            {/* التحويل */}
            {mode === "derived" && !systemLocked && (
              <Section
                title={tr("كم تساوي هذه الوحدة؟", "What does this unit equal?")}
                icon={<ArrowLeftRight className="size-3.5 text-primary" />}
              >
                <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1.3fr)] items-center gap-2">
                  <span className="whitespace-nowrap rounded-xl bg-background px-3 py-2.5 text-xs font-bold ring-1 ring-border/70">
                    {toSystemDigits("1")} {trimmedName || tr("الوحدة", "unit")} =
                  </span>
                  <QuantityInput
                    value={quantity}
                    onValueChange={setQuantity}
                    decimals={9}
                    min={0.000000001}
                    data-form-nav=""
                    placeholder={tr("الكمية", "Qty")}
                    aria-label={tr("كم تساوي هذه الوحدة", "Conversion quantity")}
                    className="h-11 rounded-xl"
                  />
                  <FormCombobox
                    title={tr("تساوي من وحدة", "Of unit")}
                    value={relativeToId}
                    onChange={setRelativeToId}
                    clearable={false}
                    lang={lang}
                    placeholder={tr("اختر الوحدة", "Pick a unit")}
                    searchPlaceholder={tr("ابحث عن وحدة", "Search units")}
                    emptyText={tr("لا توجد وحدة من هذا النوع", "No unit of this type")}
                    options={relativeCandidates.map((u) => ({
                      id: u.id,
                      label: unitLabel(u, ar),
                      sublabel: `${u.short_name ?? ""} · ${ar ? UNIT_ROLE_META[unitRole(u)].labelAr : UNIT_ROLE_META[unitRole(u)].labelEn}`,
                      badge: isUnitActive(u) ? null : tr("غير مفعّلة", "Inactive"),
                    }))}
                    className="h-11"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
                  <Sparkles className="size-3.5 text-primary" />
                  {computedFactor != null && reference ? (
                    <span>
                      {tr("المعامل إلى المرجع:", "Factor to reference:")}{" "}
                      <b className="text-foreground" dir="ltr">
                        {toSystemDigits("1")} {trimmedShort || trimmedName || "?"} ={" "}
                        {toSystemDigits(String(cleanFactor(computedFactor / referenceFactor)))}{" "}
                        {reference.short_name}
                      </b>
                    </span>
                  ) : (
                    <span>
                      {tr(
                        "مثال: 1 شوال = 50 كيلوجرام ← يحفظ النظام 50000 جرام ويحوّل الكميات تلقائيًا.",
                        "Example: 1 sack = 50 kg → stored as 50000 g and converted automatically.",
                      )}
                    </span>
                  )}
                </div>
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/60 bg-surface/60 px-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-xs font-bold">
                      {tr("تصلح وحدة أساس للمخزون", "Can be an inventory base unit")}
                    </span>
                    <span className="block text-[10px] text-muted-foreground">
                      {tr(
                        "وحدة الأساس تُختار داخل كل صنف، وبها يُحفظ المخزون والتكلفة.",
                        "The base unit is picked per item; stock and cost are kept in it.",
                      )}
                    </span>
                  </span>
                  <Switch checked={baseEligible} onCheckedChange={setBaseEligible} />
                </label>
                {isEdit && usage > 0 && (
                  <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                    {tr(
                      `الوحدة مستخدمة في ${toSystemDigits(usage)} صنف؛ تغيير التحويل يُطبَّق على الأصناف الجديدة، وتحويلات الأصناف الحالية محفوظة داخل كل صنف.`,
                      `Used by ${usage} items; existing item conversions are kept.`,
                    )}
                  </p>
                )}
              </Section>
            )}

            {mode === "packaging" && !systemLocked && (
              <div className="flex gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-3 text-[11px] leading-5 text-amber-800 dark:text-amber-200">
                <Package className="mt-0.5 size-4 shrink-0" />
                <p>
                  {dimension === "PACKAGING"
                    ? tr(
                        "العبوة تحتوي كمية تختلف من صنف لآخر: كرتون العصير 24 حبة وكرتون الحليب 12. يُكتب محتواها داخل كل صنف في «وحدات البيع والشراء»، ولا تصلح وحدة أساس.",
                        "Packaging content differs per item; define it inside each item. It cannot be a base unit.",
                      )
                    : tr(
                        "وحدة خاصة لا تنتمي لوزن أو حجم أو عدد قياسي (ربطة، طقم). تحويلها يُكتب لكل صنف على حدة.",
                        "A custom unit outside standard types; its conversion is defined per item.",
                      )}
                </p>
              </div>
            )}

            {systemLocked && editing && (
              <div className="grid gap-2 rounded-2xl border border-border/60 bg-muted/25 p-3 text-[11px] sm:grid-cols-3">
                <Fact label={tr("النوع", "Type")}>
                  {ar
                    ? UNIT_DIMENSION_META[dimensionOf(editing)].labelAr
                    : UNIT_DIMENSION_META[dimensionOf(editing)].labelEn}
                </Fact>
                <Fact label={tr("الدور", "Role")}>
                  {editingRole
                    ? ar
                      ? UNIT_ROLE_META[editingRole].labelAr
                      : UNIT_ROLE_META[editingRole].labelEn
                    : "—"}
                </Fact>
                <Fact label={tr("التحويل", "Conversion")}>
                  {describeUnitAgainstReference(editing, units, ar) ??
                    tr("يُحدَّد لكل صنف", "Per item")}
                </Fact>
              </div>
            )}

            <ConflictNotes
              ar={ar}
              conflicts={conflicts}
              pickMode={pickMode}
              onUseExisting={(unit) => void activate(unit)}
            />
          </form>
        )}
      </div>
    </Modal>
  );
}

/* ───────────────────────────────────────────── catalogue picker ── */

function CatalogPicker({
  ar,
  loading,
  rows,
  all,
  query,
  onQueryChange,
  dimension,
  onDimensionChange,
  activatingId,
  pickMode,
  onActivate,
}: {
  ar: boolean;
  loading: boolean;
  rows: UnitRecord[];
  all: UnitRecord[];
  query: string;
  onQueryChange: (value: string) => void;
  dimension: UnitDimensionCode | "ALL";
  onDimensionChange: (value: UnitDimensionCode | "ALL") => void;
  activatingId: string | null;
  pickMode: boolean;
  onActivate: (unit: UnitRecord) => void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const systemUnits = all.filter((u) => u.is_system || u.is_system === undefined);
  const groups = UNIT_DIMENSION_ORDER.map((code) => ({
    code,
    rows: rows.filter((u) => dimensionOf(u) === code),
  })).filter((g) => g.rows.length > 0);

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={tr("ابحث: كيلو، لتر، kg، بوصة…", "Search: kg, litre, inch…")}
          className={cn(inputClass, "h-11 rounded-2xl ps-10")}
          autoFocus
        />
      </div>
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 custom-scrollbar">
        {(["ALL", ...UNIT_DIMENSION_ORDER] as const).map((code) => {
          const active = dimension === code;
          const peers =
            code === "ALL" ? systemUnits : systemUnits.filter((u) => dimensionOf(u) === code);
          if (code !== "ALL" && peers.length === 0) return null;
          const on = peers.filter(isUnitActive).length;
          const meta = code === "ALL" ? null : UNIT_DIMENSION_META[code];
          return (
            <button
              key={code}
              type="button"
              onClick={() => onDimensionChange(code)}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold transition",
                active
                  ? "border-primary bg-primary text-primary-foreground shadow-xs shadow-primary/20"
                  : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
              )}
            >
              {meta ? meta.icon("size-3.5") : <Library className="size-3.5" />}
              <span>{meta ? (ar ? meta.labelAr : meta.labelEn) : tr("الكل", "All")}</span>
              <span
                className={cn(
                  "rounded-full px-1.5 text-[10px] tabular-nums",
                  active ? "bg-primary-foreground/20" : "bg-muted",
                )}
              >
                {toSystemDigits(on)}/{toSystemDigits(peers.length)}
              </span>
            </button>
          );
        })}
      </div>

      <div className="max-h-[min(52vh,30rem)] space-y-3 overflow-y-auto overscroll-contain pe-1 custom-scrollbar">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {tr("جارٍ تحميل الكتالوج…", "Loading catalogue…")}
          </div>
        ) : groups.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground">
            {tr(
              "لا توجد وحدة مطابقة. أنشئها من «مبنية على مرجع».",
              "No match. Create it under “Built on reference”.",
            )}
          </div>
        ) : (
          groups.map((group) => {
            const meta = UNIT_DIMENSION_META[group.code];
            return (
              <div key={group.code} className="space-y-1.5">
                <div className="flex items-center gap-2 px-1 text-[11px] font-black text-muted-foreground">
                  <span className={cn("grid size-5 place-items-center rounded-full", meta.tone)}>
                    {meta.icon("size-3")}
                  </span>
                  {ar ? meta.labelAr : meta.labelEn}
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {group.rows.map((unit) => {
                    const active = isUnitActive(unit);
                    const role = unitRole(unit);
                    const busy = activatingId === unit.id;
                    return (
                      <div
                        key={unit.id}
                        className={cn(
                          "flex items-center gap-2.5 rounded-2xl border px-3 py-2 transition",
                          active
                            ? "border-emerald-500/30 bg-emerald-500/[0.05]"
                            : "border-border/70 bg-surface/60 hover:border-primary/30",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-black">
                              {unitLabel(unit, ar)}
                            </span>
                            <span
                              className="rounded-md bg-muted px-1.5 font-mono text-[10px] font-bold text-muted-foreground"
                              dir="ltr"
                            >
                              {unit.short_name}
                            </span>
                            {role === "reference" && (
                              <StatusBadge tone="primary" className="px-1.5 py-0 text-[9px]">
                                {tr("مرجع", "Ref")}
                              </StatusBadge>
                            )}
                          </div>
                          <p className="truncate text-[10px] text-muted-foreground">
                            {describeUnitAgainstReference(unit, all, ar) ??
                              tr("محتواها يُحدَّد لكل صنف", "Content set per item")}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onActivate(unit)}
                          disabled={busy || (active && !pickMode)}
                          className={cn(
                            "inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[11px] font-bold transition active:scale-95",
                            active
                              ? pickMode
                                ? "bg-primary text-primary-foreground"
                                : "bg-transparent text-emerald-600"
                              : "border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20",
                          )}
                        >
                          {busy ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : active ? (
                            <CheckCircle2 className="size-3.5" />
                          ) : (
                            <Power className="size-3.5" />
                          )}
                          {active
                            ? pickMode
                              ? tr("اختيار", "Select")
                              : tr("مفعّلة", "Active")
                            : pickMode
                              ? tr("تفعيل واختيار", "Activate & select")
                              : tr("تفعيل", "Activate")}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────── small pieces ── */

function ConflictNotes({
  ar,
  conflicts,
  pickMode,
  onUseExisting,
}: {
  ar: boolean;
  conflicts: ReturnType<typeof findUnitConflicts> | Record<string, never>;
  pickMode: boolean;
  onUseExisting: (unit: UnitRecord) => void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const notes: { unit: UnitRecord; text: string; blocking: boolean }[] = [];
  if (conflicts.sameName)
    notes.push({
      unit: conflicts.sameName,
      blocking: true,
      text: tr(
        `يوجد وحدة بالاسم نفسه: «${unitLabel(conflicts.sameName)}».`,
        `A unit with this name exists: "${unitLabel(conflicts.sameName, false)}".`,
      ),
    });
  if (conflicts.sameShort && conflicts.sameShort.id !== conflicts.sameName?.id)
    notes.push({
      unit: conflicts.sameShort,
      blocking: true,
      text: tr(
        `الرمز «${conflicts.sameShort.short_name}» مستخدم لوحدة «${unitLabel(conflicts.sameShort)}» من النوع نفسه.`,
        `Code "${conflicts.sameShort.short_name}" is already used in this type.`,
      ),
    });
  if (
    conflicts.equivalent &&
    conflicts.equivalent.id !== conflicts.sameName?.id &&
    conflicts.equivalent.id !== conflicts.sameShort?.id
  )
    notes.push({
      unit: conflicts.equivalent,
      blocking: false,
      text: tr(
        `هذه الوحدة تساوي «${unitLabel(conflicts.equivalent)}» تمامًا. استخدم الموجودة لتجنب التكرار، أو تابع إن كان الاسم مختلفًا عمدًا.`,
        `This equals "${unitLabel(conflicts.equivalent, false)}" exactly. Prefer the existing unit.`,
      ),
    });
  if (notes.length === 0) return null;
  return (
    <div className="space-y-2">
      {notes.map((note) => {
        const active = isUnitActive(note.unit);
        return (
          <div
            key={`${note.unit.id}-${note.blocking}`}
            className={cn(
              "flex items-start gap-2.5 rounded-2xl border p-3 text-[11px] leading-5",
              note.blocking
                ? "border-rose-500/30 bg-rose-500/[0.06] text-rose-800 dark:text-rose-200"
                : "border-amber-500/30 bg-amber-500/[0.06] text-amber-800 dark:text-amber-200",
            )}
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <p className="min-w-0 flex-1">{note.text}</p>
            {(!active || pickMode) && (
              <button
                type="button"
                onClick={() => onUseExisting(note.unit)}
                className="shrink-0 rounded-full border border-current/30 px-2.5 py-1 text-[10px] font-bold hover:bg-background/60"
              >
                {active
                  ? tr("استخدام الموجودة", "Use existing")
                  : tr("تفعيل الموجودة", "Activate existing")}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Section({
  title,
  hint,
  icon,
  children,
}: {
  title: string;
  hint?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
          {icon}
          {title}
        </span>
        {hint && <span className="text-[10px] text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Field({
  label,
  required,
  hint,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-foreground">
          {label} {required && <span className="text-rose-500">*</span>}
        </span>
        {hint && <span className="text-[10px] text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <span className="block text-[10px] text-muted-foreground">{label}</span>
      <span className="block truncate font-bold text-foreground">{children}</span>
    </div>
  );
}
