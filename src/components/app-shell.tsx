import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { HeaderNavArrows } from "@/components/header-nav-arrows";
import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Calculator,
  HelpCircle,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCw,
  Sun,
} from "lucide-react";
import { getHelpSlugForAppRoute } from "@/lib/help-center";
import { useI18n } from "@/lib/i18n";
import { CommandPalette } from "@/components/command-palette";
import { VortexFloatingCalculator } from "@/components/calculator/vortex-floating-calculator";
import { toggleVortexCalculator, useCalculatorState } from "@/lib/calculator/calculator-store";
import { SiteFooter } from "@/components/site-footer";
import { VortexHeaderOmnisearch } from "@/components/vortex-header-omnisearch";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { ConnectionBanner } from "@/components/ui/connection";
import { cn } from "@/lib/utils";
import { DueReminderBellHint } from "@/components/payment-reminders/due-reminder-bell-hint";
import { useBackupHealth } from "@/lib/backup/use-backup-center";
import { useCommunicationSettings } from "@/lib/communication/settings-store";
import { useTheme } from "@/lib/theme";
import { ThemePaletteQuickSwitcher } from "@/components/theme/theme-palette-quick-switcher";
import { AppSidebar } from "@/components/navigation/app-sidebar";
import { SidebarResizeHandle } from "@/components/navigation/sidebar-resize-handle";
import { SIDEBAR_WIDTH, useSidebarPreferences } from "@/lib/navigation";
import { useAuth } from "@/lib/auth";
import { useTableThemeSync } from "@/lib/table-theme";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t, dir, lang } = useI18n();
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
    pathname === "/owner-drawings/new" ||
    pathname === "/stock-settlement" ||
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

  const setCollapsedPersisted = useCallback((next: boolean) => {
    setCollapsed(next);
    if (typeof window !== "undefined") {
      localStorage.setItem("vortex_sidebar_collapsed", String(next));
    }
  }, []);

  const toggleCollapsed = () => setCollapsedPersisted(!collapsed);

  // عرض القائمة على سطح المكتب: يُسحب من حافتها ويُحفظ لكل مستخدم مع بقية تفضيلات القائمة.
  const { user } = useAuth();
  // مظهر الجداول: يطبّق المحفوظ ويتزامن مع حساب المستخدم عبر الأجهزة.
  useTableThemeSync(user);
  const { preferences: sidebarPrefs, update: updateSidebarPrefs } = useSidebarPreferences(user?.id);
  const sidebarWidth = sidebarPrefs.width;
  const asideRef = useRef<HTMLElement | null>(null);
  const setSidebarWidth = useCallback(
    (width: number) => updateSidebarPrefs({ width }),
    [updateSidebarPrefs],
  );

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
        ref={asideRef}
        data-desktop-sidebar=""
        style={{ width: collapsed ? SIDEBAR_WIDTH.rail : sidebarWidth }}
        className={cn(
          "hidden md:flex h-full shrink-0 flex-col overflow-hidden",
          sideEdge,
          "border-sidebar-border/60",
        )}
      >
        <AppSidebar collapsed={collapsed} />
      </aside>
      <SidebarResizeHandle
        targetRef={asideRef}
        width={sidebarWidth}
        collapsed={collapsed}
        rtl={dir === "rtl"}
        isAr={lang === "ar"}
        onWidthChange={setSidebarWidth}
        onCollapsedChange={setCollapsedPersisted}
      />

      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side={dir === "rtl" ? "right" : "left"}
          style={{ width: `min(${Math.max(sidebarWidth, 288)}px, 88vw)` }}
          className="w-72 max-w-none sm:max-w-none p-0 bg-sidebar border-sidebar-border/60 overflow-hidden flex flex-col pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]"
        >
          <AppSidebar onNavigate={() => setMobileOpen(false)} />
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
                "hidden md:grid h-10 w-10 place-items-center rounded-full border transition-all active:scale-95",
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
              isAr={lang === "ar"}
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
