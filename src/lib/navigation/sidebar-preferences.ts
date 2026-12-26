import { useCallback, useEffect, useState } from "react";
import type { SidebarGrouping, SidebarLayout, SidebarViewMode } from "./sidebar-views";

const STORAGE_PREFIX = "vortex_sidebar_preferences_v1:";
const VALID_LEGACY_MODES = new Set<SidebarViewMode>(["daily", "activity", "focus", "explorer"]);
const VALID_GROUPINGS = new Set<SidebarGrouping>(["daily", "activity"]);
const VALID_LAYOUTS = new Set<SidebarLayout>(["accordion", "explorer", "focus"]);
const VALID_ICON_SHAPES = new Set(["rounded", "circle"]);
const VALID_ICON_COLOR_MODES = new Set(["system", "activity", "custom"]);
const VALID_SURFACES = new Set(["default", "tinted", "brand", "midnight"]);
const VALID_DENSITIES = new Set(["comfortable", "compact"]);
/**
 * إصدار الإعدادات الافتراضية. عند رفعه تُطبَّق الافتراضيات الجديدة لطريقة
 * التجميع وشكل الأيقونات و«قسم واحد مفتوح» مرة واحدة على التفضيلات المحفوظة
 * سابقًا، لأن التفضيلات تُحفظ كاملة عند أول تنقل فلا يمكن تمييز القيمة
 * الافتراضية القديمة عن اختيار المستخدم. بعد ذلك يبقى أي تغيير يجريه المستخدم.
 */
export const SIDEBAR_DEFAULTS_VERSION = 2;

/**
 * خلفية القائمة الجانبية:
 *  - default  : لون السطح الافتراضي للثيم (فاتح/داكن).
 *  - tinted   : لمسة خفيفة من لون النظام.
 *  - brand    : القائمة كاملة بلون النظام (مثلاً أزرق) مع نص فاتح.
 *  - midnight : قائمة داكنة أنيقة حتى في الوضع الفاتح.
 */
export type SidebarSurface = "default" | "tinted" | "brand" | "midnight";
export type SidebarDensity = "comfortable" | "compact";
/** Long labels: up to two lines (wrap) or one line with a hover hint (truncate). */
export type SidebarLabelOverflow = "wrap" | "truncate";

/** Desktop sidebar width limits in px (the icon rail is a separate, fixed 72px). */
export const SIDEBAR_WIDTH = { min: 224, max: 400, default: 256, rail: 72 } as const;

export function clampSidebarWidth(value: number) {
  if (!Number.isFinite(value)) return SIDEBAR_WIDTH.default;
  return Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, value)));
}

export interface SidebarPreferences {
  grouping: SidebarGrouping;
  layout: SidebarLayout;
  focusGroup: string;
  explorerGroup: string | null;
  favorites: string[];
  recentIds: string[];
  collapsedSections: Record<string, boolean>;
  iconShape: "rounded" | "circle";
  iconColorMode: "system" | "activity" | "custom";
  customIconColors: Record<string, string>;
  showFavorites: boolean;
  showRecent: boolean;
  defaultExpanded: "active" | "all" | "none";
  /** Accordion: opening one section closes the others. */
  singleExpand: boolean;
  /** Screen count next to each section title. */
  showCounts: boolean;
  /** Explorer: the row of module icons for jumping between modules. */
  showModuleSwitcher: boolean;
  surface: SidebarSurface;
  density: SidebarDensity;
  /** Desktop width in px, changed by dragging the sidebar edge or from settings. */
  width: number;
  labelOverflow: SidebarLabelOverflow;
  /** Version of the defaults this record was saved against. */
  defaultsVersion?: number;
}

export const DEFAULT_SIDEBAR_PREFERENCES: SidebarPreferences = {
  grouping: "activity",
  layout: "accordion",
  focusGroup: "sales_customers",
  explorerGroup: null,
  favorites: [],
  recentIds: [],
  collapsedSections: {},
  iconShape: "circle",
  iconColorMode: "activity",
  customIconColors: {},
  showFavorites: true,
  showRecent: true,
  defaultExpanded: "active",
  singleExpand: true,
  showCounts: true,
  showModuleSwitcher: true,
  surface: "default",
  density: "comfortable",
  width: SIDEBAR_WIDTH.default,
  labelOverflow: "wrap",
  defaultsVersion: SIDEBAR_DEFAULTS_VERSION,
};

