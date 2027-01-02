/**
 * ProductCreateWorkspace — واجهة «إضافة صنف / منتج» الكاملة.
 *
 * شاشة مستقلة بنفس هيكل فاتورة البيع والتسوية الجردية والقيود الافتتاحية:
 *   • عمود رئيسي: ترويسة (طبيعة الصنف + الحالة) ثم أربعة أقسام مرقّمة —
 *     ① الهوية والتصنيف  ② الوحدات والأسعار  ③ المخزون والتخزين  ④ بيانات إضافية.
 *   • عمود جانبي ثابت (360px): معاينة حية، مصفوفة أسعار كل الوحدات،
 *     الوحدات الافتراضية، اكتمال البطاقة، وزرا الحفظ.
 *
 * الحفظ يطابق نموذج المنتج حرفياً (نفس الحقول ونفس إجراء حفظ الوحدات
 * saveProductUomSettingsFn) — لا مسار حفظ ثانٍ ولا مخطط بيانات جديد.
 *
 * لوحة المفاتيح: ↵ / Tab تنقل الحقول (طبقة التنقل الموحّدة)، ↑ ↓ بين صفوف
 * الوحدات، Alt+N وحدة جديدة، Alt+1…4 الأقسام، F2 الاسم،
 * Ctrl+↵ حفظ، Ctrl+Shift+↵ حفظ وجديد.
 */
import { UnitFormDialog } from "@/components/units/unit-form-dialog";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  CalendarClock,
  CircleCheck,
  CircleOff,
  CirclePause,
  FileText,
  Hash,
  Layers3,
  MapPin,
  Package,
  PackageCheck,
  Percent,
  RotateCcw,
  ScanBarcode,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Tag,
  Wand2,
  Warehouse,
  Weight,
  Recycle,
  Wheat,
  Wrench,
  Globe2,
  Award,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { useModules } from "@/lib/modules";
import { useCatalogModules } from "@/lib/catalog-modules";
import { supabase } from "@/integrations/supabase/client";
import { productKeys } from "@/lib/query-keys";
import { getCompanyCurrencySymbol } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { getStockSettings } from "@/lib/stock-settings";
import { toast } from "@/components/ui/sonner";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { useKeyboardWedge } from "@/hooks/use-keyboard-wedge";
import { QuantityInput } from "@/components/ui/quantity-input";
import { BarcodeScanner } from "@/components/barcode-scanner";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { ProductChoiceMenu, type ProductChoice } from "./product-choice-menu";
import { FormCombobox } from "@/components/products/product-form-combobox";
import { ITEM_ROLE_STYLES, type ItemClass } from "@/components/item-role-badge";
import {
  CatalogQuickAddDialog,
  type CatalogQuickAddKind,
} from "@/components/products/catalog-quick-add-dialog";
import {
  buildConversionNote,
  deriveConversion,
} from "@/components/products/product-uom-settings-editor";
import { saveProductUomSettingsFn } from "@/functions/inventory/save-product-uom-settings";
import {
  DEFAULT_USER_ITEM_POLICY_PREFERENCES,
  readUserItemPolicyPreferences,
  saveUserItemPolicyPreferences,
  type UserItemPolicyPreferences,
} from "@/lib/items/user-policy-preferences";
import { validateItemPolicy } from "@/lib/items";

import {
  EMPTY_PRODUCT_META,
  useCompanyCostingMethod,
  useProductCount,
  useProductCreateMeta,
  useProductUomSchemaReady,
  type ProductCreateMeta,
} from "./use-product-create-meta";
import {
  PRICE_DECIMALS,
  ProductUnitsGrid,
  defaultQuantityIncrement,
  roundPrice,
  type UnitDraft,
} from "./product-units-grid";
import {
  ProductCreateSummary,
  SaveButtons,
  type CompletenessItem,
  type PriceLadderRow,
  type GuideStep,
} from "./product-create-summary";
import { invalidateProductCaches } from "@/lib/products/invalidate-product-caches";

/* ─────────────────────────────────────────────────────────── ثوابت ── */

const ROLE_HINTS: Record<ItemClass, { ar: string; en: string; icon: ReactNode; tone: string }> = {
  RAW_MATERIAL: {
    ar: "يدخل في التصنيع أو الطحن",
    en: "Consumed in production",
    icon: <Wheat className="size-3.5" />,
    tone: "bg-amber-500/12 text-amber-600 dark:text-amber-300",
  },
  FINISHED_GOOD: {
    ar: "منتج جاهز للبيع — المعتاد",
    en: "Ready for sale",
    icon: <PackageCheck className="size-3.5" />,
    tone: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
  },
  BY_PRODUCT: {
    ar: "ينتج تبعاً لعملية تصنيع",
    en: "Produced alongside",
    icon: <Recycle className="size-3.5" />,
    tone: "bg-orange-500/12 text-orange-600 dark:text-orange-300",
  },
  SERVICE: {
    ar: "عمل أو أجرة بلا مخزون",
    en: "Work or fee",
    icon: <Wrench className="size-3.5" />,
    tone: "bg-violet-500/12 text-violet-600 dark:text-violet-300",
  },
  NON_STOCK_ITEM: {
    ar: "دون تتبع رصيد في المخزن",
    en: "No stock tracking",
    icon: <CircleOff className="size-3.5" />,
    tone: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
  },
  PACKAGING: {
    ar: "أكياس وكراتين للتعبئة",
    en: "Packing material",
    icon: <Package className="size-3.5" />,
    tone: "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
  },
};

type NatureKey = "stock" | "service" | "nonstock";
type DispatchStrategy = "INHERIT" | "FEFO" | "FIFO" | "MANUAL";

type FormState = {
  name: string;
  name_ar: string;
  item_class: string;
  sku: string;
  barcode: string;
  category_id: string;
  brand_id: string;
  unit_id: string;
  cost_price: number | null;
  sale_price: number | null;
  tax_rate: number | null;
  min_stock: number | null;
  package_weight_kg: number | null;
  package_type_id: string;
  shelf_location: string;
  origin_id: string;
  quality_grade_id: string;
  is_active: boolean;
};

const freshForm = (barcode = ""): FormState => ({
  name: "",
  name_ar: "",
  item_class: "FINISHED_GOOD",
  sku: "",
  barcode,
  category_id: "",
  brand_id: "",
  unit_id: "",
  cost_price: null,
  sale_price: null,
  tax_rate: null,
  min_stock: getStockSettings().defaultMinStock ?? 0,
  package_weight_kg: null,
  package_type_id: "",
  shelf_location: "",
  origin_id: "",
  quality_grade_id: "",
  is_active: true,
});

let rowSeq = 0;
const newRowKey = () => `uom-${Date.now().toString(36)}-${(rowSeq += 1)}`;

const splitBarcodes = (raw: string) =>
  raw
    .split(/[\r\n,،;]+/)
    .map((b) => b.trim())
    .filter(Boolean);

function natureOf(policy: UserItemPolicyPreferences): NatureKey {
  if (policy.item_nature === "SERVICE") return "service";
  if (policy.inventory_policy === "UNTRACKED") return "nonstock";
  return "stock";
}

function fmtPlain(value: number | null) {
  if (value == null) return "—";
  return toSystemDigits(
    value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }),
  );
}

function generateSku() {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const rand = Math.floor(Math.random() * 9000 + 1000);
  return `ITM-${ymd}-${rand}`;
}

const SECTIONS = [
  {
    id: "identity",
    ar: "الهوية والتصنيف",
    en: "Identity",
    icon: <Tag className="size-3.5" />,
    tone: "bg-sky-500/12 text-sky-600 dark:text-sky-300",
    ring: "ring-sky-500/20",
    solid: "bg-sky-500",
    accent: "from-sky-500/[0.07]",
  },
  {
    id: "units",
    ar: "الوحدات والأسعار",
    en: "Units & prices",
    icon: <Layers3 className="size-3.5" />,
    tone: "bg-violet-500/12 text-violet-600 dark:text-violet-300",
    ring: "ring-violet-500/20",
    solid: "bg-violet-500",
    accent: "from-violet-500/[0.07]",
  },
  {
    id: "stock",
    ar: "المخزون والتخزين",
    en: "Stock & storage",
    icon: <Warehouse className="size-3.5" />,
    tone: "bg-amber-500/12 text-amber-600 dark:text-amber-300",
    ring: "ring-amber-500/20",
    solid: "bg-amber-500",
    accent: "from-amber-500/[0.07]",
  },
  {
    id: "extra",
    ar: "بيانات إضافية",
    en: "More details",
    icon: <FileText className="size-3.5" />,
    tone: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
    ring: "ring-emerald-500/20",
    solid: "bg-emerald-500",
    accent: "from-emerald-500/[0.07]",
  },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

/* ─────────────────────────────────────────────────────────── مكونات صغيرة ── */

const UNIT_BARCODE_PREF_KEY = "product-create.units.show-barcode";

function Section({
  id,
  index,
  title,
  hint,
  action,
  children,
  muted = false,
}: {
  id: SectionId;
  index: number;
  title: string;
  hint?: string;
  /** محفوظ للتوافق؛ الأيقونة واللون يأتيان من تعريف القسم. */
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  muted?: boolean;
}) {
  const meta = SECTIONS.find((s) => s.id === id)!;
  return (
    <section
      id={`product-create-${id}`}
      data-section={id}
      className={cn(
        "relative scroll-mt-3 overflow-hidden rounded-2xl border border-border/70 bg-card p-3 shadow-xs transition sm:p-3.5",
        "animate-in fade-in slide-in-from-bottom-1 duration-300",
        muted && "opacity-60",
      )}
    >
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b to-transparent",
          meta.accent,
        )}
      />
      <header className="relative mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="relative shrink-0">
            <span
              className={cn(
                "grid size-9 place-items-center rounded-full ring-4 [&_svg]:size-4",
                meta.tone,
                meta.ring,
              )}
            >
              {meta.icon}
            </span>
            <span
              className={cn(
                "absolute -bottom-0.5 -end-0.5 grid size-4 place-items-center rounded-full font-mono text-[9px] font-black text-white ring-2 ring-card",
                meta.solid,
              )}
            >
              {toSystemDigits(index)}
            </span>
          </span>
          <div className="min-w-0">
            <h3 className="text-[13px] font-black leading-tight text-foreground">{title}</h3>
            {hint && <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{hint}</p>}
          </div>
        </div>
        {action}
      </header>
      <div className="relative">{children}</div>
    </section>
  );
}

