import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { HeaderNavArrows } from "@/components/header-nav-arrows";
import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Calculator,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  HelpCircle,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCw,
  Sparkles,
  Sun,
} from "lucide-react";
import { getHelpSlugForAppRoute } from "@/lib/help-center";
import { useI18n } from "@/lib/i18n";
import { canAccessRoute, getRouteRule } from "@/lib/route-access";
import { useAuth } from "@/lib/auth";
import { useModules } from "@/lib/modules";
import { CommandPalette } from "@/components/command-palette";
import { VortexFloatingCalculator } from "@/components/calculator/vortex-floating-calculator";
import { toggleVortexCalculator, useCalculatorState } from "@/lib/calculator/calculator-store";
import { SiteFooter } from "@/components/site-footer";
import { VortexHeaderOmnisearch } from "@/components/vortex-header-omnisearch";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { ConnectionBanner } from "@/components/ui/connection";
import { Hint } from "@/components/ui/hint";
import { useSidebarSections } from "@/lib/navigation/sidebar-sections";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { setCompanySettingsCache } from "@/lib/format";
import { DueReminderBellHint } from "@/components/payment-reminders/due-reminder-bell-hint";
import { useBackupHealth } from "@/lib/backup/use-backup-center";
import { useCommunicationSettings } from "@/lib/communication/settings-store";
import { useMillingMode, isRouteVisibleByMillingMode } from "@/lib/milling-mode";
import { useHrComplexityMode, isHrRouteVisible } from "@/lib/hr/complexity-mode";
import { useTheme } from "@/lib/theme";
import { ThemePaletteQuickSwitcher } from "@/components/theme/theme-palette-quick-switcher";
import { getSidebarSections, type SidebarSection } from "@/lib/navigation";
import { routeIcon } from "@/lib/navigation/route-icons";
import {
  buildSidebarView,
  useSidebarPreferences,
  type SidebarViewGroup,
  type SidebarPreferences,
} from "@/lib/navigation";

const CATEGORY_STYLES: Record<
  string,
  {
    iconBoxActive: string;
    iconBoxInactive: string;
    iconActive: string;
    iconInactive: string;
    accentPill: string;
    activeBg: string;
  }
