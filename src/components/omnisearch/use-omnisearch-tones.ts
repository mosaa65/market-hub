/**
 * ألوان وأيقونات البحث الشامل = ألوان القائمة الجانبية نفسها.
 *
 * كل واجهة تأخذ لون مجموعتها في القائمة الجانبية (مع تفضيلات المستخدم: ألوان النظام،
 * ألوان حسب القسم، أو ألوانه المخصصة)، فيعرف المستخدم من اللون والأيقونة إلى أين سينتقل.
 * سطح «brand» للقائمة يرسم أيقونات بيضاء؛ لوحة البحث على سطح عادي فنستعمل ألوان الأقسام.
 */
import { useCallback, useMemo } from "react";
import { useAuth } from "@/lib/auth";
import {
  buildSidebarView,
  useSidebarPreferences,
  type RouteSearchEntry,
  type SidebarStyleKey,
  type SidebarViewGroup,
} from "@/lib/navigation";
import { useVisibleSidebarSections } from "@/components/navigation/use-visible-sidebar-sections";
import {
  SIDEBAR_CATEGORY_TONE,
  SIDEBAR_TONES,
  getSidebarTone,
  type SidebarTone,
} from "@/components/navigation/sidebar-theme";

export function useOmnisearchTones() {
  const { user } = useAuth();
  const { preferences } = useSidebarPreferences(user?.id);
  const sections = useVisibleSidebarSections();

  const groupByEntry = useMemo(() => {
    const map = new Map<string, SidebarViewGroup>();
    const groups = buildSidebarView(sections, {
      grouping: preferences.grouping,
      layout: "accordion",
    }).groups;
    for (const group of groups) for (const entry of group.entries) map.set(entry.id, group);
    return map;
  }, [sections, preferences.grouping]);

  const tonePrefs = useMemo(
    () => ({
      iconColorMode: preferences.iconColorMode,
      customIconColors: preferences.customIconColors,
      surface: preferences.surface === "brand" ? ("default" as const) : preferences.surface,
    }),
    [preferences.iconColorMode, preferences.customIconColors, preferences.surface],
  );

  const toneFor = useCallback(
    (entry: Pick<RouteSearchEntry, "id" | "category"> | undefined | null): SidebarTone => {
      if (!entry) return SIDEBAR_TONES.primary;
      const group = groupByEntry.get(entry.id);
      if (group) return getSidebarTone(group.styleCategory, group.key, tonePrefs);
      if (tonePrefs.iconColorMode === "system") return SIDEBAR_TONES.primary;
      const fallback = SIDEBAR_CATEGORY_TONE[entry.category as SidebarStyleKey];
      return SIDEBAR_TONES[fallback ?? "primary"];
    },
    [groupByEntry, tonePrefs],
  );

  return { toneFor, recentIds: preferences.recentIds, favorites: preferences.favorites };
}
