/**
 * Sidebar views — how the already-permitted routes are *grouped* and *laid out*.
 *
 * Two independent choices (they used to be mixed in one list of four "modes"):
 *
 *  1. Grouping («طريقة التجميع») — what each section contains.
 *     - `daily`    «مختصر يومي»: screens that are used together live together
 *                  (sales + customers, purchases + suppliers, cash +
 *                  expenses …). Fewer, broader sections. Receipt & payment
 *                  vouchers keep their own section here too.
 *     - `activity` «حسب النشاط»: every activity in its own section (sales,
 *                  customers, purchases, suppliers, stock, catalogue …).
 *
 *  2. Layout («شكل القائمة») — how the sections are presented.
 *     - `accordion` «ستائر قابلة للطي»: every section listed, each opens/closes.
 *     - `explorer`  «مستكشف الوحدات»: a module list; opening a module shows only
 *                   its screens with a back button.
 *     - `focus`     «تركيز على وحدة»: Home + one chosen module only.
 *
 * Grouping never changes access: it only regroups routes that
 * `getSidebarSections` already filtered by permissions/modules/modes.
 */
import type { RouteSearchEntry, SidebarSection } from "./route-registry";

export type SidebarGrouping = "daily" | "activity";
export type SidebarLayout = "accordion" | "explorer" | "focus";
/** Legacy single "mode" value (v1 preferences). Kept for migration only. */
export type SidebarViewMode = "daily" | "activity" | "focus" | "explorer";

/** Colour family of a section; superset of route categories (adds `catalog`). */
export type SidebarStyleKey =
  | "command_center"
  | "milling"
  | "production"
  | "sales"
  | "customers"
  | "procurement"
  | "suppliers"
  | "vouchers"
  | "inventory"
  | "catalog"
  | "expenses"
  | "treasury"
  | "finance"
  | "opening_balances"
  | "owner_drawings"
  | "hr"
  | "reports"
  | "statements"
  | "admin"
  | "settings";

export interface SidebarViewGroup {
  key: string;
  titleAr: string;
  titleEn: string;
  /** Short line describing what the section holds (explorer + settings preview). */
  summaryAr: string;
  summaryEn: string;
  styleCategory: SidebarStyleKey;
  /** Route id whose icon represents the section. */
  iconId: string;
  entries: RouteSearchEntry[];
}

interface GroupDefinition extends Omit<SidebarViewGroup, "entries"> {
  matches: (entry: RouteSearchEntry) => boolean;
  /**
   * Routes that also appear here when sections are shown one at a time
   * (explorer / focus), but are owned by another section in the full list.
   * e.g. receipt vouchers belong to «السندات» yet are also useful next to
   * customers when that module is opened alone.
   */
  secondaryIds?: string[];
  /** Preferred order of entries inside the section. */
  order?: string[];
}

const inCategory =
  (...categories: string[]) =>
  (entry: RouteSearchEntry) =>
    categories.includes(entry.category);
const anyOf =
  (...rules: Array<(entry: RouteSearchEntry) => boolean>) =>
  (entry: RouteSearchEntry) =>
    rules.some((rule) => rule(entry));
const ids =
  (...list: string[]) =>
  (entry: RouteSearchEntry) =>
    list.includes(entry.id);
const except =
  (rule: (entry: RouteSearchEntry) => boolean, ...list: string[]) =>
  (entry: RouteSearchEntry) =>
    !list.includes(entry.id) && rule(entry);

const STOCK_IDS = [
  "inventory",
  "settlements",
  "stock-settlement",
  "transfers",
  "warehouses",
  "batches",
];
const CATALOG_IDS = ["products", "product-create", "catalog", "units", "barcodes"];

/* ───────────────────────── shared definitions ───────────────────────── */

