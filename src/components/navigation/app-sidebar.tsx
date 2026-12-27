/**
 * AppSidebar — the application's navigation rail and drawer.
 *
 * Grouping («مختصر يومي» / «حسب النشاط») and layout («ستائر» / «مستكشف» /
 * «تركيز») are independent preferences, see `sidebar-views.ts`. Colours come
 * from `sidebar-theme.ts`; the surface (default / tinted / brand / midnight)
 * is painted by `.vx-sidebar[data-surface]` in styles.css.
 *
 * Performance rules (scrolling used to feel heavy):
 *  - rows are memoised and only animate colours, never `all` or transforms;
 *  - tooltips are mounted only in the collapsed rail, where labels are hidden;
 *  - the scroll container isolates layout/paint and never chains scrolling.
 */
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Bookmark,
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  History,
  LayoutGrid,
  LogOut,
  Star,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { Hint } from "@/components/ui/hint";
import { useSidebarSections } from "@/lib/navigation/sidebar-sections";
import { cn } from "@/lib/utils";
import { toggleVortexCalculator } from "@/lib/calculator/calculator-store";
import {
  buildSidebarView,
  useSidebarPreferences,
  type RouteSearchEntry,
  type SidebarPreferences,
  type SidebarViewGroup,
} from "@/lib/navigation";
import { routeIcon } from "@/lib/navigation/route-icons";
import { groupTitle, screensLabel } from "./sidebar-labels";
import { useSavedReportsList } from "@/components/reports/shared/use-saved-reports";
import {
  SAVED_REPORT_PARAM,
  savedReportDomainPath,
  savedReportSearch,
} from "@/lib/reports/saved-reports/config";
import {
  useVisibleSidebarChildren,
  useVisibleSidebarSections,
} from "./use-visible-sidebar-sections";
import { getSidebarTone, sidebarSurfaceProps, type SidebarTone } from "./sidebar-theme";

/* ───────────────────────────── helpers ───────────────────────────── */

function entryTitle(entry: RouteSearchEntry, isAr: boolean, t: (key: string) => string) {
  const translated = entry.i18nKey ? t(entry.i18nKey) : undefined;
  return translated && translated !== entry.i18nKey
    ? translated
    : isAr
      ? entry.titleAr
      : entry.titleEn;
}

/**
 * The single sidebar entry that represents the current location. Entries that
 * differ only by `?section=`/`?report=` share a pathname, so query entries are
 * matched first; otherwise the most specific path wins (so `/expenses/new`
 * does not also light up `/expenses`).
 */
function findActiveEntry(
  entries: RouteSearchEntry[],
  pathname: string,
  params: URLSearchParams,
): RouteSearchEntry | null {
  let best: { entry: RouteSearchEntry; score: number } | null = null;
  for (const entry of entries) {
    const [entryPath, entryQuery] = entry.path.split("?");
    const query = new URLSearchParams(entryQuery ?? "");
    const keys = Array.from(query.keys());
    if (keys.length > 0) {
      if (pathname !== entryPath) continue;
      if (!Array.from(query.entries()).every(([k, v]) => params.get(k) === v)) continue;
      const score = 10_000 + keys.length;
      if (!best || score > best.score) best = { entry, score };
      continue;
    }
    if (entryPath === "/settings" && params.get("section")) continue;
    const matches =
      pathname === entryPath ||
      (entryPath !== "/dashboard" && pathname.startsWith(`${entryPath}/`));
    if (matches && (!best || entryPath.length > best.score)) {
      best = { entry, score: entryPath.length };
    }
  }
  return best?.entry ?? null;
}

const SHAPE: Record<SidebarPreferences["iconShape"], string> = {
  rounded: "rounded-lg",
  circle: "rounded-full",
};

/* ───────────────────────────── row ───────────────────────────── */

/** Two-line clamp for long labels, or a single truncated line. */
function sidebarLabelClass(wrap: boolean) {
  return wrap ? "line-clamp-2 break-words [overflow-wrap:anywhere] leading-[1.3]" : "truncate";
}

