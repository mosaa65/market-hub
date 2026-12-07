/* eslint-disable react-refresh/only-export-components -- the active-section hook belongs with the nav */
import { useMemo, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Home } from "lucide-react";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import {
  getDefaultSettingsSectionId,
  getRegisteredSettingsSections,
  getSettingsSection,
} from "./settings-registry";
import { filterSettingsSections } from "./settings-search";

export interface SettingsNavStyle {
  iconBoxActive: string;
  iconBoxInactive: string;
  iconActive: string;
  iconInactive: string;
  accentPill: string;
  activeBg: string;
}

/** The section currently open, falling back to the default section. */
export function useActiveSettingsSectionId(): string {
  const searchStr = useRouterState({ select: (s) => s.location.searchStr ?? "" });
  const section = new URLSearchParams(searchStr).get("section");
  return section && getSettingsSection(section) ? section : getDefaultSettingsSectionId();
}

/**
 * Settings navigation rendered INSIDE the application sidebar (same brand
 * header, same account footer, same link styling and collapse behaviour) when
 * the user is on /settings — so it is visibly the same sidebar, just showing
 * the settings screens instead of the modules.
 */
export function SettingsNav({
  isAr,
  collapsed,
  iconShape,
  style,
  onNavigate,
}: {
  isAr: boolean;
  collapsed: boolean;
  iconShape: "rounded" | "circle";
  style: SettingsNavStyle;
  onNavigate?: () => void;
}) {
  const [query, setQuery] = useState("");
  const activeId = useActiveSettingsSectionId();
  const sections = useMemo(() => getRegisteredSettingsSections(), []);
  const visible = useMemo(() => filterSettingsSections(sections, query), [sections, query]);
  const side = isAr ? "left" : "right";
  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  const linkBase = cn(
    "group relative flex items-center transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
    collapsed
      ? "mx-auto h-10 w-10 justify-center rounded-xl p-0 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
      : "gap-3 rounded-lg py-2 ps-3 pe-3 text-[13px] font-medium text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground",
  );
  const iconBox = (active: boolean) =>
    cn(
      "grid shrink-0 place-items-center transition-all duration-200",
      collapsed
        ? "h-full w-full"
        : cn(
            "h-7 w-7",
            iconShape === "circle" ? "rounded-full" : "rounded-lg",
            active ? style.iconBoxActive : style.iconBoxInactive,
          ),
    );

  return (
    <div className={cn(collapsed ? "space-y-2" : "space-y-2.5")}>
      <Hint
        label={collapsed ? (isAr ? "رجوع للرئيسية" : "Back to dashboard") : undefined}
        side={side}
      >
        <Link to="/dashboard" onClick={onNavigate} className={linkBase}>
          <div className={iconBox(false)}>
            <Home className={cn(collapsed ? "h-5 w-5" : "h-4 w-4", style.iconInactive)} />
          </div>
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 truncate leading-tight">
                {isAr ? "رجوع للرئيسية" : "Back to dashboard"}
              </span>
              <BackArrow className="size-4 shrink-0 opacity-50 transition-opacity group-hover:opacity-100" />
            </>
          )}
        </Link>
      </Hint>

      {!collapsed && (
        <VortexSearchInput
          value={query}
          onValueChange={setQuery}
          enableSlashShortcut={false}
          placeholder={isAr ? "ابحث في الإعدادات..." : "Search settings..."}
          aria-label={isAr ? "ابحث في الإعدادات" : "Search settings"}
          className="w-full"
        />
      )}

      {!collapsed && (
        <p className="px-2.5 pt-1 text-xs font-semibold text-muted-foreground/80">
          {isAr ? "الإعدادات" : "Settings"}
        </p>
      )}

      <ul className={cn(collapsed ? "space-y-1.5" : "space-y-1")}>
        {visible.map((section) => {
          const Icon = section.icon;
          const active = section.id === activeId;
          const title = isAr ? section.titleAr : section.titleEn;
          const badge = isAr ? section.badgeAr : section.badgeEn;
          return (
            <li key={section.id}>
              <Hint label={collapsed ? title : undefined} side={side}>
                <Link
                  to="/settings"
                  search={{ section: section.id } as any}
                  onClick={() => {
                    setQuery("");
                    onNavigate?.();
                  }}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    linkBase,
                    active && !collapsed && style.activeBg,
                    active && collapsed && "bg-primary/10 ring-1 ring-primary/30",
                    active && "font-semibold text-foreground",
                  )}
                >
                  <div className={iconBox(active)}>
                    <Icon
                      className={cn(
                        "shrink-0 transition-all duration-200",
                        collapsed ? "h-5 w-5" : "h-4 w-4",
                        active ? style.iconActive : style.iconInactive,
                      )}
                    />
                  </div>
                  {!collapsed && (
                    <>
                      <span className="min-w-0 flex-1 truncate leading-tight">{title}</span>
                      {badge && (
                        <span className="rounded-md border border-amber-500/20 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                          {badge}
                        </span>
                      )}
                      {active && (
                        <span
                          aria-hidden
                          className={cn("size-1.5 shrink-0 rounded-full", style.accentPill)}
                        />
                      )}
                    </>
                  )}
                </Link>
              </Hint>
            </li>
          );
        })}
      </ul>

      {!collapsed && visible.length === 0 && (
        <div className="px-3 py-6 text-center text-xs text-muted-foreground">
          {isAr ? "لا توجد إعدادات تطابق البحث." : "No settings match your search."}
        </div>
      )}
    </div>
  );
}
