import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { formatQuantity, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  Boxes,
  ClipboardList,
  FileCheck,
  LayoutGrid,
  List,
  RefreshCw,
  Scale,
  ShieldCheck,
  TableProperties,
  TrendingDown,
  TrendingUp,
  Warehouse,
  Plus,
  Eye,
  X,
  FileText,
  User,
  Calendar,
  Layers,
  Coins,
  Hash,
  ArrowRightLeft,
  CheckCircle2,
} from "lucide-react";
import { type PageGuideConfig } from "@/components/page-guide";
import { VortexMetricCard } from "@/components/vortex-ui";
import { RecordsView, type RecordsViewMode } from "@/components/ui/records-view";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { CopyNumberButton } from "@/components/vouchers/voucher-display";
import { RecordsColumnPicker } from "@/components/ui/records-column-picker";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { IconButton } from "@/components/ui/icon-button";
import { VortexDateBadge } from "@/components/vortex-ui/display/vortex-date-badge";
import { useBreakpoint } from "@/design/breakpoints";
import { QUERY_KEYS } from "@/lib/query-keys";
import { useStockMovementsRealtime } from "@/domains/inventory/realtime/stock-movements-realtime";
import { SETTLEMENTS_COLUMNS } from "@/lib/records/registries";
import { resolveMovementDocumentNumbers } from "@/domains/inventory/services/stock-movement-documents";
import {
  isMissingMovementUnitSchema,
  MOVEMENT_UNIT_SELECT,
  resolveMovementUnit,
  type MovementUnitDisplay,
} from "@/lib/units/movement-unit";
import { MovementUnitCell } from "@/components/stock/inventory-item-details";

export const Route = createFileRoute("/_app/settlements")({
  head: () => ({ meta: [{ title: "حركة المخزون — فورتيكس ERP" }] }),
  component: SettlementsPage,
});

type SettlementRow = {
  id: string;
  movement_type: string;
  quantity: number;
  note: string | null;
  created_at: string;
  product_id: string;
  warehouse_id: string;
  created_by: string | null;
  unit_cost: number | null;
  total_cost: number | null;
  reference: string | null;
  reference_type: string | null;
  reference_id: string | null;
  source_type: string | null;
  source_id: string | null;
  production_order_id: string | null;
  products: {
    id: string;
    name: string;
    name_ar: string | null;
    sku: string | null;
    /** الوحدة الأساسية للصنف — كمية الحركة مسجلة بها دائمًا. */
    unit?: { name: string | null; name_ar: string | null; short_name: string | null } | null;
  } | null;
  warehouses: { id: string; name: string; name_ar: string | null; code: string | null } | null;
  /** لقطة وحدة سطر المستند (ترحيل وحدة الحركة) — تغيب قبل تطبيق الترحيل. */
  entered_quantity?: number | null;
  uom_conversion_factor?: number | null;
  uom?: { name: string | null; name_ar: string | null; short_name: string | null } | null;
  /** رقم المستند الحقيقي المرتبط بالحركة (فاتورة/سند) — يُحل بالتجميع بعد الجلب. */
  resolvedDocumentNumber: string | null;
  profiles: { full_name: string | null } | null;
};

type ViewMode = RecordsViewMode;