const HOME: GroupDefinition = {
  key: "command_center",
  titleAr: "الرئيسية",
  titleEn: "Home",
  summaryAr: "لوحة التحكم · التحليلات · المساعدة",
  summaryEn: "Dashboard · Analytics · Help",
  styleCategory: "command_center",
  iconId: "dashboard",
  matches: inCategory("command_center"),
};
const MILLING: GroupDefinition = {
  key: "milling",
  titleAr: "المطحنة والحبوب",
  titleEn: "Milling & Grains",
  summaryAr: "الاستلام · الطحن · التسليم · الأرصدة",
  summaryEn: "Intake · Milling · Delivery · Balances",
  styleCategory: "milling",
  iconId: "milling-intake",
  matches: inCategory("milling"),
};
const PRODUCTION: GroupDefinition = {
  key: "production",
  titleAr: "الإنتاج والتصنيع",
  titleEn: "Production & Manufacturing",
  summaryAr: "التشغيلات · أوامر الإنتاج",
  summaryEn: "Runs · Production orders",
  styleCategory: "production",
  iconId: "production",
  matches: inCategory("production"),
};
const HR: GroupDefinition = {
  key: "hr",
  titleAr: "الموارد البشرية والرواتب",
  titleEn: "HR & Payroll",
  summaryAr: "الموظفون · الحضور · الإجازات · الرواتب",
  summaryEn: "Employees · Attendance · Leaves · Payroll",
  styleCategory: "hr",
  iconId: "hr",
  matches: inCategory("hr"),
};
const ADMIN: GroupDefinition = {
  key: "admin",
  titleAr: "الإدارة والمستخدمون",
  titleEn: "Administration & Users",
  summaryAr: "المستخدمون · الإشعارات · سجل الأحداث",
  summaryEn: "Users · Notifications · Audit log",
  styleCategory: "admin",
  iconId: "users",
  matches: inCategory("admin"),
};
const SETTINGS: GroupDefinition = {
  key: "settings",
  titleAr: "الإعدادات",
  titleEn: "Settings",
  summaryAr: "المنشأة · الفواتير · الطباعة · المظهر",
  summaryEn: "Company · Invoicing · Printing · Appearance",
  styleCategory: "settings",
  iconId: "settings",
  matches: inCategory("settings"),
};

/**
 * Receipt & payment vouchers: always a section of their own, in every
 * grouping. Both voucher screens are owned here (whatever category the route
 * registry gives them) so «مختصر يومي» no longer folds receipts into sales or
 * payments into purchases.
 */
const VOUCHERS: GroupDefinition = {
  key: "vouchers",
  titleAr: "سندات القبض والصرف",
  titleEn: "Receipt & Payment Vouchers",
  summaryAr: "سندات القبض من العملاء · سندات الصرف للموردين",
  summaryEn: "Customer receipts · Supplier payments",
  styleCategory: "vouchers",
  iconId: "payments",
  matches: anyOf(inCategory("vouchers"), ids("payments", "payment-vouchers")),
  order: ["payments", "payment-vouchers"],
};

const SALES_ORDER = ["pos", "sales", "sales-invoice", "sales-returns", "sales-returns-new"];
const PROCUREMENT_ORDER = [
  "purchase-pos",
  "purchases",
  "purchase-invoice",
  "purchase-returns",
  "purchase-returns-new",
];

/* ─────────────────────────── «مختصر يومي» ─────────────────────────── */

/** Stock & stocktaking: movements, counts, transfers and warehouses. */
const STOCK: GroupDefinition = {
  key: "inventory",
  titleAr: "المخزون والجرد",
  titleEn: "Stock & Stocktaking",
  summaryAr: "الأرصدة · الحركة · الجرد · التحويلات · المستودعات",
  summaryEn: "Balances · Movements · Counts · Transfers · Warehouses",
  styleCategory: "inventory",
  iconId: "inventory",
  matches: ids(...STOCK_IDS),
  order: STOCK_IDS,
};
/** Items & catalogue: always a section of its own, in every grouping. */
const CATALOG: GroupDefinition = {
  key: "catalog",
  titleAr: "الأصناف والكتالوج",
  titleEn: "Items & Catalogue",
  summaryAr: "المنتجات · الأسعار · التصنيفات · الوحدات · الباركود",
  summaryEn: "Products · Prices · Categories · Units · Barcodes",
  styleCategory: "catalog",
  iconId: "products",
  matches: ids(...CATALOG_IDS),
  order: CATALOG_IDS,
};
/**
 * Daily stock section: every inventory-category screen that is not catalogue,
 * so a stock screen added later never goes missing.
 */
const DAILY_STOCK: GroupDefinition = {
  ...STOCK,
  matches: (entry) => inCategory("inventory")(entry) && !CATALOG_IDS.includes(entry.id),
};