/** Settings the user can restore without losing favourites and history. */
export function resetSidebarAppearance(current: SidebarPreferences): SidebarPreferences {
  return {
    ...DEFAULT_SIDEBAR_PREFERENCES,
    favorites: current.favorites,
    recentIds: current.recentIds,
  };
}

function storageKey(userId?: string | null) {
  return `${STORAGE_PREFIX}${userId ?? "anon"}`;
}

/**
 * v1 stored one `mode` that mixed grouping with layout. Map it onto the two
 * independent choices so nobody loses their setup after the update.
 */
function legacyModeToView(mode: SidebarViewMode): Pick<SidebarPreferences, "grouping" | "layout"> {
  switch (mode) {
    case "daily":
      return { grouping: "daily", layout: "accordion" };
    case "activity":
      return { grouping: "activity", layout: "accordion" };
    case "focus":
      return { grouping: "activity", layout: "focus" };
    case "explorer":
      return { grouping: "activity", layout: "explorer" };
  }
}

const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);

export function parseSidebarPreferences(raw: string | null): SidebarPreferences {
  if (!raw) return { ...DEFAULT_SIDEBAR_PREFERENCES };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return { ...DEFAULT_SIDEBAR_PREFERENCES };
    }
    const value = parsed as Record<string, unknown>;
    const D = DEFAULT_SIDEBAR_PREFERENCES;
    const collapsedSections: Record<string, boolean> = {};
    const customIconColors: Record<string, string> = {};
    if (typeof value.collapsedSections === "object" && value.collapsedSections !== null) {
      for (const [key, open] of Object.entries(value.collapsedSections)) {
        if (typeof open === "boolean") collapsedSections[key] = open;
      }
    }
    if (typeof value.customIconColors === "object" && value.customIconColors !== null) {
      for (const [key, color] of Object.entries(value.customIconColors)) {
        if (typeof color === "string" && /^[a-z]+$/.test(color)) customIconColors[key] = color;
      }
    }
    const legacy = VALID_LEGACY_MODES.has(value.mode as SidebarViewMode)
      ? legacyModeToView(value.mode as SidebarViewMode)
      : null;
    // سجل محفوظ قبل الافتراضيات الحالية: طبّق الافتراضيات الجديدة مرة واحدة.
    const outdated = value.defaultsVersion !== SIDEBAR_DEFAULTS_VERSION;
    return {
      grouping: outdated
        ? D.grouping
        : VALID_GROUPINGS.has(value.grouping as SidebarGrouping)
          ? (value.grouping as SidebarGrouping)
          : (legacy?.grouping ?? D.grouping),
      layout: VALID_LAYOUTS.has(value.layout as SidebarLayout)
        ? (value.layout as SidebarLayout)
        : (legacy?.layout ?? D.layout),
      focusGroup: typeof value.focusGroup === "string" ? value.focusGroup : D.focusGroup,
      explorerGroup: typeof value.explorerGroup === "string" ? value.explorerGroup : null,
      favorites: uniqueStrings(value.favorites).slice(0, 12),
      recentIds: uniqueStrings(value.recentIds).slice(0, 5),
      collapsedSections,
      iconShape: outdated
        ? D.iconShape
        : VALID_ICON_SHAPES.has(value.iconShape as string)
          ? (value.iconShape as "rounded" | "circle")
          : D.iconShape,
      iconColorMode: VALID_ICON_COLOR_MODES.has(value.iconColorMode as string)
        ? (value.iconColorMode as "system" | "activity" | "custom")
        : D.iconColorMode,
      customIconColors,
      showFavorites: bool(value.showFavorites, D.showFavorites),
      showRecent: bool(value.showRecent, D.showRecent),
      defaultExpanded: ["active", "all", "none"].includes(value.defaultExpanded as string)
        ? (value.defaultExpanded as "active" | "all" | "none")
        : D.defaultExpanded,
      singleExpand: outdated ? D.singleExpand : bool(value.singleExpand, D.singleExpand),
      showCounts: bool(value.showCounts, D.showCounts),
      showModuleSwitcher: bool(value.showModuleSwitcher, D.showModuleSwitcher),
      surface: VALID_SURFACES.has(value.surface as string)
        ? (value.surface as SidebarSurface)
        : D.surface,
      density: VALID_DENSITIES.has(value.density as string)
        ? (value.density as SidebarDensity)
        : D.density,
      width: typeof value.width === "number" ? clampSidebarWidth(value.width) : D.width,
      labelOverflow:
        value.labelOverflow === "truncate" || value.labelOverflow === "wrap"
          ? value.labelOverflow
          : D.labelOverflow,
      defaultsVersion: SIDEBAR_DEFAULTS_VERSION,
    };
  } catch {
    return { ...DEFAULT_SIDEBAR_PREFERENCES };
  }
}