function SwitchPill({
  checked,
  onChange,
  label,
  hint,
  disabled,
  icon,
  tone = "bg-primary/12 text-primary",
  activeBorder = "border-primary/35 bg-primary/[0.06]",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  icon?: ReactNode;
  /** لون دائرة الأيقونة عند التفعيل. */
  tone?: string;
  activeBorder?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-form-nav=""
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "flex w-full items-center justify-between gap-2 rounded-xl border text-start transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50",
        hint ? "min-h-11 py-1.5" : "h-9",
        icon ? "ps-1.5 pe-2.5" : "px-2.5",
        checked ? activeBorder : "border-border/80 bg-background",
      )}
    >
      {icon && (
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-full transition [&_svg]:size-3.5",
            checked ? tone : "bg-muted/60 text-muted-foreground",
          )}
        >
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-foreground">{label}</span>
        {hint && <span className="block truncate text-[9px] text-muted-foreground">{hint}</span>}
      </span>
      <span
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors",
          checked ? "bg-primary" : "bg-muted-foreground/25",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-4 rounded-full bg-white shadow transition-all",
            checked ? "end-0.5" : "start-0.5",
          )}
        />
      </span>
    </button>
  );
}

/* ─────────────────────────────────────────────────────────── الشاشة ── */

export interface ProductCreateWorkspaceProps {
  initialBarcode?: string;
  /**
   * وضع التعديل: معرّف منتج قائم. تُحمّل بياناته (مع الوحدات والأسعار
   * والباركودات) وتُملأ بها البطاقة، ويصبح الحفظ تحديثًا للمنتج نفسه
   * بدل إنشاء منتج جديد.
   */
  productId?: string;
}

