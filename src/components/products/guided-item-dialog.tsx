/**
 * Market-Hub ERP — Guided item creation.
 *
 * Design section 16: instead of showing dozens of fields at once, creating an
 * item starts with three plain questions and reveals only the fields that apply.
 *
 *   1. What kind of item is it?      سلعة / خدمة
 *   2. Do you want to track stock?   نعم / لا          (goods only)
 *   3. Is it used for?               بيع / شراء / الاثنان
 *
 * An untracked good then never shows Warehouse, Opening Stock, Costing Method
 * or Batch/Serial — the fields that make no sense for it — and instead explains
 * in one line what will actually happen.
 *
 * The component is deliberately self-contained: it collects the answers, writes
 * the item through the governed RPC, and hands the new id back to the caller.
 */

import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { fieldSurfaceClass } from "@/components/ui/input";
import { getStockSettings } from "@/lib/stock-settings";
import { Package, Wrench, Check, ArrowLeft } from "lucide-react";
import {
  DEFAULT_ITEM_POLICY,
  INVENTORY_POLICY_LABELS,
  ITEM_NATURE_LABELS,
  SERVICE_ITEM_POLICY,
  TRACKING_LABELS,
  UNTRACKED_GOOD_ITEM_POLICY,
  describeItemPolicy,
  policyFromWizard,
  validateItemPolicy,
  type ItemNature,
  type ItemPolicy,
  type ItemTracking,
} from "@/lib/items";

type UsedFor = "sell" | "purchase" | "both";

interface GuidedItemDialogProps {
  onClose: () => void;
  onCreated: (itemId: string) => void;
  /** Units available for the base/sales/purchase UOM selects. */
  units: { id: string; name: string; name_ar: string | null; short_name: string }[];
  /** Categories for the identity step. */
  categories: { id: string; name: string; name_ar: string | null }[];
}