function readSidebarPreferences(userId?: string | null): SidebarPreferences {
  if (typeof window === "undefined") return { ...DEFAULT_SIDEBAR_PREFERENCES };
  try {
    return parseSidebarPreferences(window.localStorage.getItem(storageKey(userId)));
  } catch {
    return { ...DEFAULT_SIDEBAR_PREFERENCES };
  }
}

function writeSidebarPreferences(
  userId: string | null | undefined,
  preferences: SidebarPreferences,
) {
  if (typeof window === "undefined") return;
  const key = storageKey(userId);
  try {
    window.localStorage.setItem(key, JSON.stringify(preferences));
  } catch {
    // Preferences remain available for the current session if storage is unavailable.
  }
  queueMicrotask(() => {
    window.dispatchEvent(
      new CustomEvent("vortex-sidebar-preferences-change", {
        detail: { key, preferences },
      }),
    );
  });
}

function uniqueStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === "string"))]
    : [];
}

export function useSidebarPreferences(userId?: string | null) {
  const [preferences, setPreferences] = useState(() => readSidebarPreferences(userId));

  useEffect(() => {
    setPreferences(readSidebarPreferences(userId));
  }, [userId]);

  useEffect(() => {
    const key = storageKey(userId);
    const syncFromSameTab = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; preferences: SidebarPreferences }>)
        .detail;
      if (detail?.key === key) setPreferences(detail.preferences);
    };
    const syncFromOtherTab = (event: StorageEvent) => {
      if (event.key === key) setPreferences(parseSidebarPreferences(event.newValue));
    };
    window.addEventListener("vortex-sidebar-preferences-change", syncFromSameTab);
    window.addEventListener("storage", syncFromOtherTab);
    return () => {
      window.removeEventListener("vortex-sidebar-preferences-change", syncFromSameTab);
      window.removeEventListener("storage", syncFromOtherTab);
    };
  }, [userId]);

  const update = useCallback(
    (
      change:
        | Partial<SidebarPreferences>
        | ((current: SidebarPreferences) => Partial<SidebarPreferences>),
    ) => {
      setPreferences((current) => {
        const next = {
          ...current,
          ...(typeof change === "function" ? change(current) : change),
        };
        writeSidebarPreferences(userId, next);
        return next;
      });
    },
    [userId],
  );

  const toggleFavorite = useCallback(
    (routeId: string) => {
      setPreferences((current) => {
        const favorites = current.favorites.includes(routeId)
          ? current.favorites.filter((id) => id !== routeId)
          : [...current.favorites, routeId].slice(-12);
        const next = { ...current, favorites };
        writeSidebarPreferences(userId, next);
        return next;
      });
    },
    [userId],
  );

  const recordRecent = useCallback(
    (routeId: string) => {
      setPreferences((current) => {
        // Already first: skip the write (and the cross-instance event) entirely.
        if (current.recentIds[0] === routeId) return current;
        const next = {
          ...current,
          recentIds: [routeId, ...current.recentIds.filter((id) => id !== routeId)].slice(0, 5),
        };
        writeSidebarPreferences(userId, next);
        return next;
      });
    },
    [userId],
  );

  return { preferences, update, toggleFavorite, recordRecent };
}