export function ProductCreateWorkspace({ initialBarcode, productId }: ProductCreateWorkspaceProps) {
  const editing = Boolean(productId);
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const { checkQuota, isModuleEnabled } = useModules();
  const { config } = useCatalogModules();
  const userId = user?.id ?? null;

  const canViewCost =
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant");
  const canManage = hasRole("owner") || hasRole("manager");

  const metaQ = useProductCreateMeta();
  const meta: ProductCreateMeta = metaQ.data ?? EMPTY_PRODUCT_META;
  const costingQ = useCompanyCostingMethod();
  const countQ = useProductCount();
  const { ready: uomSchemaReady } = useProductUomSchemaReady();
  const allowAlternates = canManage && uomSchemaReady && config.enableUnits;

  const [policy, setPolicy] = useState<UserItemPolicyPreferences>(() =>
    userId ? readUserItemPolicyPreferences(userId) : DEFAULT_USER_ITEM_POLICY_PREFERENCES,
  );
  useEffect(() => {
    if (userId) setPolicy(readUserItemPolicyPreferences(userId));
  }, [userId]);

  const [form, setForm] = useState<FormState>(() => freshForm(initialBarcode ?? ""));
  const [rows, setRows] = useState<UnitDraft[]>([]);
  const [salesUomId, setSalesUomId] = useState("");
  const [purchaseUomId, setPurchaseUomId] = useState("");
  const [dispatch, setDispatch] = useState<DispatchStrategy>("INHERIT");
  const [saving, setSaving] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  /** عمود الباركود في «الوحدات والأسعار» — تفضيل محفوظ على الجهاز. */
  const [unitBarcodeVisible, setUnitBarcodeVisible] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem(UNIT_BARCODE_PREF_KEY) !== "0";
  });
  const toggleUnitBarcode = useCallback(() => {
    setUnitBarcodeVisible((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(UNIT_BARCODE_PREF_KEY, next ? "1" : "0");
      } catch {
        /* التخزين المحلي غير متاح — يبقى التفضيل للجلسة فقط */
      }
      return next;
    });
  }, []);
  const [quickAdd, setQuickAdd] = useState<CatalogQuickAddKind | null>(null);
  const quickAddTargetRef = useRef<"base" | "row">("base");
  const [activeSection, setActiveSection] = useState<SectionId>("identity");

  const rootRef = useFormNavigationScope<HTMLDivElement>();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  const set = useCallback(
    <K extends keyof FormState>(key: K, value: FormState[K]) =>
      setForm((f) => ({ ...f, [key]: value })),
    [],
  );

  /* ── وضع التعديل: تحميل المنتج القائم ووحداته وأسعاره ── */
  const editProductQuery = useQuery({
    queryKey: ["product-create-edit", productId],
    enabled: editing && Boolean(productId),
    retry: false,
    // يُقرأ الصنف من قاعدة البيانات عند كل فتح للتعديل؛ نسخة الكاش قد تسبق آخر شراء
    // أو تعديل، فتظهر تكلفة أو أسعار وحدات قديمة وتُحفظ فوق الجديدة.
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async () => {
      const { data: product, error: productError } = await (supabase as any)
        .from("products")
        .select(
          "id, name, name_ar, item_class, sku, barcode, category_id, brand_id, unit_id, base_uom_id, sales_uom_id, purchase_uom_id, cost_price, sale_price, tax_rate, min_stock, package_weight_kg, package_type_id, shelf_location, origin_id, quality_grade_id, is_active, item_nature, inventory_policy, tracking, costing_method, is_sellable, is_purchasable, batch_dispatch_strategy",
        )
        .eq("id", productId)
        .maybeSingle();
      if (productError) throw productError;
      if (!product) return null;

      const unitsResult = await (supabase as any)
        .from("product_uoms")
        .select(
          "id, unit_id, factor_to_base, conversion_basis, conversion_note, quantity_increment, can_purchase, can_sell, is_default_purchase, is_default_sale, is_base",
        )
        .eq("product_id", productId)
        .eq("is_active", true)
        .order("is_base", { ascending: false });
      // جدول الوحدات قد لا يكون موجودًا في قواعد قديمة — نعتبر الخطأ فارغًا فقط إن غاب الجدول.
      const uomRows = (unitsResult.error ? [] : (unitsResult.data ?? [])) as any[];
      const ids = uomRows.map((row) => row.id);
      const [priceResult, barcodeResult] =
        ids.length > 0
          ? await Promise.all([
              (supabase as any)
                .from("product_uom_prices")
                .select("product_uom_id, sale_price, purchase_price")
                .in("product_uom_id", ids),
              (supabase as any)
                .from("product_uom_barcodes")
                .select("product_uom_id, barcode, is_primary, is_active")
                .in("product_uom_id", ids)
                .eq("is_active", true),
            ])
          : [
              { data: [], error: null },
              { data: [], error: null },
            ];

      // سبب قواعد حقوق الباركود في قاعدة التعديل — نتجاهل أخطاء القراءة الناعمة هنا.
      return {
        product,
        rows: uomRows,
        prices: (priceResult.data ?? []) as any[],
        barcodes: (barcodeResult.data ?? []) as any[],
      };
    },
  });

  useEffect(() => {
    const data = editProductQuery.data;
    if (!editing || !data) return;
    const p = data.product as any;
    setForm({
      name: p.name ?? "",
      name_ar: p.name_ar ?? "",
      item_class: p.item_class ?? "",
      sku: p.sku ?? "",
      barcode: p.barcode ?? "",
      category_id: p.category_id ?? "",
      brand_id: p.brand_id ?? "",
      unit_id: p.base_uom_id ?? p.unit_id ?? "",
      cost_price: p.cost_price != null ? Number(p.cost_price) : null,
      sale_price: p.sale_price != null ? Number(p.sale_price) : null,
      tax_rate: p.tax_rate != null ? Number(p.tax_rate) : null,
      min_stock: p.min_stock != null ? Number(p.min_stock) : null,
      package_weight_kg: p.package_weight_kg != null ? Number(p.package_weight_kg) : null,
      package_type_id: p.package_type_id ?? "",
      shelf_location: p.shelf_location ?? "",
      origin_id: p.origin_id ?? "",
      quality_grade_id: p.quality_grade_id ?? "",
      is_active: p.is_active ?? true,
    });
    const inventoryPolicy = p.inventory_policy ?? "TRACKED";
    setPolicy({
      item_nature: p.item_nature ?? "GOOD",
      inventory_policy: inventoryPolicy,
      tracking: p.tracking ?? "NONE",
      costing_method:
        inventoryPolicy === "TRACKED" && p.costing_method === "NONE"
          ? "MOVING_AVERAGE"
          : (p.costing_method ?? "MOVING_AVERAGE"),
      is_sellable: p.is_sellable ?? true,
      is_purchasable: p.is_purchasable ?? true,
    });
    setDispatch((p.batch_dispatch_strategy as DispatchStrategy | null) ?? "INHERIT");

    const baseRow = data.rows.find((row: any) => row.is_base);
    const baseId = p.base_uom_id ?? p.unit_id ?? baseRow?.unit_id ?? "";
    setSalesUomId(p.sales_uom_id ?? baseId);
    setPurchaseUomId(p.purchase_uom_id ?? baseId);

    const priceById = new Map<string, any>(
      data.prices.map((price: any) => [price.product_uom_id, price]),
    );
    const codesById = new Map<string, any[]>();
    for (const code of data.barcodes) {
      codesById.set(code.product_uom_id, [...(codesById.get(code.product_uom_id) ?? []), code]);
    }
    setRows(
      data.rows
        .filter((row: any) => !row.is_base)
        .map((row: any) => {
          const price = priceById.get(row.id);
          const codes = (codesById.get(row.id) ?? []).sort(
            (a, b) => Number(b.is_primary) - Number(a.is_primary),
          );
          return {
            key: newRowKey(),
            unit_id: row.unit_id,
            factor_to_base: String(row.factor_to_base),
            conversion_basis: row.conversion_basis,
            conversion_note: row.conversion_note ?? "",
            quantity_increment: String(row.quantity_increment),
            can_purchase: row.can_purchase,
            can_sell: row.can_sell,
            sale_price: price?.sale_price == null ? "" : String(price.sale_price),
            purchase_price: price?.purchase_price == null ? "" : String(price.purchase_price),
            barcodes: codes.map((code) => code.barcode).join("\n"),
          } satisfies UnitDraft;
        }),
    );
  }, [editing, editProductQuery.data]);

  const nature = natureOf(policy);
  const tracked = policy.item_nature === "GOOD" && policy.inventory_policy === "TRACKED";
  const currencySymbol = getCompanyCurrencySymbol();
  const baseUnit = meta.units.find((u) => u.id === form.unit_id);
  const unitLabel = (id: string) => {
    const u = meta.units.find((x) => x.id === id);
    return u ? (ar ? u.name_ar || u.name : u.name || u.name_ar || "") : "";
  };
  const labelOf = (en: string, arName: string | null) => (ar ? arName || en : en || arName || "");

  /* التركيز على الاسم عند الفتح */
  useEffect(() => {
    const raf = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, []);

  /* الوحدة الافتراضية تبقى صالحة: تعود إلى الأساس إن أُلغيت وحدتها. */
  useEffect(() => {
    if (!form.unit_id) return;
    const sellOk = rows.some((r) => r.unit_id === salesUomId && r.can_sell);
    const buyOk = rows.some((r) => r.unit_id === purchaseUomId && r.can_purchase);
    if (policy.is_sellable && (!salesUomId || (salesUomId !== form.unit_id && !sellOk)))
      setSalesUomId(form.unit_id);
    if (policy.is_purchasable && (!purchaseUomId || (purchaseUomId !== form.unit_id && !buyOk)))
      setPurchaseUomId(form.unit_id);
  }, [form.unit_id, rows, salesUomId, purchaseUomId, policy.is_sellable, policy.is_purchasable]);

  /* قارئ الباركود (لوحة مفاتيح) يملأ باركود الأساس. */
  useKeyboardWedge({
    onScan: (code) => {
      set("barcode", code);
      toast.success(ar ? "تمت قراءة الباركود" : "Barcode received", { duration: 1500 });
    },
    disabled: !isModuleEnabled("barcode") || scannerOpen,
  });

  /* ── طبيعة الصنف ── */
  const applyNature = (key: NatureKey) => {
    const patch: Partial<UserItemPolicyPreferences> =
      key === "stock"
        ? {
            item_nature: "GOOD",
            inventory_policy: "TRACKED",
            costing_method: "MOVING_AVERAGE",
            is_sellable: true,
            is_purchasable: true,
          }
        : key === "service"
          ? {
              item_nature: "SERVICE",
              inventory_policy: "UNTRACKED",
              tracking: "NONE",
              costing_method: "NONE",
              is_sellable: true,
              is_purchasable: false,
            }
          : {
              item_nature: "GOOD",
              inventory_policy: "UNTRACKED",
              tracking: "NONE",
              costing_method: "NONE",
              is_sellable: true,
              is_purchasable: true,
            };
    setPolicy((p) => ({ ...p, ...patch }));
    setForm((f) =>
      ["", "FINISHED_GOOD", "SERVICE", "NON_STOCK_ITEM"].includes(f.item_class)
        ? {
            ...f,
            item_class:
              key === "stock" ? "FINISHED_GOOD" : key === "service" ? "SERVICE" : "NON_STOCK_ITEM",
          }
        : f,
    );
  };

  /* ── وحدة الأساس: إعادة اشتقاق التحويلات وحذف غير المتوافق ── */
  const changeBaseUnit = useCallback(
    (unitId: string) => {
      const nextBase = meta.units.find((u) => u.id === unitId);
      setForm((f) => ({ ...f, unit_id: unitId }));
      setRows((current) => {
        let dropped = 0;
        const next = current
          .filter((r) => {
            if (!r.unit_id) return true;
            const keep =
              r.unit_id !== unitId &&
              deriveConversion(
                meta.units.find((u) => u.id === r.unit_id),
                nextBase,
              ) !== null;
            if (!keep) dropped += 1;
            return keep;
          })
          .map((r) => {
            const conv = deriveConversion(
              meta.units.find((u) => u.id === r.unit_id),
              nextBase,
            );
            if (!conv) return r;
            return conv.basis === "STANDARD"
              ? {
                  ...r,
                  conversion_basis: conv.basis,
                  factor_to_base: conv.factor ?? r.factor_to_base,
                }
              : { ...r, conversion_basis: conv.basis };
          });
        if (dropped > 0) {
          toast.info(
            ar
              ? `أُزيلت ${toSystemDigits(dropped)} وحدة غير متوافقة مع وحدة الأساس الجديدة`
              : `${dropped} incompatible unit(s) removed`,
          );
        }
        return next;
      });
    },
    [meta.units, ar],
  );

  /* ── إضافة وحدة ── */
  const addUnit = useCallback(
    (unitId?: string) => {
      if (!allowAlternates) return;
      if (!form.unit_id) {
        toast.error(ar ? "اختر وحدة الأساس أولاً" : "Choose the base unit first");
        return;
      }
      const unit = unitId ? meta.units.find((u) => u.id === unitId) : undefined;
      const conv = unit ? deriveConversion(unit, baseUnit) : null;
      const factor = conv?.factor ?? "";
      const row: UnitDraft = {
        key: newRowKey(),
        unit_id: unit?.id ?? "",
        factor_to_base: factor,
        conversion_basis: conv?.basis ?? "ITEM_SPECIFIC",
        conversion_note: "",
        quantity_increment: defaultQuantityIncrement(unit, factor || "1"),
        can_purchase: true,
        can_sell: true,
        sale_price: "",
        purchase_price: "",
        barcodes: "",
      };
      setRows((r) => [...r, row]);
      // الوحدة المختارة سريعاً ينتقل التركيز إلى محتواها/سعرها، وإلا يُفتح منتقي الوحدة.
      window.setTimeout(() => {
        const grid = document.querySelector<HTMLElement>("[data-units-grid]");
        const idx = rows.length + 1;
        const target = unit
          ? (grid?.querySelector<HTMLElement>(
              `[data-grid-row="${idx}"][data-grid-col="factor"] input`,
            ) ??
            grid?.querySelector<HTMLElement>(
              `[data-grid-row="${idx}"][data-grid-col="purchase"] input`,
            ))
          : grid?.querySelector<HTMLElement>(
              `[data-grid-row="${idx}"][data-grid-col="unit"] button`,
            );
        target?.focus();
        if (target instanceof HTMLInputElement) target.select();
        target?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }, 60);
    },
    [allowAlternates, form.unit_id, meta.units, baseUnit, rows.length, ar],
  );

  /* ── إضافة سريعة للبيانات المرجعية ── */
  const openQuickAdd = (kind: CatalogQuickAddKind, target: "base" | "row" = "base") => {
    quickAddTargetRef.current = target;
    setQuickAdd(kind);
  };
  const handleQuickAddCreated = (kind: CatalogQuickAddKind, row: Record<string, any>) => {
    const metaKey: Record<CatalogQuickAddKind, keyof ProductCreateMeta> = {
      category: "categories",
      brand: "brands",
      unit: "units",
      origin: "origins",
      quality: "qualities",
      packagingType: "packagingTypes",
    };
    const key = metaKey[kind];
    qc.setQueryData(productKeys.meta(), (current: ProductCreateMeta | undefined) => {
      const next = { ...(current ?? meta) };
      const existing = ((next[key] as { id?: string }[]) ?? []).filter((r) => r?.id !== row.id);
      (next as any)[key] = [...existing, row];
      return next;
    });
    if (kind === "category") set("category_id", row.id);
    if (kind === "brand") set("brand_id", row.id);
    if (kind === "origin") set("origin_id", row.id);
    if (kind === "quality") set("quality_grade_id", row.id);
    if (kind === "packagingType") set("package_type_id", row.id);
    if (kind === "unit") {
      if (!form.unit_id || quickAddTargetRef.current === "base") changeBaseUnit(row.id);
      else if (deriveConversion(row as any, baseUnit) !== null) {
        window.setTimeout(() => addUnit(row.id), 0);
      }
    }
  };

  /* ── مصفوفة الأسعار للعمود الجانبي ── */
  const ladder: PriceLadderRow[] = useMemo(() => {
    if (!form.unit_id) return [];
    const base: PriceLadderRow = {
      unitId: form.unit_id,
      label: unitLabel(form.unit_id),
      factor: 1,
      isBase: true,
      sale: form.sale_price,
      purchase: form.cost_price,
      saleAuto: false,
      purchaseAuto: false,
      canSell: policy.is_sellable,
      canPurchase: policy.is_purchasable,
      barcodes: form.barcode.trim() ? 1 : 0,
    };
    const alternates = rows
      .filter((r) => r.unit_id)
      .map((r) => {
        const factor = Number(r.factor_to_base) || 0;
        const typedSale = r.sale_price.trim() === "" ? null : Number(r.sale_price);
        const typedBuy = r.purchase_price.trim() === "" ? null : Number(r.purchase_price);
        return {
          unitId: r.unit_id,
          label: unitLabel(r.unit_id),
          factor,
          isBase: false,
          sale:
            typedSale ?? (form.sale_price != null && factor > 0 ? form.sale_price * factor : null),
          purchase:
            typedBuy ?? (form.cost_price != null && factor > 0 ? form.cost_price * factor : null),
          saleAuto: typedSale == null && form.sale_price != null,
          purchaseAuto: typedBuy == null && form.cost_price != null,
          canSell: policy.is_sellable && r.can_sell,
          canPurchase: policy.is_purchasable && r.can_purchase,
          barcodes: splitBarcodes(r.barcodes).length,
        } satisfies PriceLadderRow;
      });
    return [base, ...alternates];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.unit_id, form.sale_price, form.cost_price, form.barcode, rows, policy, meta.units, ar]);

  /* ── الاكتمال والتحقق ── */
  const completeness: CompletenessItem[] = [
    {
      key: "name",
      label: ar ? "الاسم العربي" : "Arabic name",
      done: !!form.name_ar.trim(),
      required: true,
    },
    {
      key: "unit",
      label: ar ? "وحدة الأساس" : "Base unit",
      done: !!form.unit_id,
      required: config.enableUnits,
    },
    {
      key: "sale",
      label: ar ? "سعر البيع" : "Sale price",
      done: !policy.is_sellable || (form.sale_price ?? 0) > 0,
    },
    ...(canViewCost
      ? [{ key: "cost", label: ar ? "سعر الشراء" : "Cost", done: (form.cost_price ?? 0) > 0 }]
      : []),
    { key: "category", label: ar ? "التصنيف" : "Category", done: !!form.category_id },
    { key: "sku", label: "SKU", done: !!form.sku.trim() },
    { key: "barcode", label: ar ? "الباركود" : "Barcode", done: !!form.barcode.trim() },
    {
      key: "units",
      label: ar ? "وحدات إضافية" : "Extra units",
      done: rows.some((r) => r.unit_id),
    },
  ];

  const pendingRow = rows.find(
    (r) => r.unit_id && r.conversion_basis !== "STANDARD" && !(Number(r.factor_to_base) > 0),
  );
  const loadingEdit = editing && editProductQuery.isLoading;
  const blockedHint = loadingEdit
    ? ar
      ? "جارٍ تحميل بيانات الصنف..."
      : "Loading item data..."
    : !form.name_ar.trim()
      ? ar
        ? "اكتب اسم الصنف بالعربية للحفظ"
        : "Enter the Arabic name to save"
      : pendingRow
        ? ar
          ? `حدد محتوى وحدة «${unitLabel(pendingRow.unit_id)}» من وحدة الأساس`
          : "Enter the factor for every extra unit"
        : null;
  const canSubmit = !blockedHint && !metaQ.isLoading;

  /* ── التصفير لصنف جديد ── */
  const reset = useCallback(() => {
    setForm(freshForm());
    setRows([]);
    setSalesUomId("");
    setPurchaseUomId("");
    setDispatch("INHERIT");
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    requestAnimationFrame(() => nameRef.current?.focus());
  }, []);

  /* ── الحفظ — نفس منطق نموذج المنتج تماماً ── */
  const save = useCallback(
    async (andNew: boolean) => {
      if (saving) return;
      if (!form.name_ar.trim()) {
        toast.error(ar ? "اسم المنتج بالعربية مطلوب" : "An Arabic product name is required.");
        nameRef.current?.focus();
        return;
      }
      if (!editing) {
        const quota = checkQuota("products", countQ.data ?? 0);
        if (!quota.allowed) {
          toast.error(ar ? quota.message?.ar : quota.message?.en);
          return;
        }
      }
      const policyCheck = validateItemPolicy(policy);
      if (!policyCheck.valid) {
        toast.error(ar ? policyCheck.errors[0] : "The selected item policy is not valid.");
        return;
      }
      if (pendingRow) {
        toast.error(blockedHint ?? "");
        return;
      }
      const liveRows = rows.filter((r) => r.unit_id && r.unit_id !== form.unit_id);
      if (allowAlternates && liveRows.length > 0 && !form.unit_id) {
        toast.error(ar ? "اختر وحدة أساس قبل حفظ الوحدات البديلة" : "Choose a base unit first.");
        return;
      }
      const costingMethod = costingQ.data ?? "MOVING_AVERAGE";
      setSaving(true);
      try {
        const payload = {
          name: form.name.trim() || form.name_ar.trim(),
          name_ar: form.name_ar.trim() || null,
          sku: form.sku.trim() || null,
          barcode: form.barcode.trim() || null,
          category_id: form.category_id || null,
          item_class: form.item_class || null,
          brand_id: config.enableBrands ? form.brand_id || null : null,
          unit_id: config.enableUnits ? form.unit_id || null : null,
          ...(uomSchemaReady
            ? {
                base_uom_id: config.enableUnits ? form.unit_id || null : null,
                sales_uom_id: policy.is_sellable ? salesUomId || form.unit_id || null : null,
                purchase_uom_id: policy.is_purchasable
                  ? purchaseUomId || form.unit_id || null
                  : null,
              }
            : {}),
          cost_price: Number(form.cost_price) || 0,
          sale_price: Number(form.sale_price) || 0,
          tax_rate: Number(form.tax_rate) || 0,
          min_stock: tracked ? Number(form.min_stock) || 0 : 0,
          track_expiry: policy.tracking === "BATCH",
          package_weight_kg: tracked ? form.package_weight_kg || null : null,
          package_type_id: tracked ? form.package_type_id || null : null,
          shelf_location: form.shelf_location.trim() || null,
          origin_id: config.enableOrigins ? form.origin_id || null : null,
          quality_grade_id: config.enableQualityGrades ? form.quality_grade_id || null : null,
          is_active: form.is_active,
          item_nature: policy.item_nature,
          inventory_policy: policy.inventory_policy,
          tracking: policy.tracking,
          costing_method: policy.inventory_policy === "TRACKED" ? costingMethod : "NONE",
          is_sellable: policy.is_sellable,
          is_purchasable: policy.is_purchasable,
          batch_dispatch_strategy:
            policy.tracking === "BATCH" && dispatch !== "INHERIT" ? dispatch : null,
          is_custody_item: false,
        };
        // عند التعديل تُرسل التكلفة فقط إذا غيّرها المستخدم عن القيمة المحمّلة من قاعدة
        // البيانات؛ وقاعدة البيانات ترفض تعديلها يدوياً إن كان للصنف رصيد (المتوسط المتحرك).
        const loadedCost = Number((editProductQuery.data?.product as any)?.cost_price ?? 0) || 0;
        const costChanged = (Number(form.cost_price) || 0) !== loadedCost;
        const finalPayload =
          editing && !costChanged
            ? (() => {
                const { cost_price: _unchangedCost, ...rest } = payload;
                return rest;
              })()
            : payload;
        const { data: saved, error } = await (
          editing
            ? (supabase.from("products") as any).update(finalPayload).eq("id", productId)
            : (supabase.from("products") as any).insert(finalPayload)
        )
          .select("id")
          .single();
        if (error) {
          const e = error as { code?: string; message?: string };
          if (e.code === "23505" || /duplicate key|products_barcode_key/i.test(e.message ?? "")) {
            toast.error(
              ar ? "هذا الباركود مستخدم لمنتج آخر بالفعل." : "This barcode is already in use.",
            );
            return;
          }
          toast.error(e.message ?? "Unable to save the product.");
          return;
        }

        if (allowAlternates && form.unit_id) {
          const baseIncrement = ["COUNT", "PACKAGING"].includes(baseUnit?.dimension_code ?? "")
            ? 1
            : 0.001;
          const salesId = liveRows.some((r) => r.unit_id === salesUomId && r.can_sell)
            ? salesUomId
            : form.unit_id;
          const purchaseId = liveRows.some((r) => r.unit_id === purchaseUomId && r.can_purchase)
            ? purchaseUomId
            : form.unit_id;
          const units = [
            {
              unitId: form.unit_id,
              factorToBase: 1,
              conversionBasis: "STANDARD",
              conversionNote: null as string | null,
              quantityIncrement: baseIncrement,
              canSell: policy.is_sellable,
              canPurchase: policy.is_purchasable,
              defaultSale: policy.is_sellable && salesId === form.unit_id,
              defaultPurchase: policy.is_purchasable && purchaseId === form.unit_id,
              isBase: true,
              salePrice: null as number | null,
              purchasePrice: null as number | null,
            },
            ...liveRows.map((r) => {
              const rowUnit = meta.units.find((u) => u.id === r.unit_id);
              const derived = deriveConversion(rowUnit, baseUnit);
              const basis = derived?.basis ?? r.conversion_basis;
              const factor =
                basis === "STANDARD" && derived?.factor ? derived.factor : r.factor_to_base;
              const note =
                basis === "STANDARD"
                  ? null
                  : r.conversion_note.trim() ||
                    buildConversionNote(
                      rowUnit?.name_ar || rowUnit?.name || "",
                      String(Number(factor)),
                      baseUnit?.name_ar || baseUnit?.name || "",
                    );
              return {
                unitId: r.unit_id,
                factorToBase: Number(factor),
                conversionBasis: basis,
                conversionNote: note,
                quantityIncrement: Number(r.quantity_increment),
                canSell: policy.is_sellable && r.can_sell,
                canPurchase: policy.is_purchasable && r.can_purchase,
                defaultSale: policy.is_sellable && r.can_sell && salesId === r.unit_id,
                defaultPurchase:
                  policy.is_purchasable && r.can_purchase && purchaseId === r.unit_id,
                isBase: false,
                // تقريب لـ 9 خانات كما يفرض الخادم (numeric(24,9)).
                salePrice: r.sale_price.trim() === "" ? null : roundPrice(Number(r.sale_price)),
                purchasePrice:
                  r.purchase_price.trim() === "" ? null : roundPrice(Number(r.purchase_price)),
              };
            }),
          ];
          const barcodes = [
            ...(form.barcode.trim()
              ? [{ unitId: form.unit_id, barcode: form.barcode.trim(), isPrimary: true }]
              : []),
            ...liveRows.flatMap((r) =>
              splitBarcodes(r.barcodes).map((barcode, i) => ({
                unitId: r.unit_id,
                barcode,
                isPrimary: i === 0,
              })),
            ),
          ];
          try {
            await saveProductUomSettingsFn({
              data: { productId: saved.id, units, barcodes, companyId: 1 },
            });
          } catch (uomError) {
            console.error("[product-create] unit settings save failed", uomError);
            toast.error(
              ar
                ? `${editing ? "حُفظت بيانات الصنف" : "حُفظ الصنف"}، لكن تعذر حفظ وحداته: ${(uomError as Error).message}`
                : `The item was saved, but its units were not: ${(uomError as Error).message}`,
            );
            invalidateProductCaches(qc, saved.id);
            navigate({ to: "/products", search: { productId: saved.id } as any });
            return;
          }
        }

        if (userId && !editing) saveUserItemPolicyPreferences(userId, policy);
        invalidateProductCaches(qc, saved.id);
        toast.success(
          editing
            ? ar
              ? `تم حفظ تعديلات الصنف «${form.name_ar.trim()}»`
              : `Item "${payload.name}" updated`
            : ar
              ? `تم إنشاء الصنف «${form.name_ar.trim()}»`
              : `Item "${payload.name}" created`,
        );
        if (andNew && !editing) reset();
        else navigate({ to: "/products", search: { productId: saved.id } as any });
      } catch (unexpected) {
        console.error("[product-create] save failed", unexpected);
        toast.error(
          ar
            ? "تعذّر الاتصال بالخادم أثناء الحفظ. تحقق من الاتصال ثم أعد المحاولة."
            : "Could not reach the server while saving.",
        );
      } finally {
        setSaving(false);
      }
    },
    [
      saving,
      editing,
      productId,
      form,
      ar,
      checkQuota,
      countQ.data,
      policy,
      pendingRow,
      blockedHint,
      rows,
      allowAlternates,
      costingQ.data,
      config,
      uomSchemaReady,
      salesUomId,
      purchaseUomId,
      tracked,
      dispatch,
      baseUnit,
      meta.units,
      qc,
      navigate,
      userId,
      reset,
    ],
  );

  /* ── التنقل بين الأقسام ── */
  const jumpTo = useCallback((id: SectionId) => {
    const el = document.getElementById(`product-create-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveSection(id);
    const first = el.querySelector<HTMLElement>(
      "input:not([disabled]), button[data-form-nav]:not([disabled])",
    );
    window.setTimeout(() => first?.focus({ preventScroll: true }), 250);
  }, []);

  /* إبراز القسم الظاهر في شريط الأقسام */
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        const id = visible?.target.getAttribute("data-section") as SectionId | null;
        if (id) setActiveSection(id);
      },
      { root, rootMargin: "0px 0px -60% 0px", threshold: 0 },
    );
    root.querySelectorAll("[data-section]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [tracked]);

  /* ── اختصارات لوحة المفاتيح على مستوى الشاشة ── */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (quickAdd || scannerOpen) return;
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        void save(event.shiftKey);
        return;
      }
      if (event.key === "F2") {
        event.preventDefault();
        nameRef.current?.focus();
        nameRef.current?.select();
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const code = event.code;
        if (code === "KeyN") {
          event.preventDefault();
          addUnit();
          return;
        }
        const digit = /^Digit([1-4])$/.exec(code)?.[1];
        if (digit) {
          event.preventDefault();
          const section = SECTIONS[Number(digit) - 1];
          if (section && (section.id !== "stock" || tracked)) jumpTo(section.id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, addUnit, jumpTo, quickAdd, scannerOpen, tracked]);

  /* ── خيارات القوائم ── */
  const categoryOptions = useMemo(() => {
    const byParent = new Map<string | null, typeof meta.categories>();
    for (const c of meta.categories) {
      const p = c.parent_id ?? null;
      byParent.set(p, [...(byParent.get(p) ?? []), c]);
    }
    const out: { id: string; label: string; level: number; icon: ReactNode }[] = [];
    const walk = (parent: string | null, level: number) => {
      for (const c of byParent.get(parent) ?? []) {
        out.push({
          id: c.id,
          label: labelOf(c.name, c.name_ar),
          level,
          icon: <Tag className="size-3.5" />,
        });
        if (level < 6) walk(c.id, level + 1);
      }
    };
    walk(null, 0);
    // تصنيفات أبوها غير موجود
    for (const c of meta.categories)
      if (!out.some((o) => o.id === c.id))
        out.push({
          id: c.id,
          label: labelOf(c.name, c.name_ar),
          level: 0,
          icon: <Tag className="size-3.5" />,
        });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.categories, ar]);

  const roleKey = (form.item_class || "") as ItemClass | "";
  const roleHint = roleKey ? ROLE_HINTS[roleKey] : null;
  const natureChoices: ProductChoice<NatureKey>[] = [
    {
      key: "stock",
      title: ar ? "سلعة مخزنية" : "Stocked good",
      hint: ar ? "يُتتبع رصيدها وتكلفتها في المستودعات" : "Stock balance and cost are tracked",
      icon: <Package className="size-4" />,
      tone: "bg-sky-500/12 text-sky-600 dark:text-sky-300",
    },
    {
      key: "service",
      title: ar ? "خدمة" : "Service",
      hint: ar ? "عمل أو أجرة تُباع بلا مخزون" : "Work or fee, no stock",
      icon: <Sparkles className="size-4" />,
      tone: "bg-violet-500/12 text-violet-600 dark:text-violet-300",
    },
    {
      key: "nonstock",
      title: ar ? "غير مخزني" : "Non-stocked",
      hint: ar ? "يُشترى ويُباع دون تتبع رصيد" : "Bought and sold without stock",
      icon: <Boxes className="size-4" />,
      tone: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
    },
  ];
  const statusChoices: ProductChoice<"active" | "inactive">[] = [
    {
      key: "active",
      title: ar ? "نشط" : "Active",
      hint: ar ? "يظهر في البيع والشراء والبحث" : "Available everywhere",
      icon: <CircleCheck className="size-4" />,
      tone: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
    },
    {
      key: "inactive",
      title: ar ? "موقوف" : "Inactive",
      hint: ar ? "يُحفظ ويُخفى من المستندات الجديدة" : "Hidden from new documents",
      icon: <CirclePause className="size-4" />,
      tone: "bg-rose-500/12 text-rose-600 dark:text-rose-300",
    },
  ];
  const currentNature = natureChoices.find((n) => n.key === nature)!;

  const visibleSections = SECTIONS.filter((s) => s.id !== "stock" || tracked);

  /* مسار البطاقة في العمود الجانبي: حالة كل قسم وما ينقصه باختصار. */
  const extraUnits = rows.filter((r) => r.unit_id).length;
  const guideSteps: GuideStep[] = visibleSections.map((s, i) => {
    const base = {
      id: s.id,
      index: i + 1,
      title: ar ? s.ar : s.en,
      icon: s.icon,
      tone: s.tone,
      solid: s.solid,
      shortcut: `Alt+${SECTIONS.indexOf(s) + 1}`,
    };
    if (s.id === "identity") {
      const named = !!form.name_ar.trim();
      return {
        ...base,
        state: named ? "done" : "required",
        note: named
          ? [categoryOptions.find((c) => c.id === form.category_id)?.label, form.sku.trim()]
              .filter(Boolean)
              .join(" · ") || (ar ? "الاسم جاهز" : "Name ready")
          : ar
            ? "اكتب اسم الصنف بالعربية"
            : "Enter the Arabic name",
      };
    }
    if (s.id === "units") {
      const hasUnit = !config.enableUnits || !!form.unit_id;
      const priced = !policy.is_sellable || (form.sale_price ?? 0) > 0;
      return {
        ...base,
        state: hasUnit && priced && !pendingRow ? "done" : hasUnit ? "todo" : "required",
        note: !hasUnit
          ? ar
            ? "اختر وحدة الأساس"
            : "Pick the base unit"
          : pendingRow
            ? ar
              ? "حدد محتوى الوحدة الإضافية"
              : "Set the extra unit factor"
            : !priced
              ? ar
                ? "أدخل سعر البيع"
                : "Enter the sale price"
              : ar
                ? `${toSystemDigits(extraUnits + 1)} ${extraUnits ? "وحدات" : "وحدة"} · ${fmtPlain(form.sale_price)} ${currencySymbol}`
                : `${extraUnits + 1} unit(s) · ${fmtPlain(form.sale_price)} ${currencySymbol}`,
      };
    }
    if (s.id === "stock") {
      const defaultMin = getStockSettings().defaultMinStock ?? 0;
      const customMin = (form.min_stock ?? 0) > 0 && form.min_stock !== defaultMin;
      const filled = [
        customMin,
        !!form.shelf_location.trim(),
        !!form.package_type_id,
        (form.package_weight_kg ?? 0) > 0,
      ].filter(Boolean).length;
      return {
        ...base,
        state: filled ? "done" : "optional",
        note: filled
          ? [
              customMin ? `${ar ? "الحد" : "Min"} ${toSystemDigits(form.min_stock ?? 0)}` : null,
              form.shelf_location.trim() || null,
              policy.tracking === "BATCH" ? (ar ? "دفعات" : "Batches") : null,
            ]
              .filter(Boolean)
              .join(" · ")
          : ar
            ? "اختياري — الحد الأدنى والرف والتعبئة"
            : "Optional — min level, shelf, packing",
      };
    }
    const filled = [(form.tax_rate ?? 0) > 0, !!form.origin_id, !!form.quality_grade_id].filter(
      Boolean,
    ).length;
    return {
      ...base,
      state: filled ? "done" : "optional",
      note: filled
        ? (form.tax_rate ?? 0) > 0
          ? `${ar ? "ضريبة" : "Tax"} ${toSystemDigits(form.tax_rate ?? 0)}%`
          : ar
            ? "تمت الإضافة"
            : "Added"
        : ar
          ? "اختياري — الضريبة والمنشأ والجودة"
          : "Optional — tax, origin, quality",
    };
  });

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          <div
            ref={rootRef}
            data-form-nav-scope
            dir={ar ? "rtl" : "ltr"}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-visible lg:grid lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_350px] lg:gap-3 lg:overflow-hidden"
          >
            {/* ───────────── العمود الرئيسي */}
            <div className="flex min-w-0 flex-col overflow-visible px-1 lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0">
              <div className="flex min-h-0 flex-1 flex-col overflow-visible rounded-2xl border border-border/80 bg-card shadow-sm lg:overflow-hidden">
                {/* الترويسة: العنوان + طبيعة الصنف + الحالة */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="grid size-9 place-items-center rounded-full bg-gradient-to-br from-primary/20 to-primary/5 text-primary ring-4 ring-primary/10">
                      <PackageCheck className="size-4" />
                    </span>
                    <div>
                      <h2 className="text-[13px] font-black leading-tight text-foreground">
                        {ar
                          ? editing
                            ? "تعديل الصنف"
                            : "بطاقة صنف جديد"
                          : editing
                            ? "Edit item"
                            : "New item card"}
                      </h2>
                      <p className="text-[10px] text-muted-foreground">
                        {ar
                          ? "كل بيانات الصنف ووحداته وأسعاره في شاشة واحدة"
                          : "Everything about the item on one screen"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <ProductChoiceMenu
                      label={ar ? "نوع الصنف" : "Item type"}
                      value={nature}
                      choices={natureChoices}
                      onChange={applyNature}
                      isRtl={ar}
                    />
                    <ProductChoiceMenu
                      label={ar ? "الحالة" : "Status"}
                      value={form.is_active ? "active" : "inactive"}
                      choices={statusChoices}
                      onChange={(k) => set("is_active", k === "active")}
                      isRtl={ar}
                    />
                    {!editing && (
                      <button
                        type="button"
                        onClick={reset}
                        title={ar ? "تفريغ البطاقة" : "Clear the card"}
                        className="grid size-9 cursor-pointer place-items-center rounded-full border border-border/70 text-muted-foreground transition hover:border-rose-500/40 hover:bg-rose-500/5 hover:text-rose-500"
                      >
                        <RotateCcw className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* شريط الأقسام */}
                <nav
                  aria-label={ar ? "أقسام البطاقة" : "Card sections"}
                  className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/60 bg-card px-2 py-1.5 [scrollbar-width:none] lg:hidden"
                >
                  {visibleSections.map((s, i) => (
                    <button
                      key={s.id}
                      type="button"
                      tabIndex={-1}
                      onClick={() => jumpTo(s.id)}
                      className={cn(
                        "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full ps-1 pe-3 text-[11px] font-bold transition",
                        activeSection === s.id
                          ? "bg-primary/10 text-primary"
                          : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-5 place-items-center rounded-full font-mono text-[9px] font-black",
                          activeSection === s.id ? cn(s.solid, "text-white") : s.tone,
                        )}
                      >
                        {toSystemDigits(i + 1)}
                      </span>
                      {ar ? s.ar : s.en}
                      {i < visibleSections.length - 1 && <span className="sr-only">,</span>}
                    </button>
                  ))}
                </nav>

                {/* الأقسام */}
                <div
                  ref={scrollRef}
                  className="min-h-0 flex-1 space-y-3 overflow-visible p-2.5 sm:p-3 lg:overflow-y-auto lg:overscroll-contain custom-scrollbar"
                >
                  {/* ═══ ① الهوية والتصنيف ═══ */}
                  <Section
                    id="identity"
                    index={1}
                    icon={<Tag className="size-3.5" />}
                    title={ar ? "الهوية والتصنيف" : "Identity & classification"}
                    hint={
                      ar
                        ? "كيف يظهر الصنف في الفواتير والبحث والتقارير"
                        : "How the item appears everywhere"
                    }
                  >
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                      <PosLabeledField
                        label={ar ? "اسم الصنف بالعربية *" : "Arabic name *"}
                        htmlFor="pc-name-ar"
                        emphasis
                        className="sm:col-span-7"
                      >
                        <input
                          id="pc-name-ar"
                          ref={nameRef}
                          data-form-nav=""
                          value={form.name_ar}
                          onChange={(e) => set("name_ar", e.target.value)}
                          placeholder={
                            ar ? "مثال: أرز بسمتي فاخر ١٠ كجم" : "e.g. Premium basmati rice"
                          }
                          className={cn(
                            POS_FIELD_CLASS,
                            "h-11 border-primary/30 text-sm font-bold focus:border-primary",
                          )}
                          autoComplete="off"
                        />
                      </PosLabeledField>
                      <PosLabeledField
                        label={ar ? "الاسم بالإنجليزية" : "English name"}
                        htmlFor="pc-name-en"
                        className="sm:col-span-5"
                      >
                        <input
                          id="pc-name-en"
                          dir="ltr"
                          data-form-nav=""
                          value={form.name}
                          onChange={(e) => set("name", e.target.value)}
                          placeholder="Premium basmati rice"
                          className={cn(POS_FIELD_CLASS, "h-11 text-sm")}
                          autoComplete="off"
                        />
                      </PosLabeledField>

                      <PosLabeledField
                        label={ar ? "رمز الصنف (SKU)" : "SKU"}
                        icon={<Hash />}
                        htmlFor="pc-sku"
                        className="sm:col-span-4"
                      >
                        <div className="flex gap-1">
                          <input
                            id="pc-sku"
                            dir="ltr"
                            data-form-nav=""
                            value={form.sku}
                            onChange={(e) => set("sku", e.target.value)}
                            placeholder="ITM-0001"
                            className={cn(POS_FIELD_CLASS, "flex-1 font-mono")}
                            autoComplete="off"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => set("sku", generateSku())}
                            title={ar ? "توليد رمز تلقائي" : "Generate"}
                            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-xl border border-border/80 text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                          >
                            <Wand2 className="size-3.5" />
                          </button>
                        </div>
                      </PosLabeledField>

                      <PosLabeledField
                        label={ar ? "الباركود الرئيسي" : "Main barcode"}
                        icon={<ScanBarcode />}
                        htmlFor="pc-barcode"
                        className="sm:col-span-4"
                      >
                        <div className="flex gap-1">
                          <input
                            id="pc-barcode"
                            dir="ltr"
                            data-form-nav=""
                            value={form.barcode}
                            onChange={(e) => set("barcode", e.target.value)}
                            placeholder={ar ? "امسح أو اكتب" : "Scan or type"}
                            className={cn(POS_FIELD_CLASS, "flex-1 font-mono")}
                            autoComplete="off"
                          />
                          {isModuleEnabled("barcode") && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => setScannerOpen(true)}
                              title={ar ? "مسح بالكاميرا" : "Scan with camera"}
                              className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-xl border border-border/80 text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                            >
                              <ScanBarcode className="size-3.5" />
                            </button>
                          )}
                        </div>
                      </PosLabeledField>

                      <PosLabeledField
                        label={ar ? "التصنيف" : "Category"}
                        icon={<Tag />}
                        className="sm:col-span-4"
                      >
                        <FormCombobox
                          title={ar ? "التصنيف" : "Category"}
                          value={form.category_id}
                          onChange={(v) => set("category_id", v)}
                          placeholder={ar ? "بدون تصنيف" : "No category"}
                          lang={lang}
                          icon={<Tag className="size-4" />}
                          options={categoryOptions}
                          onAddNew={canManage ? () => openQuickAdd("category") : undefined}
                          addNewLabel={ar ? "إضافة تصنيف" : "Add category"}
                          className="h-9 rounded-xl"
                        />
                      </PosLabeledField>

                      <PosLabeledField
                        label={ar ? "دور الصنف" : "Item role"}
                        icon={<Boxes />}
                        className="sm:col-span-4"
                      >
                        <FormCombobox
                          title={ar ? "دور الصنف" : "Item role"}
                          subtitle={
                            ar
                              ? "يحدد أين يظهر الصنف في التصنيع والتقارير"
                              : "Where the item appears in production and reports"
                          }
                          value={form.item_class}
                          onChange={(v) => set("item_class", v)}
                          placeholder={ar ? "تلقائي حسب الطبيعة" : "Automatic"}
                          clearLabel={ar ? "تلقائي" : "Automatic"}
                          lang={lang}
                          icon={<Boxes className="size-4" />}
                          options={(Object.keys(ITEM_ROLE_STYLES) as ItemClass[]).map((role) => ({
                            id: role,
                            label: ar
                              ? ITEM_ROLE_STYLES[role].labelAr
                              : ITEM_ROLE_STYLES[role].labelEn,
                            sublabel: ar ? ROLE_HINTS[role].ar : ROLE_HINTS[role].en,
                            icon: ROLE_HINTS[role].icon,
                            tone: ROLE_HINTS[role].tone,
                            keywords: ITEM_ROLE_STYLES[role].labelEn,
                          }))}
                          className="h-9 rounded-xl"
                        />
                      </PosLabeledField>

                      {config.enableBrands && (
                        <PosLabeledField
                          label={ar ? "العلامة التجارية" : "Brand"}
                          icon={<Award />}
                          className="sm:col-span-4"
                        >
                          <FormCombobox
                            title={ar ? "العلامة التجارية" : "Brand"}
                            value={form.brand_id}
                            onChange={(v) => set("brand_id", v)}
                            placeholder={ar ? "بدون علامة" : "No brand"}
                            lang={lang}
                            icon={<Award className="size-4" />}
                            options={meta.brands.map((b) => ({
                              id: b.id,
                              label: labelOf(b.name, b.name_ar),
                            }))}
                            onAddNew={canManage ? () => openQuickAdd("brand") : undefined}
                            addNewLabel={ar ? "إضافة علامة" : "Add brand"}
                            className="h-9 rounded-xl"
                          />
                        </PosLabeledField>
                      )}

                      <PosLabeledField
                        label={ar ? "متاح للتداول" : "Availability"}
                        icon={<ShieldCheck />}
                        className={config.enableBrands ? "sm:col-span-4" : "sm:col-span-8"}
                      >
                        <div className="grid grid-cols-2 gap-1.5">
                          <SwitchPill
                            checked={policy.is_sellable}
                            onChange={(v) => setPolicy((p) => ({ ...p, is_sellable: v }))}
                            label={ar ? "للبيع" : "For sale"}
                            icon={<ShoppingCart />}
                            tone="bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
                            activeBorder="border-emerald-500/35 bg-emerald-500/[0.05]"
                          />
                          <SwitchPill
                            checked={policy.is_purchasable}
                            onChange={(v) => setPolicy((p) => ({ ...p, is_purchasable: v }))}
                            label={ar ? "للشراء" : "For purchase"}
                            icon={<ShoppingBag />}
                            tone="bg-sky-500/12 text-sky-600 dark:text-sky-300"
                            activeBorder="border-sky-500/35 bg-sky-500/[0.05]"
                          />
                        </div>
                      </PosLabeledField>
                    </div>
                  </Section>

                  {/* ═══ ② الوحدات والأسعار ═══ */}
                  {config.enableUnits ? (
                    <Section
                      id="units"
                      index={2}
                      icon={<Layers3 className="size-3.5" />}
                      title={ar ? "الوحدات والأسعار" : "Units & prices"}
                      hint={
                        ar
                          ? "وحدة الأساس أولاً، ثم الكرتون أو الدرزن أو الكيس… مع سعر كل وحدة وباركودها"
                          : "Base unit first, then cartons, dozens… each with its prices and barcodes"
                      }
                      action={
                        <div className="flex items-center gap-1.5">
                          {baseUnit && rows.length > 0 ? (
                            <span className="rounded-full border border-primary/25 bg-primary/[0.06] px-2 py-0.5 text-[10px] font-bold text-primary">
                              {toSystemDigits(rows.filter((r) => r.unit_id).length + 1)}{" "}
                              {ar ? "وحدات" : "units"}
                            </span>
                          ) : null}
                          {uomSchemaReady ? (
                            <UnitBarcodeToggle
                              ar={ar}
                              on={unitBarcodeVisible}
                              onToggle={toggleUnitBarcode}
                              filled={
                                (form.barcode.trim() ? 1 : 0) +
                                rows.filter((r) => r.barcodes.trim()).length
                              }
                            />
                          ) : null}
                        </div>
                      }
                    >
                      <ProductUnitsGrid
                        isRtl={ar}
                        units={meta.units}
                        baseUnitId={form.unit_id}
                        onBaseUnitChange={changeBaseUnit}
                        baseSalePrice={form.sale_price}
                        onBaseSalePriceChange={(v) => set("sale_price", v)}
                        baseCostPrice={form.cost_price}
                        onBaseCostPriceChange={(v) => set("cost_price", v)}
                        baseBarcode={form.barcode}
                        onBaseBarcodeChange={(v) => set("barcode", v)}
                        onScanBaseBarcode={
                          isModuleEnabled("barcode") ? () => setScannerOpen(true) : undefined
                        }
                        showBarcode={uomSchemaReady && unitBarcodeVisible}
                        rows={rows}
                        onRowsChange={setRows}
                        canSell={policy.is_sellable}
                        canPurchase={policy.is_purchasable}
                        allowAlternates={allowAlternates}
                        canViewCost={canViewCost}
                        salesUnitId={salesUomId}
                        purchaseUnitId={purchaseUomId}
                        onAddUnit={addUnit}
                        onCreateUnit={
                          canManage
                            ? () => openQuickAdd("unit", form.unit_id ? "row" : "base")
                            : undefined
                        }
                        currencySymbol={currencySymbol}
                        disabled={saving}
                      />
                    </Section>
                  ) : (
                    <Section
                      id="units"
                      index={2}
                      icon={<Layers3 className="size-3.5" />}
                      title={ar ? "الأسعار" : "Prices"}
                    >
                      <div className="grid grid-cols-2 gap-2.5">
                        {canViewCost && (
                          <PosLabeledField label={ar ? "سعر الشراء" : "Cost price"}>
                            <QuantityInput
                              data-form-nav=""
                              value={form.cost_price}
                              onValueChange={(v) => set("cost_price", v)}
                              decimals={PRICE_DECIMALS}
                              groupThousands
                              min={0}
                              className={POS_FIELD_CLASS}
                            />
                          </PosLabeledField>
                        )}
                        <PosLabeledField label={ar ? "سعر البيع" : "Sale price"} emphasis>
                          <QuantityInput
                            data-form-nav=""
                            value={form.sale_price}
                            onValueChange={(v) => set("sale_price", v)}
                            decimals={PRICE_DECIMALS}
                            groupThousands
                            min={0}
                            className={POS_FIELD_CLASS}
                          />
                        </PosLabeledField>
                      </div>
                    </Section>
                  )}

                  {/* ═══ ③ المخزون والتخزين ═══ */}
                  {tracked && (
                    <Section
                      id="stock"
                      index={3}
                      icon={<Warehouse className="size-3.5" />}
                      title={ar ? "المخزون والتخزين" : "Stock & storage"}
                      hint={
                        ar
                          ? "حد إعادة الطلب، مكان الرف، التعبئة وتتبع الدفعات"
                          : "Reorder level, shelf, packing and batch tracking"
                      }
                    >
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                        <PosLabeledField
                          label={
                            ar
                              ? `الحد الأدنى للمخزون${baseUnit ? ` (${unitLabel(form.unit_id)})` : ""}`
                              : "Minimum stock"
                          }
                          icon={<Warehouse />}
                        >
                          <QuantityInput
                            data-form-nav=""
                            value={form.min_stock}
                            onValueChange={(v) => set("min_stock", v)}
                            decimals={3}
                            min={0}
                            unit={baseUnit?.short_name || undefined}
                            className={POS_FIELD_CLASS}
                          />
                        </PosLabeledField>
                        <PosLabeledField
                          label={ar ? "موقع الرف" : "Shelf location"}
                          icon={<MapPin />}
                          htmlFor="pc-shelf"
                        >
                          <input
                            id="pc-shelf"
                            data-form-nav=""
                            value={form.shelf_location}
                            onChange={(e) => set("shelf_location", e.target.value)}
                            placeholder={ar ? "مثال: A-03-2" : "e.g. A-03-2"}
                            className={POS_FIELD_CLASS}
                          />
                        </PosLabeledField>
                        <PosLabeledField
                          label={ar ? "نوع العبوة" : "Package type"}
                          icon={<Package />}
                        >
                          <FormCombobox
                            title={ar ? "نوع العبوة" : "Package type"}
                            value={form.package_type_id}
                            onChange={(v) => set("package_type_id", v)}
                            placeholder={ar ? "بدون" : "None"}
                            lang={lang}
                            icon={<Package className="size-4" />}
                            options={meta.packagingTypes
                              .filter((p) => p.is_active || p.id === form.package_type_id)
                              .map((p) => ({
                                id: p.id,
                                label: ar ? p.name_ar : p.name_en || p.name_ar,
                                sublabel: p.code,
                              }))}
                            onAddNew={canManage ? () => openQuickAdd("packagingType") : undefined}
                            addNewLabel={ar ? "إضافة نوع عبوة" : "Add package type"}
                            className="h-9 rounded-xl"
                          />
                        </PosLabeledField>
                        <PosLabeledField
                          label={ar ? "وزن العبوة (كجم)" : "Package weight (kg)"}
                          icon={<Weight />}
                        >
                          <QuantityInput
                            data-form-nav=""
                            value={form.package_weight_kg}
                            onValueChange={(v) => set("package_weight_kg", v)}
                            decimals={3}
                            min={0}
                            unit={ar ? "كجم" : "kg"}
                            className={POS_FIELD_CLASS}
                          />
                        </PosLabeledField>
                        <div className="sm:col-span-2">
                          <SwitchPill
                            checked={policy.tracking === "BATCH"}
                            onChange={(v) =>
                              setPolicy((p) => ({ ...p, tracking: v ? "BATCH" : "NONE" }))
                            }
                            label={ar ? "تتبع الدفعات والصلاحية" : "Batch & expiry tracking"}
                            icon={<CalendarClock />}
                            tone="bg-amber-500/15 text-amber-600 dark:text-amber-300"
                            activeBorder="border-amber-500/35 bg-amber-500/[0.05]"
                            hint={
                              ar
                                ? "يُطلب رقم الدفعة وتاريخ الانتهاء عند الاستلام"
                                : "Batch number and expiry requested on receipt"
                            }
                          />
                        </div>
                        {policy.tracking === "BATCH" && (
                          <div className="sm:col-span-2">
                            <div className="grid h-9 grid-cols-4 gap-0.5 rounded-xl border border-border/75 bg-surface-2/60 p-0.5">
                              {(
                                [
                                  ["INHERIT", ar ? "افتراضي" : "Default"],
                                  ["FEFO", "FEFO"],
                                  ["FIFO", "FIFO"],
                                  ["MANUAL", ar ? "يدوي" : "Manual"],
                                ] as [DispatchStrategy, string][]
                              ).map(([value, label]) => (
                                <button
                                  key={value}
                                  type="button"
                                  data-form-nav=""
                                  aria-pressed={dispatch === value}
                                  onClick={() => setDispatch(value)}
                                  title={ar ? "طريقة صرف الدفعات" : "Batch dispatch strategy"}
                                  className={cn(
                                    "cursor-pointer rounded-lg text-[11px] font-bold transition",
                                    dispatch === value
                                      ? "border border-border/70 bg-card text-primary shadow-xs"
                                      : "text-muted-foreground hover:text-foreground",
                                  )}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </Section>
                  )}

                  {/* ═══ ④ بيانات إضافية ═══ */}
                  <Section
                    id="extra"
                    index={tracked ? 4 : 3}
                    icon={<FileText className="size-3.5" />}
                    title={ar ? "بيانات إضافية" : "More details"}
                    hint={ar ? "الضريبة وبلد المنشأ ودرجة الجودة" : "Tax, origin and quality"}
                  >
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <PosLabeledField label={ar ? "نسبة الضريبة" : "Tax rate"} icon={<Percent />}>
                        <QuantityInput
                          data-form-nav=""
                          value={form.tax_rate}
                          onValueChange={(v) => set("tax_rate", v)}
                          decimals={2}
                          min={0}
                          max={100}
                          unit="%"
                          placeholder="0"
                          className={POS_FIELD_CLASS}
                        />
                      </PosLabeledField>
                      {config.enableOrigins && (
                        <PosLabeledField label={ar ? "بلد المنشأ" : "Origin"} icon={<Globe2 />}>
                          <FormCombobox
                            title={ar ? "بلد المنشأ" : "Country of origin"}
                            value={form.origin_id}
                            onChange={(v) => set("origin_id", v)}
                            placeholder={ar ? "غير محدد" : "Not set"}
                            lang={lang}
                            icon={<Globe2 className="size-4" />}
                            options={meta.origins.map((o) => ({
                              id: o.id,
                              label: ar ? o.name_ar || o.name : o.name,
                              sublabel: o.code,
                            }))}
                            onAddNew={canManage ? () => openQuickAdd("origin") : undefined}
                            className="h-9 rounded-xl"
                          />
                        </PosLabeledField>
                      )}
                      {config.enableQualityGrades && (
                        <PosLabeledField
                          label={ar ? "درجة الجودة" : "Quality grade"}
                          icon={<Award />}
                        >
                          <FormCombobox
                            title={ar ? "درجة الجودة" : "Quality grade"}
                            value={form.quality_grade_id}
                            onChange={(v) => set("quality_grade_id", v)}
                            placeholder={ar ? "غير محدد" : "Not set"}
                            lang={lang}
                            icon={<Award className="size-4" />}
                            options={meta.qualities.map((q) => ({
                              id: q.id,
                              label: ar ? q.name_ar || q.name : q.name,
                              sublabel: q.code,
                            }))}
                            onAddNew={canManage ? () => openQuickAdd("quality") : undefined}
                            className="h-9 rounded-xl"
                          />
                        </PosLabeledField>
                      )}
                      {!tracked && (
                        <PosLabeledField
                          label={ar ? "موقع الرف" : "Shelf location"}
                          icon={<MapPin />}
                          htmlFor="pc-shelf-2"
                        >
                          <input
                            id="pc-shelf-2"
                            data-form-nav=""
                            value={form.shelf_location}
                            onChange={(e) => set("shelf_location", e.target.value)}
                            className={POS_FIELD_CLASS}
                          />
                        </PosLabeledField>
                      )}
                    </div>
                  </Section>

                  <div className="h-20 lg:h-4" aria-hidden />
                </div>
              </div>
            </div>

            {/* ───────────── العمود الجانبي */}
            <div className="px-1 lg:h-full lg:min-h-0 lg:px-0">
              <ProductCreateSummary
                isRtl={ar}
                name={form.name_ar.trim()}
                nameEn={form.name.trim()}
                sku={form.sku.trim()}
                barcode={form.barcode.trim()}
                natureLabel={currentNature.title}
                natureIcon={roleHint?.icon ?? currentNature.icon}
                roleLabel={
                  roleKey
                    ? ar
                      ? ITEM_ROLE_STYLES[roleKey].labelAr
                      : ITEM_ROLE_STYLES[roleKey].labelEn
                    : null
                }
                roleTone={roleHint?.tone ?? "bg-primary/10 text-primary"}
                categoryLabel={
                  categoryOptions.find((c) => c.id === form.category_id)?.label ?? null
                }
                baseUnitLabel={unitLabel(form.unit_id)}
                isActive={form.is_active}
                currencySymbol={currencySymbol}
                canViewCost={canViewCost}
                ladder={ladder}
                canSell={policy.is_sellable}
                canPurchase={policy.is_purchasable}
                salesUnitId={salesUomId}
                purchaseUnitId={purchaseUomId}
                onSalesUnitChange={setSalesUomId}
                onPurchaseUnitChange={setPurchaseUomId}
                completeness={completeness}
                steps={guideSteps}
                activeStep={activeSection}
                onStepClick={(id) => jumpTo(id as SectionId)}
                saving={saving}
                canSubmit={canSubmit}
                blockedHint={blockedHint}
                onSave={() => void save(false)}
                onSaveAndNew={() => void save(true)}
                saveLabel={editing ? (ar ? "حفظ التعديلات" : "Save changes") : undefined}
                hideSaveAndNew={editing}
              />
            </div>
          </div>
        </div>

        {/* شريط الحفظ للجوال */}
        <div className="sticky bottom-0 z-20 border-t border-border/70 bg-card/95 px-3 py-2 backdrop-blur lg:hidden pb-app-safe">
          <SaveButtons
            isRtl={ar}
            compact
            saving={saving}
            canSubmit={canSubmit}
            blockedHint={blockedHint}
            onSave={() => void save(false)}
            onSaveAndNew={() => void save(true)}
            saveLabel={editing ? (ar ? "حفظ التعديلات" : "Save changes") : undefined}
            hideSaveAndNew={editing}
          />
        </div>
      </div>

      <BarcodeScanner
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => {
          set("barcode", code);
          setScannerOpen(false);
        }}
      />
      {/* وحدة القياس: النموذج الموحّد (تفعيل من كتالوج النظام أو بناء على مرجع) ويختارها مباشرة. */}
      <UnitFormDialog
        open={quickAdd === "unit"}
        pickMode
        initialMode="catalog"
        onClose={() => setQuickAdd(null)}
        onSaved={(unit) => handleQuickAddCreated("unit", unit as Record<string, any>)}
      />
      <CatalogQuickAddDialog
        kind={quickAdd === "unit" ? null : quickAdd}
        onClose={() => setQuickAdd(null)}
        context={{
          units: meta.units,
          origins: meta.origins,
          qualities: meta.qualities,
          packagingTypes: meta.packagingTypes,
        }}
        onCreated={handleQuickAddCreated}
      />
    </div>
  );
}

/** زر رأس قسم الوحدات: إظهار/إخفاء عمود الباركود دون مسح ما أُدخل فيه. */
function UnitBarcodeToggle({
  ar,
  on,
  onToggle,
  filled,
}: {
  ar: boolean;
  on: boolean;
  onToggle: () => void;
  filled: number;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      title={
        ar
          ? on
            ? "إخفاء عمود الباركود لتوفير المساحة (لا يُمسح ما أُدخل)"
            : "إظهار عمود الباركود"
          : on
            ? "Hide the barcode column (entered barcodes are kept)"
            : "Show the barcode column"
      }
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[10px] font-bold transition",
        on
          ? "border-primary/30 bg-primary/10 text-primary"
          : "border-border/70 bg-surface text-muted-foreground hover:text-foreground",
      )}
    >
      <ScanBarcode className="size-3" />
      {ar ? "الباركود" : "Barcode"}
      {!on && filled > 0 ? (
        <span className="rounded-full bg-muted px-1 font-mono text-[9px]">
          {toSystemDigits(filled)}
        </span>
      ) : null}
      <span
        aria-hidden
        className={cn(
          "relative h-3 w-5 rounded-full transition",
          on ? "bg-primary" : "bg-muted-foreground/30",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-2 rounded-full bg-white shadow transition-all",
            on ? "end-0.5" : "start-0.5",
          )}
        />
      </span>
    </button>
  );
}