function dailyGroups(): GroupDefinition[] {
  return [
    HOME,
    MILLING,
    PRODUCTION,
    {
      key: "sales_customers",
      titleAr: "المبيعات والعملاء",
      titleEn: "Sales & Customers",
      summaryAr: "نقطة البيع · الفواتير · المرتجعات · العملاء · الديون",
      summaryEn: "POS · Invoices · Returns · Customers · Debts",
      styleCategory: "sales",
      iconId: "sales",
      matches: anyOf(except(inCategory("sales"), "payments"), ids("statement-customers")),
      order: [...SALES_ORDER, "customers", "debts", "statement-customers", "loyalty"],
    },
    {
      key: "purchases_suppliers",
      titleAr: "المشتريات والموردون",
      titleEn: "Purchases & Suppliers",
      summaryAr: "نقطة المشتريات · الفواتير · المرتجعات · الموردون",
      summaryEn: "Purchase POS · Invoices · Returns · Suppliers",
      styleCategory: "procurement",
      iconId: "purchases",
      matches: anyOf(
        except(inCategory("procurement"), "payment-vouchers"),
        ids("statement-suppliers"),
      ),
      order: [...PROCUREMENT_ORDER, "suppliers", "statement-suppliers"],
    },
    VOUCHERS,
    DAILY_STOCK,
    CATALOG,
    {
      key: "cash_expenses",
      titleAr: "الخزينة والمصروفات",
      titleEn: "Cash & Expenses",
      summaryAr: "الصناديق · المصروفات · مسحوبات المالك",
      summaryEn: "Cashboxes · Expenses · Owner drawings",
      styleCategory: "treasury",
      iconId: "treasury-registers",
      matches: inCategory("treasury", "expenses", "owner_drawings"),
      order: [
        "treasury-registers",
        "expense-new",
        "expenses",
        "expense-archive",
        "expense-approvals",
        "expense-management",
        "owner-drawing-new",
        "owner-drawings",
      ],
    },
    {
      key: "personal_ledger",
      titleAr: "الدفتر الشخصي",
      titleEn: "Personal Ledger",
      summaryAr: "أطراف شخصية · سندات قبض وصرف · أرصدة مستقلة",
      summaryEn: "Personal parties · receipts and payments · separate balances",
      styleCategory: "owner_drawings",
      iconId: "personal-ledger",
      matches: inCategory("personal_ledger"),
      order: ["personal-ledger", "personal-ledger-parties"],
    },
    {
      key: "accounting",
      titleAr: "المحاسبة والأرصدة",
      titleEn: "Accounting & Balances",
      summaryAr: "القيود · الأستاذ · القوائم المالية · الأرصدة الافتتاحية",
      summaryEn: "Journal · Ledger · Statements · Opening balances",
      styleCategory: "finance",
      iconId: "finance",
      matches: inCategory("finance", "opening_balances"),
    },
    HR,
    {
      key: "reports_statements",
      titleAr: "التقارير والكشوفات",
      titleEn: "Reports & Statements",
      summaryAr: "تقارير المبيعات والمخزون والمشتريات · كشوف الصناديق",
      summaryEn: "Sales, stock & purchase reports · Cash statements",
      styleCategory: "reports",
      iconId: "reports",
      matches: inCategory("reports", "statements"),
    },
    ADMIN,
    SETTINGS,
  ];
}

/* ─────────────────────────── «حسب النشاط» ─────────────────────────── */

