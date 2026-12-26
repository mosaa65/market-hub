import { getSidebarSections } from "../route-registry";
import { buildSidebarView, resolveSidebarGroupKey } from "../sidebar-views";
import {
  parseSidebarPreferences,
  resetSidebarAppearance,
  SIDEBAR_DEFAULTS_VERSION,
} from "../sidebar-preferences";

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean) {
  if (condition) passed += 1;
  else failures.push(label);
}

const sections = getSidebarSections();
const sourceIds = sections.flatMap((section) => section.entries.map((entry) => entry.id));
const keysOf = (groups: { key: string }[]) => groups.map((g) => g.key);
const idsIn = (groups: { key: string; entries: { id: string }[] }[], key: string) =>
  groups.find((g) => g.key === key)?.entries.map((e) => e.id) ?? [];

/* ── 1) the full list shows every route exactly once, in both groupings ── */
for (const grouping of ["daily", "activity"] as const) {
  const { groups } = buildSidebarView(sections, { grouping, layout: "accordion" });
  const shown = groups.flatMap((g) => g.entries.map((e) => e.id));
  check(
    `${grouping}: keeps every visible route`,
    sourceIds.every((id) => shown.includes(id)),
  );
  check(`${grouping}: no route appears twice`, new Set(shown).size === shown.length);
  check(
    `${grouping}: items & catalogue is always its own section`,
    keysOf(groups).includes("catalog"),
  );
}

/* ── 2) «مختصر يومي» combines what is used together, with honest titles ── */
const daily = buildSidebarView(sections, { grouping: "daily", layout: "accordion" }).groups;
check("daily: milling comes right after home", keysOf(daily).indexOf("milling") === 1);
const salesCustomers = daily.find((g) => g.key === "sales_customers");
check("daily: sales and customers share one section", Boolean(salesCustomers));
check(
  "daily: the combined section is titled «المبيعات والعملاء»",
  salesCustomers?.titleAr === "المبيعات والعملاء",
);
check(
  "daily: sales section holds customers and debts",
  ["pos", "customers", "debts"].every((id) => idsIn(daily, "sales_customers").includes(id)),
);
check(
  "daily: purchases section holds suppliers",
  ["purchases", "suppliers"].every((id) => idsIn(daily, "purchases_suppliers").includes(id)),
);
check(
  "daily: receipt & payment vouchers keep their own section",
  idsIn(daily, "vouchers").join(",") === "payments,payment-vouchers" &&
    !idsIn(daily, "sales_customers").includes("payments") &&
    !idsIn(daily, "purchases_suppliers").includes("payment-vouchers") &&
    !idsIn(daily, "cash_expenses").includes("payments"),
);
check(
  "daily: vouchers section comes right after purchases",
  keysOf(daily).indexOf("vouchers") === keysOf(daily).indexOf("purchases_suppliers") + 1,
);
check("daily: no separate customers/suppliers sections", !keysOf(daily).includes("customers"));
check(
  "daily: reports and statements come after accounting",
  keysOf(daily).indexOf("reports_statements") > keysOf(daily).indexOf("accounting"),
);
check(
  "daily: catalogue is its own section, apart from stock",
  idsIn(daily, "catalog").includes("products") &&
    idsIn(daily, "catalog").includes("units") &&
    !idsIn(daily, "inventory").includes("products") &&
    idsIn(daily, "inventory").includes("stock-settlement"),
);
check("daily: no combined stock & items section", !keysOf(daily).includes("inventory_items"));
check(
  "daily: old saved «inventory_items» key still opens stock",
  resolveSidebarGroupKey("inventory_items", daily) === "inventory",
);

/* ── 3) «حسب النشاط» keeps each activity separate ── */
const activity = buildSidebarView(sections, { grouping: "activity", layout: "accordion" }).groups;
check(
  "activity: customers have a dedicated section",
  idsIn(activity, "customers").includes("customers"),
);
check(
  "activity: sales section does not hold customers",
  !idsIn(activity, "sales").includes("customers"),
);
check(
  "activity: suppliers have a dedicated section",
  idsIn(activity, "suppliers").includes("suppliers"),
);
check(
  "activity: vouchers section owns both voucher types",
  idsIn(activity, "vouchers").includes("payments") &&
    idsIn(activity, "vouchers").includes("payment-vouchers"),
);
check(
  "activity: stock and catalogue are separate",
  idsIn(activity, "catalog").includes("units") && !idsIn(activity, "inventory").includes("units"),
);
check("activity: statements keep a dedicated section", idsIn(activity, "statements").length > 0);

/* ── 4) layouts ── */
const focus = buildSidebarView(sections, {
  grouping: "activity",
  layout: "focus",
  focusGroup: "inventory",
});
check(
  "focus: home and the chosen module only",
  keysOf(focus.groups).join(",") === "command_center,inventory",
);
const focusAlias = buildSidebarView(sections, {
  grouping: "daily",
  layout: "focus",
  focusGroup: "sales",
});
check(
  "focus: a saved key follows the grouping switch",
  focusAlias.selectedKey === "sales_customers",
);
const focusUnknown = buildSidebarView(sections, {
  grouping: "daily",
  layout: "focus",
  focusGroup: "nope",
});
check("focus: unknown key falls back to the first module", focusUnknown.groups.length === 2);