/** Shows the full label as a hover hint only when it is actually clipped. */
function revealClippedLabel(event: ReactPointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  const clipped = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  if (clipped) el.title = el.textContent ?? "";
  else el.removeAttribute("title");
}

interface SidebarLinkProps {
  entry: RouteSearchEntry;
  title: string;
  active: boolean;
  tone: SidebarTone;
  shape: string;
  compact: boolean;
  collapsed: boolean;
  wrap: boolean;
  favorite: boolean;
  favoriteLabel: string;
  hintSide: "left" | "right";
  onToggleFavorite?: (id: string) => void;
  onNavigate?: () => void;
  /**
   * عنوان رئيسي له تقارير فرعية: الضغط عليه يفتح قائمته الفرعية ويُبقي القائمة
   * الجانبية مفتوحة بدل الانتقال مباشرةً إلى أول تقرير فرعي.
   */
  disclosure?: { expanded: boolean; controls: string; onToggle: () => void };
}

const SidebarLink = memo(function SidebarLink({
  entry,
  title,
  active,
  tone,
  shape,
  compact,
  collapsed,
  wrap,
  favorite,
  favoriteLabel,
  hintSide,
  onToggleFavorite,
  onNavigate,
  disclosure,
}: SidebarLinkProps) {
  const Icon = routeIcon(entry.id);
  const [entryPath, entryQuery] = entry.path.split("?");
  const search = entryQuery ? Object.fromEntries(new URLSearchParams(entryQuery)) : undefined;

  if (collapsed) {
    return (
      <li>
        <Hint label={title} side={hintSide}>
          <Link
            to={entryPath}
            search={search as never}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            aria-label={title}
            className={cn(
              "mx-auto grid size-10 place-items-center rounded-xl outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring",
              active ? tone.boxActive : cn("hover:bg-sidebar-accent", tone.text),
            )}
          >
            <Icon className="size-[18px]" />
          </Link>
        </Hint>
      </li>
    );
  }

  const rowClass = cn(
    "relative flex w-full items-center gap-2.5 rounded-lg ps-2 text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring",
    onToggleFavorite ? "pe-8" : "pe-2",
    compact ? "min-h-8 py-1 text-[12.5px]" : "min-h-9 py-1.5 text-[13px]",
    active
      ? cn(tone.row, "font-semibold text-foreground")
      : "font-medium text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground",
  );
  const rowContent = (
    <>
      {active && (
        <span
          aria-hidden
          className={cn("absolute inset-y-1.5 start-0 w-[3px] rounded-full", tone.bar)}
        />
      )}
      <span
        className={cn(
          "grid shrink-0 place-items-center transition-colors",
          compact ? "size-6" : "size-7",
          shape,
          active ? tone.boxActive : tone.box,
        )}
      >
        <Icon className={compact ? "size-3.5" : "size-[15px]"} />
      </span>
      <span
        onPointerEnter={revealClippedLabel}
        className={cn("min-w-0 flex-1", sidebarLabelClass(wrap), !wrap && "leading-5")}
      >
        {title}
      </span>
      {disclosure && (
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
            !disclosure.expanded && "ltr:-rotate-90 rtl:rotate-90",
          )}
        />
      )}
    </>
  );

  return (
    <li className="group/item relative">
      {disclosure ? (
        // العنوان الرئيسي يفتح تقاريره الفرعية فقط، ولا ينتقل ولا يغلق القائمة.
        <button
          type="button"
          onClick={disclosure.onToggle}
          aria-expanded={disclosure.expanded}
          aria-controls={disclosure.controls}
          className={rowClass}
        >
          {rowContent}
        </button>
      ) : (
        <Link
          to={entryPath}
          search={search as never}
          onClick={onNavigate}
          aria-current={active ? "page" : undefined}
          className={rowClass}
        >
          {rowContent}
        </Link>
      )}
      {onToggleFavorite && (
        <button
          type="button"
          onClick={() => onToggleFavorite(entry.id)}
          aria-pressed={favorite}
          aria-label={favoriteLabel}
          className={cn(
            "absolute end-1 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md transition-opacity outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            favorite
              ? "text-amber-500 opacity-70 hover:opacity-100"
              : "text-muted-foreground opacity-0 hover:text-amber-500 group-hover/item:opacity-100 pointer-coarse:opacity-40",
          )}
        >
          <Star className={cn("size-3.5", favorite && "fill-current")} />
        </button>
      )}
    </li>
  );
});

