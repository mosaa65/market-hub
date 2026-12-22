/**
 * «تخصيص القائمة الجانبية» — grouping, layout, colours and shortcuts of the
 * sidebar, with a live preview built from the same data the sidebar renders.
 *
 * Preferences apply instantly (AutoSaveBadge), per user and per device.
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  Check,
  Columns3,
  Crosshair,
  Eye,
  Layers,
  LayoutGrid,
  ListTree,
  MoveHorizontal,
  Palette,
  PanelsTopLeft,
  RotateCcw,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { routeIcon } from "@/lib/navigation/route-icons";
import {
  SIDEBAR_WIDTH,
  buildSidebarView,
  clampSidebarWidth,
  resetSidebarAppearance,
  useSidebarPreferences,
  type SidebarGrouping,
  type SidebarLayout,
  type SidebarPreferences,
  type SidebarSurface,
  type SidebarViewGroup,
} from "@/lib/navigation";
import { AutoSaveBadge } from "@/components/settings/auto-save-badge";
import {
  SettingsPanel,
  SettingsReadOnlyNote,
  SettingsStat,
  SettingsSwitchRow,
} from "@/components/settings/settings-blocks";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useVisibleSidebarSections } from "@/components/navigation/use-visible-sidebar-sections";
import {
  SIDEBAR_CATEGORY_TONE,
  SIDEBAR_TONES,
  SIDEBAR_TONE_NAMES,
  getSidebarTone,
  sidebarSurfaceProps,
} from "@/components/navigation/sidebar-theme";
import { groupTitle, screensLabel } from "@/components/navigation/sidebar-labels";

interface SidebarNavigationSectionProps {
  canEdit?: boolean;
  lang?: string;
}

/* ───────────────────────────── primitives ───────────────────────────── */

function OptionCard({
  selected,
  disabled,
  onSelect,
  title,
  description,
  illustration,
  footer,
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: string;
  description: string;
  illustration?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "group relative flex min-w-0 flex-col gap-2 rounded-xl border p-2.5 text-start transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-60",
        selected
          ? "border-primary/50 bg-primary/[0.06] ring-1 ring-primary/20"
          : "border-border/60 bg-card hover:border-border hover:bg-muted/40",
      )}
    >
      {illustration && (
        <div className="overflow-hidden rounded-lg border border-border/50 bg-muted/40">
          {illustration}
        </div>
      )}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-foreground">{title}</p>
          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{description}</p>
        </div>
        <span
          aria-hidden
          className={cn(
            "grid size-5 shrink-0 place-items-center rounded-full border transition-colors",
            selected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background",
          )}
        >
          {selected && <Check className="size-3" />}
        </span>
      </div>
      {footer}
    </button>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string; icon?: ReactNode }>;
  onChange: (value: T) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl border border-border/60 bg-muted/40 p-1"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-[11.5px] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-60",
              selected
                ? "bg-card text-foreground shadow-sm ring-1 ring-border/60"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function FieldLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="mb-1.5 px-0.5">
      <p className="text-xs font-semibold text-foreground">{children}</p>
      {hint && <p className="text-[11px] leading-4 text-muted-foreground">{hint}</p>}
    </div>
  );
}

/* ─────────────────────────── illustrations ─────────────────────────── */

const bar = "h-1.5 rounded-full bg-muted-foreground/25";