function activityGroups(): GroupDefinition[] {
  return [
    HOME,
    MILLING,
    PRODUCTION,
    {
      key: "sales",
      titleAr: "المبيعات والفواتير",
      titleEn: "Sales & Invoices",
      summaryAr: "نقطة البيع · الفواتير · المرتجعات · الولاء",
      summaryEn: "POS · Invoices · Returns · Loyalty",
      styleCategory: "sales",
      iconId: "sales",
      matches: anyOf(
        except(inCategory("sales"), "customers", "debts", "payments"),
        ids("reports-sales"),
      ),
      order: [...SALES_ORDER, "loyalty", "reports-sales"],
    },
    {
      key: "customers",
      titleAr: "العملاء والتحصيل",
      titleEn: "Customers & Collections",
      summaryAr: "العملاء · الديون · كشف الحساب · تقارير العملاء",
      summaryEn: "Customers · Debts · Statement · Reports",
      styleCategory: "customers",
      iconId: "customers",
      matches: ids("customers", "debts", "statement-customers", "reports-customers"),
      secondaryIds: ["payments"],
      order: ["customers", "debts", "payments", "statement-customers", "reports-customers"],
    },
    {
      key: "procurement",
      titleAr: "المشتريات والتوريد",
      titleEn: "Purchases & Supply",
      summaryAr: "نقطة المشتريات · الفواتير · المرتجعات",
      summaryEn: "Purchase POS · Invoices · Returns",
      styleCategory: "procurement",
      iconId: "purchases",
      matches: anyOf(except(inCategory("procurement"), "suppliers"), ids("reports-purchases")),
      order: [...PROCUREMENT_ORDER, "reports-purchases"],
    },
    {
      key: "suppliers",
      titleAr: "الموردون والالتزامات",
      titleEn: "Suppliers & Payables",
      summaryAr: "الموردون · الحسابات · كشف الحساب · التقارير",
      summaryEn: "Suppliers · Accounts · Statement · Reports",
      styleCategory: "suppliers",
      iconId: "suppliers",
      matches: ids("suppliers", "statement-suppliers", "reports-suppliers"),
      secondaryIds: ["payment-vouchers"],
      order: ["suppliers", "payment-vouchers", "statement-suppliers", "reports-suppliers"],
    },
    VOUCHERS,
    {
      key: "inventory",
      titleAr: "المخزون والجرد",
      titleEn: "Stock & Stocktaking",
      summaryAr: "الأرصدة · الحركة · الجرد · التحويلات · المستودعات",
      summaryEn: "Balances · Movements · Counts · Transfers · Warehouses",
      styleCategory: "inventory",
      iconId: "inventory",
      matches: ids(...STOCK_IDS, "reports-inventory"),
      order: [...STOCK_IDS, "reports-inventory"],
    },
    {
      key: "catalog",
      titleAr: "الأصناف والكتالوج",
      titleEn: "Items & Catalogue",
      summaryAr: "المنتجات · الأسعار · التصنيفات · الوحدات · الباركود",
      summaryEn: "Products · Prices · Categories · Units · Barcodes",
      styleCategory: "catalog",
      iconId: "products",
      matches: ids(...CATALOG_IDS),
      order: CATALOG_IDS,
    },
    {
      key: "expenses",
      titleAr: "المصروفات",
      titleEn: "Expenses",
      summaryAr: "إنشاء · اعتماد · سجل · دليل البنود",
      summaryEn: "Create · Approve · Register · Setup",
      styleCategory: "expenses",
      iconId: "expenses",
      matches: inCategory("expenses"),
      order: ["expense-new", "expenses", "expense-archive", "expense-approvals"],
    },
    {
      key: "treasury",
      titleAr: "الصناديق والخزينة",
      titleEn: "Cashboxes & Treasury",
      summaryAr: "الصناديق · البنوك · المحافظ",
      summaryEn: "Cashboxes · Banks · Wallets",
      styleCategory: "treasury",
      iconId: "treasury-registers",
      matches: inCategory("treasury"),
    },
    {
      key: "finance",
      titleAr: "النظام المحاسبي",
      titleEn: "Accounting",
      summaryAr: "اليومية · الأستاذ · ميزان المراجعة · القوائم المالية",
      summaryEn: "Journal · Ledger · Trial balance · Financial statements",
      styleCategory: "finance",
      iconId: "finance",
      matches: inCategory("finance"),
    },
    {
      key: "opening_balances",
      titleAr: "الأرصدة الافتتاحية",
      titleEn: "Opening Balances",
      summaryAr: "قيود العملاء والموردين والصناديق ورأس المال",
      summaryEn: "Parties, cash and equity opening entries",
      styleCategory: "opening_balances",
      iconId: "opening-balances",
      matches: inCategory("opening_balances"),
      order: ["opening-balances-create", "opening-balances"],
    },
    {
      key: "owner_drawings",
      titleAr: "مسحوبات المالك",
      titleEn: "Owner Drawings",
      summaryAr: "تسجيل السحب · سجل المسحوبات",
      summaryEn: "Record a drawing · Register",
      styleCategory: "owner_drawings",
      iconId: "owner-drawings",
      matches: inCategory("owner_drawings"),
      order: ["owner-drawing-new", "owner-drawings"],
    },
    {
      key: "personal_ledger",
      titleAr: "الدفتر الشخصي",
      titleEn: "Personal Ledger",
      summaryAr: "أطراف شخصية · سندات قبض وصرف · أرصدة مستقلة",
      summaryEn: "Personal parties · receipts and payments · separate balances",
      styleCategory: "owner_drawings",
      iconId: "personal-ledger",
      matches: inCategory("personal_ledger"),
      order: ["personal-ledger", "personal-ledger-parties"],
    },
    HR,
    {
      key: "statements",
      titleAr: "الكشوفات",
      titleEn: "Statements",
      summaryAr: "كشوف الصناديق والبنوك والمحافظ",
      summaryEn: "Cash, bank and wallet statements",
      styleCategory: "statements",
      iconId: "statement-cash",
      matches: inCategory("statements"),
    },
    {
      key: "reports",
      titleAr: "التقارير",
      titleEn: "Reports",
      summaryAr: "تقارير الرقابة والعمليات وبقية التقارير",
      summaryEn: "Audit, operations and other reports",
      styleCategory: "reports",
      iconId: "reports",
      matches: inCategory("reports"),
    },
    ADMIN,
    SETTINGS,
  ];
}

