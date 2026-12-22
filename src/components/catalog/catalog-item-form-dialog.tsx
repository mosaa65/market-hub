"use client";

/**
 * CatalogItemFormDialog — النموذج الموحّد لأبعاد الفهرس.
 *
 * نفس لغة نموذج وحدات القياس: رأس بأيقونة البعد، حقول واضحة بعناوين وتلميحات،
 * كشف التكرار قبل الحفظ، ومعاينة لما سيظهر في نموذج الصنف.
 *
 *   • المجموعات والتصنيفات: اختيار المستوى (مجموعة رئيسية / تصنيف داخل مجموعة)
 *     ثم المجموعة الأم من شجرة تستبعد العقدة نفسها وفروعها وتحترم أقصى عمق.
 *   • بلد المنشأ: يُختار من قائمة الدول فيملأ الاسمين والرمز تلقائيًا.
 *   • درجة الجودة: رمز يُولَّد تلقائيًا إن تُرك فارغًا، وترتيب في السلّم.
 *   • الموديل: يتبع ماركة إلزامية.
 *
 * لوحة المفاتيح: Enter للتالي، Shift+Enter للسابق، Ctrl+Enter للحفظ، Esc للإغلاق.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Info, Loader2, Plus } from "lucide-react";

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/components/ui/sonner";
import { Modal } from "@/components/ui/modal";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { QuantityInput } from "@/components/ui/quantity-input";
import { FormCombobox } from "@/components/products/product-form-combobox";
import { attachFormNavigation } from "@/lib/keyboard/form-navigation";
import { COUNTRIES } from "@/lib/country-data";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  DIMENSION_META,
  MAX_CATEGORY_DEPTH,
  categoryPath,
  countryOf,
  explainCatalogError,
  itemLabel,
  normalizeCatalogText,
  type CatalogItem,
  type CatalogTab,
  type CategoryNode,
} from "@/lib/catalog/catalog-registry";
import {
  CATEGORY_LEVEL_TONES,
  categoryLevelIcon,
  categoryLevelLabel,
  dimensionIcon,
} from "@/components/catalog/catalog-visuals";

const inputClass =
  "h-11 w-full rounded-xl border border-border/80 bg-surface/80 px-3 text-sm font-semibold transition placeholder:font-normal placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60";

type CategoryLevel = "group" | "child";

export interface CatalogItemFormDialogProps {
  open: boolean;
  onClose: () => void;
  tab: CatalogTab;
  editing?: CatalogItem | null;
  /** سجلات البعد الحالي (لكشف التكرار). */
  rows: CatalogItem[];
  /** شجرة المجموعات (لبعد التصنيفات). */
  tree?: Map<string, CategoryNode>;
  /** الماركات (لبعد الموديلات). */
  makes?: CatalogItem[];
  /** عند الإضافة: المجموعة الأم المقترحة أو الماركة المقترحة. */
  initialParentId?: string | null;
  onSaved?: (item: CatalogItem) => void;
}