> = {
  command_center: {
    iconBoxActive: "bg-primary/20 text-primary ring-1 ring-primary/40",
    iconBoxInactive: "bg-primary/10 text-primary group-hover:bg-primary/20",
    iconActive: "text-primary stroke-[2.4]",
    iconInactive: "text-primary/75 group-hover:scale-110",
    accentPill: "bg-primary",
    activeBg: "bg-gradient-to-r from-primary/15 via-primary/5 to-transparent border-primary/20",
  },
  sales: {
    iconBoxActive: "bg-lime-500/20 text-lime-600 ring-1 ring-lime-500/40 dark:text-lime-400",
    iconBoxInactive: "bg-lime-500/10 text-lime-600 group-hover:bg-lime-500/20 dark:text-lime-400",
    iconActive: "text-lime-600 stroke-[2.4] dark:text-lime-400",
    iconInactive: "text-lime-600 dark:text-lime-400 group-hover:scale-110",
    accentPill: "bg-lime-500",
    activeBg: "bg-gradient-to-r from-lime-500/15 via-lime-500/5 to-transparent border-lime-500/20",
  },
  production: {
    iconBoxActive:
      "bg-yellow-500/20 text-yellow-600 ring-1 ring-yellow-500/40 dark:text-yellow-400",
    iconBoxInactive:
      "bg-yellow-500/10 text-yellow-600 group-hover:bg-yellow-500/20 dark:text-yellow-400",
    iconActive: "text-yellow-600 stroke-[2.4] dark:text-yellow-400",
    iconInactive: "text-yellow-600 dark:text-yellow-400 group-hover:scale-110",
    accentPill: "bg-yellow-500",
    activeBg:
      "bg-gradient-to-r from-yellow-500/15 via-yellow-500/5 to-transparent border-yellow-500/20",
  },
  inventory: {
    iconBoxActive: "bg-cyan-500/20 text-cyan-500 ring-1 ring-cyan-500/40",
    iconBoxInactive: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 group-hover:bg-cyan-500/20",
    iconActive: "text-cyan-500 stroke-[2.4]",
    iconInactive: "text-cyan-600 dark:text-cyan-400 group-hover:scale-110",
    accentPill: "bg-cyan-500",
    activeBg: "bg-gradient-to-r from-cyan-500/15 via-cyan-500/5 to-transparent border-cyan-500/20",
  },
  procurement: {
    iconBoxActive: "bg-amber-500/20 text-amber-500 ring-1 ring-amber-500/40",
    iconBoxInactive:
      "bg-amber-500/10 text-amber-600 dark:text-amber-400 group-hover:bg-amber-500/20",
    iconActive: "text-amber-500 stroke-[2.4]",
    iconInactive: "text-amber-600 dark:text-amber-400 group-hover:scale-110",
    accentPill: "bg-amber-500",
    activeBg:
      "bg-gradient-to-r from-amber-500/15 via-amber-500/5 to-transparent border-amber-500/20",
  },
  finance: {
    iconBoxActive: "bg-violet-500/20 text-violet-500 ring-1 ring-violet-500/40",
    iconBoxInactive:
      "bg-violet-500/10 text-violet-600 dark:text-violet-400 group-hover:bg-violet-500/20",
    iconActive: "text-violet-500 stroke-[2.4]",
    iconInactive: "text-violet-600 dark:text-violet-400 group-hover:scale-110",
    accentPill: "bg-violet-500",
    activeBg:
      "bg-gradient-to-r from-violet-500/15 via-violet-500/5 to-transparent border-violet-500/20",
  },
  expenses: {
    iconBoxActive: "bg-fuchsia-500/20 text-fuchsia-500 ring-1 ring-fuchsia-500/40",
    iconBoxInactive:
      "bg-fuchsia-500/10 text-fuchsia-600 dark:text-fuchsia-400 group-hover:bg-fuchsia-500/20",
    iconActive: "text-fuchsia-500 stroke-[2.4]",
    iconInactive: "text-fuchsia-600 dark:text-fuchsia-400 group-hover:scale-110",
    accentPill: "bg-fuchsia-500",
    activeBg:
      "bg-gradient-to-r from-fuchsia-500/15 via-fuchsia-500/5 to-transparent border-fuchsia-500/20",
  },
  milling: {
    iconBoxActive: "bg-orange-500/20 text-orange-500 ring-1 ring-orange-500/40",
    iconBoxInactive:
      "bg-orange-500/10 text-orange-600 dark:text-orange-400 group-hover:bg-orange-500/20",
    iconActive: "text-orange-500 stroke-[2.4]",
    iconInactive: "text-orange-600 dark:text-orange-400 group-hover:scale-110",
    accentPill: "bg-orange-500",
    activeBg:
      "bg-gradient-to-r from-orange-500/15 via-orange-500/5 to-transparent border-orange-500/20",
  },
  reports: {
    iconBoxActive: "bg-blue-500/20 text-blue-500 ring-1 ring-blue-500/40",
    iconBoxInactive: "bg-blue-500/10 text-blue-600 dark:text-blue-400 group-hover:bg-blue-500/20",
    iconActive: "text-blue-500 stroke-[2.4]",
    iconInactive: "text-blue-600 dark:text-blue-400 group-hover:scale-110",
    accentPill: "bg-blue-500",
    activeBg: "bg-blue-500/10 border-blue-500/20",
  },
  statements: {
    iconBoxActive: "bg-teal-500/20 text-teal-500 ring-1 ring-teal-500/40",
    iconBoxInactive: "bg-teal-500/10 text-teal-600 dark:text-teal-400 group-hover:bg-teal-500/20",
    iconActive: "text-teal-500 stroke-[2.4]",
    iconInactive: "text-teal-600 dark:text-teal-400 group-hover:scale-110",
    accentPill: "bg-teal-500",
    activeBg: "bg-teal-500/10 border-teal-500/20",
  },
  admin: {
    iconBoxActive: "bg-rose-500/20 text-rose-500 ring-1 ring-rose-500/40",
    iconBoxInactive: "bg-rose-500/10 text-rose-600 dark:text-rose-400 group-hover:bg-rose-500/20",
    iconActive: "text-rose-500 stroke-[2.4]",
    iconInactive: "text-rose-600 dark:text-rose-400 group-hover:scale-110",
    accentPill: "bg-rose-500",
    activeBg: "bg-gradient-to-r from-rose-500/15 via-rose-500/5 to-transparent border-rose-500/20",
  },
  settings: {
    iconBoxActive: "bg-teal-500/20 text-teal-500 ring-1 ring-teal-500/40",
    iconBoxInactive: "bg-teal-500/10 text-teal-600 dark:text-teal-400 group-hover:bg-teal-500/20",
    iconActive: "text-teal-500 stroke-[2.4]",
    iconInactive: "text-teal-600 dark:text-teal-400 group-hover:scale-110",
    accentPill: "bg-teal-500",
    activeBg: "bg-gradient-to-r from-teal-500/15 via-teal-500/5 to-transparent border-teal-500/20",
  },
  vouchers: {
    iconBoxActive:
      "bg-emerald-500/20 text-emerald-600 ring-1 ring-emerald-500/40 dark:text-emerald-400",
    iconBoxInactive:
      "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 group-hover:bg-emerald-500/20",
    iconActive: "text-emerald-600 stroke-[2.4] dark:text-emerald-400",
    iconInactive: "text-emerald-600 dark:text-emerald-400 group-hover:scale-110",
    accentPill: "bg-emerald-500",
    activeBg:
      "bg-gradient-to-r from-emerald-500/15 via-emerald-500/5 to-transparent border-emerald-500/20",
  },
  treasury: {
    iconBoxActive: "bg-sky-500/20 text-sky-600 ring-1 ring-sky-500/40 dark:text-sky-400",
    iconBoxInactive: "bg-sky-500/10 text-sky-600 dark:text-sky-400 group-hover:bg-sky-500/20",
    iconActive: "text-sky-600 stroke-[2.4] dark:text-sky-400",
    iconInactive: "text-sky-600 dark:text-sky-400 group-hover:scale-110",
    accentPill: "bg-sky-500",
    activeBg: "bg-gradient-to-r from-sky-500/15 via-sky-500/5 to-transparent border-sky-500/20",
  },
  opening_balances: {
    iconBoxActive:
      "bg-purple-500/20 text-purple-600 ring-1 ring-purple-500/40 dark:text-purple-400",
    iconBoxInactive:
      "bg-purple-500/10 text-purple-600 dark:text-purple-400 group-hover:bg-purple-500/20",
    iconActive: "text-purple-600 stroke-[2.4] dark:text-purple-400",
    iconInactive: "text-purple-600 dark:text-purple-400 group-hover:scale-110",
    accentPill: "bg-purple-500",
    activeBg:
      "bg-gradient-to-r from-purple-500/15 via-purple-500/5 to-transparent border-purple-500/20",
  },
  owner_drawings: {
    iconBoxActive: "bg-lime-500/20 text-lime-600 ring-1 ring-lime-500/40 dark:text-lime-400",
    iconBoxInactive: "bg-lime-500/10 text-lime-600 dark:text-lime-400 group-hover:bg-lime-500/20",
    iconActive: "text-lime-600 stroke-[2.4] dark:text-lime-400",
    iconInactive: "text-lime-600 dark:text-lime-400 group-hover:scale-110",
    accentPill: "bg-lime-500",
    activeBg: "bg-gradient-to-r from-lime-500/15 via-lime-500/5 to-transparent border-lime-500/20",
  },
  customers: {
    iconBoxActive:
      "bg-indigo-500/20 text-indigo-600 ring-1 ring-indigo-500/40 dark:text-indigo-400",
    iconBoxInactive:
      "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 group-hover:bg-indigo-500/20",
    iconActive: "text-indigo-600 stroke-[2.4] dark:text-indigo-400",
    iconInactive: "text-indigo-600 dark:text-indigo-400 group-hover:scale-110",
    accentPill: "bg-indigo-500",
    activeBg:
      "bg-gradient-to-r from-indigo-500/15 via-indigo-500/5 to-transparent border-indigo-500/20",
  },
  suppliers: {
    iconBoxActive: "bg-amber-600/20 text-amber-600 ring-1 ring-amber-600/40 dark:text-amber-400",
    iconBoxInactive:
      "bg-amber-600/10 text-amber-600 dark:text-amber-400 group-hover:bg-amber-600/20",
    iconActive: "text-amber-600 stroke-[2.4] dark:text-amber-400",
    iconInactive: "text-amber-600 dark:text-amber-400 group-hover:scale-110",
    accentPill: "bg-amber-600",
    activeBg:
      "bg-gradient-to-r from-amber-600/15 via-amber-600/5 to-transparent border-amber-600/20",
  },
};