export function GuidedItemDialog({ onClose, onCreated, units, categories }: GuidedItemDialogProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";

  const [step, setStep] = useState(1);
  const [nature, setNature] = useState<ItemNature | null>(null);
  const [trackInventory, setTrackInventory] = useState<boolean | null>(null);
  const [usedFor, setUsedFor] = useState<UsedFor | null>(null);

  // Identity + the few policy details that only apply to tracked goods.
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [sku, setSku] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [salePrice, setSalePrice] = useState("");
  const [referenceCost, setReferenceCost] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [baseUomId, setBaseUomId] = useState("");
  const [minStock, setMinStock] = useState(() => String(getStockSettings().defaultMinStock));
  // وزن المحتوى الصافي الثابت للعبوة بالكجم. هذا ليس تحويلًا عامًا للوحدات؛
  // تستخدمه شاشة شراء الأكياس وبعض مسارات الطحن لاقتراح الكمية بالكيلوجرام.
  const [packageWeightKg, setPackageWeightKg] = useState("");
  const [tracking, setTracking] = useState<ItemTracking>(DEFAULT_ITEM_POLICY.tracking);

  const [saving, setSaving] = useState(false);

  /** The policy the answers add up to. */
  const policy: ItemPolicy = policyFromWizard({ nature, trackInventory, usedFor });
  const validation = validateItemPolicy(policy);
  // Design section 16: an untracked item must not be shown warehouse, opening
  // stock, valuation or batch/serial fields at all.
  const tracksStock = policy.inventory_policy === "TRACKED";

  function chooseNature(value: ItemNature) {
    setNature(value);
    if (value === "SERVICE") {
      // A service is never tracked, so that question is skipped entirely.
      setTrackInventory(false);
      setTracking("NONE");
      setStep(3);
    } else {
      setTrackInventory(null);
      setTracking(DEFAULT_ITEM_POLICY.tracking);
      setStep(2);
    }
  }

  function chooseTracking(value: boolean) {
    setTrackInventory(value);
    if (!value) setTracking("NONE");
    setStep(3);
  }

  async function submit() {
    if (saving) return;

    const finalPolicy = {
      ...policy,
      tracking: tracksStock ? tracking : "NONE",
      // The company valuation method is central; this field remains only for
      // compatibility with the current product schema.
      costing_method: tracksStock ? DEFAULT_ITEM_POLICY.costing_method : "NONE",
    } as ItemPolicy;

    const check = validateItemPolicy(finalPolicy);
    if (!check.valid) {
      toast.error(check.errors[0]);
      return;
    }

    if (!nameAr.trim() && !nameEn.trim()) {
      toast.error(ar ? "اسم الصنف مطلوب" : "Item name is required");
      return;
    }

    setSaving(true);

    try {
      const { data: costingSettings, error: costingSettingsError } = await (supabase as any)
        .from("company_costing_settings")
        .select("costing_method")
        .eq("id", 1)
        .maybeSingle();
      if (costingSettingsError) throw costingSettingsError;

      // 1. Create the catalogue row with its policy axes.
      const { data, error } = await supabase
        .from("products")
        .insert({
          name: nameEn.trim() || nameAr.trim(),
          name_ar: nameAr.trim() || null,
          sku: sku.trim() || null,
          category_id: categoryId || null,
          sale_price: Number(salePrice) || 0,
          cost_price: Number(referenceCost) || 0,
          tax_rate: Number(taxRate) || 0,
          is_active: true,

          item_nature: finalPolicy.item_nature as never,
          inventory_policy: finalPolicy.inventory_policy as never,
          tracking: finalPolicy.tracking as never,
          costing_method: tracksStock
            ? (costingSettings?.costing_method ?? DEFAULT_ITEM_POLICY.costing_method)
            : "NONE",
          is_sellable: finalPolicy.is_sellable,
          is_purchasable: finalPolicy.is_purchasable,
          base_uom_id: baseUomId || null,
          sales_uom_id: baseUomId || null,
          purchase_uom_id: baseUomId || null,
          min_stock: tracksStock ? Number(minStock) || 0 : 0,
          package_weight_kg:
            tracksStock && Number(packageWeightKg) > 0 ? Number(packageWeightKg) : null,

          // Kept in sync so any legacy reader still sees a truthful value.
          is_service: finalPolicy.item_nature === "SERVICE",
        } as never)
        .select("id")
        .single();

      if (error) throw error;
      const itemId = (data as { id: string }).id;

      toast.success(ar ? "تم إنشاء الصنف" : "Item created");
      onCreated(itemId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-sm overflow-y-auto"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col rounded-3xl border border-border bg-card shadow-2xl overflow-hidden"
      >
        <div className="flex shrink-0 flex-col border-b border-border px-5 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                {ar ? "إضافة صنف جديد" : "New item"}
              </h2>
              <p className="text-[11px] text-muted-foreground">
                {ar
                  ? "ثلاثة أسئلة تحدد سلوك الصنف في البيع والشراء والمخزون"
                  : "Three questions decide how this item behaves in sales, purchases and inventory"}
              </p>
            </div>
            <span className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
              {ar ? `الخطوة ${step} من 3` : `Step ${step} of 3`}
            </span>
          </div>

          <div className="mt-3 flex gap-1.5">
            {[1, 2, 3].map((index) => (
              <div
                key={index}
                className={`h-1 flex-1 rounded-full transition ${
                  index <= step ? "bg-primary" : "bg-border"
                }`}
              />
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar">
          {/* ---------------------------------------------------- step 1 */}
          {step === 1 && (
            <div className="space-y-3">
              <StepQuestion
                title={ar ? "ما نوع الصنف؟" : "What kind of item is it?"}
                hint={
                  ar
                    ? "السلعة شيء مادي. الخدمة عمل غير مادي مثل أجرة طحن أو تركيب."
                    : "A good is a physical thing. A service is non-material work such as a grinding or installation fee."
                }
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <ChoiceCard
                  icon={<Package className="h-5 w-5" />}
                  title={ITEM_NATURE_LABELS.GOOD[ar ? "ar" : "en"]}
                  description={
                    ar
                      ? "مثل: دقيق، كيس، قطعة غيار، أسمنت"
                      : "e.g. flour, a bag, a spare part, cement"
                  }
                  selected={nature === "GOOD"}
                  onClick={() => chooseNature("GOOD")}
                />
                <ChoiceCard
                  icon={<Wrench className="h-5 w-5" />}
                  title={ITEM_NATURE_LABELS.SERVICE[ar ? "ar" : "en"]}
                  description={
                    ar
                      ? "مثل: أجرة طحن، تركيب، صيانة، توصيل"
                      : "e.g. a grinding fee, installation, maintenance, delivery"
                  }
                  selected={nature === "SERVICE"}
                  onClick={() => chooseNature("SERVICE")}
                />
              </div>
            </div>
          )}

          {/* ---------------------------------------------------- step 2 */}
          {step === 2 && (
            <div className="space-y-3">
              <StepQuestion
                title={
                  ar ? "هل تريد متابعة مخزون هذا الصنف؟" : "Do you want to track stock for it?"
                }
                hint={
                  ar
                    ? "إذا اخترت «لا»، سيظهر الصنف في الفواتير بدون إدارة رصيد مخزني. هذا لا يحوّله إلى خدمة."
                    : "If you choose no, the item still appears on invoices but carries no stock balance. That does not make it a service."
                }
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <ChoiceCard
                  icon={<Check className="h-5 w-5" />}
                  title={ar ? "نعم، أتابع الرصيد" : "Yes, track the balance"}
                  description={
                    ar
                      ? "يُخصم عند البيع، ويزيد عند الشراء، ويُقيَّم بطريقة تكلفة."
                      : "Deducted on sale, increased on purchase, and valued by a costing method."
                  }
                  selected={trackInventory === true}
                  onClick={() => chooseTracking(true)}
                />
                <ChoiceCard
                  icon={<Package className="h-5 w-5" />}
                  title={ar ? "لا، بدون إدارة رصيد" : "No, no balance"}
                  description={
                    ar
                      ? "يظهر في الفاتورة فقط. لا رصيد ولا حركة ولا تقييم."
                      : "Appears on the invoice only. No balance, no movement, no valuation."
                  }
                  selected={trackInventory === false}
                  onClick={() => chooseTracking(false)}
                />
              </div>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-3 w-3" />
                {ar ? "رجوع" : "Back"}
              </button>
            </div>
          )}

          {/* ---------------------------------------------------- step 3 */}
          {step === 3 && nature && (
            <div className="space-y-4">
              <StepQuestion
                title={ar ? "أين يُستخدم هذا الصنف؟" : "Where is this item used?"}
                hint={ar ? "يمكن اختيار البيع والشراء معًا." : "You can use it for both."}
              />
              <div className="grid gap-2 sm:grid-cols-3">
                {(["sell", "purchase", "both"] as UsedFor[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setUsedFor(value)}
                    className={`rounded-lg border p-3 text-start text-xs font-medium transition ${
                      usedFor === value
                        ? "border-primary/60 bg-primary/10 text-foreground"
                        : "border-border bg-surface text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {value === "sell"
                      ? ar
                        ? "البيع فقط"
                        : "Selling only"
                      : value === "purchase"
                        ? ar
                          ? "الشراء فقط"
                          : "Purchasing only"
                        : ar
                          ? "البيع والشراء"
                          : "Both"}
                  </button>
                ))}
              </div>

              {/* Policy summary — the user sees the consequence before saving. */}
              <div className="rounded-lg border border-border bg-surface/60 p-3">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <PolicyChip label={ITEM_NATURE_LABELS[policy.item_nature][ar ? "ar" : "en"]} />
                  <PolicyChip
                    label={INVENTORY_POLICY_LABELS[policy.inventory_policy][ar ? "ar" : "en"]}
                    tone={policy.inventory_policy === "TRACKED" ? "primary" : "muted"}
                  />
                  {usedFor === "sell" || usedFor === "both" ? (
                    <PolicyChip label={ar ? "قابل للبيع" : "Sellable"} tone="success" />
                  ) : null}
                  {usedFor === "purchase" || usedFor === "both" ? (
                    <PolicyChip label={ar ? "قابل للشراء" : "Purchasable"} />
                  ) : null}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {describeItemPolicy(policy, lang)}
                </p>
              </div>

              {/* Identity — always required. */}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={ar ? "الاسم بالعربية" : "Name (Arabic)"} required>
                  <input
                    value={nameAr}
                    onChange={(event) => setNameAr(event.target.value)}
                    dir="rtl"
                    className={inputClass}
                    placeholder={ar ? "مثال: دقيق أبيض 50 كجم" : "e.g. White flour 50kg"}
                  />
                </Field>
                <Field label={ar ? "الاسم بالإنجليزية" : "Name (English)"}>
                  <input
                    value={nameEn}
                    onChange={(event) => setNameEn(event.target.value)}
                    dir="ltr"
                    className={inputClass}
                    placeholder="e.g. White flour 50kg"
                  />
                </Field>
                <Field label={ar ? "الكود (SKU)" : "SKU"}>
                  <input
                    value={sku}
                    onChange={(event) => setSku(event.target.value)}
                    className={inputClass}
                    placeholder="SKU-001"
                  />
                </Field>
                <Field label={ar ? "التصنيف" : "Category"}>
                  <select
                    value={categoryId}
                    onChange={(event) => setCategoryId(event.target.value)}
                    className={inputClass}
                  >
                    <option value="">{ar ? "اختر التصنيف..." : "Select category..."}</option>
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {ar ? category.name_ar || category.name : category.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={ar ? "سعر البيع" : "Sale price"}>
                  <AmountInput
                    value={salePrice === "" ? null : Number(salePrice)}
                    onValueChange={(v) => setSalePrice(v == null ? "" : String(v))}
                    min={0}
                    showInWords={false}
                  />
                </Field>
                <Field
                  label={ar ? "التكلفة المرجعية" : "Reference cost"}
                  hint={
                    ar
                      ? "قيمة تقديرية للهامش. ليست سجلًا للمشتريات."
                      : "An estimate for margin only. Not a purchase record."
                  }
                >
                  <AmountInput
                    value={referenceCost === "" ? null : Number(referenceCost)}
                    onValueChange={(v) => setReferenceCost(v == null ? "" : String(v))}
                    min={0}
                    showInWords={false}
                  />
                </Field>
                <Field label={ar ? "الضريبة %" : "Tax %"}>
                  <QuantityInput
                    value={taxRate === "" ? null : Number(taxRate)}
                    onValueChange={(v) => setTaxRate(v == null ? "" : String(v))}
                    decimals={2}
                    min={0}
                    max={100}
                    unit="%"
                  />
                </Field>
                <Field label={ar ? "وحدة القياس الأساسية" : "Base UOM"}>
                  <select
                    value={baseUomId}
                    onChange={(event) => setBaseUomId(event.target.value)}
                    className={inputClass}
                  >
                    <option value="">{ar ? "اختر وحدة القياس..." : "Select unit..."}</option>
                    {units.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {ar ? unit.name_ar || unit.name : unit.name} ({unit.short_name})
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              {/* These fields appear ONLY for a tracked good. */}
              {tracksStock && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-border/70 bg-muted/30 p-3">
                    <p className="text-xs font-semibold text-foreground">
                      {ar ? "تقييم المخزون" : "Inventory valuation"}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {ar
                        ? "يُحدد مركزيًا من إعدادات المخزون ويطبق على الأصناف المخزنية؛ لا يُختار لكل صنف."
                        : "Configured centrally in Stock Settings and applied to tracked items; it is not selected per item."}
                    </p>
                  </div>
                  <Field label={ar ? "التتبع الدقيق" : "Detailed tracking"}>
                    <select
                      value={tracking}
                      onChange={(event) => setTracking(event.target.value as ItemTracking)}
                      className={inputClass}
                    >
                      {(["NONE", "BATCH"] as ItemTracking[]).map((value) => (
                        <option key={value} value={value}>
                          {TRACKING_LABELS[value][ar ? "ar" : "en"]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label={
                      ar
                        ? "حد التنبيه الأدنى لهذا المنتج في المخزون"
                        : "This product's minimum stock alert threshold"
                    }
                    hint={
                      ar
                        ? "يظهر تنبيه النقص عندما يساوي الرصيد بوحدة قياس الصنف هذا الحد أو يقل عنه. الصفر يعني عدم تحديد حد تنبيه."
                        : "A low-stock alert appears when on-hand quantity in the item's unit reaches or falls below this value. Zero means no threshold is set."
                    }
                  >
                    <QuantityInput
                      value={minStock === "" ? null : Number(minStock)}
                      onValueChange={(value) => setMinStock(value == null ? "" : String(value))}
                      decimals={3}
                      min={0}
                      placeholder="0"
                    />
                  </Field>
                  {/* اختياري لأي سلعة مخزنية ذات محتوى ثابت الوزن. */}
                  <Field
                    label={
                      ar ? "الوزن الصافي المعتاد للعبوة (كجم)" : "Usual net package weight (kg)"
                    }
                    hint={
                      ar
                        ? "اختياري لأي سلعة مخزنية لها وزن صافٍ ثابت لكل كيس أو عبوة. يفيد في شراء الأكياس وبعض عمليات الطحن. لا يعرّف تحويلًا عامًا مثل كرتون إلى حبة."
                        : "Optional for any tracked good with a fixed net weight per bag or package. Used in bag purchases and some milling flows. It does not define general conversions such as carton to piece."
                    }
                  >
                    <QuantityInput
                      value={packageWeightKg === "" ? null : Number(packageWeightKg)}
                      onValueChange={(v) => setPackageWeightKg(v == null ? "" : String(v))}
                      decimals={3}
                      min={0}
                      unit="kg"
                      placeholder={ar ? "مثال: 50" : "e.g. 50"}
                    />
                  </Field>
                </div>
              )}

              {/* The explicit explanation the design asks for. */}
              {!tracksStock && policy.item_nature === "GOOD" && (
                <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
                  {ar
                    ? "هذا الصنف سيظهر في الفواتير بدون إدارة رصيد مخزني."
                    : "This item will appear on invoices without any inventory balance being managed."}
                </div>
              )}

              {!validation.valid && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                  {validation.errors[0]}
                </div>
              )}

              {/* Opening stock is deliberately NOT part of this dialog. */}
              {tracksStock && (
                <p className="text-[11px] text-muted-foreground">
                  {ar
                    ? "رصيد أول المدة يُدار ضمن إجراءات الترحيل المعتمدة، وليس كفاتورة شراء."
                    : "Opening stock is recorded later from the Inventory page as its own document — never as a purchase invoice."}
                </p>
              )}

              <button
                type="button"
                onClick={() => setStep(nature === "SERVICE" ? 1 : 2)}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-3 w-3" />
                {ar ? "رجوع" : "Back"}
              </button>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-surface/40 px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          {step === 3 && (
            <Button type="button" onClick={submit} loading={saving} disabled={!validation.valid}>
              {ar ? "حفظ الصنف" : "Create item"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- sub-parts */

const inputClass = fieldSurfaceClass;

function StepQuestion({ title, hint }: { title: string; hint: string }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function ChoiceCard({
  icon,
  title,
  description,
  selected,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col gap-2 rounded-lg border p-4 text-start transition ${
        selected
          ? "border-primary/60 bg-primary/10"
          : "border-border bg-surface hover:border-primary/30"
      }`}
    >
      <span
        className={`grid h-9 w-9 place-items-center rounded-md ${
          selected ? "bg-primary/20 text-primary" : "bg-surface-2 text-muted-foreground"
        }`}
      >
        {icon}
      </span>
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="text-[11px] leading-relaxed text-muted-foreground">{description}</span>
    </button>
  );
}

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </span>
      {children}
      {hint ? <span className="text-[11px] text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

function PolicyChip({
  label,
  tone = "muted",
}: {
  label: string;
  tone?: "muted" | "primary" | "success";
}) {
  const tones = {
    muted: "bg-surface-2 text-muted-foreground",
    primary: "bg-primary/15 text-primary",
    success: "bg-success/15 text-success",
  };
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${tones[tone]}`}>
      {label}
    </span>
  );
}
