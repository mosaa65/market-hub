import { useMemo } from "react";
import { canAccessRoute } from "@/lib/route-access";
import { useAuth } from "@/lib/auth";
import { useModules } from "@/lib/modules";
import { useMillingMode, isRouteVisibleByMillingMode } from "@/lib/milling-mode";
import { useHrComplexityMode, isHrRouteVisible } from "@/lib/hr/complexity-mode";
import { getSidebarSections, type SidebarSection } from "@/lib/navigation";

/**
 * Sidebar sections the signed-in user may actually open (permissions, enabled
 * modules, milling and HR modes). Shared by the sidebar and its settings
 * preview so both always show the same screens.
 */
export function useVisibleSidebarSections(): SidebarSection[] {
  const { isPlatformAdmin, isPlatformSuperadmin, roles } = useAuth();
  const { isModuleEnabled } = useModules();
  const { mode: millingMode } = useMillingMode();
  const { isAdvanced: isHrAdvanced } = useHrComplexityMode();

  return useMemo(
    () =>
      getSidebarSections({
        isModuleEnabled,
        isVisibleByMillingMode: (path) => isRouteVisibleByMillingMode(path, millingMode),
        isVisibleByHrMode: (entry) => isHrRouteVisible(entry.id, isHrAdvanced),
        canAccess: (entry) =>
          canAccessRoute(entry.path, { roles, isPlatformAdmin, isPlatformSuperadmin }),
      }),
    [isModuleEnabled, isPlatformAdmin, isPlatformSuperadmin, roles, millingMode, isHrAdvanced],
  );
}