const CUSTOM_STYLE_CATEGORIES: Record<string, string> = {
  emerald: "vouchers",
  cyan: "inventory",
  amber: "procurement",
  blue: "command_center",
  rose: "admin",
  teal: "settings",
  orange: "milling",
  violet: "finance",
  indigo: "customers",
  sky: "treasury",
  purple: "opening_balances",
};

function getSidebarStyle(category: string, groupKey: string, preferences: SidebarPreferences) {
  const customStyle = CUSTOM_STYLE_CATEGORIES[preferences.customIconColors[groupKey] ?? ""];
  const isCustomizedMode = preferences.mode === "daily" || preferences.mode === "activity";
  const styleCategory =
    !isCustomizedMode && preferences.iconColorMode === "system"
      ? "command_center"
      : preferences.iconColorMode === "custom"
        ? (customStyle ?? category)
        : (customStyle ?? category);
  return CATEGORY_STYLES[styleCategory] ?? CATEGORY_STYLES.command_center;
}

const SidebarContents = memo(function SidebarContents({
  onNavigate,
  collapsed = false,
  onToggleCollapse,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const { t, dir, lang } = useI18n();
  const isAr = lang === "ar";

  const { user, signOut, isPlatformAdmin, isPlatformSuperadmin, roles } = useAuth();
  const { preferences, update } = useSidebarPreferences(user?.id);

  const { isModuleEnabled } = useModules();

  const navigate = useNavigate();

  // Must be passed as an options object with a `select` selector. Passing a bare
  // function leaves `select` undefined, so the hook returns the whole RouterState
  // object and `pathname.startsWith(...)` below throws
  // "TypeError: pathname.startsWith is not a function".
  const pathname = useRouterState({
    select: (s) => s.location.pathname,
  });

  /** معاملات الرابط الحالية، لتفعيل عناصر الإعدادات والتقارير بدقة. */
  const currentSearch = useRouterState({
    select: (s) => s.location.searchStr ?? "",
  });
  const currentSearchParams = useMemo(() => new URLSearchParams(currentSearch), [currentSearch]);
  const currentSection = currentSearchParams.get("section");
  const navigationRef = useRef<HTMLElement | null>(null);

  // Navigation belongs to the application itself, not to an individual tenant.
  // The company logo remains available in invoices and printable documents.
  const logoUrl = "/vortex-erp-mark.png";

  const { mode: millingMode } = useMillingMode();
  const { isAdvanced: isHrAdvanced } = useHrComplexityMode();

  const filteredSections = useMemo<SidebarSection[]>(() => {
    return getSidebarSections({
      isModuleEnabled,
      isVisibleByMillingMode: (path) => isRouteVisibleByMillingMode(path, millingMode),
      isVisibleByHrMode: (entry) => isHrRouteVisible(entry.id, isHrAdvanced),
      canAccess: (entry) =>
        canAccessRoute(entry.path, { roles, isPlatformAdmin, isPlatformSuperadmin }),
    });
  }, [isModuleEnabled, isPlatformAdmin, isPlatformSuperadmin, roles, millingMode, isHrAdvanced]);

  /*
   * Collapsible sections (§4.1).
   *
   * `key` is the route category, not the array index, so reordering the sidebar
   * cannot apply a saved choice to the wrong section. The section that holds
   * the current screen is force-opened: navigating into a page must never leave
   * its own link hidden inside a collapsed group.
   */
  const { groups: viewGroups, availableFocusGroups } = useMemo(
    () => buildSidebarView(filteredSections, preferences.mode, preferences.focusGroup),
    [filteredSections, preferences.focusGroup, preferences.mode],
  );

  const activeGroupKey = useMemo(() => {
    return (
      availableFocusGroups.find((group) =>
        group.entries.some(
          (entry) =>
            pathname === entry.path.split("?")[0] ||
            (entry.path.split("?")[0] !== "/dashboard" &&
              pathname.startsWith(`${entry.path.split("?")[0]}/`)),
        ),
      )?.key ?? null
    );
  }, [availableFocusGroups, pathname]);

  const explorerGroup = preferences.explorerGroup;
  const selectedExplorerGroup = availableFocusGroups.find((group) => group.key === explorerGroup);

  // Explorer view follows navigation: opening a screen from the header search,
  // a shortcut or a link (e.g. any settings section) shows its own module's
  // list instead of leaving the user on another module or the module picker.
  useEffect(() => {
    if (preferences.mode !== "explorer" || !activeGroupKey) return;
    if (explorerGroup !== activeGroupKey) update({ explorerGroup: activeGroupKey });
    // Only react to navigation, not to the user browsing other modules.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, activeGroupKey, preferences.mode]);
  const selectedExplorerStyle = selectedExplorerGroup
    ? getSidebarStyle(selectedExplorerGroup.styleCategory, selectedExplorerGroup.key, preferences)
    : null;
  const displayGroups: SidebarViewGroup[] =
    preferences.mode === "explorer"
      ? selectedExplorerGroup
        ? [selectedExplorerGroup]
        : []
      : viewGroups;

  // Nested routes must highlight only the most specific visible link. Without
  // this, /expenses/new also marks the parent /expenses register as active.
  const activeSidebarPath = useMemo(() => {
    let bestPath: string | null = null;
    for (const group of displayGroups) {
      for (const entry of group.entries) {
        const entryPath = entry.path.split("?")[0];
        const matches =
          pathname === entryPath ||
          (entryPath !== "/dashboard" && pathname.startsWith(`${entryPath}/`));
        if (matches && (!bestPath || entryPath.length > bestPath.length)) {
          bestPath = entryPath;
        }
      }
    }
    return bestPath;
  }, [displayGroups, pathname]);

  const groupIcons: Record<string, string> = {
    command_center: "dashboard",
    production: "production",
    milling: "milling-intake",
    vouchers: "payments",
    sales: "sales",
    customers: "customers",
    inventory: "inventory",
    procurement: "purchases",
    suppliers: "suppliers",
    expenses: "expenses",
    finance: "finance",
    treasury: "treasury-registers",
    opening_balances: "opening-balances",
    owner_drawings: "owner-drawings",
    reports: "reports",
    statements: "statement-cash",
    admin: "users",
    settings: "settings",
  };

  const sidebarTitle = (group: SidebarViewGroup) => {
    const translated = t(`nav.view.group.${group.key}`);
    return translated === `nav.view.group.${group.key}`
      ? isAr
        ? group.titleAr
        : group.titleEn
      : translated;
  };

  const { isOpen: isSectionOpen, toggle: toggleSection } = useSidebarSections({
    userId: user?.id,
    // لا نجبر القسم النشط على البقاء مفتوحاً؛ زر القسم يجب أن يفتح ويغلق
    // كل الأقسام بنفس السلوك حتى أثناء الوقوف داخل إحدى شاشاته.
    forceOpenKeys: [],
    // First run: only the section you are standing in is expanded.
    defaultOpen: (key) =>
      preferences.defaultExpanded === "all" ||
      (preferences.defaultExpanded === "active" && key === activeGroupKey),
  });

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground">
      {/* Sidebar Header with Brand Logo */}
      <div
        className={cn(
          "flex h-16 items-center border-b border-sidebar-border/60 transition-all duration-300",
          collapsed ? "justify-center px-2" : "justify-start gap-2.5 px-4",
        )}
      >
        {collapsed ? (
          <img
            src={logoUrl}
            alt={t("app.name")}
            className="size-9 shrink-0 object-contain"
            onError={(event) => {
              event.currentTarget.style.visibility = "hidden";
            }}
          />
        ) : (
          <>
            {/* شعار مركّب (رمز + كلمة) بجانب النص */}
            <img
              src="/vortex-erp-wordmark.png"
              alt={t("app.name")}
              className="h-9 w-auto shrink-0 object-contain"
              onError={(event) => {
                event.currentTarget.style.visibility = "hidden";
              }}
            />
            <span className="text-base font-extrabold tracking-tight text-foreground">فورتكس</span>
          </>
        )}
      </div>

      {/* Navigation Links */}
      <nav
        ref={navigationRef}
        className={cn(
          "flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain custom-scrollbar",
          collapsed ? "px-2 py-3 space-y-2" : "px-3 py-3.5 space-y-2.5",
        )}
      >
        {preferences.mode === "explorer" &&
          (explorerGroup ? (
            <>
              <button
                type="button"
                onClick={() => update({ explorerGroup: null })}
                className="mb-2 flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                {dir === "rtl" ? (
                  <ArrowRight className="size-4" />
                ) : (
                  <ArrowLeft className="size-4" />
                )}
                {!collapsed && <span>{isAr ? "رجوع إلى الوحدات" : "Back to modules"}</span>}
              </button>
              {!collapsed && selectedExplorerGroup && (
                <div className="mb-2 flex items-center gap-2 border-b border-sidebar-border/60 px-2 pb-3 text-sm font-bold">
                  <span
                    className={cn(
                      "grid size-7 shrink-0 place-items-center rounded-lg",
                      selectedExplorerStyle?.iconBoxInactive,
                    )}
                  >
                    {(() => {
                      const Icon = routeIcon(groupIcons[selectedExplorerGroup.key] ?? "dashboard");
                      return <Icon className={cn("size-4", selectedExplorerStyle?.iconInactive)} />;
                    })()}
                  </span>
                  <span className="font-bold text-foreground">
                    {sidebarTitle(selectedExplorerGroup)}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-1.5">
              {!collapsed && (
                <p className="px-2 pb-1 text-xs font-semibold text-muted-foreground">
                  {isAr ? "اختر وحدة" : "Choose a module"}
                </p>
              )}
              {availableFocusGroups.map((group) => {
                const Icon = routeIcon(groupIcons[group.key] ?? "dashboard");
                const style = getSidebarStyle(group.styleCategory, group.key, preferences);
                return (
                  <Hint
                    key={group.key}
                    label={collapsed ? sidebarTitle(group) : undefined}
                    side={dir === "rtl" ? "left" : "right"}
                  >
                    <button
                      type="button"
                      onClick={() => update({ explorerGroup: group.key })}
                      aria-label={sidebarTitle(group)}
                      className={cn(
                        "group flex min-h-11 w-full items-center rounded-lg text-sm font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                        collapsed ? "justify-center" : "gap-3 px-3",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-8 shrink-0 place-items-center rounded-lg transition-colors",
                          style.iconBoxInactive,
                        )}
                      >
                        <Icon className={cn("size-4 transition-transform", style.iconInactive)} />
                      </span>
                      {!collapsed && (
                        <>
                          <span className="min-w-0 flex-1 truncate text-start font-medium text-foreground/90 group-hover:text-foreground">
                            {sidebarTitle(group)}
                          </span>
                          <span className="text-muted-foreground/50 transition-colors group-hover:text-muted-foreground">
                            {dir === "rtl" ? (
                              <ArrowLeft className="size-4" />
                            ) : (
                              <ArrowRight className="size-4" />
                            )}
                          </span>
                        </>
                      )}
                    </button>
                  </Hint>
                );
              })}
            </div>
          ))}
        {displayGroups.map((sec, secIdx) => {
          const sectionKey = sec.key;
          const sectionOpen =
            preferences.mode === "explorer" || collapsed ? true : isSectionOpen(sectionKey);
          const GroupIcon = routeIcon(groupIcons[sec.key] ?? sec.entries[0]?.id ?? "dashboard");
          const isGroupActive = activeGroupKey === sectionKey;
          const catStyle = getSidebarStyle(sec.styleCategory ?? sec.key, sec.key, preferences);
          return (
            <div key={sectionKey}>
              {preferences.mode === "explorer" ? null : !collapsed ? (
                <button
                  type="button"
                  onClick={() => toggleSection(sectionKey)}
                  aria-expanded={sectionOpen}
                  aria-controls={`sidebar-section-${sectionKey}`}
                  className={cn(
                    "flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold",
                    "transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                    "text-muted-foreground/80 hover:bg-sidebar-accent/40 hover:text-foreground",
                    (preferences.mode === "daily" || preferences.mode === "activity") &&
                      "md:text-[13.5px]",
                  )}
                >
                  <GroupIcon
                    className={cn(
                      "size-4 shrink-0 transition-colors",
                      isGroupActive
                        ? catStyle.iconActive
                        : preferences.mode === "daily" || preferences.mode === "activity"
                          ? catStyle.iconInactive
                          : "text-muted-foreground",
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate text-start">{sidebarTitle(sec)}</span>
                  <span
                    className={cn(
                      "grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground/70 transition-transform duration-200",
                      sectionOpen ? "rotate-0" : dir === "rtl" ? "rotate-90" : "-rotate-90",
                    )}
                    aria-hidden
                  >
                    <ChevronDown className="size-3.5" />
                  </span>
                </button>
              ) : (
                secIdx > 0 && <div className="my-2 h-px w-7 mx-auto bg-sidebar-border/60" />
              )}

              <ul
                id={`sidebar-section-${sectionKey}`}
                hidden={!sectionOpen}
                className={cn(collapsed ? "space-y-1.5" : "space-y-1 mt-0.5")}
              >
                {sec.entries.map((it) => {
                  /*
                   * Active-link matching.
                   *
                   * Entries that differ only by `?section=` share one pathname,
                   * so comparing paths alone lit up every settings link at once.
                   * A sectioned entry is active only when its own section is the
                   * selected one; the unsectioned `/settings` entry ("/settings")
                   * stays active for the hub itself.
                   */
                  const [entryPath, entryQuery] = it.path.split("?");
                  const entrySearch = new URLSearchParams(entryQuery ?? "");
                  const hasEntryQuery = Array.from(entrySearch.keys()).length > 0;
                  const queryMatches = Array.from(entrySearch.entries()).every(
                    ([key, value]) => currentSearchParams.get(key) === value,
                  );

                  const active = hasEntryQuery
                    ? pathname === entryPath && queryMatches
                    : entryPath === "/settings"
                      ? // The hub itself: active only when no section is chosen,
                        // otherwise the sectioned link below it takes the mark.
                        pathname === "/settings" && !currentSection
                      : activeSidebarPath === entryPath;
                  const Icon = routeIcon(it.id);
                  const translated = it.i18nKey ? t(it.i18nKey) : undefined;
                  const title =
                    translated && translated !== it.i18nKey
                      ? translated
                      : isAr
                        ? it.titleAr
                        : it.titleEn;
                  const catStyle = getSidebarStyle(
                    sec.styleCategory ?? sec.key,
                    sec.key,
                    preferences,
                  );

                  return (
                    <li key={it.id} className="relative">
                      {/* In the collapsed rail the label must appear on hover —
                       *  a unified tooltip, never a bare `title`. */}
                      <Hint
                        label={collapsed ? title : undefined}
                        side={dir === "rtl" ? "left" : "right"}
                      >
                        <Link
                          /*
                           * `to` هو المسار فقط؛ معاملات كل رابط (قسم إعدادات
                           * أو تقرير محدد) تمرر عبر `search`، وإلا يعاملها
                           * الموجّه كجزء من pathname ولا يجد المسار.
                           */
                          to={entryPath}
                          search={
                            hasEntryQuery
                              ? (Object.fromEntries(entrySearch.entries()) as any)
                              : undefined
                          }
                          onClick={onNavigate}
                          className={cn(
                            "group relative flex items-center transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                            collapsed
                              ? "h-10 w-10 mx-auto justify-center rounded-xl p-0"
                              : cn(
                                  "gap-3 ps-3 pe-3 py-2 rounded-lg font-medium",
                                  preferences.mode === "daily" || preferences.mode === "activity"
                                    ? "text-[13px] md:text-[14px]"
                                    : "text-[13px]",
                                ),
                            collapsed
                              ? "text-muted-foreground hover:bg-surface-2 hover:text-foreground hover:scale-105"
                              : "text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground",
                            /* علامة واضحة للصفحة المفتوحة: خلفية ملونة للقسم النشط */
                            active && !collapsed && catStyle.activeBg,
                            active && collapsed && "bg-primary/10 ring-1 ring-primary/30",
                            active && "text-foreground font-semibold",
                          )}
                          aria-current={active ? "page" : undefined}
                        >
                          <div
                            className={cn(
                              "grid place-items-center transition-all duration-200 shrink-0",
                              collapsed
                                ? "h-full w-full"
                                : cn(
                                    cn(
                                      "h-7 w-7",
                                      preferences.iconShape === "circle"
                                        ? "rounded-full"
                                        : "rounded-lg",
                                    ),
                                    active ? catStyle.iconBoxActive : catStyle.iconBoxInactive,
                                  ),
                            )}
                          >
                            <Icon
                              className={cn(
                                "shrink-0 transition-all duration-200",
                                collapsed
                                  ? cn(
                                      "h-5 w-5",
                                      active
                                        ? cn("stroke-[2.4]", catStyle.iconActive)
                                        : catStyle.iconInactive,
                                    )
                                  : active
                                    ? cn("h-4 w-4", catStyle.iconActive)
                                    : cn("h-4 w-4", catStyle.iconInactive),
                              )}
                            />
                          </div>

                          {!collapsed && (
                            <span
                              className={cn(
                                "truncate leading-tight font-medium group-hover:text-foreground transition-colors",
                                (preferences.mode === "daily" || preferences.mode === "activity") &&
                                  "md:text-[14px]",
                              )}
                            >
                              {title}
                            </span>
                          )}
                          {/* نقطة إشارة للصفحة المفتوحة (مخفية في العمود المدمج) */}
                          {!collapsed && active && (
                            <span
                              aria-hidden
                              className={cn("size-1.5 shrink-0 rounded-full", catStyle.accentPill)}
                            />
                          )}
                        </Link>
                      </Hint>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* ERP Tour trigger button */}
      <div className={cn("px-2.5 pb-1", collapsed && "flex justify-center p-2 pb-1")}>
        <button
          type="button"
          onClick={() => {
            window.dispatchEvent(new CustomEvent("open-vortex-welcome"));
            if (onNavigate) onNavigate();
          }}
          className={cn(
            "group relative flex items-center rounded-xl text-xs font-semibold text-muted-foreground hover:bg-primary/10 hover:text-primary transition-all duration-200 border border-transparent hover:border-primary/20",
            collapsed ? "h-9 w-9 justify-center p-0" : "w-full gap-2.5 px-3 py-2",
          )}
          title={isAr ? "جولة في النظام والتعريف بالواجهات" : "ERP Guided Tour"}
          aria-label={isAr ? "جولة في النظام" : "ERP Guided Tour"}
        >
          <div className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
            <Sparkles className="size-3.5 group-hover:scale-110 transition-transform" />
          </div>
          {!collapsed && (
            <span className="truncate">{isAr ? "جولة في النظام" : "ERP System Tour"}</span>
          )}
        </button>
      </div>

      {/* الآلة الحاسبة — على الجوال لا يوجد زر لها في الهيدر، فتصل من هنا */}
      {onNavigate && (
        <div className="px-2.5 pb-1">
          <button
            type="button"
            onClick={() => {
              toggleVortexCalculator();
              onNavigate();
            }}
            className="group relative flex w-full items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-xs font-semibold text-muted-foreground transition-all duration-200 hover:border-primary/20 hover:bg-primary/10 hover:text-primary"
            aria-label={isAr ? "الآلة الحاسبة" : "Calculator"}
          >
            <div className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
              <Calculator className="size-3.5 transition-transform group-hover:scale-110" />
            </div>
            <span className="truncate">{isAr ? "الآلة الحاسبة" : "Calculator"}</span>
          </button>
        </div>
      )}

      {/* Footer Profile & Sign Out */}
      <div
        className={cn(
          "border-t border-sidebar-border/60 p-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]",
          collapsed && "flex justify-center p-2",
        )}
      >
        <button
          onClick={async () => {
            await signOut();
            navigate({
              to: "/auth",
              replace: true,
            });
          }}
          className={cn(
            "group relative flex items-center rounded-xl text-[13.5px] font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground transition-colors",
            collapsed ? "h-10 w-10 justify-center p-0" : "w-full gap-2.5 px-3 p-2",
          )}
          title={lang === "ar" ? "تسجيل الخروج" : "Sign out"}
        >
          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary/20 to-chart-4/20 text-[11px] font-bold text-foreground border border-primary/20">
            {(user?.email ?? "?").charAt(0).toUpperCase()}
          </div>

          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 truncate text-start text-xs font-medium">
                {user?.email}
              </span>

              <LogOut className="h-4 w-4 shrink-0 opacity-60 group-hover:opacity-100 transition" />
            </>
          )}

          {collapsed && (
            <div
              className={cn(
                "pointer-events-none absolute z-50 whitespace-nowrap rounded-xl bg-popover px-3 py-1.5 text-xs font-semibold text-popover-foreground shadow-xl border border-border/80 transition-all duration-150 scale-95 opacity-0 group-hover:scale-100 group-hover:opacity-100",
                dir === "rtl" ? "right-full me-3.5" : "left-full ms-3.5",
              )}
            >
              <span>
                {lang === "ar" ? "تسجيل الخروج" : "Sign out"} ({user?.email})
              </span>

              <div
                className={cn(
                  "absolute top-1/2 -translate-y-1/2 border-[5px] border-transparent",
                  dir === "rtl"
                    ? "left-full -ms-[1px] border-s-popover/95"
                    : "right-full -me-[1px] border-e-popover/95",
                )}
              />
            </div>
          )}
        </button>
      </div>
    </div>
  );
});

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t, dir } = useI18n();
  const { open: calculatorOpen } = useCalculatorState();
  useCommunicationSettings();

  const navigate = useNavigate();

  const pathname = useRouterState({
    select: (s) => s.location.pathname,
  });

  const currentSearch = useRouterState({
    select: (s) => s.location.searchStr ?? "",
  });

  const contextualHelpSlug = useMemo(
    () => getHelpSlugForAppRoute(pathname, currentSearch),
    [pathname, currentSearch],
  );

  const isPosRoute =
    pathname === "/pos" ||
    pathname.startsWith("/pos/") ||
    pathname === "/purchase-pos" ||
    pathname.startsWith("/purchase-pos/") ||
    pathname === "/purchase-invoice" ||
    pathname === "/expenses/new" ||
    pathname === "/opening-balances/create" ||
    pathname === "/sales-invoice" ||
    pathname.startsWith("/sales-invoice/") ||
    pathname === "/production" ||
    pathname === "/milling/intake" ||
    pathname.startsWith("/milling/intake") ||
    pathname === "/milling/milling" ||
    pathname.startsWith("/milling/milling") ||
    pathname === "/milling/delivery" ||
    pathname.startsWith("/milling/delivery");
  const isSettingsRoute = pathname === "/settings";
  const isHelpRoute = pathname === "/help" || pathname.startsWith("/help/");
  const isFullBleedWorkspace = isSettingsRoute || isHelpRoute;

  const [paletteOpen, setPaletteOpen] = useState(false);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);

  // لا يتم تحميل قائمة التنبيهات كاملة داخل الغلاف؛ صفحة التنبيهات هي المسؤولة عن ذلك.
  // إبقاء الملخص بقيمة آمنة يمنع تعطل الغلاف قبل فتح صفحة التنبيهات، بينما يظل
  // تنبيه ��لنسخة الاحتياطية الفوري يعمل بشكل مستقل.
  const alertsSummary = { total: 0, hasDanger: false };
  const bellRef = useRef<HTMLButtonElement>(null);
  const backupHealth = useBackupHealth();

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("vortex_sidebar_collapsed") === "true";
    }

    return false;
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;

      if (typeof window !== "undefined") {
        localStorage.setItem("vortex_sidebar_collapsed", String(next));
      }

      return next;
    });
  };

  /* دخول الإعدادات لا يغلق القائمة الجانبية تلقائياً — القائمة تبقى كما
   * تركها المستخدم، ويُغلقها هو بنفسه فقط. */

  // السمة تُقرأ من المزوّد المركزي، لا من حالة محلية هنا: كانت الحالة المحلية
  // تفقد الخيار إذا حُفظت خارج غلاف التطبيق (صفحة الدخول، شاشة البداية).
  const { theme, setTheme } = useTheme();

  // Use centralized company currency with TanStack Query cache (5min staleTime)
  useCompanyCurrency();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // اختصار لوحة الأوامر الشاملة (Command Palette): Ctrl+Shift+P أو Cmd+Shift+P
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteOpen((x) => !x);
        return;
      }

      // اختصار مركز المساعدة السياقي: F1
      if (e.key === "F1" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (contextualHelpSlug) {
          navigate({ to: "/help/$slug", params: { slug: contextualHelpSlug } });
        } else {
          navigate({ to: "/help" });
        }
      }
    };

    window.addEventListener("keydown", handler);

    return () => window.removeEventListener("keydown", handler);
  }, [contextualHelpSlug, navigate]);

  const sideEdge = dir === "rtl" ? "border-l" : "border-r";

  return (
    <div className="relative z-10 flex h-[100dvh] w-full overflow-hidden text-foreground ps-[env(safe-area-inset-left,0px)] pe-[env(safe-area-inset-right,0px)]">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "hidden md:flex h-full shrink-0 flex-col overflow-hidden transition-all duration-300 ease-in-out",

          collapsed ? "w-[72px]" : "w-64",

          sideEdge,
          "border-sidebar-border/60",
        )}
      >
        <SidebarContents collapsed={collapsed} onToggleCollapse={toggleCollapsed} />
      </aside>

      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side={dir === "rtl" ? "right" : "left"}
          className="w-72 p-0 bg-sidebar border-sidebar-border/60 overflow-hidden flex flex-col pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]"
        >
          <SidebarContents onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Offline notice — sits above everything in the content column */}
        <ConnectionBanner />

        {/* Top bar */}
        <header
          className={cn(
            "sticky top-0 z-30 flex min-h-[calc(4rem+env(safe-area-inset-top,0px))] flex-none items-center gap-2.5 border-b border-border/60 bg-background/95 px-4 pt-[env(safe-area-inset-top,0px)] pb-1 sm:px-6",
            searchFocused && "z-[60]",
          )}
        >
          {/* Mobile menu toggle - smoothly hides when search is focused */}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className={cn(
              "grid h-10 w-10 shrink-0 place-items-center rounded-full border border-border/60 bg-surface text-muted-foreground transition-all duration-300 hover:border-ring/40 hover:bg-surface-2 hover:text-foreground active:scale-95 md:hidden",
              searchFocused
                ? "w-0 max-w-0 opacity-0 pointer-events-none scale-0 -ms-2"
                : "w-10 opacity-100 scale-100",
            )}
            aria-label={dir === "rtl" ? "فتح القائمة الجانبية" : "Open sidebar"}
          >
            <Menu className="h-4.5 w-4.5" />
          </button>

          {/* Smart back/forward navigation remains available on POS routes. */}
          <HeaderNavArrows />

          {/*
           * Desktop sidebar collapse / expand — the plan's control (§4.2).
           *
           * One icon language, always: a square control with a neutral surface
           * and rounded corners, showing `PanelLeftClose` when the rail is open
           * (pressing it closes) and `PanelLeftOpen` when it is closed. The
           * previous version swapped in a `Menu` glyph on the settings route,
           * so the same button meant two different things on two screens.
           *
           * In RTL the whole control mirrors with the layout, and the icon is
           * flipped so "close" always points at the edge the panel leaves.
           */}
          <button
            type="button"
            onClick={toggleCollapsed}
            className={cn(
              "hidden md:grid h-10 w-10 shrink-0 place-items-center rounded-full border border-border/40 bg-transparent text-muted-foreground transition-all duration-300 hover:border-ring/40 hover:bg-surface/60 hover:text-foreground active:scale-95",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              searchFocused && "md:hidden lg:grid",
            )}
            title={
              collapsed
                ? dir === "rtl"
                  ? "توسيع القائمة الجانبية"
                  : "Expand sidebar"
                : dir === "rtl"
                  ? "طي القائمة (أيقونات فقط)"
                  : "Collapse sidebar"
            }
            aria-label={
              collapsed
                ? dir === "rtl"
                  ? "توسيع القائمة الجانبية"
                  : "Expand sidebar"
                : dir === "rtl"
                  ? "طي القائمة (أيقونات فقط)"
                  : "Collapse sidebar"
            }
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4.5 w-4.5 rtl:-scale-x-100" />
            ) : (
              <PanelLeftClose className="h-4.5 w-4.5 rtl:-scale-x-100" />
            )}
          </button>

          <VortexHeaderOmnisearch onFocusChange={setSearchFocused} />

          <div
            className={cn(
              "ms-auto flex items-center gap-2 transition-all duration-300",
              searchFocused
                ? // أثناء البحث على الجوال والـ iPad تنطوي الأزرار ليتسع الحقل؛ تبقى ظاهرة من lg
                  "max-w-0 overflow-hidden opacity-0 pointer-events-none scale-90 lg:max-w-none lg:opacity-100 lg:pointer-events-auto lg:scale-100"
                : "max-w-[350px] opacity-100 scale-100",
            )}
          >
            {/* الآلة الحاسبة العائمة (Alt+C) — على الشاشات المتوسطة فما فوق؛ على الجوال من القائمة الجانبية */}
            <button
              type="button"
              onClick={toggleVortexCalculator}
              className={cn(
                "hidden md:grid h-10 w-10 place-items-center rounded-full border transition-all active:scale-95",
                calculatorOpen
                  ? "border-primary/50 bg-primary/15 text-primary shadow-[0_0_0_4px] shadow-primary/10"
                  : "border-border/60 bg-surface text-muted-foreground hover:text-foreground hover:border-ring/40 hover:bg-surface-2",
              )}
              title={dir === "rtl" ? "الآلة الحاسبة (Alt+C)" : "Calculator (Alt+C)"}
              aria-label={dir === "rtl" ? "الآلة الحاسبة" : "Calculator"}
              aria-pressed={calculatorOpen}
            >
              <Calculator className="h-4 w-4" />
            </button>

            {/* زر تحديث الصفحة الحالية في نفس المكان بدون انتقال */}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="grid h-10 w-10 place-items-center rounded-full border border-primary/20 bg-primary/10 text-primary transition-all hover:border-primary/40 hover:bg-primary/15 active:scale-95 disabled:cursor-wait disabled:opacity-60"
              title={dir === "rtl" ? "تحديث الصفحة الحالية" : "Refresh page"}
              aria-label={dir === "rtl" ? "تحديث الصفحة" : "Refresh"}
            >
              <RotateCw className="h-4 w-4 transition-all duration-300" />
            </button>

            {/* زر مركز المساعدة السياقي للشاشة الحالية (F1) */}
            <button
              type="button"
              onClick={() => {
                if (contextualHelpSlug) {
                  navigate({ to: "/help/$slug", params: { slug: contextualHelpSlug } });
                } else {
                  navigate({ to: "/help" });
                }
              }}
              className={cn(
                "grid h-10 w-10 place-items-center rounded-full border transition-all active:scale-95",
                pathname.startsWith("/help")
                  ? "border-primary/50 bg-primary/15 text-primary"
                  : "border-border/60 bg-surface text-muted-foreground hover:text-foreground hover:border-ring/40 hover:bg-surface-2",
              )}
              title={
                contextualHelpSlug
                  ? dir === "rtl"
                    ? "دليل الشاشة الحالية (F1)"
                    : "Contextual Help (F1)"
                  : dir === "rtl"
                    ? "مركز المساعدة (F1)"
                    : "Help Center (F1)"
              }
              aria-label={dir === "rtl" ? "مركز المساعدة" : "Help Center"}
            >
              <HelpCircle className="h-4 w-4" />
            </button>

            {/* زر اختيار ثيم ولون النظام السريع */}
            <ThemePaletteQuickSwitcher />

            {/* زر تبديل الوضع (فاتح / مظلم) */}
            <button
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="grid h-10 w-10 place-items-center rounded-full border border-border/60 bg-surface text-muted-foreground hover:text-foreground hover:border-ring/40 hover:bg-surface-2 transition-all active:scale-95"
              title={t("common.theme")}
              aria-label={t("common.theme")}
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-sky-500" />
              )}
            </button>

            {/* زر الإشعارات مع الشارة الذكية والرقم الصغير */}
            <button
              ref={bellRef}
              className="relative grid h-10 w-10 place-items-center rounded-full border border-border/60 bg-surface text-muted-foreground hover:text-foreground hover:border-ring/40 hover:bg-surface-2 transition-all active:scale-95"
              title={
                backupHealth?.alert
                  ? "تنبيه: النسخ الاحتياطي يحتاج انتباهك"
                  : alertsSummary?.total
                    ? `لديك ${alertsSummary.total} تنبيهات نشطة`
                    : t("nav.notifications")
              }
              aria-label={t("nav.notifications")}
              onClick={() =>
                navigate({
                  to: "/notifications",
                })
              }
            >
              <Bell className="h-4 w-4" />

              {/* الشارة الذكية: دائرة نابضة للتنبيهات العاجلة ورقم أنيق مصغر */}
              {backupHealth?.alert || alertsSummary?.hasDanger ? (
                <span className="absolute -top-1 -end-1 flex items-center justify-center">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
                  <span className="relative flex h-4 min-w-[16px] items-center justify-center rounded-full bg-gradient-to-r from-red-600 to-rose-500 px-1 text-[9px] font-extrabold text-white shadow-md ring-2 ring-background">
                    {alertsSummary?.total || "!"}
                  </span>
                </span>
              ) : alertsSummary?.total && alertsSummary.total > 0 ? (
                <span className="absolute -top-0.5 -end-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-white shadow-sm ring-2 ring-background">
                  {alertsSummary.total}
                </span>
              ) : (
                <span className="absolute top-2 end-2 h-2 w-2 rounded-full bg-primary/70 ring-2 ring-background" />
              )}
            </button>

            {/* تلميح تذكير السداد الذكي: يبقى ظاهراً حتى يُضغط أو يُغلق */}
            <DueReminderBellHint
              anchorRef={bellRef}
              isAr={dir === "rtl"}
              hidden={searchFocused || pathname === "/notifications"}
              onOpen={() =>
                navigate({
                  to: "/notifications",
                  search: { tab: "due" },
                })
              }
            />
          </div>
        </header>

        <main
          className={cn(
            "flex-1 min-h-0 overflow-x-hidden",
            isFullBleedWorkspace ? "overflow-hidden" : "overflow-y-auto custom-scrollbar",
            isPosRoute ? "flex flex-col" : "",
          )}
        >
          {isPosRoute ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-0">{children}</div>
          ) : (
            <div
              className={cn(
                "flex min-h-full w-full flex-col",
                isFullBleedWorkspace && "h-full min-h-0 overflow-hidden",
              )}
            >
              <div
                className={cn(
                  "mx-auto w-full max-w-[1400px] flex-1 px-2 pt-3 pb-app-safe sm:px-1 sm:py-4 lg:px-1 lg:py-6",
                  isFullBleedWorkspace && "h-full min-h-0 max-w-none p-0 sm:p-0 lg:p-0",
                )}
              >
                {children}
              </div>
              {/* Company identity (name, address, contacts, tax number) read from
                  company_settings — the same source as every printed document. */}
              {!isFullBleedWorkspace && <SiteFooter className="mt-auto" />}
            </div>
          )}
        </main>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <VortexFloatingCalculator />
    </div>
  );
}