const settlementGuideConfig: PageGuideConfig = {
  title: "دليل حركة المخزون والرقابة",
  subtitle:
    "شرح شامل لكيفية معالجة الفروقات الجردية وتتبع كافة حركات التوريد والصرف والتحويل وسجل التدقيق الداخلي.",
  badge: "إدارة المخزون والرقابة",
  icon: <Scale className="h-5 w-5 text-sky-500" />,
  summaryText:
    "شاشة حركة المخزون هي السجل الرقمي الموحد لكل حركة تؤثر على رصيد المستودعات، سواء كانت تسوية يدوية لمعالجة عجز/فائض جردي، أو توريداً أو حركات آلية ناتجة عن فواتير بيع وشراء وترجيع.",
  overviewCards: [
    {
      title: "التسوية الجردية (Stock Adjustment)",
      description:
        "إدخال مباشر لتعديل رصيد صنف في مستودع محدد لمطابقة الجرد الفعلي على الرفوف مع الرصيد الدفتري للنظام.",
      icon: <Boxes className="h-4 w-4" />,
    },
    {
      title: "التتبع المالي والمحاسبي",
      description:
        "الفروقات الموجبة تُعامل كإيرادات فروق جرد، بينما العجز يسجل في حساب خسائر العجز أو التلف المحاسبي.",
      icon: <TrendingUp className="h-4 w-4" />,
    },
    {
      title: "سجل تدقيق كامل (Audit Trail)",
      description:
        "كل حركة تسجل اسم المستخدم الذي نفذها، التكلفة التاريخية، التاريخ والوقت بدقة، وسبب التسوية.",
      icon: <FileCheck className="h-4 w-4" />,
    },
    {
      title: "الربط مع الفواتير والتحويلات",
      description:
        "تعرض الشاشة بجانب التسويات كافة حركات الإدخال والإخراج الناتجة عن نقاط البيع، المشتريات، والتحويل بين الفروع.",
      icon: <RefreshCw className="h-4 w-4" />,
    },
  ],
  matrixTitle: "مصفوفة تأثير العمليات على المخزون والحسابات العامة",
  matrixDescription:
    "جدول تحليلي يوضح الأثر الفوري لكل نوع حركة على قاعدة البيانات، القيود اليومية، وأرصدة التكلفة:",
  impactMatrix: {
    columns: [
      { key: "type", label: "نوع الحركة", className: "w-[18%]" },
      { key: "stockImpact", label: "التأثير على رصيد المستودع", className: "w-[24%]" },
      { key: "financialImpact", label: "الأثر المالي والقيد المحاسبي", className: "w-[30%]" },
      { key: "triggerCondition", label: "سبب الحدوث ومصدر البيانات", className: "w-[28%]" },
    ],
    rows: [
      {
        badge: { label: "تسوية فائض (+)", variant: "emerald" },
        fields: {
          type: "تسوية بالزيادة (Adjustment In)",
          stockImpact: "زيادة الرصيد المتاح للصنف في المستودع المحدد فوراً بالقيمة المدخلة.",
          financialImpact: "من حـ/ المخزون (مدين) إلى حـ/ أرباح وفروقات جردية (دائن) بسعر التكلفة.",
          triggerCondition: "اكتشاف بضاعة فعلية زائدة أثناء عمليات الجرد الدوري أو السنوي.",
        },
      },
      {
        badge: { label: "تسوية عجز (-)", variant: "rose" },
        fields: {
          type: "تسوية بالنقص (Adjustment Out)",
          stockImpact: "تخفيض الرصيد المتاح للصنف لمنع البيع السالب أو الوهمي.",
          financialImpact: "من حـ/ عجز وفاقد مخزني (مدين) إلى حـ/ المخزون (دائن) بقيمة التكلفة.",
          triggerCondition: "تلف بضاعة، نافذة، أو نقص مثبت بمحضر جرد رسمي.",
        },
      },
      {
        badge: { label: "شراء (+)", variant: "blue" },
        fields: {
          type: "فاتورة مشتريات (Purchase)",
          stockImpact: "زيادة كميات المخزون وتحديث متوسط التكلفة المرجح (WAC).",
          financialImpact: "من حـ/ المخزون إلى حـ/ المورد أو الصندوق/البنك بحسب طريقة الدفع.",
          triggerCondition: "اعتماد فاتورة مشتريات أو إدخال عبر نقطة المشتريات (POP).",
        },
      },
      {
        badge: { label: "بيع (-)", variant: "purple" },
        fields: {
          type: "فاتورة مبيعات (Sale)",
          stockImpact: "خصم الكميات المباعة فوراً من مستودع نقطة البيع أو المستودع الرئيسي.",
          financialImpact:
            "إثبات الإيراد + قيد تكلفة البضاعة المباعة (COGS) من حـ/ التكلفة إلى حـ/ المخزون.",
          triggerCondition: "إتمام عملية بيع في الكاشير (POS) أو فاتورة مبيعات معتمدة.",
        },
      },
      {
        badge: { label: "تحويل (⇄)", variant: "amber" },
        fields: {
          type: "تحويل بين مستودعين (Transfer)",
          stockImpact: "خصم من المستودع المصدر وإضافة إلى المستودع الهدف دون تغيير الإجمالي العام.",
          financialImpact:
            "قيد مناقلة بين مراكز التكلفة وحسابات الفروع المعنية دون أثر على الأرباح.",
          triggerCondition: "مناقلة مخزنية بين المعارض والمستودعات المركزية.",
        },
      },
    ],
  },
  stepsTitle: "الخطوات القياسية لتنفيذ تسوية مخزنية صحيحة",
  steps: [
    {
      number: "1",
      title: "إجراء الجرد الفعلي ومطابقة الباركود",
      description:
        "قم بعد الكميات الموجودة فعلياً في المستودع ومقارنتها بالرقم الظاهر في شاشة المخزون.",
    },
    {
      number: "2",
      title: "تحديد الصنف والمستودع بدقة",
      description: "تأكد من اختيار المستودع الصحيح لتفادي ترحيل كميات لمستودع فرع آخر بالخطأ.",
    },
    {
      number: "3",
      title: "تسجيل السبب والمبرر الإداري",
      description:
        "كتابة سبب التسوية (مثل: تلف ناتج عن سوء تخزين، عجز جرد شهر مارس) لسلامة التدقيق المالي.",
    },
    {
      number: "4",
      title: "مراجعة السجل بعد الحفظ",
      description:
        "تظهر الحركة فوراً في هذا الجدول مع إبراز المستخدم والوقت والتكلفة لضمان الشفافية.",
    },
  ],
  rulesTitle: "الضوابط والتحذيرات الرقابية",
  rules: [
    {
      type: "danger",
      title: "منع التعديل بأثر رجعي أو الحذف المباشر",
      description:
        "حركات المخزون تُسجل كحركات غير قابلة للحذف (Append-Only)؛ في حال وجود خطأ في تسوية سابقة، يجب تصحيحها بتسوية عكسية جديدة موثقة.",
    },
    {
      type: "warning",
      title: "صلاحيات الوصول والرقابة الثنائية",
      description:
        "صفحة التسويات تقتصر على أصحاب الصلاحيات المخولة (المالك، المدير، المحاسب، أمين المستودع) لمنع أي تلاعب غير مصرح به.",
    },
    {
      type: "info",
      title: "حماية بيانات الشركة وقاعدة البيانات الحية",
      description:
        "جميع الاستعلامات مفهرسة ومهيأة للعمل السريع دون استهلاك موارد الخادم أو التأثير على حركة البيع المستمرة.",
    },
  ],
  footerTip: "فورتيكس ERP — التدقيق الرقمي الموحد والمطابقة المحاسبية اللحظية",
};

function getArabicMovementLabel(type: string): string {
  const map: Record<string, string> = {
    adjustment: "تسوية جردية",
    opening: "رصيد أول المدة",
    purchase: "توريد مشتريات",
    sale: "صرف مبيعات",
    transfer_in: "تحويل وارد للمستودع",
    transfer_out: "تحويل صادر من المستودع",
    return_in: "مرتجع مبيعات وارد",
    return_out: "مرتجع مشتريات صادر",
    purchase_return: "مرتجع مشتريات",
    sale_return: "مرتجع مبيعات",
    production_in: "ناتج تشغيل وإنتاج",
    production_out: "صرف مواد خام للإنتاج",
    damage: "إتلاف وفاقد مخزني",
    waste: "عجز وتلف جردي",
  };
  return map[type] || "حركة مخزنية";
}

/**
 * Labels generated by database workflows are internal codes, not operator
 * notes. Translate only the known system phrases; a custom note stays exactly
 * as the user entered it.
 */
function formatMovementReason(
  note: string | null,
  reference: string | null,
  isRtl: boolean,
): string {
  const value = (note || reference || "").trim();
  if (!value) return isRtl ? "بدون سبب" : "No reason";

  const exact: Record<string, { ar: string; en: string }> = {
    "pos sale": { ar: "بيع نقطة البيع", en: "POS sale" },
    "purchase receipt": { ar: "استلام مشتريات", en: "Purchase receipt" },
    "purchase return": { ar: "مرتجع مشتريات", en: "Purchase return" },
    "stock adjustment": { ar: "تسوية مخزنية", en: "Stock adjustment" },
    "transfer in": { ar: "تحويل وارد", en: "Transfer in" },
    "transfer out": { ar: "تحويل صادر", en: "Transfer out" },
    opening: { ar: "رصيد أول المدة", en: "Opening balance" },
    "opening balance": { ar: "رصيد أول المدة", en: "Opening balance" },
    "production output": { ar: "ناتج إنتاج", en: "Production output" },
    "production issue": { ar: "صرف إنتاج", en: "Production issue" },
    "production in": { ar: "ناتج إنتاج", en: "Production in" },
    "production out": { ar: "صرف إنتاج", en: "Production out" },
    "return in": { ar: "مرتجع وارد", en: "Return in" },
    "return out": { ar: "مرتجع صادر", en: "Return out" },
    "sales return": { ar: "مرتجع مبيعات", en: "Sales return" },
    "direct stock in": { ar: "توريد مخزني مباشر", en: "Direct stock-in" },
    "stock transfer": { ar: "تحويل مخزون", en: "Stock transfer" },
  };
  const entry = exact[value.toLowerCase()];
  if (entry) return isRtl ? entry.ar : entry.en;

  /* أنماط شائعة من المحرك/الأنظمة المختلفة — تُترجم بادئتها فقط. */
  const patterns: Array<{ re: RegExp; ar: string; en: string }> = [
    { re: /^opening balance\b/i, ar: "رصيد افتتاحي", en: "Opening balance" },
    { re: /^reverse (an )?opening/i, ar: "عكس قيد افتتاحي", en: "Reversed opening entry" },
    { re: /^stock adjustment\b/i, ar: "تسوية مخزنية", en: "Stock adjustment" },
    { re: /^adjustment\b/i, ar: "تسوية مخزنية", en: "Stock adjustment" },
    { re: /^transfer\b/i, ar: "تحويل مخزون", en: "Stock transfer" },
    { re: /^production\b/i, ar: "إنتاج", en: "Production" },
    { re: /^damage\b/i, ar: "تالف / هالك", en: "Damaged" },
    { re: /^waste\b/i, ar: "هالك / ضياع", en: "Wastage" },
    { re: /^expiry\b/i, ar: "منتهي الصلاحية", en: "Expired" },
    { re: /^inventory count\b/i, ar: "جرد فعلي", en: "Physical count" },
    { re: /^stock count\b/i, ar: "جرد فعلي", en: "Stock count" },
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern.re);
    if (match) {
      const rest = value.slice(match[0].length);
      return isRtl ? `${pattern.ar}${rest}` : `${pattern.en}${rest}`;
    }
  }

  const salesReturn = value.match(/^sales return(.*)$/i);
  if (salesReturn) return `${isRtl ? "مرتجع مبيعات" : "Sales return"}${salesReturn[1]}`;

  return value;
}