/**
 * The same section under the other grouping. Used to keep a chosen focus /
 * explorer module when the user switches grouping (e.g. `sales` ↔
 * `sales_customers`).
 */
const GROUP_ALIASES: Record<string, string[]> = {
  sales_customers: ["sales", "customers"],
  purchases_suppliers: ["procurement", "suppliers"],
  // Older saved key from when stock and catalogue shared one daily section.
  inventory_items: ["inventory", "catalog"],
  cash_expenses: ["treasury", "expenses", "owner_drawings"],
  accounting: ["finance", "opening_balances"],
  reports_statements: ["reports", "statements"],
  sales: ["sales_customers"],
  customers: ["sales_customers"],
  procurement: ["purchases_suppliers"],
  suppliers: ["purchases_suppliers"],
  treasury: ["cash_expenses"],
  expenses: ["cash_expenses"],
  owner_drawings: ["cash_expenses"],
  finance: ["accounting"],
  opening_balances: ["accounting"],
  reports: ["reports_statements"],
  statements: ["reports_statements"],
};

/** Maps a saved group key onto a key that exists in `groups`, if possible. */
export function resolveSidebarGroupKey(
  key: string | null | undefined,
  groups: Pick<SidebarViewGroup, "key">[],
): string | null {
  if (!key) return null;
  if (groups.some((group) => group.key === key)) return key;
  for (const alias of GROUP_ALIASES[key] ?? []) {
    if (groups.some((group) => group.key === alias)) return alias;
  }
  return null;
}

export interface SidebarViewOptions {
  grouping: SidebarGrouping;
  layout: SidebarLayout;
  focusGroup?: string | null;
  explorerGroup?: string | null;
}

export interface SidebarViewResult {
  /** Sections rendered right now for the chosen layout. */
  groups: SidebarViewGroup[];
  /** Every section as a stand-alone module (explorer list / focus picker). */
  modules: SidebarViewGroup[];
  /** Focus/explorer key after alias resolution (null when nothing selected). */
  selectedKey: string | null;
}

export function getSidebarGroupDefinitions(grouping: SidebarGrouping) {
  return grouping === "daily" ? dailyGroups() : activityGroups();
}

/** Regroups already-filtered sidebar routes without changing route access rules. */
export function buildSidebarView(
  sections: SidebarSection[],
  options: SidebarViewOptions,
): SidebarViewResult {
  const entries = sections.flatMap((section) => section.entries);
  const definitions = getSidebarGroupDefinitions(options.grouping);
  const modules = materializeGroups(entries, definitions, true);

  if (options.layout === "accordion") {
    return { groups: materializeGroups(entries, definitions, false), modules, selectedKey: null };
  }

  if (options.layout === "focus") {
    const selectedKey =
      resolveSidebarGroupKey(options.focusGroup, modules) ??
      modules.find((group) => group.key !== "command_center")?.key ??
      null;
    return {
      groups: [
        ...modules.filter((group) => group.key === "command_center"),
        ...modules.filter((group) => group.key === selectedKey && group.key !== "command_center"),
      ],
      modules,
      selectedKey,
    };
  }

  const selectedKey = resolveSidebarGroupKey(options.explorerGroup, modules);
  return {
    groups: selectedKey ? modules.filter((group) => group.key === selectedKey) : [],
    modules,
    selectedKey,
  };
}

/**
 * Builds the sections from their definitions.
 *
 * In the full list (`segmented = false`) every route appears exactly once: the
 * first section whose rule matches owns it. When a module is shown on its own
 * (`segmented = true`) a route may also appear in other sections whose rule or
 * `secondaryIds` include it, because nothing else on screen would show it.
 */
function materializeGroups(
  entries: RouteSearchEntry[],
  definitions: GroupDefinition[],
  segmented: boolean,
): SidebarViewGroup[] {
  const assigned = new Set<string>();

  return definitions
    .map(({ matches, secondaryIds, order, ...group }) => {
      const groupEntries = entries.filter((entry) => {
        const secondary = segmented && (secondaryIds?.includes(entry.id) ?? false);
        if (secondary) return true;
        if (!matches(entry)) return false;
        if (!segmented && assigned.has(entry.id)) return false;
        if (!segmented) assigned.add(entry.id);
        return true;
      });

      if (order) {
        const rank = (id: string) => {
          const index = order.indexOf(id);
          return index >= 0 ? index : 999;
        };
        groupEntries.sort((a, b) => rank(a.id) - rank(b.id));
      }

      return { ...group, entries: groupEntries };
    })
    .filter((group) => group.entries.length > 0);
}
