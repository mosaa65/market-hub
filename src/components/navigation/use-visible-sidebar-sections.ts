import { useMemo } from "react";
import { canAccessRoute } from "@/lib/route-access";
import { useAuth } from "@/lib/auth";
import { useModules } from "@/lib/modules";
import { useMillingMode, isRouteVisibleByMillingMode } from "@/lib/milling-mode";
import { useHrComplexityMode, isHrRouteVisible } from "@/lib/hr/complexity-mode";
import {
  getSidebarChildren,
  getSidebarSections,
  type RouteRegistryFilters,
  type RouteSearchEntry,
  type SidebarSection,
} from "@/lib/navigation";

/**
 * Sidebar sections the signed-in user may actually open (permissions, enabled
 * modules, milling and HR modes). Shared by the sidebar and its settings
 * preview so both always show the same screens.
 */
function useSidebarFilters(): RouteRegistryFilters {
  const { isPlatformAdmin, isPlatformSuperadmin, roles } = useAuth();
  const { isModuleEnabled } = useModules();
  const { mode: millingMode } = useMillingMode();
  const { isAdvanced: isHrAdvanced } = useHrComplexityMode();

  return useMemo(
    () => ({
      isModuleEnabled,
      isVisibleByMillingMode: (path: string) => isRouteVisibleByMillingMode(path, millingMode),
      isVisibleByHrMode: (entry: RouteSearchEntry) => isHrRouteVisible(entry.id, isHrAdvanced),
      canAccess: (entry: RouteSearchEntry) =>
        canAccessRoute(entry.path, { roles, isPlatformAdmin, isPlatformSuperadmin }),
    }),
    [isModuleEnabled, isPlatformAdmin, isPlatformSuperadmin, roles, millingMode, isHrAdvanced],
  );
}

export function useVisibleSidebarSections(): SidebarSection[] {
  const filters = useSidebarFilters();
  return useMemo(() => getSidebarSections(filters), [filters]);
}

/** تقارير كل مجال التي يحق للمستخدم فتحها، مفهرسة بمعرّف المجال. */
export function useVisibleSidebarChildren(): Record<string, RouteSearchEntry[]> {
  const filters = useSidebarFilters();
  return useMemo(() => getSidebarChildren(filters), [filters]);
}