function SettlementsPage() {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const { hasRole, user, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";
  const canManageSettlement =
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("warehouse") ||
    hasRole("accountant") ||
    isPlatformAdmin ||
    isPlatformSuperadmin;

  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("settlements", "table");
  const settlementColumns = useColumnVisibility("settlements", SETTLEMENTS_COLUMNS);
  const navigate = useNavigate();
  const [selectedMovement, setSelectedMovement] = useState<SettlementRow | null>(null);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && selectedMovement) {
        setSelectedMovement(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedMovement]);

  // اشتراك لحظي في أي حركة مخزون جديدة أو معدلة
  // ريل تايم مركزي بنفس طريقة المبيعات: إبطال الاستعلام عند أي تغيير في الحركات.
  useStockMovementsRealtime({ queryKey: QUERY_KEYS.settlements });

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: QUERY_KEYS.settlements,
    queryFn: async (): Promise<SettlementRow[]> => {
      // جلب كافة حركات المخزون بلا استثناء (تسويات، مشتريات، مبيعات، تحويلات، رصيد أول مدة، إنتاج)
      // production_order_id غير موجود في الأنواع المولّدة، لذا يُقرأ الاستعلام بلا تنميط.
      const baseSelect =
        "id, movement_type, quantity, note, created_at, product_id, warehouse_id, created_by, unit_cost, total_cost, reference, reference_type, reference_id, source_type, source_id, production_order_id, products(id,name,name_ar,sku,unit:units!products_unit_id_fkey(name,name_ar,short_name)), warehouses(id,name,name_ar,code)";
      const load = (select: string) =>
        (supabase.from("stock_movements") as any)
          .select(select)
          .order("created_at", { ascending: false })
          .limit(300);
      // وحدة الحركة (كرتون/علبة…) من لقطة سطر المستند؛ قبل تطبيق الترحيل تُعرض وحدة الأساس.
      let { data, error } = await load(`${baseSelect}, ${MOVEMENT_UNIT_SELECT}`);
      if (error && isMissingMovementUnitSchema(error)) ({ data, error } = await load(baseSelect));
      if (error) throw error;

      const rows = (data ?? []) as Array<
        Omit<SettlementRow, "resolvedDocumentNumber" | "profiles">
      >;

      /*
       * رقم المستند المعتمد: رقم المستند الذي ولّد الحركة كما خصصه محرك الترقيم
       * الموحد وفق إعدادات "ترقيم المستندات" (فاتورة/مرتجع/تسوية/تحويل/أمر إنتاج...).
       */
      const docNumberByMovement = await resolveMovementDocumentNumbers(
        rows,
        (row) => row.id,
        async (table, numberColumn, ids) => {
          const { data: docs, error: docsError } = await (supabase.from(table as never) as any)
            .select(`id, ${numberColumn}`)
            .in("id", ids);
          if (docsError) throw docsError;
          return ((docs ?? []) as Array<Record<string, unknown>>).map((doc) => ({
            id: String(doc.id),
            number: doc[numberColumn] != null ? String(doc[numberColumn]) : null,
          }));
        },
      );

      // لا توجد علاقة مباشرة بين stock_movements و profiles،
      // لذا نجلب أسماء المستخدمين بطلب منفصل ونطابقها عبر created_by.
      const creatorIds = Array.from(
        new Set(rows.map((row) => row.created_by).filter((id): id is string => Boolean(id))),
      );
      let profilesByUser: Record<string, { full_name: string | null }> = {};
      if (creatorIds.length > 0) {
        const { data: profiles, error: profilesError } = await supabase
          .from("profiles")
          .select("id, full_name")
          .in("id", creatorIds);
        if (!profilesError && profiles) {
          profilesByUser = Object.fromEntries(
            profiles.map((profile) => [profile.id, { full_name: profile.full_name }]),
          );
        }
      }

      return rows.map((row) => ({
        ...row,
        resolvedDocumentNumber: docNumberByMovement.get(row.id) ?? null,
        profiles: row.created_by ? (profilesByUser[row.created_by] ?? null) : null,
      }));
    },
    enabled: canManageSettlement,
  });

  const productLabel = useCallback(
    (row: SettlementRow) =>
      isRtl
        ? row.products?.name_ar || row.products?.name
        : row.products?.name || row.products?.name_ar,
    [isRtl],
  );
  const warehouseLabel = useCallback(
    (row: SettlementRow) =>
      isRtl
        ? row.warehouses?.name_ar || row.warehouses?.name
        : row.warehouses?.name || row.warehouses?.name_ar,
    [isRtl],
  );

  const movementLabel = useCallback(
    (type: string) => {
      const map: Record<string, { ar: string; en: string }> = {
        adjustment: { ar: "تسوية جردية", en: "Stock adjustment" },
        opening: { ar: "رصيد أول المدة", en: "Opening stock" },
        purchase: { ar: "شراء / توريد", en: "Purchase / Stock in" },
        sale: { ar: "بيع / صرف", en: "Sale / Stock out" },
        transfer_in: { ar: "تحويل وارد", en: "Transfer in" },
        transfer_out: { ar: "تحويل صادر", en: "Transfer out" },
        return_in: { ar: "مرتجع وارد", en: "Return in" },
        return_out: { ar: "مرتجع صادر", en: "Return out" },
        purchase_return: { ar: "مرتجع مشتريات", en: "Purchase return" },
        sale_return: { ar: "مرتجع مبيعات", en: "Sales return" },
        production_in: { ar: "ناتج إنتاج", en: "Production output" },
        production_out: { ar: "صرف إنتاج", en: "Production issue" },
      };
      const entry = map[type];
      return entry ? (isRtl ? entry.ar : entry.en) : type;
    },
    [isRtl],
  );

  const sourceLabel = useCallback(
    (type: string | null) => {
      const map: Record<string, { ar: string; en: string }> = {
        purchase: { ar: "فاتورة شراء", en: "Purchase invoice" },
        stock_opening: { ar: "مستند رصيد أول المدة", en: "Opening-stock document" },
        stock_adjustment: { ar: "مستند تسوية مخزون", en: "Stock-adjustment document" },
        sales_invoice: { ar: "فاتورة بيع", en: "Sales invoice" },
        stock_transfer: { ar: "تحويل مخزون", en: "Stock transfer" },
        direct_stock_in: { ar: "توريد مخزني مباشر", en: "Direct stock-in" },
        production: { ar: "أمر تشغيل إنتاج", en: "Production order" },
        purchase_invoice: { ar: "فاتورة شراء", en: "Purchase invoice" },
        purchase_invoice_edit_reversal: {
          ar: "عكس تعديل فاتورة شراء",
          en: "Purchase invoice edit reversal",
        },
        purchase_return: { ar: "مرتجع مشتريات", en: "Purchase return" },
        sales_invoice_edit_reversal: {
          ar: "عكس تعديل فاتورة بيع",
          en: "Sales invoice edit reversal",
        },
        sales_return: { ar: "مرتجع مبيعات", en: "Sales return" },
        opening_balance: { ar: "مستند رصيد افتتاحي", en: "Opening-balance document" },
        opening_balance_reversal: {
          ar: "عكس رصيد افتتاحي",
          en: "Opening-balance reversal",
        },
        production_order: { ar: "أمر تشغيل إنتاج", en: "Production order" },
        production_material: { ar: "أمر تشغيل إنتاج", en: "Production order" },
        production_output: { ar: "أمر تشغيل إنتاج", en: "Production order" },
        production_reversal: { ar: "عكس أمر إنتاج", en: "Production reversal" },
        production_order_edit_reversal: {
          ar: "عكس تعديل أمر إنتاج",
          en: "Production edit reversal",
        },
        milling_service_document: { ar: "سند طحن", en: "Milling document" },
        stock_conversion: { ar: "تحويل صنف", en: "Item conversion" },
      };
      if (!type) return "—";
      const entry = map[type];
      return entry ? (isRtl ? entry.ar : entry.en) : type;
    },
    [isRtl],
  );

  const reasonLabel = useCallback(
    (row: SettlementRow) => formatMovementReason(row.note, row.reference, isRtl),
    [isRtl],
  );

  const movementUnit = useCallback(
    (row: SettlementRow) => resolveMovementUnit(row, isRtl, row.products?.unit ?? null),
    [isRtl],
  );

  /* ---------------- search + filter ---------------- */
  const searched = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data ?? [];
    return (data ?? []).filter((row) => {
      const productText =
        `${row.products?.name ?? ""} ${row.products?.name_ar ?? ""} ${row.products?.sku ?? ""}`.toLowerCase();
      const warehouseText =
        `${row.warehouses?.name ?? ""} ${row.warehouses?.name_ar ?? ""}`.toLowerCase();
      const userText = row.profiles?.full_name?.toLowerCase() ?? "";
      return (
        productText.includes(q) ||
        warehouseText.includes(q) ||
        userText.includes(q) ||
        (row.note ?? "").toLowerCase().includes(q)
      );
    });
  }, [data, query]);

  const filterDefinitions: FilterDefinition[] = useMemo(() => {
    const rows = data ?? [];
    const defs: FilterDefinition[] = [];
    const typeOptions = Array.from(new Set(rows.map((r) => r.movement_type))).map((value) => ({
      value,
      label: movementLabel(value),
    }));
    if (typeOptions.length) {
      defs.push({
        key: "movement_type",
        label: isRtl ? "نوع الحركة" : "Movement type",
        type: "select",
        options: typeOptions,
      });
    }
    const whOptions = Array.from(
      new Map(
        rows
          .filter((r) => r.warehouse_id)
          .map((r) => [r.warehouse_id, { value: r.warehouse_id, label: warehouseLabel(r) ?? "—" }]),
      ).values(),
    );
    if (whOptions.length) {
      defs.push({
        key: "warehouse_id",
        label: isRtl ? "المستودع" : "Warehouse",
        type: "select",
        options: whOptions,
      });
    }
    const userOptions = Array.from(
      new Map(
        rows
          .filter((r) => r.created_by && r.profiles?.full_name)
          .map((r) => [
            r.created_by as string,
            { value: r.created_by as string, label: r.profiles?.full_name ?? "" },
          ]),
      ).values(),
    );
    if (userOptions.length) {
      defs.push({
        key: "created_by",
        label: isRtl ? "المستخدم" : "User",
        type: "select",
        options: userOptions,
      });
    }
    defs.push({ key: "created_at", label: isRtl ? "التاريخ" : "Date", type: "date-range" });
    return defs;
  }, [data, isRtl, movementLabel, warehouseLabel]);

  const filtered = useMemo(() => {
    return searched.filter((row) => {
      if (filters.movement_type && row.movement_type !== filters.movement_type) return false;
      if (filters.warehouse_id && row.warehouse_id !== filters.warehouse_id) return false;
      if (filters.created_by && row.created_by !== filters.created_by) return false;
      if (filters.created_at && typeof filters.created_at === "object") {
        const rowTime = new Date(row.created_at).getTime();
        if (filters.created_at.from && rowTime < new Date(filters.created_at.from).getTime())
          return false;
        if (filters.created_at.to) {
          const to = new Date(filters.created_at.to);
          to.setHours(23, 59, 59, 999);
          if (rowTime > to.getTime()) return false;
        }
      }
      return true;
    });
  }, [searched, filters]);

  /* ---------------- KPI ---------------- */
  const kpi = useMemo(() => {
    const rows = data ?? [];
    let additions = 0;
    let deductions = 0;
    for (const row of rows) {
      if (Number(row.quantity) >= 0) additions++;
      else deductions++;
    }
    return { total: rows.length, additions, deductions };
  }, [data]);

  /* ---------------- sort ---------------- */
  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "date_desc", label: isRtl ? "الأحدث أولاً" : "Newest first" },
      { value: "date_asc", label: isRtl ? "الأقدم أولاً" : "Oldest first" },
      { value: "qty_desc", label: isRtl ? "الكمية (الأعلى)" : "Quantity (high)" },
      { value: "qty_asc", label: isRtl ? "الكمية (الأقل)" : "Quantity (low)" },
      { value: "type", label: isRtl ? "نوع الحركة" : "Movement type" },
    ],
    [isRtl],
  );

  const sortedRows = useMemo(() => {
    const list = [...filtered];
    if (sort) {
      const dir = sort.direction === "asc" ? 1 : -1;
      switch (sort.key) {
        case "quantity":
          return list.sort((a, b) => (Number(a.quantity) - Number(b.quantity)) * dir);
        case "type":
          return list.sort((a, b) => a.movement_type.localeCompare(b.movement_type) * dir);
        case "date":
          return list.sort(
            (a, b) => (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir,
          );
        default:
          break;
      }
    }
    switch (sortKey) {
      case "date_asc":
        return list.sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
        );
      case "qty_desc":
        return list.sort((a, b) => Number(b.quantity) - Number(a.quantity));
      case "qty_asc":
        return list.sort((a, b) => Number(a.quantity) - Number(b.quantity));
      case "type":
        return list.sort((a, b) => a.movement_type.localeCompare(b.movement_type));
      default:
        return list.sort(
          (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        );
    }
  }, [filtered, sort, sortKey]);

  /* ---------------- classic table columns ---------------- */
  const columns = useMemo<DataTableColumn<SettlementRow>[]>(() => {
    const canSeeCost = canManageSettlement;
    const cols: DataTableColumn<SettlementRow>[] = [
      {
        /* عمود رقم المستند المعتمد — أول حقل في اليمين بنفس أسلوب رقم فاتورة المبيعات:
           رقم المستند قابل للنسخ مع علامة النسخ + التاريخ والوقت تحته. */
        key: "movement_ref",
        header: isRtl ? "رقم المستند" : "Document No.",
        sortable: true,
        width: "w-[190px]",
        sortValue: (row) => new Date(row.created_at).getTime(),
        cell: (row) => <MovementIdentity row={row} isRtl={isRtl} />,
      },
      {
        key: "product",
        header: isRtl ? "المنتج" : "Product",
        width: "w-[240px]",
        cell: (row) => (
          <div className="py-0.5">
            <div className="truncate font-medium text-foreground">{productLabel(row) ?? "—"}</div>
          </div>
        ),
      },
      {
        key: "warehouse",
        header: isRtl ? "المستودع" : "Warehouse",
        width: "w-[180px]",
        cell: (row) => (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Warehouse className="h-3.5 w-3.5" />
            <span>{warehouseLabel(row) ?? "—"}</span>
          </div>
        ),
      },
      {
        key: "type",
        header: isRtl ? "النوع" : "Type",
        sortable: true,
        width: "w-[150px]",
        sortValue: (row) => row.movement_type,
        cell: (row) => {
          const isPositive = Number(row.quantity) >= 0;
          return (
            <span
              className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] ${isPositive ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300" : "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300"}`}
            >
              {movementLabel(row.movement_type)}
            </span>
          );
        },
      },
      {
        key: "source",
        header: isRtl ? "المستند المصدر" : "Source document",
        width: "w-[170px]",
        cell: (row) => (
          <span className="text-[11px] text-muted-foreground">
            {sourceLabel(row.source_type ?? row.reference_type)}
          </span>
        ),
      },
      {
        key: "quantity",
        header: isRtl ? "الكمية" : "Qty",
        sortable: true,
        align: "end",
        width: "w-[110px]",
        sortValue: (row) => Number(row.quantity),
        cell: (row) => <MovementQuantity quantity={row.quantity} />,
      },
      {
        /* عمود الوحدة: الوحدة التي تمت بها الحركة في المستند (كرتون × 12…)،
           أو الوحدة الأساسية للحركات المسجلة بها. الكمية بجانبه بالوحدة الأساسية. */
        key: "unit",
        header: isRtl ? "الوحدة" : "Unit",
        align: "center",
        width: "w-[120px]",
        cell: (row) => <MovementUnitCell unit={movementUnit(row)} />,
      },
      ...(canSeeCost
        ? [
            {
              key: "unit_cost" as const,
              header: isRtl ? "تكلفة الوحدة" : "Unit cost",
              align: "end" as const,
              width: "w-[130px]" as const,
              cell: (row: SettlementRow) => (
                <span className="font-mono text-xs text-muted-foreground">
                  {row.unit_cost != null ? money(Number(row.unit_cost)) : "—"}
                </span>
              ),
            },
            {
              key: "total_cost" as const,
              header: isRtl ? "إجمالي التكلفة" : "Total cost",
              align: "end" as const,
              width: "w-[140px]" as const,
              cell: (row: SettlementRow) => {
                const total =
                  row.total_cost != null
                    ? Number(row.total_cost)
                    : row.unit_cost != null
                      ? Math.abs(Number(row.quantity) * Number(row.unit_cost))
                      : null;
                return (
                  <span className="font-mono text-xs font-bold text-foreground">
                    {total != null ? money(total) : "—"}
                  </span>
                );
              },
            },
          ]
        : []),
      {
        key: "reason",
        header: isRtl ? "السبب" : "Reason",
        width: "w-[220px]",
        cell: (row) => (
          <span className="block truncate text-muted-foreground">{reasonLabel(row)}</span>
        ),
      },
      {
        key: "user",
        header: isRtl ? "المستخدم" : "User",
        width: "w-[160px]",
        cell: (row) => (
          <span className="text-muted-foreground">
            {row.profiles?.full_name ?? user?.email ?? (isRtl ? "غير معروف" : "Unknown")}
          </span>
        ),
      },
      {
        key: "actions",
        header: isRtl ? "الإجراءات" : "Actions",
        width: "w-[80px]",
        align: "center",
        cell: (row) => (
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            round
            ariaLabel={isRtl ? "عرض التفاصيل" : "View details"}
            icon={<Eye />}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedMovement(row);
            }}
          />
        ),
      },
    ];
    return cols;
  }, [
    isRtl,
    canManageSettlement,
    productLabel,
    warehouseLabel,
    movementLabel,
    reasonLabel,
    sourceLabel,
    movementUnit,
    user?.email,
  ]);

  const visibleColumns = useMemo(
    () => columns.filter((column) => settlementColumns.visibility[column.key] !== false),
    [columns, settlementColumns.visibility],
  );

  const rendererProps = (row: SettlementRow) => ({
    row,
    isRtl,
    productName: productLabel(row) ?? "—",
    warehouseName: warehouseLabel(row) ?? "—",
    movementName: movementLabel(row.movement_type),
    sourceName: sourceLabel(row.source_type ?? row.reference_type),
    reasonName: reasonLabel(row),
    unit: movementUnit(row),
    userName: row.profiles?.full_name ?? user?.email ?? (isRtl ? "غير معروف" : "Unknown"),
    onViewDetails: () => setSelectedMovement(row),
  });

  const hasActiveCriteria = Boolean(query.trim()) || Object.keys(filters).length > 0;

  if (!canManageSettlement) {
    return (
      <div className="panel-elevated rounded-3xl border border-border/80 bg-surface/90 p-8 text-center">
        <ShieldCheck className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
        <h3 className="text-lg font-semibold text-foreground">
          {isRtl ? "لا توجد صلاحية لعرض حركات المخزون" : "Stock movements access denied"}
        </h3>
        <p className="mt-2 text-sm text-muted-foreground">
          {isRtl
            ? "يحتاج المستخدم إلى صلاحية المخزون أو الإدارة لمشاهدة سجل حركات المخزون."
            : "Inventory or admin access is required to view stock movement records."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-12">
      <PageHeader
        title={isRtl ? "حركة المخزون" : "Stock Movements"}
        subtitle={
          isRtl
            ? "سجل كامل لكافة حركات وتوريدات وصرف وتسويات المخزون"
            : "Complete log of all stock movements, receipts, issues, and adjustments"
        }
        guide={settlementGuideConfig}
        actions={
          <Button
            variant="primary"
            size="lg"
            icon={<Plus className="size-4" />}
            onClick={() => navigate({ to: "/stock-settlement" })}
            className="rounded-full px-5 text-sm font-bold shadow-md shadow-primary/25"
          >
            {isRtl ? "تسوية مخزون" : "Stock adjustment"}
          </Button>
        }
      />

      {/* ─── KPI cards ─── */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي الحركات" : "Total movements"}
          value={kpi.total}
          subtitle={isRtl ? "المحمّلة حالياً" : "Currently loaded"}
          type="count"
          currency={false}
          icon={<ClipboardList className="size-5" />}
          tone="info"
        />
        <VortexMetricCard
          title={isRtl ? "إضافات (فائض/توريد)" : "Additions (receipts)"}
          value={kpi.additions}
          subtitle={isRtl ? "حركات موجبة" : "Positive movements"}
          type="count"
          currency={false}
          icon={<TrendingUp className="size-5" />}
          tone="success"
        />
        <VortexMetricCard
          title={isRtl ? "خصومات (صرف/عجز)" : "Deductions (issues)"}
          value={kpi.deductions}
          subtitle={isRtl ? "حركات سالبة" : "Negative movements"}
          type="count"
          currency={false}
          icon={<TrendingDown className="size-5" />}
          tone="danger"
        />
        <VortexMetricCard
          title={isRtl ? "النتائج المطابقة" : "Matching results"}
          value={filtered.length}
          subtitle={isRtl ? "بعد البحث والفلترة" : "After search & filters"}
          type="count"
          currency={false}
          icon={<Boxes className="size-5" />}
          tone="default"
        />
      </div>

      {/* ─── Standard VORTEX TableToolbar ─── */}
      <RecordsView<SettlementRow>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={lang}
            search={{
              value: query,
              onValueChange: setQuery,
              placeholder: isRtl
                ? "بحث في المنتج أو المستودع أو المستخدم أو السبب"
                : "Search product, warehouse, user or reason",
              resultCount: filtered.length,
              loading: isFetching && !isLoading,
            }}
            filters={{ definitions: filterDefinitions, values: filters, onValueChange: setFilters }}
            sort={{
              options: sortOptions,
              value: sortKey,
              onValueChange: (value) => {
                setSortKey(value);
                setSort(null);
              },
              label: isRtl ? "ترتيب" : "Sort",
            }}
            viewToggle={
              <>
                <RecordsViewToggle value={viewMode} onChange={setViewMode} />
                <RecordsColumnPicker
                  columns={settlementColumns.available}
                  visibility={settlementColumns.visibility}
                  onToggle={settlementColumns.toggle}
                  onReset={settlementColumns.reset}
                />
              </>
            }
          />
        }
        rows={sortedRows}
        getRowId={(row) => row.id}
        viewMode={viewMode}
        loading={isLoading}
        refreshing={isFetching && !isLoading}
        error={error}
        onRetry={() => void refetch()}
        columns={visibleColumns}
        sort={sort}
        onSortChange={setSort}
        minWidth={1180}
        horizontalScroll={tableUsesHorizontalScroll}
        onRowClick={(row) => setSelectedMovement(row)}
        renderCard={(row) => <SettlementCard {...rendererProps(row)} />}
        renderListRow={(row) => <SettlementListRow {...rendererProps(row)} />}
        empty={{
          icon: <ClipboardList />,
          title: hasActiveCriteria
            ? isRtl
              ? "لا توجد حركات مطابقة"
              : "No matching movements"
            : isRtl
              ? "لا توجد حركات مخزون بعد"
              : "No stock movements yet",
          description: hasActiveCriteria
            ? isRtl
              ? "جرّب تعديل البحث أو الفلاتر."
              : "Try adjusting your search or filters."
            : isRtl
              ? "سجل أول حركة أو تسوية مخزنية لتظهر هنا."
              : "Record a stock movement or adjustment to see it here.",
        }}
      />

      {/* ─── نافذة تفاصيل حركة المخزون — Sheet موحدة بنفس تصميم تفاصيل فاتورة المبيعات ─── */}
      <Sheet
        open={Boolean(selectedMovement)}
        onOpenChange={(open) => !open && setSelectedMovement(null)}
      >
        <SheetContent
          side="left"
          dir={isRtl ? "rtl" : "ltr"}
          className="w-full overflow-hidden border-r border-border/80 bg-background/95 p-0 backdrop-blur-xl sm:max-w-xl md:max-w-2xl"
        >
          {selectedMovement && (
            <>
              {/* إضاءة جمالية علوية مثل نافذة الفاتورة */}
              <div className="pointer-events-none absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl" />

              {/* ─── الترويسة الفخمة المطابقة لتفاصيل الفاتورة ─── */}
              <div className="shrink-0 border-b border-border/60 bg-muted/20 p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={cn(
                        "grid size-12 shrink-0 place-items-center rounded-2xl border shadow-xs",
                        Number(selectedMovement.quantity) >= 0
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                          : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
                      )}
                    >
                      {Number(selectedMovement.quantity) >= 0 ? (
                        <TrendingUp className="size-6 stroke-[2.2]" />
                      ) : (
                        <TrendingDown className="size-6 stroke-[2.2]" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <SheetTitle className="truncate font-mono text-lg font-black tracking-tight text-foreground sm:text-xl">
                        {selectedMovement.resolvedDocumentNumber ??
                          (isRtl ? "بدون مستند مرتبط" : "No linked document")}
                      </SheetTitle>
                      <SheetDescription className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">
                          {selectedMovement.products?.name_ar ||
                            selectedMovement.products?.name ||
                            (isRtl ? "صنف مخزني" : "Stock item")}
                        </span>
                        <span>•</span>
                        <VortexDateBadge
                          date={selectedMovement.created_at}
                          variant="formal"
                          size="sm"
                          showTime
                        />
                      </SheetDescription>
                    </div>
                  </div>
                </div>
              </div>

              {/* ─── المحتوى القابل للتمرير ─── */}
              <div className="custom-scrollbar flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
                {/* شريط الحالة */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold",
                      Number(selectedMovement.quantity) >= 0
                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        Number(selectedMovement.quantity) >= 0 ? "bg-emerald-500" : "bg-rose-500",
                      )}
                    />
                    {getArabicMovementLabel(selectedMovement.movement_type)}
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {sourceLabel(selectedMovement.source_type ?? selectedMovement.reference_type)}
                  </span>
                </div>

                {/* بطاقات المؤشرات السريعة (مثل تفاصيل الفاتورة) */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <div className="col-span-2 space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5 sm:col-span-1">
                    <span className="block text-[11px] font-bold text-muted-foreground">
                      {isRtl ? "كمية الحركة" : "Quantity"}
                    </span>
                    <p
                      className={cn(
                        "font-mono text-lg font-black tabular-nums sm:text-xl",
                        Number(selectedMovement.quantity) >= 0
                          ? "text-emerald-500"
                          : "text-rose-500",
                      )}
                    >
                      {Number(selectedMovement.quantity) >= 0 ? "+" : ""}
                      {formatQuantity(selectedMovement.quantity)}
                    </p>
                    {(() => {
                      const unit = movementUnit(selectedMovement);
                      if (!unit) return null;
                      return (
                        <p className="text-[11px] font-semibold text-muted-foreground">
                          {isRtl ? "الوحدة: " : "Unit: "}
                          <span className="text-foreground">{unit.unitName}</span>
                          {unit.enteredQuantity != null && unit.factor != null ? (
                            <span className="ms-1 font-mono" dir="ltr">
                              ({formatQuantity(unit.enteredQuantity)} ×{" "}
                              {formatQuantity(unit.factor)})
                            </span>
                          ) : null}
                        </p>
                      );
                    })()}
                  </div>

                  {selectedMovement.unit_cost != null && (
                    <div className="space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5">
                      <span className="block text-[11px] font-bold text-muted-foreground">
                        {isRtl ? "تكلفة الوحدة" : "Unit Cost"}
                      </span>
                      <p className="font-mono text-lg font-black tabular-nums text-foreground sm:text-xl">
                        {money(Number(selectedMovement.unit_cost))}
                      </p>
                    </div>
                  )}

                  {selectedMovement.unit_cost != null && (
                    <div className="space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5">
                      <span className="block text-[11px] font-bold text-muted-foreground">
                        {isRtl ? "إجمالي القيمة" : "Total Value"}
                      </span>
                      <p className="font-mono text-lg font-black tabular-nums text-primary sm:text-xl">
                        {money(
                          Math.abs(
                            Number(selectedMovement.quantity) * Number(selectedMovement.unit_cost),
                          ),
                        )}
                      </p>
                    </div>
                  )}
                </div>

                {/* بطاقة الأثر المخزني */}
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/70 bg-muted/30 p-3.5 text-xs">
                  <span className="flex items-center gap-1.5 font-bold text-foreground">
                    <Boxes className="size-4 text-primary" />
                    {isRtl ? "الأثر المخزني" : "Stock Impact"}
                  </span>
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <span
                      className={cn(
                        "size-2 rounded-full",
                        Number(selectedMovement.quantity) >= 0 ? "bg-emerald-500" : "bg-rose-500",
                      )}
                    />
                    {Number(selectedMovement.quantity) >= 0
                      ? isRtl
                        ? "إضافة إلى رصيد المستودع"
                        : "Adds to warehouse balance"
                      : isRtl
                        ? "خصم من رصيد المستودع"
                        : "Deducts from warehouse balance"}
                  </span>
                </div>

                {/* بطاقات البيانات: المستودع والمستخدم | المستند والسبب */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <Warehouse className="size-4 text-primary" />
                      {isRtl ? "المستودع والتنفيذ" : "Warehouse & Executor"}
                    </span>
                    <div className="space-y-1.5 pt-1 text-xs">
                      <div className="flex items-center justify-between gap-2 text-muted-foreground">
                        <span>{isRtl ? "المستودع:" : "Warehouse:"}</span>
                        <span className="max-w-[160px] truncate font-semibold text-foreground">
                          {selectedMovement.warehouses?.name_ar ||
                            selectedMovement.warehouses?.name ||
                            "—"}
                          {selectedMovement.warehouses?.code && (
                            <span className="ms-1 font-mono text-[11px] text-muted-foreground">
                              ({selectedMovement.warehouses.code})
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-1.5 text-muted-foreground">
                        <span>{isRtl ? "الموظف المنفّذ:" : "Executed by:"}</span>
                        <span className="max-w-[160px] truncate font-bold text-foreground">
                          {selectedMovement.profiles?.full_name ||
                            (isRtl ? "النظام / تلقائي" : "System / auto")}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <FileText className="size-4 text-primary" />
                      {isRtl ? "المستند والمرجع" : "Document & Reference"}
                    </span>
                    <div className="space-y-1.5 pt-1 text-xs">
                      <div className="flex items-center justify-between gap-2 text-muted-foreground">
                        <span>{isRtl ? "المستند المصدر:" : "Source:"}</span>
                        <span className="max-w-[160px] truncate font-semibold text-foreground">
                          {sourceLabel(
                            selectedMovement.source_type ?? selectedMovement.reference_type,
                          )}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-1.5 text-muted-foreground">
                        <span>{isRtl ? "رقم المستند:" : "Document No."}</span>
                        <span className="max-w-[160px] truncate font-mono font-semibold text-foreground">
                          {selectedMovement.resolvedDocumentNumber ||
                            (isRtl ? "بدون مستند مرتبط" : "No linked document")}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* بطاقة البيان والسبب (مثل ملاحظات الفاتورة) */}
                {selectedMovement.note && (
                  <div className="space-y-1 rounded-2xl border border-border/70 bg-card p-3.5 text-xs">
                    <span className="flex items-center gap-1.5 font-bold text-foreground">
                      <FileText className="size-3.5 text-primary" />
                      {isRtl ? "البيان والسبب المسجل:" : "Recorded reason:"}
                    </span>
                    <p className="whitespace-pre-line leading-relaxed text-muted-foreground">
                      {reasonLabel(selectedMovement)}
                    </p>
                  </div>
                )}
              </div>

              {/* ─── تذييل بنفس نمط تفاصيل الفاتورة ─── */}
              <div className="shrink-0 border-t border-border/60 bg-muted/20 p-4">
                <div className="flex flex-col items-stretch justify-between gap-2.5 sm:flex-row sm:items-center">
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {selectedMovement.resolvedDocumentNumber
                      ? `${isRtl ? "المستند" : "Document"}: ${selectedMovement.resolvedDocumentNumber}`
                      : sourceLabel(
                          selectedMovement.source_type ?? selectedMovement.reference_type,
                        )}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedMovement(null)}
                    className="h-9 gap-1.5 rounded-xl text-xs"
                  >
                    <X className="size-3.5" />
                    {isRtl ? "إغلاق" : "Close"}
                  </Button>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Settlement renderers                                               */
/* ------------------------------------------------------------------ */

/** كمية الحركة: أخضر للداخل (+) وأحمر للخارج (−). */
function MovementQuantity({
  quantity,
  className,
}: {
  quantity: number | string;
  className?: string;
}) {
  const value = Number(quantity);
  const isIn = value >= 0;
  return (
    <span
      dir="ltr"
      className={cn(
        "font-mono font-bold tabular-nums",
        isIn ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
        className,
      )}
    >
      {isIn && value > 0 ? "+" : ""}
      {formatQuantity(quantity)}
    </span>
  );
}

/**
 * هوية الحركة بنفس المكون الموحد لرقم السجل في المبيعات والمشتريات:
 * رقم المستند (من ترقيم المستندات) مع زر النسخ، وتحته شارة التاريخ والوقت.
 */
function MovementIdentity({ row, isRtl }: { row: SettlementRow; isRtl: boolean }) {
  const number = row.resolvedDocumentNumber;
  return (
    <div className="flex min-w-0 flex-col py-0.5">
      <div className="flex min-w-0 items-center gap-1.5">
        {number ? (
          <>
            <span className="truncate font-mono text-xs font-bold text-primary" dir="ltr">
              {number}
            </span>
            <CopyNumberButton value={number} />
          </>
        ) : (
          <span className="truncate text-xs font-semibold text-muted-foreground">
            {isRtl ? "بدون مستند" : "No document"}
          </span>
        )}
      </div>
      <VortexDateBadge date={row.created_at} variant="subtle" size="sm" />
    </div>
  );
}

interface SettlementRendererProps {
  row: SettlementRow;
  isRtl: boolean;
  productName: string;
  warehouseName: string;
  movementName: string;
  sourceName: string;
  reasonName: string;
  unit: MovementUnitDisplay | null;
  userName: string;
  onViewDetails?: () => void;
}

function SettlementCard({
  row,
  isRtl,
  productName,
  warehouseName,
  movementName,
  sourceName,
  reasonName,
  unit,
  userName,
  onViewDetails,
}: SettlementRendererProps) {
  const isPositive = Number(row.quantity) >= 0;
  return (
    <div
      onClick={onViewDetails}
      className="card-mullak group relative flex h-full flex-col justify-between rounded-2xl p-3 transition-all duration-200 hover:shadow-md hover:border-primary/40 cursor-pointer sm:p-4.5"
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className={`h-12 w-1.5 shrink-0 rounded-full ${
            isPositive
              ? "bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.3)]"
              : "bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.3)]"
          }`}
        />
        <div className="grid size-11 shrink-0 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary transition-transform group-hover:scale-105">
          {isPositive ? <TrendingUp className="size-5" /> : <TrendingDown className="size-5" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-1.5">
            <span className="block truncate text-xs font-bold text-foreground sm:text-sm">
              {productName}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onViewDetails?.();
              }}
              className="grid size-7 shrink-0 place-items-center rounded-lg border border-border/70 bg-surface hover:bg-primary hover:border-primary hover:text-primary-foreground text-muted-foreground transition shadow-2xs"
              title="عرض تفاصيل الحركة"
              aria-label="عرض تفاصيل الحركة"
            >
              <Eye className="size-3.5" />
            </button>
          </div>
          <span
            className={`mt-1 inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9px] font-bold ${
              isPositive
                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                : "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300"
            }`}
          >
            {movementName}
          </span>
        </div>
      </div>
      <div className="mt-2">
        <MovementIdentity row={row} isRtl={isRtl} />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        <span className="inline-flex items-center gap-1 truncate">
          <Warehouse className="size-2.5" />
          {warehouseName}
        </span>
        <span className="truncate">{sourceName}</span>
        <span className="col-span-2 truncate">{reasonName}</span>
      </div>
      <div className="mt-3 flex items-end justify-between border-t border-border/60 pt-2.5">
        <span className="truncate text-[10px] text-muted-foreground">{userName}</span>
        <div className="flex items-center gap-2">
          <MovementUnitCell unit={unit} />
          <MovementQuantity quantity={row.quantity} className="text-base" />
        </div>
      </div>
    </div>
  );
}

function SettlementListRow({
  row,
  isRtl,
  productName,
  warehouseName,
  movementName,
  sourceName,
  unit,
  userName,
  onViewDetails,
}: SettlementRendererProps) {
  const isPositive = Number(row.quantity) >= 0;
  return (
    <div
      onClick={onViewDetails}
      className="card-mullak group relative flex flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md cursor-pointer sm:p-4 md:flex-row md:items-center"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          aria-hidden
          className={`h-11 w-1.5 shrink-0 rounded-full sm:h-12 ${
            isPositive
              ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]"
              : "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.45)]"
          }`}
        />
        <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition-all group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-foreground">
          {isPositive ? <TrendingUp className="size-5" /> : <TrendingDown className="size-5" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="truncate text-sm font-bold leading-snug text-foreground">
              {productName}
            </h4>
            <span
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9px] font-bold ${
                isPositive
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                  : "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300"
              }`}
            >
              {movementName}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1 truncate">
              <Warehouse className="size-2.5" />
              {warehouseName}
            </span>
            <span className="truncate">— {sourceName}</span>
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-border/50 pt-2 ps-4 text-xs md:border-t-0 md:pt-0">
        <span className="hidden max-w-[120px] truncate text-[11px] text-muted-foreground sm:inline">
          {userName}
        </span>
        <div className="hidden lg:block">
          <MovementIdentity row={row} isRtl={isRtl} />
        </div>
        <div className="text-end">
          <MovementQuantity quantity={row.quantity} className="block text-base tracking-tight" />
          <p className="text-[10px] text-muted-foreground">{isRtl ? "الكمية" : "Qty"}</p>
        </div>
        <MovementUnitCell unit={unit} />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onViewDetails?.();
          }}
          className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/70 bg-surface hover:bg-primary hover:border-primary hover:text-primary-foreground text-muted-foreground transition shadow-2xs ms-1"
          title="عرض تفاصيل الحركة"
          aria-label="عرض تفاصيل الحركة"
        >
          <Eye className="size-4" />
        </button>
      </div>
    </div>
  );
}
