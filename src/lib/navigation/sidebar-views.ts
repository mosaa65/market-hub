import type { RouteCategory, RouteSearchEntry, SidebarSection } from "./route-registry";

export type SidebarViewMode = "daily" | "activity" | "focus" | "explorer";

export interface SidebarViewGroup {
  key: string;
  titleAr: string;
  titleEn: string;
  styleCategory: RouteCategory;
  entries: RouteSearchEntry[];
}

interface GroupDefinition extends Omit<SidebarViewGroup, "entries"> {
  matches: (entry: RouteSearchEntry) => boolean;
  /**
   * مسارات تظهر في هذه المجموعة حتى لو ظهرت في مجموعة سابقة. مثال: «سندات القبض»
   * تبقى في مجموعة السندات وتظهر أيضًا بجوار العملاء والديون لأنها واجهة تسديد
   * الديون. الإظهار فقط — صلاحيات المسار لا تتغير.
   */
  sharedIds?: string[];
}

const DAILY_GROUPS: GroupDefinition[] = [
  {
    key: "command_center",
    titleAr: "الرئيسية",
    titleEn: "Home",
    styleCategory: "command_center",
    matches: (entry) => entry.category === "command_center",
  },
  {
    key: "milling",
    titleAr: "المطحنة والحبوب",
    titleEn: "Milling & Grains",
    styleCategory: "milling",
    matches: (entry) => entry.category === "milling",
  },
  {
    key: "production",
    titleAr: "الإنتاج",
    titleEn: "Production",
    styleCategory: "production",
    matches: (entry) => entry.category === "production",
  },
  {
    key: "vouchers",
    titleAr: "سندات القبض والصرف",
    titleEn: "Vouchers",
    styleCategory: "vouchers",
    matches: (entry) => entry.category === "vouchers",
  },
  {
    key: "sales",
    titleAr: "فواتير المبيعات",
    titleEn: "Sales Invoices",
    styleCategory: "sales",
    matches: (entry) => entry.category === "sales" || entry.id === "payments",
    sharedIds: ["payments"],
  },
  {
    key: "inventory",
    titleAr: "المخزون والأصناف",
    titleEn: "Inventory & Items",
    styleCategory: "inventory",
    matches: (entry) => entry.category === "inventory",
  },
  {
    key: "procurement",
    titleAr: "المشتريات والتوريد",
    titleEn: "Purchases & Supply",
    styleCategory: "procurement",
    matches: (entry) => entry.category === "procurement",
  },
  {
    key: "expenses",
    titleAr: "المصروفات",
    titleEn: "Expenses",
    styleCategory: "expenses",
    matches: (entry) => entry.category === "expenses",
  },
  {
    key: "finance",
    titleAr: "النظام المحاسبي",
    titleEn: "Finance",
    styleCategory: "finance",
    matches: (entry) => entry.category === "finance",
  },
  {
    key: "treasury",
    titleAr: "الصناديق والخزينة",
    titleEn: "Cashboxes & Treasury",
    styleCategory: "treasury",
    matches: (entry) => entry.category === "treasury",
  },
  {
    key: "opening_balances",
    titleAr: "الأرصدة الافتتاحية",
    titleEn: "Opening Balances",
    styleCategory: "opening_balances",
    matches: (entry) => entry.category === "opening_balances",
  },
  {
    key: "owner_drawings",
    titleAr: "مسحوبات المالك",
    titleEn: "Owner Drawings",
    styleCategory: "owner_drawings",
    matches: (entry) => entry.category === "owner_drawings",
  },
  {
    key: "hr",
    titleAr: "الموارد البشرية",
    titleEn: "Human Resources",
    styleCategory: "hr",
    matches: (entry) => entry.category === "hr",
  },
  {
    key: "reports",
    titleAr: "التقارير",
    titleEn: "Reports",
    styleCategory: "reports",
    matches: (entry) => entry.category === "reports",
  },
  {
    key: "statements",
    titleAr: "الكشوفات",
    titleEn: "Statements",
    styleCategory: "statements",
    matches: (entry) => entry.category === "statements",
  },
  {
    key: "admin",
    titleAr: "الإدارة",
    titleEn: "Administration",
    styleCategory: "admin",
    matches: (entry) => entry.category === "admin",
  },
  {
    key: "settings",
    titleAr: "النظام والإعدادات",
    titleEn: "System & Settings",
    styleCategory: "settings",
    matches: (entry) => entry.category === "settings",
  },
];