/* ─────────────────────────── module switcher ─────────────────────────── */

function ModuleSwitcher({
  modules,
  selectedKey,
  preferences,
  isAr,
  hintSide,
  onSelect,
}: {
  modules: SidebarViewGroup[];
  selectedKey: string | null;
  preferences: SidebarPreferences;
  isAr: boolean;
  hintSide: "top" | "bottom";
  onSelect: (key: string) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [selectedKey]);

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={isAr ? "التنقل السريع بين الوحدات" : "Jump between modules"}
      className="vx-hide-scrollbar -mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-0.5"
    >
      {modules.map((group) => {
        const Icon = routeIcon(group.iconId);
        const tone = getSidebarTone(group.styleCategory, group.key, preferences);
        const selected = group.key === selectedKey;
        return (
          <Hint key={group.key} label={groupTitle(group, isAr)} side={hintSide}>
            <button
              type="button"
              onClick={() => onSelect(group.key)}
              aria-pressed={selected}
              aria-label={groupTitle(group, isAr)}
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                selected ? tone.boxActive : cn(tone.box, "opacity-75 hover:opacity-100"),
              )}
            >
              <Icon className="size-4" />
            </button>
          </Hint>
        );
      })}
    </div>
  );
}

/* ───────────────────────────── sidebar ───────────────────────────── */