const explorerHome = buildSidebarView(sections, { grouping: "activity", layout: "explorer" });
check(
  "explorer home lists modules without routes",
  explorerHome.groups.length === 0 && explorerHome.modules.length > 1,
);
const explorerCustomers = buildSidebarView(sections, {
  grouping: "activity",
  layout: "explorer",
  explorerGroup: "customers",
});
check(
  "explorer: customers module also offers receipt vouchers",
  idsIn(explorerCustomers.groups, "customers").includes("payments"),
);
const explorerSuppliers = buildSidebarView(sections, {
  grouping: "activity",
  layout: "explorer",
  explorerGroup: "suppliers",
});
check(
  "explorer: suppliers module also offers payment vouchers",
  idsIn(explorerSuppliers.groups, "suppliers").includes("payment-vouchers"),
);
const explorerCatalog = buildSidebarView(sections, {
  grouping: "activity",
  layout: "explorer",
  explorerGroup: "catalog",
});
check(
  "explorer: catalogue module holds only catalogue screens",
  !idsIn(explorerCatalog.groups, "catalog").includes("stock-settlement"),
);
check(
  "aliases map activity keys onto daily keys",
  resolveSidebarGroupKey("suppliers", daily) === "purchases_suppliers",
);

/* ── 5) preferences ── */
const migrated = parseSidebarPreferences(
  JSON.stringify({ mode: "explorer", focusGroup: "inventory" }),
);
check(
  "v1 «explorer» mode migrates to activity + explorer",
  migrated.grouping === "activity" && migrated.layout === "explorer",
);
const migratedDaily = parseSidebarPreferences(
  JSON.stringify({ mode: "daily", defaultsVersion: SIDEBAR_DEFAULTS_VERSION }),
);
check(
  "v1 «daily» mode migrates to daily + accordion",
  migratedDaily.grouping === "daily" && migratedDaily.layout === "accordion",
);
const preferences = parseSidebarPreferences(
  JSON.stringify({
    grouping: "activity",
    layout: "focus",
    favorites: ["inventory", "inventory", 3],
    recentIds: ["sales", "customers", "inventory", "finance", "reports", "settings"],
    collapsedSections: { inventory: false, sales: "open" },
    surface: "brand",
    density: "nope",
  }),
);
check(
  "preferences keep valid grouping/layout",
  preferences.grouping === "activity" && preferences.layout === "focus",
);
check("preferences deduplicate favourites", preferences.favorites.join(",") === "inventory");
check("preferences limit recent routes to five", preferences.recentIds.length === 5);
check(
  "preferences ignore invalid collapsed values",
  preferences.collapsedSections.inventory === false && !("sales" in preferences.collapsedSections),
);
check("preferences keep a valid surface", preferences.surface === "brand");
check("preferences reject an invalid density", preferences.density === "comfortable");
check("corrupt preferences fall back safely", parseSidebarPreferences("{").grouping === "activity");

/* ── new defaults: by activity, circle icons, one section open ── */
const fresh = parseSidebarPreferences(null);
check(
  "defaults: by activity + circle icons + one section at a time",
  fresh.grouping === "activity" && fresh.iconShape === "circle" && fresh.singleExpand === true,
);
const savedBefore = parseSidebarPreferences(
  JSON.stringify({
    grouping: "daily",
    iconShape: "rounded",
    singleExpand: false,
    surface: "brand",
    favorites: ["sales"],
  }),
);
check(
  "defaults: records saved before v2 receive the new defaults once",
  savedBefore.grouping === "activity" &&
    savedBefore.iconShape === "circle" &&
    savedBefore.singleExpand,
);
check(
  "defaults: the upgrade keeps other choices",
  savedBefore.surface === "brand" && savedBefore.favorites.join(",") === "sales",
);
const chosenAfter = parseSidebarPreferences(
  JSON.stringify({ ...savedBefore, grouping: "daily", iconShape: "rounded", singleExpand: false }),
);
check(
  "defaults: a choice made after the upgrade is kept",
  chosenAfter.grouping === "daily" &&
    chosenAfter.iconShape === "rounded" &&
    !chosenAfter.singleExpand,
);
check(
  "defaults: reset restores the new defaults",
  (() => {
    const x = resetSidebarAppearance(chosenAfter);
    return x.grouping === "activity" && x.iconShape === "circle" && x.singleExpand;
  })(),
);
const reset = resetSidebarAppearance(preferences);
check(
  "reset restores defaults but keeps favourites",
  reset.surface === "default" && reset.favorites.join(",") === "inventory",
);

/* ── width & long labels ── */
const legacy = parseSidebarPreferences(JSON.stringify({ splitCatalog: true }));
check("prefs: old splitCatalog flag is ignored", !("splitCatalog" in legacy));
check("prefs: default width", legacy.width === 256 && legacy.labelOverflow === "wrap");
check("prefs: width clamped high", parseSidebarPreferences('{"width":9999}').width === 400);
check("prefs: width clamped low", parseSidebarPreferences('{"width":10}').width === 224);
check(
  "prefs: label overflow kept",
  parseSidebarPreferences('{"labelOverflow":"truncate"}').labelOverflow === "truncate",
);
check(
  "prefs: invalid label overflow falls back",
  parseSidebarPreferences('{"labelOverflow":"x"}').labelOverflow === "wrap",
);

if (failures.length > 0) {
  throw new Error(`Sidebar view tests failed:\n - ${failures.join("\n - ")}`);
}

console.log(`Sidebar view tests passed: ${passed}`);
