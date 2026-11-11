import type { SettingsSectionId, SettingsSectionMeta } from "./settings-registry";

interface SettingsSidebarProps {
  sections: SettingsSectionMeta[];
  activeSectionId: SettingsSectionId | null;
  onSelectSection: (id: SettingsSectionId) => void;
  lang: string;
  iconShape: "rounded" | "circle";
}

/**
 * Reusable settings category navigation, filtered by the search field in the layout.
 */
export function SettingsSidebar({
  sections,
  activeSectionId,
  onSelectSection,
  lang,
  iconShape,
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
            className={`group relative flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-start text-[13px] font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
              isActive
                ? "border border-teal-500/20 bg-gradient-to-r from-teal-500/15 via-teal-500/5 to-transparent font-semibold text-foreground"
                : "border border-transparent text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground"
            }`}
          >
            <div
              className={`grid size-7 shrink-0 place-items-center transition-all duration-200 ${
                iconShape === "circle" ? "rounded-full" : "rounded-lg"
              } ${
                isActive
                  ? "bg-teal-500/20 text-teal-500 ring-1 ring-teal-500/40"
                  : "bg-teal-500/10 text-teal-600 group-hover:bg-teal-500/20 group-hover:text-teal-500 dark:text-teal-400"
              }`}
            >
              <Icon
                className={`size-4 ${isActive ? "stroke-[2.4]" : "transition-transform group-hover:scale-110"}`}
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="truncate leading-tight font-medium group-hover:text-foreground">
                  {title}
                </span>
                {badge && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                    {badge}
                  </span>
                )}
              </div>
            </div>
            {isActive && (
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-teal-500" />
            )}
          </button>
        );
      })}
    </div>
  );
}