export const AppSidebar = memo(function AppSidebar({
  onNavigate,
  collapsed = false,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
}) {
  const { t, dir, lang } = useI18n();
  const isAr = lang === "ar";
  const rtl = dir === "rtl";
  const hintSide = rtl ? "left" : "right";
  const BackIcon = rtl ? ChevronRight : ChevronLeft;
  const ForwardIcon = rtl ? ChevronLeft : ChevronRight;

  const { user, signOut } = useAuth();
  const { preferences, update, toggleFavorite, recordRecent } = useSidebarPreferences(user?.id);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const searchStr = useRouterState({ select: (s) => s.location.searchStr ?? "" });
  const navRef = useRef<HTMLElement | null>(null);

  const sections = useVisibleSidebarSections();
  const childrenByParent = useVisibleSidebarChildren();
  const { reports: savedReports } = useSavedReportsList();
  const activeSavedId = new URLSearchParams(searchStr).get(SAVED_REPORT_PARAM);
  const activeReportId = new URLSearchParams(searchStr).get("report");
  const allEntries = useMemo(() => sections.flatMap((s) => s.entries), [sections]);
  const entryById = useMemo(() => new Map(allEntries.map((e) => [e.id, e])), [allEntries]);

  const { grouping, layout, focusGroup, explorerGroup } = preferences;
  const wrapLabels = preferences.labelOverflow === "wrap";
  const view = useMemo(
    () => buildSidebarView(sections, { grouping, layout, focusGroup, explorerGroup }),
    [sections, grouping, layout, focusGroup, explorerGroup],
  );

  const activeEntry = useMemo(
    () => findActiveEntry(allEntries, pathname, new URLSearchParams(searchStr)),
    [allEntries, pathname, searchStr],
  );
  const activeId = activeEntry?.id ?? null;

  /** Section that owns each route (full list first, so favourites keep their colour). */
  const groupByEntry = useMemo(() => {
    const map = new Map<string, SidebarViewGroup>();
    const owners =
      layout === "accordion"
        ? view.groups
        : buildSidebarView(sections, { grouping, layout: "accordion" }).groups;
    for (const group of owners) for (const entry of group.entries) map.set(entry.id, group);
    return map;
  }, [layout, view.groups, sections, grouping]);

  const activeGroupKey = activeId ? (groupByEntry.get(activeId)?.key ?? null) : null;
  const activeModuleKey = useMemo(() => {
    if (!activeId) return null;
    if (activeGroupKey && view.modules.some((g) => g.key === activeGroupKey)) return activeGroupKey;
    return view.modules.find((g) => g.entries.some((e) => e.id === activeId))?.key ?? null;
  }, [activeId, activeGroupKey, view.modules]);

  /* Remember the last pages for the «آخر الصفحات» chips. */
  useEffect(() => {
    if (activeId) recordRecent(activeId);
  }, [activeId, recordRecent]);

  /* Explorer follows navigation: opening a screen from search or a link shows
   * its own module instead of leaving the user on another one. */
  useEffect(() => {
    if (layout !== "explorer" || !activeModuleKey) return;
    if (view.selectedKey !== activeModuleKey) update({ explorerGroup: activeModuleKey });
    // React to navigation only, not to the user browsing other modules.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, layout]);

  /* ── accordion open state ── */
  const sectionsState = useSidebarSections({
    userId: user?.id,
    forceOpenKeys: [],
    defaultOpen: useCallback(
      (key: string) =>
        preferences.defaultExpanded === "all" ||
        (preferences.defaultExpanded === "active" && key === activeGroupKey),
      [preferences.defaultExpanded, activeGroupKey],
    ),
  });
  const [singleOpenKey, setSingleOpenKey] = useState<string | null>(activeGroupKey);

  const isSectionOpen = (key: string) =>
    preferences.singleExpand ? singleOpenKey === key : sectionsState.isOpen(key);
  const toggleSection = (key: string) => {
    if (preferences.singleExpand) setSingleOpenKey((current) => (current === key ? null : key));
    else sectionsState.toggle(key);
  };

  /* Navigating into a closed section reveals it, then the open page scrolls
   * into view. Toggling a section by hand afterwards still works normally. */
  useEffect(() => {
    if (layout === "accordion" && activeGroupKey) {
      if (preferences.singleExpand) setSingleOpenKey(activeGroupKey);
      else if (!sectionsState.isOpen(activeGroupKey)) sectionsState.open(activeGroupKey);
    }
    const frame = requestAnimationFrame(() => {
      navRef.current
        ?.querySelector<HTMLElement>('[aria-current="page"]')
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, layout]);

  const shape = SHAPE[preferences.iconShape];
  const compact = preferences.density === "compact";
  const favoriteLabelFor = (fav: boolean) =>
    fav
      ? isAr
        ? "إزالة من المفضلة"
        : "Remove from favourites"
      : isAr
        ? "إضافة إلى المفضلة"
        : "Add to favourites";

  const toneFor = (group: SidebarViewGroup | undefined) =>
    group
      ? getSidebarTone(group.styleCategory, group.key, preferences)
      : getSidebarTone("command_center", "command_center", preferences);

  const favorites = preferences.showFavorites
    ? preferences.favorites
        .map((id) => entryById.get(id))
        .filter((e): e is RouteSearchEntry => Boolean(e))
    : [];
  const recents = preferences.showRecent
    ? preferences.recentIds
        .filter((id) => id !== activeId && !preferences.favorites.includes(id))
        .map((id) => entryById.get(id))
        .filter((e): e is RouteSearchEntry => Boolean(e))
        .slice(0, 5)
    : [];

  /* ── عناوين التقارير الرئيسية المفتوحة ──
   * مجال التقرير المفتوح حاليًا يبدأ مفتوحًا، وأي عنوان آخر يُفتح ويُغلق بالضغط عليه. */
  const [parentOverrides, setParentOverrides] = useState<Record<string, boolean>>({});
  const isParentExpanded = (id: string) => parentOverrides[id] ?? id === activeId;
  const toggleParent = (id: string) =>
    setParentOverrides((current) => ({ ...current, [id]: !(current[id] ?? id === activeId) }));
  /* عند الانتقال إلى شاشة أخرى يعود كل عنوان إلى حالته الافتراضية (مفتوح للمجال النشط فقط). */
  useEffect(() => {
    setParentOverrides({});
  }, [activeId]);

  const renderLink = (entry: RouteSearchEntry, tone: SidebarTone, allowFavorite = true) => {
    const favorite = preferences.favorites.includes(entry.id);
    const children = childrenByParent[entry.id] ?? [];
    const domainPath = entry.category === "reports" ? entry.path.split("?")[0] : null;
    const saved = domainPath
      ? savedReports.filter((r) => savedReportDomainPath(r.domain) === domainPath)
      : [];
    // للمجال تقارير فرعية: عنوانه يفتح قائمتها ويغلقها، والتقرير الفرعي هو ما ينقل المستخدم.
    const hasChildren = !collapsed && children.length + saved.length > 0;
    const showChildren = hasChildren && isParentExpanded(entry.id);
    const childrenId = `sidebar-children-${entry.id}`;
    const link = (
      <SidebarLink
        key={entry.id}
        entry={entry}
        title={entryTitle(entry, isAr, t)}
        active={entry.id === activeId}
        tone={tone}
        shape={shape}
        compact={compact}
        collapsed={collapsed}
        wrap={wrapLabels}
        favorite={favorite}
        favoriteLabel={favoriteLabelFor(favorite)}
        hintSide={hintSide}
        onToggleFavorite={allowFavorite && !collapsed ? toggleFavorite : undefined}
        onNavigate={onNavigate}
        disclosure={
          hasChildren
            ? {
                expanded: showChildren,
                controls: childrenId,
                onToggle: () => toggleParent(entry.id),
              }
            : undefined
        }
      />
    );
    if (!showChildren) return link;
    return (
      <Fragment key={entry.id}>
        {link}
        <li>
          <ul
            id={childrenId}
            className="ms-5 mt-0.5 flex flex-col gap-0.5 border-s border-sidebar-border ps-2"
          >
            {children.map((child) => {
              const [to, query] = child.path.split("?");
              const search = Object.fromEntries(new URLSearchParams(query ?? ""));
              const childActive = Boolean(search.report) && search.report === activeReportId;
              return (
                <li key={child.id}>
                  <Link
                    to={to}
                    search={search as never}
                    onClick={onNavigate}
                    aria-current={childActive ? "page" : undefined}
                    className={cn(
                      "block rounded-md px-2 py-1 text-[12.5px] leading-5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                      childActive
                        ? "bg-sidebar-accent font-semibold text-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground",
                    )}
                  >
                    {entryTitle(child, isAr, t)}
                  </Link>
                </li>
              );
            })}
            {saved.length > 0 ? (
              <li className="mt-1 px-2 pt-1 text-[11px] font-semibold text-muted-foreground">
                تقاريري المحفوظة
              </li>
            ) : null}
            {saved.map((report) => {
              const childActive = report.id === activeSavedId;
              return (
                <li key={report.id}>
                  <Link
                    to={domainPath as string}
                    search={savedReportSearch(report) as never}
                    onClick={onNavigate}
                    aria-current={childActive ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] leading-5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                      childActive
                        ? "bg-sidebar-accent font-semibold text-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground",
                    )}
                  >
                    <Bookmark className="size-3 shrink-0" />
                    <span className="min-w-0 truncate">{report.name}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </li>
      </Fragment>
    );
  };

  const selectedModule =
    layout === "explorer" ? view.modules.find((g) => g.key === view.selectedKey) : undefined;
  const focusedModule =
    layout === "focus" ? view.modules.find((g) => g.key === view.selectedKey) : undefined;
  const surface = sidebarSurfaceProps(preferences.surface);

  /* ───────── blocks ───────── */

  const sectionLabel = (icon: React.ReactNode, label: string) => (
    <p className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
      {icon}
      {label}
    </p>
  );

  const quickBlocks = !collapsed && (favorites.length > 0 || recents.length > 0) && (
    <div className="space-y-2 pb-1">
      {favorites.length > 0 && (
        <div>
          {sectionLabel(
            <Star className="size-3 fill-amber-400 text-amber-400" />,
            isAr ? "المفضلة" : "Favourites",
          )}
          <ul className="space-y-0.5">
            {favorites.map((entry) => renderLink(entry, toneFor(groupByEntry.get(entry.id))))}
          </ul>
        </div>
      )}
      {recents.length > 0 && (
        <div>
          {sectionLabel(<History className="size-3" />, isAr ? "آخر الصفحات" : "Recent")}
          <div className="flex flex-wrap gap-1.5 px-1">
            {recents.map((entry) => {
              const Icon = routeIcon(entry.id);
              const tone = toneFor(groupByEntry.get(entry.id));
              const [to, q] = entry.path.split("?");
              const title = entryTitle(entry, isAr, t);
              return (
                <Hint key={entry.id} label={title} side="bottom">
                  <Link
                    to={to}
                    search={(q ? Object.fromEntries(new URLSearchParams(q)) : undefined) as never}
                    onClick={onNavigate}
                    aria-label={title}
                    className={cn(
                      "grid size-8 place-items-center rounded-full transition-colors outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                      tone.box,
                    )}
                  >
                    <Icon className="size-4" />
                  </Link>
                </Hint>
              );
            })}
          </div>
        </div>
      )}
      <div className="mx-2 h-px bg-sidebar-border" />
    </div>
  );

  const accordionSection = (group: SidebarViewGroup) => {
    const tone = toneFor(group);
    const Icon = routeIcon(group.iconId);
    const open = isSectionOpen(group.key);
    const holdsActive = group.key === activeGroupKey;
    const panelId = `sidebar-section-${group.key}`;
    return (
      <div key={group.key} className="vx-sidebar-section">
        <button
          type="button"
          onClick={() => toggleSection(group.key)}
          aria-expanded={open}
          aria-controls={panelId}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-xl px-2 text-start outline-none transition-colors hover:bg-sidebar-accent/70 focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            compact ? "min-h-9" : "min-h-10",
          )}
        >
          <span className={cn("grid size-7 shrink-0 place-items-center", shape, tone.box)}>
            <Icon className="size-4" />
          </span>
          <span
            onPointerEnter={revealClippedLabel}
            className={cn(
              "min-w-0 flex-1 text-[13px] font-semibold",
              sidebarLabelClass(wrapLabels),
              holdsActive ? "text-foreground" : "text-foreground/80",
            )}
          >
            {groupTitle(group, isAr)}
          </span>
          {holdsActive && !open && (
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} />
          )}
          {preferences.showCounts && (
            <span className="min-w-5 shrink-0 rounded-full bg-sidebar-accent px-1.5 text-center text-[10.5px] font-semibold leading-5 tabular-nums text-muted-foreground">
              {group.entries.length}
            </span>
          )}
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
              !open && (rtl ? "rotate-90" : "-rotate-90"),
            )}
          />
        </button>
        <div
          id={panelId}
          inert={!open}
          className={cn(
            "grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
            open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <ul className="my-0.5 ms-[21px] space-y-0.5 border-s border-sidebar-border ps-1.5">
              {group.entries.map((entry) => renderLink(entry, tone))}
            </ul>
          </div>
        </div>
      </div>
    );
  };

  const collapsedGroups = (groups: SidebarViewGroup[]) =>
    groups.map((group, index) => (
      <div key={group.key}>
        {index > 0 && <div className="mx-auto my-2 h-px w-7 bg-sidebar-border" />}
        <ul className="space-y-1">
          {group.entries.map((entry) => renderLink(entry, toneFor(group)))}
        </ul>
      </div>
    ));

  const moduleList = (
    <div className="space-y-0.5">
      {!collapsed && sectionLabel(<LayoutGrid className="size-3" />, isAr ? "الوحدات" : "Modules")}
      {view.modules.map((group) => {
        const Icon = routeIcon(group.iconId);
        const tone = toneFor(group);
        const title = groupTitle(group, isAr);
        const holdsActive = group.key === activeModuleKey;
        if (collapsed) {
          return (
            <Hint key={group.key} label={title} side={hintSide}>
              <button
                type="button"
                onClick={() => update({ explorerGroup: group.key })}
                aria-label={title}
                className={cn(
                  "mx-auto grid size-10 place-items-center rounded-xl transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                  holdsActive ? tone.boxActive : cn("hover:bg-sidebar-accent", tone.text),
                )}
              >
                <Icon className="size-[18px]" />
              </button>
            </Hint>
          );
        }
        return (
          <button
            key={group.key}
            type="button"
            onClick={() => update({ explorerGroup: group.key })}
            className="group/mod flex w-full items-center gap-3 rounded-xl px-2 py-2 text-start outline-none transition-colors hover:bg-sidebar-accent/70 focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <span
              className={cn(
                "grid size-9 shrink-0 place-items-center",
                preferences.iconShape === "circle" ? "rounded-full" : "rounded-xl",
                holdsActive ? tone.boxActive : tone.box,
              )}
            >
              <Icon className="size-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span
                  onPointerEnter={revealClippedLabel}
                  className={cn(
                    "text-[13px] font-semibold text-foreground",
                    sidebarLabelClass(wrapLabels),
                  )}
                >
                  {title}
                </span>
                {holdsActive && (
                  <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} />
                )}
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                {preferences.showCounts
                  ? `${screensLabel(group.entries.length, isAr)} · ${isAr ? group.summaryAr : group.summaryEn}`
                  : isAr
                    ? group.summaryAr
                    : group.summaryEn}
              </span>
            </span>
            <ForwardIcon className="size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover/mod:text-foreground" />
          </button>
        );
      })}
    </div>
  );

  /** Card above the list in explorer (inside a module) and focus layouts. */
  const moduleHeader = (group: SidebarViewGroup, kind: "explorer" | "focus") => {
    const tone = toneFor(group);
    const Icon = routeIcon(group.iconId);
    if (collapsed) {
      return kind === "explorer" ? (
        <div className="px-2 pt-3">
          <Hint label={isAr ? "كل الوحدات" : "All modules"} side={hintSide}>
            <button
              type="button"
              onClick={() => update({ explorerGroup: null })}
              aria-label={isAr ? "العودة إلى كل الوحدات" : "Back to all modules"}
              className="mx-auto grid size-10 place-items-center rounded-xl border border-sidebar-border text-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-foreground"
            >
              <LayoutGrid className="size-[18px]" />
            </button>
          </Hint>
        </div>
      ) : null;
    }
    return (
      <div className="px-3 pt-3">
        <div
          className={cn(
            "rounded-2xl border border-sidebar-border bg-gradient-to-b to-transparent p-2",
            tone.glow,
          )}
        >
          <div className="flex items-center gap-2">
            {kind === "explorer" ? (
              <Hint label={isAr ? "كل الوحدات" : "All modules"} side="bottom">
                <button
                  type="button"
                  onClick={() => update({ explorerGroup: null })}
                  aria-label={isAr ? "العودة إلى كل الوحدات" : "Back to all modules"}
                  className="grid size-8 shrink-0 place-items-center rounded-full border border-sidebar-border bg-sidebar text-foreground/80 outline-none transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  <BackIcon className="size-4" />
                </button>
              </Hint>
            ) : (
              <span
                className="grid size-8 shrink-0 place-items-center rounded-full border border-sidebar-border bg-sidebar text-muted-foreground"
                aria-hidden
              >
                <Crosshair className="size-4" />
              </span>
            )}
            <span className={cn("grid size-8 shrink-0 place-items-center", shape, tone.boxActive)}>
              <Icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p
                onPointerEnter={revealClippedLabel}
                className={cn(
                  "text-[13.5px] font-bold text-foreground",
                  sidebarLabelClass(wrapLabels),
                  !wrapLabels && "leading-5",
                )}
              >
                {groupTitle(group, isAr)}
              </p>
              <p className="truncate text-[11px] leading-4 text-muted-foreground">
                {kind === "focus"
                  ? isAr
                    ? "وضع التركيز"
                    : "Focus mode"
                  : screensLabel(group.entries.length, isAr)}
              </p>
            </div>
          </div>
          {(kind === "focus" || preferences.showModuleSwitcher) && (
            <ModuleSwitcher
              modules={
                kind === "focus"
                  ? view.modules.filter((g) => g.key !== "command_center")
                  : view.modules
              }
              selectedKey={group.key}
              preferences={preferences}
              isAr={isAr}
              hintSide="bottom"
              onSelect={(key) =>
                update(kind === "focus" ? { focusGroup: key } : { explorerGroup: key })
              }
            />
          )}
        </div>
      </div>
    );
  };

  /* ───────── render ───────── */

  let header: React.ReactNode = null;
  let body: React.ReactNode;
  if (layout === "explorer") {
    if (selectedModule) {
      header = moduleHeader(selectedModule, "explorer");
      body = (
        <ul
          key={selectedModule.key}
          className={cn(
            "animate-in fade-in duration-200 motion-reduce:animate-none",
            rtl ? "slide-in-from-left-2" : "slide-in-from-right-2",
            collapsed ? "space-y-1" : "space-y-0.5",
          )}
        >
          {selectedModule.entries.map((entry) => renderLink(entry, toneFor(selectedModule)))}
        </ul>
      );
    } else {
      body = (
        <div className="animate-in fade-in duration-200 motion-reduce:animate-none">
          {moduleList}
        </div>
      );
    }
  } else if (layout === "focus") {
    if (focusedModule) header = moduleHeader(focusedModule, "focus");
    body = collapsed ? (
      collapsedGroups(view.groups)
    ) : (
      <div className="space-y-1">{view.groups.map(accordionSection)}</div>
    );
  } else {
    body = collapsed ? (
      collapsedGroups(view.groups)
    ) : (
      <div className="space-y-1">{view.groups.map(accordionSection)}</div>
    );
  }

  return (
    <div
      {...surface}
      className={cn(
        "vx-sidebar flex h-full min-h-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground",
        surface.className,
      )}
    >
      {/* Brand */}
      <div
        className={cn(
          "flex h-16 shrink-0 items-center border-b border-sidebar-border",
          collapsed ? "justify-center px-2" : "gap-2.5 px-4",
        )}
      >
        {collapsed ? (
          <img
            src="/vortex-erp-mark.png"
            alt={t("app.name")}
            className="size-9 shrink-0 object-contain"
            onError={(event) => {
              event.currentTarget.style.visibility = "hidden";
            }}
          />
        ) : (
          <>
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

      {header}

      <nav
        ref={navRef}
        aria-label={isAr ? "التنقل الرئيسي" : "Main navigation"}
        className={cn(
          "vx-sidebar-scroll custom-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden",
          collapsed ? "px-2 py-3" : "px-2.5 py-3",
        )}
      >
        {(layout !== "explorer" || !selectedModule) && quickBlocks}
        {body}
      </nav>

      {/* Calculator — phones have no header button for it. */}
      {onNavigate && (
        <div className="px-2.5 pb-1">
          <button
            type="button"
            onClick={() => {
              toggleVortexCalculator();
              onNavigate();
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
              <Calculator className="size-3.5" />
            </span>
            <span className="truncate">{isAr ? "الآلة الحاسبة" : "Calculator"}</span>
          </button>
        </div>
      )}

      {/* Account */}
      <div
        className={cn(
          "border-t border-sidebar-border p-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]",
          collapsed && "flex justify-center p-2",
        )}
      >
        <Hint
          label={
            collapsed ? `${isAr ? "تسجيل الخروج" : "Sign out"} (${user?.email ?? ""})` : undefined
          }
          side={hintSide}
        >
          <button
            type="button"
            onClick={async () => {
              await signOut();
              navigate({ to: "/auth", replace: true });
            }}
            aria-label={isAr ? "تسجيل الخروج" : "Sign out"}
            className={cn(
              "group/out flex items-center rounded-xl text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground",
              collapsed ? "size-10 justify-center" : "w-full gap-2.5 px-2 py-2",
            )}
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-full border border-primary/25 bg-gradient-to-br from-primary/25 to-chart-4/20 text-[11px] font-bold text-foreground">
              {(user?.email ?? "?").charAt(0).toUpperCase()}
            </span>
            {!collapsed && (
              <>
                <span className="min-w-0 flex-1 truncate text-start text-xs font-medium">
                  {user?.email}
                </span>
                <LogOut className="size-4 shrink-0 opacity-60 transition-opacity group-hover/out:opacity-100 rtl:-scale-x-100" />
              </>
            )}
          </button>
        </Hint>
      </div>
    </div>
  );
});