const ACTIVITY_GROUPS: GroupDefinition[] = [
  DAILY_GROUPS.find((g) => g.key === "command_center")!,
  DAILY_GROUPS.find((g) => g.key === "milling")!,
  DAILY_GROUPS.find((g) => g.key === "production")!,
  DAILY_GROUPS.find((g) => g.key === "vouchers")!,
  {
    key: "sales",
    titleAr: "فواتير المبيعات",
    titleEn: "Sales Invoices",
    styleCategory: "sales",
    matches: (entry) =>
      (entry.category === "sales" && !["customers", "payments", "debts"].includes(entry.id)) ||
      entry.id === "reports-sales",
  },
  {
    key: "customers",
    titleAr: "العملاء والتحصيل",
    titleEn: "Customers & Collections",
    styleCategory: "customers",
    matches: (entry) =>
      ["customers", "debts", "payments", "statement-customers", "reports-customers"].includes(
        entry.id,
      ),
    sharedIds: ["payments"],
  },
  {
    key: "inventory",
    titleAr: "المخزون والأصناف",
    titleEn: "Inventory & Items",
    styleCategory: "inventory",
    matches: (entry) => entry.category === "inventory" || entry.id === "reports-inventory",
  },
  {
    key: "procurement",
    titleAr: "المشتريات والتوريد",
    titleEn: "Purchases & Supply",
    styleCategory: "procurement",
    matches: (entry) =>
      (entry.category === "procurement" && entry.id !== "suppliers") ||
      entry.id === "reports-purchases",
  },
  {
    key: "suppliers",
    titleAr: "الموردون",
    titleEn: "Suppliers",
    styleCategory: "suppliers",
    matches: (entry) =>
      [
        "suppliers",
        "payment-vouchers",
        "statement-suppliers",
        "supplier-ledger",
        "reports-suppliers",
      ].includes(entry.id),
  },
  DAILY_GROUPS.find((g) => g.key === "expenses")!,
  DAILY_GROUPS.find((g) => g.key === "finance")!,
  DAILY_GROUPS.find((g) => g.key === "treasury")!,
  DAILY_GROUPS.find((g) => g.key === "opening_balances")!,
  DAILY_GROUPS.find((g) => g.key === "owner_drawings")!,
  DAILY_GROUPS.find((g) => g.key === "hr")!,
  DAILY_GROUPS.find((g) => g.key === "statements")!,
  DAILY_GROUPS.find((g) => g.key === "reports")!,
  DAILY_GROUPS.find((g) => g.key === "admin")!,
  DAILY_GROUPS.find((g) => g.key === "settings")!,
];

const PREFERRED_ENTRY_ORDER: Record<string, string[]> = {
  customers: ["customers", "debts", "payments", "statement-customers", "reports-customers"],
  suppliers: [
    "suppliers",
    "payment-vouchers",
    "statement-suppliers",
    "supplier-ledger",
    "reports-suppliers",
  ],
  sales: [
    "pos",
    "sales",
    "sales-invoice",
    "sales-returns",
    "sales-returns-new",
    "loyalty",
    "reports-sales",
    "customers",
    "debts",
    "payments",
  ],
  procurement: [
    "purchase-pos",
    "purchases",
    "purchase-invoice",
    "purchase-returns",
    "purchase-returns-new",
    "reports-purchases",
  ],
  vouchers: ["payments", "payment-vouchers"],
  // الترتيب المفضل لقسم المخزون: العمليات أولاً ثم بيانات الأصناف.
  inventory: [
    "inventory",
    "settlements",
    "stock-settlement",
    "transfers",
    "warehouses",
    "products",
    "product-create",
    "catalog",
    "units",
    "barcodes",
    "batches",
  ],
  opening_balances: ["opening-balances-create", "opening-balances"],
  owner_drawings: ["owner-drawing-new", "owner-drawings"],
};

const GROUPS_BY_MODE: Record<"daily" | "activity", GroupDefinition[]> = {
  daily: DAILY_GROUPS,
  activity: ACTIVITY_GROUPS,
};

export interface SidebarViewResult {
  groups: SidebarViewGroup[];
  availableFocusGroups: SidebarViewGroup[];
}

/** Regroups already-filtered sidebar routes without changing route access rules. */
export function buildSidebarView(
  sections: SidebarSection[],
  mode: SidebarViewMode,
  focusGroup?: string | null,
): SidebarViewResult {
  const entries = sections.flatMap((section) => section.entries);
  const definitions = GROUPS_BY_MODE[mode === "daily" ? "daily" : "activity"];
  const isSegmented = mode === "explorer" || mode === "focus";
  const availableFocusGroups = materializeGroups(entries, definitions, isSegmented);
  const groups =
    mode === "explorer"
      ? focusGroup
        ? availableFocusGroups.filter((group) => group.key === focusGroup)
        : []
      : mode === "focus"
        ? [
            ...availableFocusGroups.filter((group) => group.key === "command_center"),
            ...availableFocusGroups.filter(
              (group) => group.key === focusGroup && group.key !== "command_center",
            ),
          ]
        : materializeGroups(entries, definitions, false);

  return { groups, availableFocusGroups };
}

function materializeGroups(
  entries: RouteSearchEntry[],
  definitions: GroupDefinition[],
  allowOverlap = false,
): SidebarViewGroup[] {
  const assigned = new Set<string>();

  return definitions
    .map(({ matches, sharedIds, ...group }) => {
      const groupEntries = entries.filter((entry) => {
        const shared = sharedIds?.includes(entry.id) ?? false;
        if (!allowOverlap && assigned.has(entry.id) && !shared) return false;
        if (!matches(entry)) return false;
        if (!allowOverlap) assigned.add(entry.id);
        return true;
      });

      const order = PREFERRED_ENTRY_ORDER[group.key];
      if (order) {
        groupEntries.sort((a, b) => {
          const idxA = order.indexOf(a.id);
          const idxB = order.indexOf(b.id);
          return (idxA >= 0 ? idxA : 999) - (idxB >= 0 ? idxB : 999);
        });
      }

      return { ...group, entries: groupEntries };
    })
    .filter((group) => group.entries.length > 0);
}