export function CatalogItemFormDialog({
  open,
  onClose,
  tab,
  editing,
  rows,
  tree,
  makes = [],
  initialParentId,
  onSaved,
}: CatalogItemFormDialogProps) {
  const { lang } = useI18n();
  const ar = lang !== "en";
  const tr = (a: string, e: string) => (ar ? a : e);
  const meta = DIMENSION_META[tab];
  const isEdit = Boolean(editing);

  const [nameAr, setNameAr] = useState("");
  const [nameLatin, setNameLatin] = useState("");
  const [code, setCode] = useState("");
  const [sortOrder, setSortOrder] = useState<number | null>(null);
  const [level, setLevel] = useState<CategoryLevel>("group");
  const [parentId, setParentId] = useState("");
  const [makeId, setMakeId] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [saving, setSaving] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const editingNode = editing && tree ? tree.get(editing.id) : undefined;

  const reset = (base?: CatalogItem | null) => {
    setNameAr(base?.name_ar || (base ? base.name : "") || "");
    setNameLatin(base && base.name && base.name !== base.name_ar ? base.name : "");
    setCode(base?.code?.trim() ?? "");
    setSortOrder(base?.sort_order ?? (tab === "qualities" ? nextSortOrder(rows) : null));
    const parent = base ? (base.parent_id ?? "") : (initialParentId ?? "");
    setParentId(parent);
    setLevel(parent ? "child" : "group");
    setMakeId(base?.make_id ?? (tab === "models" ? (initialParentId ?? "") : ""));
    setCountryCode(base?.code ? (countryOf(base.code)?.code ?? "") : "");
  };

  useEffect(() => {
    if (!open) return;
    reset(editing);
    setSaving(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id, tab, initialParentId]);

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open || !formRef.current) return;
    return attachFormNavigation(formRef.current);
  }, [open]);

  /* ── المجموعة الأم ─────────────────────────────────────────────── */
  const parentOptions = useMemo(() => {
    if (tab !== "categories" || !tree) return [];
    const ownHeight = editingNode?.height ?? 0;
    const blocked = new Set<string>(
      editingNode ? [editingNode.id, ...editingNode.descendantIds] : [],
    );
    return [...tree.values()]
      .sort((a, b) => a.order - b.order)
      .filter((n) => !blocked.has(n.id) && n.depth + 1 + ownHeight <= MAX_CATEGORY_DEPTH)
      .map((n) => ({
        id: n.id,
        label: itemLabel(n, ar),
        sublabel:
          n.depth === 0
            ? `${categoryLevelLabel(0, ar)} · ${toSystemDigits(n.childIds.length)} ${tr("تصنيف", "categories")}`
            : categoryPath(n, ar),
        level: n.depth,
        icon: categoryLevelIcon(n.depth, "size-3.5"),
        tone: CATEGORY_LEVEL_TONES[Math.min(n.depth, 2)],
        keywords: categoryPath(n, ar),
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, tree, editingNode, ar]);

  const parentNode = parentId && tree ? tree.get(parentId) : undefined;
  const resultDepth =
    tab === "categories" && level === "child" && parentNode ? parentNode.depth + 1 : 0;
  const canBeChild = parentOptions.length > 0;
  const childLockedReason =
    editingNode && editingNode.height >= MAX_CATEGORY_DEPTH
      ? tr(
          "لهذه المجموعة تصنيفات بمستويين، لذلك تبقى مجموعة رئيسية.",
          "This group has two levels below it, so it stays a group.",
        )
      : null;

  /* ── التكرار ───────────────────────────────────────────────────── */
  const trimmedAr = nameAr.trim();
  const trimmedLatin = nameLatin.trim();
  const trimmedCode = code.trim().toUpperCase();

  const duplicate = useMemo(() => {
    const keys = [trimmedAr, trimmedLatin].map(normalizeCatalogText).filter(Boolean);
    if (keys.length === 0) return null;
    const scopeParent = tab === "categories" ? (level === "child" ? parentId || null : null) : null;
    return (
      rows.find((r) => {
        if (r.id === editing?.id) return false;
        if (tab === "categories" && (r.parent_id ?? null) !== scopeParent) return false;
        if (tab === "models" && r.make_id !== makeId) return false;
        const names = [r.name_ar, r.name].map(normalizeCatalogText).filter(Boolean);
        return names.some((n) => keys.includes(n));
      }) ?? null
    );
  }, [rows, trimmedAr, trimmedLatin, tab, level, parentId, makeId, editing?.id]);

  const codeTaken = useMemo(() => {
    if (!(tab === "origins" || tab === "qualities") || !trimmedCode) return null;
    return (
      rows.find(
        (r) => r.id !== editing?.id && (r.code ?? "").trim().toUpperCase() === trimmedCode,
      ) ?? null
    );
  }, [rows, tab, trimmedCode, editing?.id]);

  const originCodeInvalid =
    tab === "origins" && trimmedCode.length > 0 && !/^[A-Z]{2}$/.test(trimmedCode);

  const missing = !trimmedAr
    ? tr("أدخل الاسم بالعربية", "Enter the Arabic name")
    : tab === "categories" && level === "child" && !parentId
      ? tr("اختر المجموعة الأم", "Pick the parent group")
      : tab === "models" && !makeId
        ? tr("اختر الماركة", "Pick the make")
        : tab === "origins" && !/^[A-Z]{2}$/.test(trimmedCode)
          ? tr("رمز الدولة حرفان لاتينيان مثل YE", "Country code is two letters, e.g. YE")
          : duplicate
            ? tr("يوجد سجل بالاسم نفسه", "A record with this name exists")
            : codeTaken
              ? tr("الرمز مستخدم لسجل آخر", "Code already used")
              : null;
  const canSave = !saving && !missing;

  /* ── الحفظ ─────────────────────────────────────────────────────── */
  async function save(another = false) {
    if (!canSave) {
      if (missing) toast.error(missing);
      return;
    }
    setSaving(true);
    try {
      const base: Record<string, unknown> = {
        name_ar: trimmedAr,
        name: trimmedLatin || trimmedAr,
      };
      if (tab === "categories") base.parent_id = level === "child" ? parentId || null : null;
      if (tab === "models") base.make_id = makeId;
      if (tab === "origins") base.code = trimmedCode;
      if (tab === "qualities") {
        base.code = trimmedCode || nextQualityCode(rows);
        base.sort_order = Math.max(0, Math.round(sortOrder ?? 0));
      }
      const query = (supabase as any).from(meta.table);
      const { data, error } = editing
        ? await query.update(base).eq("id", editing.id).select(meta.columns).single()
        : await query.insert(base).select(meta.columns).single();
      if (error) throw error;
      toast.success(
        isEdit
          ? tr("تم حفظ التعديل", "Changes saved")
          : tr(`تمت إضافة «${trimmedAr}»`, `Added "${trimmedLatin || trimmedAr}"`),
      );
      onSaved?.(data as CatalogItem);
      if (another && !isEdit) {
        // يبقى النموذج مفتوحًا بالسياق نفسه (المجموعة/الماركة) لإضافة التالي بسرعة.
        setNameAr("");
        setNameLatin("");
        setCode("");
        setCountryCode("");
        if (tab === "qualities") setSortOrder((s) => (s ?? 0) + 1);
        requestAnimationFrame(() => nameRef.current?.focus());
      } else {
        onClose();
      }
    } catch (error) {
      toast.error(explainCatalogError(error, ar));
    } finally {
      setSaving(false);
    }
  }

  /* ── العناوين ──────────────────────────────────────────────────── */
  const singular =
    tab === "categories"
      ? level === "child"
        ? categoryLevelLabel(resultDepth || 1, ar)
        : categoryLevelLabel(0, ar)
      : ar
        ? meta.singularAr
        : meta.singularEn;
  const title = isEdit
    ? tr(`تعديل ${singular}`, `Edit ${singular}`)
    : tr(feminine(singular) ? `${singular} جديدة` : `${singular} جديد`, `New ${singular}`);
  const subtitle = ar ? meta.hintAr : meta.hintEn;

  const placeholderAr: Record<CatalogTab, string> = {
    categories: level === "child" ? "مثال: أرز بسمتي، زيوت محركات" : "مثال: مواد غذائية، قطع غيار",
    brands: "مثال: المراعي، تويوتا، بوش",
    origins: "مثال: اليمن",
    qualities: "مثال: ممتاز، درجة أولى",
    makes: "مثال: تويوتا",
    models: "مثال: هايلوكس",
  };

  const Chevron = ar ? ChevronLeft : ChevronRight;
  const previewTrail =
    tab === "categories"
      ? [...(level === "child" && parentNode ? [...parentNode.ancestors, parentNode] : [])]
      : tab === "models"
        ? makes.filter((m) => m.id === makeId)
        : [];

  const footer = (
    <div className="flex w-full items-center gap-2">
      <button
        type="submit"
        form="catalog-item-form"
        data-form-nav=""
        disabled={saving}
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
              : tr("حفظ", "Save")}
        </span>
        <kbd className="ms-1 hidden rounded-md border border-background/25 px-1.5 py-0.5 font-sans text-[10px] font-semibold opacity-70 sm:inline">
          Ctrl + Enter
        </kbd>
      </button>
      {!isEdit && (
        <button
          type="button"
          disabled={saving}
          onClick={() => void save(true)}
          className="hidden h-12 items-center justify-center gap-1.5 rounded-2xl border border-border/80 bg-card px-4 text-xs font-bold text-foreground transition hover:border-primary/40 active:scale-[0.98] disabled:opacity-45 sm:flex sm:text-sm"
          title={tr("حفظ وإضافة التالي (Ctrl+Shift+Enter)", "Save & add next (Ctrl+Shift+Enter)")}
        >
          <Plus className="size-4 text-primary" />
          {tr("حفظ وإضافة آخر", "Save & add another")}
        </button>
      )}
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
      size="md"
      dismissible={!saving}
      footer={footer}
      title={
        <span className="flex items-center gap-3">
          <span
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-full shadow-sm ring-1 ring-current/15",
              tab === "categories" ? CATEGORY_LEVEL_TONES[Math.min(resultDepth, 2)] : meta.tone,
            )}
          >
            {tab === "categories"
              ? categoryLevelIcon(resultDepth, "size-5")
              : dimensionIcon(tab, "size-5")}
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
      <form
        id="catalog-item-form"
        ref={formRef}
        data-form-nav-scope=""
        dir={ar ? "rtl" : "ltr"}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void save(false);
        }}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            void save(event.shiftKey);
          }
        }}
        className="space-y-4"
      >
        {/* المستوى في الشجرة */}
        {tab === "categories" && (
          <Section title={tr("مكانه في الشجرة", "Place in the tree")}>
            <SegmentedTabs<CategoryLevel>
              value={level}
              onChange={(next) => {
                if (next === "child" && (!canBeChild || childLockedReason)) return;
                setLevel(next);
                if (next === "group") setParentId("");
              }}
              ariaLabel={tr("المستوى", "Level")}
              items={[
                {
                  value: "group",
                  label: tr("مجموعة رئيسية", "Main group"),
                  icon: categoryLevelIcon(0, "size-3.5"),
                },
                {
                  value: "child",
                  label: tr("تصنيف داخل مجموعة", "Category in a group"),
                  icon: categoryLevelIcon(1, "size-3.5"),
                  disabled: !canBeChild || Boolean(childLockedReason),
                },
              ]}
            />
            {childLockedReason && <Note tone="info">{childLockedReason}</Note>}
            {!canBeChild && !childLockedReason && (
              <Note tone="info">
                {tr(
                  "أنشئ مجموعة رئيسية أولاً، ثم أضف تحتها تصنيفاتها.",
                  "Create a main group first, then add categories under it.",
                )}
              </Note>
            )}
            {level === "child" && (
              <Field label={tr("المجموعة الأم", "Parent group")} required>
                <FormCombobox
                  title={tr("المجموعة الأم", "Parent group")}
                  value={parentId}
                  onChange={setParentId}
                  clearable={false}
                  lang={lang}
                  placeholder={tr("اختر المجموعة", "Pick a group")}
                  searchPlaceholder={tr("ابحث في المجموعات والتصنيفات", "Search groups")}
                  emptyText={tr("لا توجد مجموعة مناسبة", "No suitable group")}
                  options={parentOptions}
                  className="h-11"
                />
              </Field>
            )}
          </Section>
        )}

        {/* الماركة للموديل */}
        {tab === "models" && (
          <Field label={tr("الماركة", "Make")} required>
            <FormCombobox
              title={tr("ماركة المركبة", "Vehicle make")}
              value={makeId}
              onChange={setMakeId}
              clearable={false}
              lang={lang}
              placeholder={tr("اختر الماركة", "Pick a make")}
              searchPlaceholder={tr("ابحث عن ماركة", "Search makes")}
              emptyText={tr("أضف ماركة أولاً من تبويب الماركات", "Add a make first")}
              options={makes.map((m) => ({
                id: m.id,
                label: itemLabel(m, ar),
                sublabel: ar ? m.name : m.name_ar,
                icon: dimensionIcon("makes", "size-3.5"),
                tone: DIMENSION_META.makes.tone,
              }))}
              className="h-11"
            />
          </Field>
        )}

        {/* الدولة من القائمة */}
        {tab === "origins" && (
          <Field
            label={tr("الدولة", "Country")}
            hint={tr("تملأ الاسم والرمز تلقائيًا", "Fills name and code")}
          >
            <FormCombobox
              title={tr("اختر الدولة", "Pick a country")}
              value={countryCode}
              onChange={(value) => {
                setCountryCode(value);
                const c = COUNTRIES.find((x) => x.code === value);
                if (c) {
                  setNameAr(c.nameAr);
                  setNameLatin(c.nameEn);
                  setCode(c.code);
                }
              }}
              lang={lang}
              placeholder={tr(
                "اختر من قائمة الدول أو اكتب يدويًا",
                "Pick from the list or type below",
              )}
              searchPlaceholder={tr("ابحث عن دولة", "Search countries")}
              emptyText={tr("لا توجد دولة مطابقة", "No matching country")}
              options={COUNTRIES.map((c) => ({
                id: c.code,
                label: `${c.flag} ${ar ? c.nameAr : c.nameEn}`,
                sublabel: `${c.code} · ${ar ? c.nameEn : c.nameAr}`,
                badge: rows.some(
                  (r) => r.id !== editing?.id && (r.code ?? "").toUpperCase() === c.code,
                )
                  ? tr("مضافة", "Added")
                  : null,
                keywords: `${c.nameAr} ${c.nameEn} ${c.code}`,
              }))}
              className="h-11"
            />
          </Field>
        )}

        {/* الأسماء */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("الاسم بالعربية", "Arabic name")} required className="sm:col-span-2">
            <input
              ref={nameRef}
              data-form-nav=""
              dir="rtl"
              value={nameAr}
              maxLength={120}
              onChange={(event) => setNameAr(event.target.value)}
              placeholder={placeholderAr[tab]}
              className={cn(inputClass, duplicate && "border-rose-500/60")}
            />
          </Field>
          <Field
            label={tr("الاسم اللاتيني", "Latin name")}
            hint={tr("اختياري — للتقارير والفواتير الإنجليزية", "Optional — for English documents")}
            className={tab === "origins" || tab === "qualities" ? undefined : "sm:col-span-2"}
          >
            <input
              data-form-nav=""
              dir="ltr"
              value={nameLatin}
              maxLength={120}
              onChange={(event) => setNameLatin(event.target.value)}
              placeholder={tab === "origins" ? "Yemen" : "e.g. Basmati rice"}
              className={inputClass}
            />
          </Field>
          {tab === "origins" && (
            <Field label={tr("رمز الدولة", "Country code")} required hint="ISO">
              <input
                data-form-nav=""
                dir="ltr"
                value={code}
                maxLength={2}
                onChange={(event) =>
                  setCode(event.target.value.replace(/[^A-Za-z]/g, "").toUpperCase())
                }
                placeholder="YE"
                className={cn(
                  inputClass,
                  "font-mono uppercase tracking-[0.3em]",
                  (codeTaken || originCodeInvalid) && "border-rose-500/60",
                )}
              />
            </Field>
          )}
          {tab === "qualities" && (
            <Field
              label={tr("الرمز", "Code")}
              hint={tr("يُولَّد تلقائيًا إن تُرك", "Auto if empty")}
            >
              <input
                data-form-nav=""
                dir="ltr"
                value={code}
                maxLength={12}
                onChange={(event) =>
                  setCode(event.target.value.replace(/[^A-Za-z0-9-]/g, "").toUpperCase())
                }
                placeholder={nextQualityCode(rows)}
                className={cn(inputClass, "font-mono uppercase", codeTaken && "border-rose-500/60")}
              />
            </Field>
          )}
        </div>

        {tab === "qualities" && (
          <Field
            label={tr("الترتيب في السلّم", "Rank in the ladder")}
            hint={tr("الأصغر يظهر أولاً", "Lower shows first")}
          >
            <QuantityInput
              value={sortOrder}
              onValueChange={setSortOrder}
              decimals={0}
              min={0}
              data-form-nav=""
              aria-label={tr("الترتيب", "Rank")}
              className="h-11 rounded-xl"
            />
          </Field>
        )}

        {/* تنبيهات */}
        {duplicate && (
          <Note tone="danger">
            {tr(
              `يوجد «${itemLabel(duplicate, true)}» بالاسم نفسه${tab === "categories" ? " في المستوى نفسه" : ""}. استخدم الموجود أو غيّر الاسم.`,
              `"${itemLabel(duplicate, false)}" already exists. Use it or change the name.`,
            )}
          </Note>
        )}
        {codeTaken && (
          <Note tone="danger">
            {tr(
              `الرمز ${trimmedCode} مستخدم لـ «${itemLabel(codeTaken, true)}».`,
              `Code ${trimmedCode} is used by "${itemLabel(codeTaken, false)}".`,
            )}
          </Note>
        )}
        {isEdit && editingNode && editingNode.childIds.length > 0 && (
          <Note tone="info">
            {tr(
              `تنتقل معه ${toSystemDigits(editingNode.descendantIds.length)} تصنيفات تابعة.`,
              `${editingNode.descendantIds.length} nested categories move with it.`,
            )}
          </Note>
        )}

        {/* المعاينة */}
        {(tab === "categories" || tab === "models") && (
          <div className="rounded-2xl border border-dashed border-border/80 bg-muted/25 px-3 py-2.5">
            <span className="mb-1.5 block text-[10px] font-bold text-muted-foreground">
              {tr("يظهر في نموذج الصنف هكذا", "Shown in the item form as")}
            </span>
            <div className="flex flex-wrap items-center gap-1 text-xs font-bold">
              {previewTrail.map((n, index) => (
                <span key={n.id} className="flex items-center gap-1 text-muted-foreground">
                  <span className="rounded-lg bg-background px-2 py-1 ring-1 ring-border/70">
                    {itemLabel(n, ar)}
                  </span>
                  {index < previewTrail.length && <Chevron className="size-3" />}
                </span>
              ))}
              <span className="rounded-lg bg-primary/10 px-2 py-1 text-primary ring-1 ring-primary/25">
                {trimmedAr || tr("الاسم", "Name")}
              </span>
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}

/** صفة المؤنث في العناوين العربية: «مجموعة رئيسية جديدة»، «ماركة جديدة». */
function feminine(label: string): boolean {
  return /^(مجموعة|علامة|درجة|ماركة)/.test(label);
}

function nextSortOrder(rows: CatalogItem[]): number {
  return rows.reduce((max, r) => Math.max(max, Number(r.sort_order) || 0), 0) + 1;
}

function nextQualityCode(rows: CatalogItem[]): string {
  const used = new Set(rows.map((r) => (r.code ?? "").trim().toUpperCase()));
  for (let n = rows.length + 1; n < rows.length + 500; n += 1) {
    const candidate = `Q${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `Q${Date.now().toString(36).toUpperCase()}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <span className="block text-xs font-bold text-foreground">{title}</span>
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
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-foreground">
          {label} {required && <span className="text-rose-500">*</span>}
        </span>
        {hint && <span className="truncate text-[10px] text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Note({ tone, children }: { tone: "info" | "danger"; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-2xl border p-3 text-[11px] leading-5",
        tone === "danger"
          ? "border-rose-500/30 bg-rose-500/[0.06] text-rose-800 dark:text-rose-200"
          : "border-sky-500/30 bg-sky-500/[0.07] text-sky-800 dark:text-sky-200",
      )}
    >
      {tone === "danger" ? (
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      ) : (
        <Info className="mt-0.5 size-4 shrink-0" />
      )}
      <p className="min-w-0 flex-1">{children}</p>
    </div>
  );
}
