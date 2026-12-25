import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { cn } from "@/lib/utils";
import {
  getDefaultSettingsSectionId,
  getRegisteredSettingsSections,
  getSettingsSection,
} from "./settings-registry";
import { filterSettingsSections } from "./settings-search";

interface SettingsLayoutProps {
  form: any;
  setForm: Dispatch<SetStateAction<any>>;
  enablePosServiceFee: boolean;
  setEnablePosServiceFee: (v: boolean) => void;
  canEdit: boolean;
  lang: string;
  /** Section to open, from `?section=` in the URL. */
  initialSectionId?: string;
  /** Sticky footer rendered under the section (the unified save bar). */
  footer?: ReactNode;
}

/**
 * Settings content area.
 *
 * Desktop: the section opens straight away at the top of the page — no page
 * title, no hub card. Settings screens are listed by the one unified
 * application sidebar (same view modes as every other module), so this
 * column is 100% content.
 *
 * Phone: a compact back button + search row and horizontal tabs stay on top,
 * because the sidebar is a drawer there.
 */
export function SettingsLayout({
  form,
  setForm,
  enablePosServiceFee,
  setEnablePosServiceFee,
  canEdit,
  lang,
  initialSectionId,
  footer,
}: SettingsLayoutProps) {
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const sections = useMemo(() => getRegisteredSettingsSections(), []);
  const [search, setSearch] = useState("");

  const activeSectionId =
    initialSectionId && getSettingsSection(initialSectionId)
      ? initialSectionId
      : getDefaultSettingsSectionId();
  const activeMeta = getSettingsSection(activeSectionId);
  const SectionComponent = activeMeta?.component;

  const mobileTabs = useMemo(() => filterSettingsSections(sections, search), [sections, search]);

  // An unknown ?section= falls back to the default section with a clean URL.
  useEffect(() => {
    if (initialSectionId && !getSettingsSection(initialSectionId)) {
      // طرق الدفع والخزينة انتقلت من الإعدادات إلى شاشات «الخزينة» المستقلة.
      if (
        (initialSectionId as string) === "payment-methods" ||
        (initialSectionId as string) === "treasury"
      ) {
        void navigate({ to: "/treasury/payment-methods", replace: true });
        return;
      }
      void navigate({ to: "/settings", search: { section: undefined } as any, replace: true });
    }
  }, [initialSectionId, navigate]);

  // Keep the active tab visible in the horizontal strip on phones.
  useEffect(() => {
    if (typeof document === "undefined") return;
    document
      .querySelector(`[data-settings-tab="${activeSectionId}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [activeSectionId]);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
        <div className="mx-auto w-full max-w-[1400px] p-3 pb-app-safe sm:p-4 lg:px-6 lg:py-4">
          {/* Phone-only navigation: back + search, then the section tabs */}
          <div className="mb-3 space-y-2 md:hidden">
            <div className="flex items-center gap-2">
              <Link
                to="/dashboard"
                aria-label={isAr ? "رجوع للرئيسية" : "Back to dashboard"}
                className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                {isAr ? <ArrowRight className="size-4" /> : <ArrowLeft className="size-4" />}
              </Link>
              <VortexSearchInput
                value={search}
                onValueChange={setSearch}
                enableSlashShortcut={false}
                placeholder={isAr ? "ابحث في الإعدادات..." : "Search settings..."}
                aria-label={isAr ? "ابحث في الإعدادات" : "Search settings"}
                className="min-w-0 flex-1"
              />
            </div>
            <div className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none]">
              {mobileTabs.map((section) => {
                const Icon = section.icon;
                const active = activeSectionId === section.id;
                return (
                  <Link
                    key={section.id}
                    to="/settings"
                    search={{ section: section.id } as any}
                    data-settings-tab={section.id}
                    onClick={() => setSearch("")}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors",
                      active
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5" />
                    {isAr ? section.titleAr : section.titleEn}
                  </Link>
                );
              })}
              {mobileTabs.length === 0 && (
                <span className="px-1 py-2 text-xs text-muted-foreground">
                  {isAr ? "لا توجد إعدادات تطابق البحث." : "No settings match your search."}
                </span>
              )}
            </div>
          </div>

          <main className="min-w-0" aria-live="polite">
            {SectionComponent ? (
              <SectionComponent
                key={activeSectionId}
                form={form}
                setForm={setForm}
                enablePosServiceFee={enablePosServiceFee}
                setEnablePosServiceFee={setEnablePosServiceFee}
                printMode={"ask"}
                setPrintMode={() => {}}
                defaultPrintTemplate={undefined}
                setDefaultPrintTemplate={() => {}}
                canEdit={canEdit}
                lang={lang}
              />
            ) : null}
            {footer}
          </main>
        </div>
      </div>
    </div>
  );
}