function AccordionArt() {
  return (
    <div className="space-y-1 p-2.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i}>
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "size-2.5 rounded-sm",
                i === 0 ? "bg-primary" : "bg-muted-foreground/35",
              )}
            />
            <span className={cn(bar, "flex-1", i === 0 && "bg-foreground/35")} />
            <span className="size-1.5 rounded-full bg-muted-foreground/40" />
          </div>
          {i === 0 && (
            <div className="ms-1 mt-1 space-y-1 border-s border-primary/40 ps-2">
              <span className={cn(bar, "block w-4/5")} />
              <span className={cn(bar, "block w-3/5 bg-primary/40")} />
              <span className={cn(bar, "block w-2/3")} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ExplorerArt() {
  return (
    <div className="flex items-center gap-2 p-2.5" aria-hidden>
      <div className="grid flex-1 grid-cols-2 gap-1">
        {["bg-lime-500/60", "bg-amber-500/60", "bg-cyan-500/60", "bg-violet-500/60"].map((c) => (
          <span key={c} className={cn("h-5 rounded-md", c)} />
        ))}
      </div>
      <span className="text-[10px] text-muted-foreground rtl:-scale-x-100">→</span>
      <div className="flex-1 space-y-1">
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-full border border-muted-foreground/40" />
          <span className="h-2 flex-1 rounded-full bg-lime-500/50" />
        </span>
        <span className={cn(bar, "block w-4/5")} />
        <span className={cn(bar, "block w-3/5")} />
      </div>
    </div>
  );
}

function FocusArt() {
  return (
    <div className="space-y-1.5 p-2.5" aria-hidden>
      <div className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm bg-muted-foreground/35" />
        <span className={cn(bar, "w-1/3")} />
      </div>
      <div className="rounded-md border border-primary/40 bg-primary/10 p-1.5">
        <div className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-primary" />
          <span className="h-1.5 w-1/2 rounded-full bg-primary/50" />
        </div>
        <div className="mt-1 space-y-1 ps-4">
          <span className={cn(bar, "block w-3/4")} />
          <span className={cn(bar, "block w-1/2")} />
        </div>
      </div>
    </div>
  );
}

/** A real miniature of the sidebar surface, painted by the same CSS. */
function SurfaceSwatch({ surface }: { surface: SidebarSurface }) {
  const props = sidebarSurfaceProps(surface);
  const tone = surface === "brand" ? SIDEBAR_TONES.onBrand : null;
  return (
    <div
      {...props}
      aria-hidden
      className={cn("vx-sidebar flex h-[70px] gap-1.5 bg-sidebar p-2", props.className)}
    >
      <div className="flex flex-1 flex-col gap-1.5">
        {[SIDEBAR_TONES.lime, SIDEBAR_TONES.amber, SIDEBAR_TONES.cyan].map((t, i) => (
          <div
            key={i}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-1 py-0.5",
              i === 1 && (tone ?? t).row,
            )}
          >
            <span className={cn("size-3 rounded", (tone ?? t).box)} />
            <span
              className={cn(
                "h-1.5 flex-1 rounded-full",
                i === 1 ? "bg-foreground/60" : "bg-muted-foreground/40",
              )}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────────────────────── preview ───────────────────────────── */

function SidebarPreview({
  preferences,
  groups,
  modules,
  selectedKey,
  isAr,
}: {
  preferences: SidebarPreferences;
  groups: SidebarViewGroup[];
  modules: SidebarViewGroup[];
  selectedKey: string | null;
  isAr: boolean;
}) {
  const surface = sidebarSurfaceProps(preferences.surface);
  const compact = preferences.density === "compact";
  const shape = preferences.iconShape === "circle" ? "rounded-full" : "rounded-lg";
  const firstOpen = groups.find((g) => g.key !== "command_center")?.key ?? groups[0]?.key ?? null;
  const explorerModule =
    preferences.layout === "explorer" ? (modules.find((g) => g.key === selectedKey) ?? null) : null;

  const row = (group: SidebarViewGroup, open: boolean) => {
    const tone = getSidebarTone(group.styleCategory, group.key, preferences);
    const Icon = routeIcon(group.iconId);
    return (
      <div key={group.key}>
        <div
          className={cn("flex items-center gap-2 rounded-lg px-1.5", compact ? "py-1" : "py-1.5")}
        >
          <span className={cn("grid size-6 shrink-0 place-items-center", shape, tone.box)}>
            <Icon className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-foreground/90">
            {groupTitle(group, isAr)}
          </span>
          {preferences.showCounts && (
            <span className="rounded-full bg-sidebar-accent px-1.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
              {group.entries.length}
            </span>
          )}
        </div>
        {open && (
          <ul className="ms-[17px] space-y-0.5 border-s border-sidebar-border py-0.5 ps-1.5">
            {group.entries.slice(0, 4).map((entry, i) => {
              const EntryIcon = routeIcon(entry.id);
              return (
                <li
                  key={entry.id}
                  className={cn(
                    "relative flex items-center gap-2 rounded-md px-1.5 text-[11.5px]",
                    compact ? "py-0.5" : "py-1",
                    i === 0
                      ? cn(tone.row, "font-semibold text-foreground")
                      : "text-muted-foreground",
                  )}
                >
                  {i === 0 && (
                    <span
                      className={cn("absolute inset-y-1 start-0 w-[2px] rounded-full", tone.bar)}
                    />
                  )}
                  <span
                    className={cn(
                      "grid size-5 shrink-0 place-items-center",
                      shape,
                      i === 0 ? tone.boxActive : tone.box,
                    )}
                  >
                    <EntryIcon className="size-3" />
                  </span>
                  <span className="truncate">{isAr ? entry.titleAr : entry.titleEn}</span>
                </li>
              );
            })}
            {group.entries.length > 4 && (
              <li className="px-1.5 text-[10.5px] text-muted-foreground">
                {isAr ? `+${group.entries.length - 4} أخرى` : `+${group.entries.length - 4} more`}
              </li>
            )}
          </ul>
        )}
      </div>
    );
  };

  let content: ReactNode;
  if (preferences.layout === "explorer") {
    content = explorerModule ? (
      <>
        <div
          className={cn(
            "mb-1.5 flex items-center gap-2 rounded-xl border border-sidebar-border bg-gradient-to-b to-transparent p-1.5",
            getSidebarTone(explorerModule.styleCategory, explorerModule.key, preferences).glow,
          )}
        >
          <span className="grid size-6 place-items-center rounded-full border border-sidebar-border text-[10px] text-foreground/80 rtl:-scale-x-100">
            ‹
          </span>
          <span className="truncate text-[12px] font-bold text-foreground">
            {groupTitle(explorerModule, isAr)}
          </span>
        </div>
        {row(explorerModule, true)}
      </>
    ) : (
      modules.map((group) => {
        const tone = getSidebarTone(group.styleCategory, group.key, preferences);
        const Icon = routeIcon(group.iconId);
        return (
          <div key={group.key} className="flex items-center gap-2 rounded-lg px-1.5 py-1.5">
            <span className={cn("grid size-7 shrink-0 place-items-center", shape, tone.box)}>
              <Icon className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-semibold text-foreground">
                {groupTitle(group, isAr)}
              </span>
              <span className="block truncate text-[10px] text-muted-foreground">
                {isAr ? group.summaryAr : group.summaryEn}
              </span>
            </span>
          </div>
        );
      })
    );
  } else {
    content = groups.map((group) =>
      row(
        group,
        preferences.layout === "focus"
          ? group.key !== "command_center"
          : preferences.defaultExpanded === "all"
            ? group.key === firstOpen || !preferences.singleExpand
            : preferences.defaultExpanded === "active" && group.key === firstOpen,
      ),
    );
  }

  return (
    <div
      {...surface}
      className={cn(
        "vx-sidebar overflow-hidden rounded-xl border border-border/60 bg-sidebar text-sidebar-foreground shadow-inner",
        surface.className,
      )}
    >
      <div className="flex h-10 items-center gap-2 border-b border-sidebar-border px-3">
        <img src="/vortex-erp-mark.png" alt="" className="size-5 object-contain" />
        <span className="text-xs font-extrabold text-foreground">فورتكس</span>
      </div>
      <div className="vx-sidebar-scroll custom-scrollbar max-h-[440px] space-y-0.5 overflow-y-auto p-2">
        {content}
      </div>
    </div>
  );
}

/* ───────────────────────────── section ───────────────────────────── */

export function SidebarNavigationSection({ canEdit = true, lang }: SidebarNavigationSectionProps) {
  const { user } = useAuth();
  const { lang: currentLang } = useI18n();
  const isAr = (lang ?? currentLang) === "ar";
  const tr = (ar: string, en: string) => (isAr ? ar : en);
  const { preferences, update, toggleFavorite } = useSidebarPreferences(user?.id);
  const [savePulse, setSavePulse] = useState(0);
  const sections = useVisibleSidebarSections();

  const widthPresets = [
    { value: 232, label: tr("مدمجة", "Slim") },
    { value: SIDEBAR_WIDTH.default, label: tr("افتراضية", "Default") },
    { value: 304, label: tr("عريضة", "Wide") },
    { value: 352, label: tr("واسعة جدًا", "Extra wide") },
  ];

  const set = (change: Partial<SidebarPreferences>) => {
    if (!canEdit) return;
    update(change);
    setSavePulse((n) => n + 1);
  };

  const view = useMemo(
    () =>
      buildSidebarView(sections, {
        grouping: preferences.grouping,
        layout: preferences.layout,
        focusGroup: preferences.focusGroup,
        explorerGroup: preferences.explorerGroup,
      }),
    [sections, preferences],
  );
  const { dailySamples, activitySamples } = useMemo(() => {
    const samples = (grouping: SidebarGrouping) =>
      buildSidebarView(sections, { grouping, layout: "accordion" }).groups.filter(
        (g) => g.key !== "command_center",
      );
    return { dailySamples: samples("daily"), activitySamples: samples("activity") };
  }, [sections]);
  const accordionGroups = preferences.grouping === "daily" ? dailySamples : activitySamples;

  const entryById = useMemo(
    () => new Map(sections.flatMap((s) => s.entries).map((e) => [e.id, e])),
    [sections],
  );
  const favorites = preferences.favorites
    .map((id) => entryById.get(id))
    .filter((e): e is NonNullable<typeof e> => Boolean(e));

  const groupingLabel: Record<SidebarGrouping, string> = {
    daily: tr("مختصر يومي", "Daily shortcut"),
    activity: tr("حسب النشاط", "By activity"),
  };
  const layoutLabel: Record<SidebarLayout, string> = {
    accordion: tr("ستائر قابلة للطي", "Collapsible list"),
    explorer: tr("مستكشف الوحدات", "Module explorer"),
    focus: tr("تركيز على وحدة", "Focus on a module"),
  };

  const chips = (groups: SidebarViewGroup[]) => (
    <div className="flex flex-wrap gap-1">
      {groups.slice(0, 5).map((group) => {
        const tone = getSidebarTone(group.styleCategory, group.key, {
          ...preferences,
          surface: "default",
        });
        return (
          <span
            key={group.key}
            className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-background px-1.5 py-0.5 text-[10.5px] font-medium text-foreground/80"
          >
            <span className={cn("size-1.5 rounded-full", tone.dot)} />
            {groupTitle(group, isAr)}
          </span>
        );
      })}
      {groups.length > 5 && (
        <span className="px-1 text-[10.5px] text-muted-foreground">+{groups.length - 5}</span>
      )}
    </div>
  );

  const surfaces: Array<{ value: SidebarSurface; label: string; hint: string }> = [
    {
      value: "default",
      label: tr("افتراضي", "Default"),
      hint: tr("حسب الوضع الفاتح/الداكن", "Follows light/dark"),
    },
    {
      value: "tinted",
      label: tr("لمسة لونية", "Tinted"),
      hint: tr("ظل خفيف من لون النظام", "A hint of the theme colour"),
    },
    {
      value: "brand",
      label: tr("بلون النظام", "Theme colour"),
      hint: tr("القائمة كاملة بلون الثيم", "Fully in the theme colour"),
    },
    {
      value: "midnight",
      label: tr("ليلي أنيق", "Midnight"),
      hint: tr("داكنة دائمًا بلمعة لونية", "Always dark with a glow"),
    },
  ];

  return (
    <div className="flex flex-col gap-3" dir={isAr ? "rtl" : "ltr"}>
      {!canEdit && (
        <SettingsReadOnlyNote>
          {tr(
            "عرض فقط — لا تملك صلاحية تعديل هذه الإعدادات.",
            "View only — you cannot change these settings.",
          )}
        </SettingsReadOnlyNote>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <SettingsStat
          tone="primary"
          icon={<Layers />}
          label={tr("طريقة التجميع", "Grouping")}
          value={groupingLabel[preferences.grouping]}
        />
        <SettingsStat
          tone="info"
          icon={<PanelsTopLeft />}
          label={tr("شكل القائمة", "Layout")}
          value={layoutLabel[preferences.layout]}
        />
        <SettingsStat
          tone="success"
          icon={<LayoutGrid />}
          label={tr("الأقسام الظاهرة", "Visible sections")}
          value={view.modules.length}
        />
        <SettingsStat
          tone="warning"
          icon={<Star />}
          label={tr("الشاشات المفضلة", "Favourite screens")}
          value={favorites.length}
        />
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-3">
          {/* 1. Grouping */}
          <SettingsPanel
            icon={<Layers />}
            title={tr("طريقة تجميع الشاشات", "How screens are grouped")}
            description={tr(
              "ماذا يحتوي كل قسم في القائمة. لا يغيّر الصلاحيات؛ تظهر الشاشات المسموح بها فقط.",
              "What each section contains. Permissions are unchanged; only allowed screens appear.",
            )}
            meta={<AutoSaveBadge lang={isAr ? "ar" : "en"} trigger={savePulse} />}
            bodyClassName="space-y-2.5 p-3"
          >
            <div
              role="radiogroup"
              aria-label={tr("طريقة التجميع", "Grouping")}
              className="grid gap-2 sm:grid-cols-2"
            >
              <OptionCard
                selected={preferences.grouping === "daily"}
                disabled={!canEdit}
                onSelect={() => set({ grouping: "daily" })}
                title={groupingLabel.daily}
                description={tr(
                  "الشاشات التي تُستخدم معًا في مكان واحد: المبيعات مع العملاء والتحصيل، والمشتريات مع الموردين والصرف. الأصناف والكتالوج قسم مستقل دائمًا.",
                  "Screens used together live together: sales with customers and collections, purchases with suppliers and payments. Items & catalogue always has its own section.",
                )}
                footer={chips(dailySamples)}
              />
              <OptionCard
                selected={preferences.grouping === "activity"}
                disabled={!canEdit}
                onSelect={() => set({ grouping: "activity" })}
                title={groupingLabel.activity}
                description={tr(
                  "كل نشاط في قسم مستقل: المبيعات، العملاء، المشتريات، الموردون، المخزون والجرد، الأصناف والكتالوج… مناسب للأدوار المتخصصة.",
                  "Every activity on its own: sales, customers, purchases, suppliers, stock, catalogue… Best for specialised roles.",
                )}
                footer={chips(activitySamples)}
              />
            </div>
          </SettingsPanel>

          {/* 2. Layout */}
          <SettingsPanel
            icon={<PanelsTopLeft />}
            tone="info"
            title={tr("شكل القائمة", "Sidebar layout")}
            description={tr("كيف تُعرض الأقسام وتُفتح.", "How sections are shown and opened.")}
            bodyClassName="space-y-3 p-3"
          >
            <div
              role="radiogroup"
              aria-label={tr("شكل القائمة", "Layout")}
              className="grid gap-2 sm:grid-cols-3"
            >
              <OptionCard
                selected={preferences.layout === "accordion"}
                disabled={!canEdit}
                onSelect={() => set({ layout: "accordion" })}
                title={layoutLabel.accordion}
                description={tr(
                  "كل الأقسام في قائمة واحدة، يُفتح ويُطوى كل قسم كالستارة.",
                  "All sections in one list; each opens and folds.",
                )}
                illustration={<AccordionArt />}
              />
              <OptionCard
                selected={preferences.layout === "explorer"}
                disabled={!canEdit}
                onSelect={() => set({ layout: "explorer", explorerGroup: null })}
                title={layoutLabel.explorer}
                description={tr(
                  "قائمة بالوحدات؛ تدخل وحدة فتظهر شاشاتها وحدها مع زر رجوع.",
                  "A list of modules; open one to see only its screens.",
                )}
                illustration={<ExplorerArt />}
              />
              <OptionCard
                selected={preferences.layout === "focus"}
                disabled={!canEdit}
                onSelect={() => set({ layout: "focus" })}
                title={layoutLabel.focus}
                description={tr(
                  "الرئيسية ووحدة عملك فقط، مع تبديل سريع بين الوحدات.",
                  "Home and your module only, with a quick switcher.",
                )}
                illustration={<FocusArt />}
              />
            </div>

            {preferences.layout === "accordion" && (
              <div className="grid gap-3 rounded-xl border border-border/50 bg-muted/20 p-2.5 md:grid-cols-2">
                <div>
                  <FieldLabel
                    hint={tr("عند فتح القائمة لأول مرة.", "When the sidebar first opens.")}
                  >
                    {tr("الأقسام المفتوحة افتراضيًا", "Expanded by default")}
                  </FieldLabel>
                  <Segmented
                    label={tr("الأقسام المفتوحة افتراضيًا", "Expanded by default")}
                    value={preferences.defaultExpanded}
                    disabled={!canEdit}
                    onChange={(value) => set({ defaultExpanded: value })}
                    options={[
                      { value: "active", label: tr("القسم الحالي", "Current") },
                      { value: "all", label: tr("الكل", "All") },
                      { value: "none", label: tr("مطوية", "Folded") },
                    ]}
                  />
                </div>
                <SettingsSwitchRow
                  id="sidebar-single-expand"
                  icon={<ListTree />}
                  tone="primary"
                  label={tr("قسم واحد مفتوح في كل مرة", "One section open at a time")}
                  hint={tr(
                    "فتح قسم يطوي البقية تلقائيًا لقائمة أقصر.",
                    "Opening a section folds the others.",
                  )}
                  checked={preferences.singleExpand}
                  disabled={!canEdit}
                  onChange={(checked) => set({ singleExpand: checked })}
                />
              </div>
            )}

            {preferences.layout === "explorer" && (
              <div className="rounded-xl border border-border/50 bg-muted/20 p-1.5">
                <SettingsSwitchRow
                  id="sidebar-module-switcher"
                  icon={<Columns3 />}
                  tone="primary"
                  label={tr("شريط التنقل السريع بين الوحدات", "Quick module switcher")}
                  hint={tr(
                    "أيقونات الوحدات أعلى القائمة للانتقال دون الرجوع للقائمة الرئيسية.",
                    "Module icons on top to jump without going back.",
                  )}
                  checked={preferences.showModuleSwitcher}
                  disabled={!canEdit}
                  onChange={(checked) => set({ showModuleSwitcher: checked })}
                />
              </div>
            )}

            {preferences.layout === "focus" && (
              <div className="rounded-xl border border-border/50 bg-muted/20 p-2.5">
                <FieldLabel
                  hint={tr(
                    "يمكن تغييرها أيضًا من أعلى القائمة الجانبية.",
                    "You can also switch it from the top of the sidebar.",
                  )}
                >
                  {tr("الوحدة المركّز عليها", "Focused module")}
                </FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  {view.modules
                    .filter((g) => g.key !== "command_center")
                    .map((group) => {
                      const tone = getSidebarTone(group.styleCategory, group.key, {
                        ...preferences,
                        surface: "default",
                      });
                      const Icon = routeIcon(group.iconId);
                      const selected = view.selectedKey === group.key;
                      return (
                        <button
                          key={group.key}
                          type="button"
                          disabled={!canEdit}
                          aria-pressed={selected}
                          onClick={() => set({ focusGroup: group.key })}
                          className={cn(
                            "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-semibold transition-colors disabled:opacity-60",
                            selected
                              ? "border-primary/50 bg-primary/10 text-foreground"
                              : "border-border/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                          )}
                        >
                          <span
                            className={cn("grid size-5 place-items-center rounded-full", tone.box)}
                          >
                            <Icon className="size-3" />
                          </span>
                          {groupTitle(group, isAr)}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </SettingsPanel>

          {/* 3. Look */}
          <SettingsPanel
            icon={<Palette />}
            tone="warning"
            title={tr("الألوان والمظهر", "Colours & look")}
            description={tr(
              "لون القائمة والأيقونات وكثافة العرض.",
              "Sidebar colour, icons and density.",
            )}
            bodyClassName="space-y-3 p-3"
          >
            <div>
              <FieldLabel
                hint={tr(
                  "تتبع لون الثيم الذي تختاره من المظهر أو زر الألوان في الرأس.",
                  "Follows the theme colour you pick in Appearance or the header.",
                )}
              >
                {tr("خلفية القائمة", "Sidebar background")}
              </FieldLabel>
              <div
                role="radiogroup"
                aria-label={tr("خلفية القائمة", "Sidebar background")}
                className="grid grid-cols-2 gap-2 md:grid-cols-4"
              >
                {surfaces.map((option) => {
                  const selected = preferences.surface === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={!canEdit}
                      onClick={() => set({ surface: option.value })}
                      className={cn(
                        "overflow-hidden rounded-xl border text-start transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-60",
                        selected
                          ? "border-primary/60 ring-1 ring-primary/25"
                          : "border-border/60 hover:border-border",
                      )}
                    >
                      <SurfaceSwatch surface={option.value} />
                      <div className="flex items-center gap-1.5 border-t border-border/50 bg-card px-2 py-1.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12px] font-semibold text-foreground">
                            {option.label}
                          </p>
                          <p className="truncate text-[10.5px] text-muted-foreground">
                            {option.hint}
                          </p>
                        </div>
                        {selected && <Check className="size-3.5 shrink-0 text-primary" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <FieldLabel>{tr("ألوان الأيقونات", "Icon colours")}</FieldLabel>
                <Segmented
                  label={tr("ألوان الأيقونات", "Icon colours")}
                  value={preferences.iconColorMode}
                  disabled={!canEdit || preferences.surface === "brand"}
                  onChange={(value) => set({ iconColorMode: value })}
                  options={[
                    { value: "activity", label: tr("حسب القسم", "By section") },
                    { value: "system", label: tr("لون النظام", "Theme") },
                    { value: "custom", label: tr("مخصصة", "Custom") },
                  ]}
                />
              </div>
              <div>
                <FieldLabel>{tr("شكل الأيقونات", "Icon shape")}</FieldLabel>
                <Segmented
                  label={tr("شكل الأيقونات", "Icon shape")}
                  value={preferences.iconShape}
                  disabled={!canEdit}
                  onChange={(value) => set({ iconShape: value })}
                  options={[
                    {
                      value: "rounded",
                      label: tr("مربعة ناعمة", "Rounded"),
                      icon: <span className="size-3 rounded-[3px] bg-current opacity-60" />,
                    },
                    {
                      value: "circle",
                      label: tr("دائرية", "Circle"),
                      icon: <span className="size-3 rounded-full bg-current opacity-60" />,
                    },
                  ]}
                />
              </div>
              <div>
                <FieldLabel>{tr("كثافة العرض", "Density")}</FieldLabel>
                <Segmented
                  label={tr("كثافة العرض", "Density")}
                  value={preferences.density}
                  disabled={!canEdit}
                  onChange={(value) => set({ density: value })}
                  options={[
                    { value: "comfortable", label: tr("مريحة", "Comfortable") },
                    { value: "compact", label: tr("مضغوطة", "Compact") },
                  ]}
                />
              </div>
            </div>
            <div className="grid gap-3 rounded-xl border border-border/50 bg-muted/20 p-2.5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <div>
                <FieldLabel
                  hint={tr(
                    "أو اسحب حافة القائمة مباشرة على سطح المكتب؛ نقرتان على الحافة تعيدها للعرض الافتراضي.",
                    "Or drag the sidebar edge on desktop; double-click the edge to reset.",
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <MoveHorizontal className="size-3.5 text-primary" />
                    {tr("عرض القائمة", "Sidebar width")}
                    <span className="ms-auto rounded-md bg-card px-1.5 text-[10.5px] font-bold tabular-nums text-muted-foreground ring-1 ring-border/60">
                      {preferences.width}px
                    </span>
                  </span>
                </FieldLabel>
                <div className="flex items-center gap-2.5 px-0.5">
                  <span className="text-[10.5px] text-muted-foreground">
                    {tr("أضيق", "Narrow")}
                  </span>
                  <input
                    type="range"
                    dir="ltr"
                    min={SIDEBAR_WIDTH.min}
                    max={SIDEBAR_WIDTH.max}
                    step={8}
                    value={preferences.width}
                    disabled={!canEdit}
                    aria-label={tr("عرض القائمة", "Sidebar width")}
                    onChange={(event) =>
                      set({ width: clampSidebarWidth(Number(event.target.value)) })
                    }
                    className={cn(
                      "h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-border accent-primary disabled:opacity-60",
                      isAr && "-scale-x-100",
                    )}
                  />
                  <span className="text-[10.5px] text-muted-foreground">{tr("أعرض", "Wide")}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {widthPresets.map((preset) => {
                    const selected = preferences.width === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        disabled={!canEdit}
                        aria-pressed={selected}
                        onClick={() => set({ width: preset.value })}
                        className={cn(
                          "rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-60",
                          selected
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "bg-card text-muted-foreground ring-1 ring-border/60 hover:text-foreground",
                        )}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <FieldLabel
                  hint={tr("كيف تظهر أسماء الشاشات الطويلة.", "How long screen names are shown.")}
                >
                  {tr("النصوص الطويلة", "Long labels")}
                </FieldLabel>
                <Segmented
                  label={tr("النصوص الطويلة", "Long labels")}
                  value={preferences.labelOverflow}
                  disabled={!canEdit}
                  onChange={(value) => set({ labelOverflow: value })}
                  options={[
                    { value: "wrap", label: tr("سطران كاملان", "Two lines") },
                    { value: "truncate", label: tr("سطر مختصر", "One line") },
                  ]}
                />
                <p className="mt-1.5 px-0.5 text-[10.5px] leading-4 text-muted-foreground">
                  {preferences.labelOverflow === "wrap"
                    ? tr(
                        "يلتف الاسم الطويل على سطرين بدل أن يُقص.",
                        "A long name wraps onto two lines instead of being cut.",
                      )
                    : tr(
                        "سطر واحد مرتب، والاسم الكامل يظهر عند مرور المؤشر.",
                        "One tidy line; the full name shows on hover.",
                      )}
                </p>
              </div>
            </div>

            {preferences.surface === "brand" && (
              <p className="flex items-center gap-1.5 rounded-lg bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                <Sparkles className="size-3.5 shrink-0 text-primary" />
                {tr(
                  "في خلفية «بلون النظام» تظهر الأيقونات بالأبيض لتبقى واضحة.",
                  "On the theme-colour background icons turn white to stay readable.",
                )}
              </p>
            )}

            {preferences.iconColorMode === "custom" && preferences.surface !== "brand" && (
              <div className="rounded-xl border border-border/50 bg-muted/20 p-2">
                <FieldLabel
                  hint={tr("اضغط على لون القسم لتغييره.", "Tap a section's colour to change it.")}
                >
                  {tr("لون كل قسم", "Colour per section")}
                </FieldLabel>
                <div className="grid gap-1 sm:grid-cols-2">
                  {accordionGroups.map((group) => {
                    const tone = getSidebarTone(group.styleCategory, group.key, preferences);
                    const Icon = routeIcon(group.iconId);
                    const current =
                      preferences.customIconColors[group.key] ??
                      SIDEBAR_CATEGORY_TONE[group.styleCategory];
                    return (
                      <div
                        key={group.key}
                        className="flex items-center gap-2 rounded-lg bg-card px-2 py-1.5"
                      >
                        <span
                          className={cn(
                            "grid size-7 shrink-0 place-items-center rounded-lg",
                            tone.box,
                          )}
                        >
                          <Icon className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold">
                          {groupTitle(group, isAr)}
                        </span>
                        <Popover>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              disabled={!canEdit}
                              aria-label={tr("تغيير اللون", "Change colour")}
                              className={cn(
                                "size-6 shrink-0 rounded-full ring-2 ring-background ring-offset-1 ring-offset-border",
                                tone.dot,
                              )}
                            />
                          </PopoverTrigger>
                          <PopoverContent align="end" className="w-56 p-2">
                            <div className="grid grid-cols-6 gap-1.5">
                              {SIDEBAR_TONE_NAMES.map((name) => (
                                <button
                                  key={name}
                                  type="button"
                                  aria-label={name}
                                  aria-pressed={current === name}
                                  onClick={() =>
                                    set({
                                      customIconColors: {
                                        ...preferences.customIconColors,
                                        [group.key]: name,
                                      },
                                    })
                                  }
                                  className={cn(
                                    "grid size-7 place-items-center rounded-full text-white",
                                    SIDEBAR_TONES[name].dot,
                                  )}
                                >
                                  {current === name && <Check className="size-3.5" />}
                                </button>
                              ))}
                            </div>
                          </PopoverContent>
                        </Popover>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </SettingsPanel>

          {/* 4. Shortcuts */}
          <SettingsPanel
            icon={<Star />}
            tone="success"
            title={tr("الاختصارات", "Shortcuts")}
            description={tr(
              "أضف أي شاشة للمفضلة بالنجمة بجانبها في القائمة الجانبية.",
              "Star any screen in the sidebar to pin it to favourites.",
            )}
            bodyClassName="space-y-1 p-2"
          >
            <SettingsSwitchRow
              id="sidebar-show-favorites"
              icon={<Star />}
              tone="warning"
              label={tr("إظهار المفضلة أعلى القائمة", "Show favourites on top")}
              checked={preferences.showFavorites}
              disabled={!canEdit}
              onChange={(checked) => set({ showFavorites: checked })}
            />
            <SettingsSwitchRow
              id="sidebar-show-recent"
              icon={<RotateCcw />}
              tone="info"
              label={tr("إظهار آخر الصفحات المفتوحة", "Show recently opened screens")}
              checked={preferences.showRecent}
              disabled={!canEdit}
              onChange={(checked) => set({ showRecent: checked })}
            />
            <SettingsSwitchRow
              id="sidebar-show-counts"
              icon={<Eye />}
              tone="neutral"
              label={tr("إظهار عدد الشاشات بجانب كل قسم", "Show screen count per section")}
              checked={preferences.showCounts}
              disabled={!canEdit}
              onChange={(checked) => set({ showCounts: checked })}
            />
            {favorites.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1.5 border-t border-border/50 px-1 pt-2">
                {favorites.map((entry) => {
                  const Icon = routeIcon(entry.id);
                  return (
                    <span
                      key={entry.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card py-0.5 ps-1 pe-1 text-[11.5px] font-medium"
                    >
                      <span className="grid size-5 place-items-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
                        <Icon className="size-3" />
                      </span>
                      {isAr ? entry.titleAr : entry.titleEn}
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          toggleFavorite(entry.id);
                          setSavePulse((n) => n + 1);
                        }}
                        aria-label={tr("إزالة من المفضلة", "Remove from favourites")}
                        className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </SettingsPanel>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-card px-3 py-2">
            <p className="text-[11px] text-muted-foreground">
              {tr(
                "تُحفظ التفضيلات لكل مستخدم على هذا الجهاز. تظهر الشاشات حسب الصلاحيات والوحدات المفعّلة.",
                "Saved per user on this device. Screens follow permissions and enabled modules.",
              )}
            </p>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                update(resetSidebarAppearance);
                setSavePulse((n) => n + 1);
              }}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-border/70 px-3 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
            >
              <RotateCcw className="size-3.5" />
              {tr("استعادة الافتراضي", "Restore defaults")}
            </button>
          </div>
        </div>

        {/* Live preview */}
        <SettingsPanel
          icon={<Eye />}
          tone="neutral"
          title={tr("معاينة مباشرة", "Live preview")}
          meta={
            <span className="inline-flex items-center gap-1 rounded-full bg-tone-neutral px-2 py-0.5 text-[10.5px] font-semibold text-tone-neutral-fg">
              {preferences.layout === "focus" ? (
                <Crosshair className="size-3" />
              ) : (
                <LayoutGrid className="size-3" />
              )}
              {screensLabel(
                view.modules.reduce((n, g) => n + g.entries.length, 0),
                isAr,
              )}
            </span>
          }
          className="lg:sticky lg:top-3"
          bodyClassName="p-2.5"
        >
          <SidebarPreview
            preferences={preferences}
            groups={view.groups}
            modules={view.modules}
            selectedKey={view.selectedKey}
            isAr={isAr}
          />
        </SettingsPanel>
      </div>
    </div>
  );
}
