import type { SettingsSectionId, SettingsSectionMeta } from "./settings-registry";

interface SettingsSidebarProps {
  sections: SettingsSectionMeta[];
  activeSectionId: SettingsSectionId | null;
  onSelectSection: (id: SettingsSectionId) => void;
  lang: string;
}

/**
 * Reusable settings category navigation, filtered by the search field in the layout.
 */
export function SettingsSidebar({
  sections,
  activeSectionId,
  onSelectSection,
  lang,
}: SettingsSidebarProps) {
  const isAr = lang === "ar";

  return (
    <div className="space-y-1">
      {sections.map((sec: SettingsSectionMeta) => {
        const Icon = sec.icon;
        const isActive = activeSectionId === sec.id;
        const title = isAr ? sec.titleAr : sec.titleEn;
        const badge = isAr ? sec.badgeAr : sec.badgeEn;

        return (
          <button
            key={sec.id}
            type="button"
            onClick={() => onSelectSection(sec.id)}
            aria-current={isActive ? "page" : undefined}
            className={`group flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
              isActive
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground"
            }`}
          >
            <div
              className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors ${
                isActive
                  ? "bg-primary/15 text-primary"
                  : "bg-sidebar-accent/50 text-muted-foreground group-hover:text-foreground"
              }`}
            >
              <Icon className="size-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-bold truncate">{title}</span>
                {badge && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                    {badge}
                  </span>
                )}
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
