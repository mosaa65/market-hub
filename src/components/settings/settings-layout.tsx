import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
  type ReactNode,
} from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Home, Search as SearchIcon, Settings2 } from "lucide-react";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { useAuth } from "@/lib/auth";
import { useSidebarPreferences } from "@/lib/navigation/sidebar-preferences";
import {
  getRegisteredSettingsSections,
  getSettingsSection,
  SettingsSectionId,
} from "./settings-registry";
import { SettingsSidebar } from "./settings-sidebar";

interface SettingsLayoutProps {
  form: any;
  setForm: Dispatch<SetStateAction<any>>;
  enablePosServiceFee: boolean;
  setEnablePosServiceFee: (v: boolean) => void;
  printMode: "auto" | "ask" | "off";
  setPrintMode: (v: "auto" | "ask" | "off") => void;
  defaultPrintTemplate: any;
  setDefaultPrintTemplate: (v: any) => void;
  canEdit: boolean;
  lang: string;
  /**
   * Section to open on arrival, from `?section=` in the URL.
   */
  initialSectionId?: string;
  header?: ReactNode;
}

export function SettingsLayout({
  form,
  setForm,
  enablePosServiceFee,
  setEnablePosServiceFee,
  printMode,
  setPrintMode,
  defaultPrintTemplate,
  setDefaultPrintTemplate,
  canEdit,
  lang,
  initialSectionId,
  header,
}: SettingsLayoutProps) {
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const { user } = useAuth();
  const { preferences } = useSidebarPreferences(user?.id);
  const sections = useMemo(() => getRegisteredSettingsSections(), []);

  const activeSectionId =
    initialSectionId && getSettingsSection(initialSectionId) ? initialSectionId : null;
  const activeMeta = activeSectionId ? getSettingsSection(activeSectionId) : undefined;
  const SectionComponent = activeMeta?.component;

  const [search, setSearch] = useState("");

  const filteredSections = useMemo(() => {
    const query = search.trim().toLocaleLowerCase(isAr ? "ar" : "en");
    if (!query) return sections;
    return sections.filter((section) =>
      [section.titleAr, section.titleEn, section.descriptionAr, section.descriptionEn].some(
        (text) => text.toLocaleLowerCase(isAr ? "ar" : "en").includes(query),
      ),
    );
  }, [isAr, search, sections]);

  useEffect(() => {
    if (initialSectionId && !getSettingsSection(initialSectionId)) {
      void navigate({ to: "/settings", search: { section: undefined } as any, replace: true });
    }
  }, [initialSectionId, navigate]);

  const selectSection = (id: SettingsSectionId) => {
    setSearch("");
    void navigate({ to: "/settings", search: { section: id } as any });
  };

  const returnToHub = () => {
    void navigate({ to: "/settings", search: { section: undefined } as any });
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 bg-background">
      <aside
        className="hidden h-full w-64 shrink-0 flex-col border-e border-sidebar-border/70 bg-sidebar text-sidebar-foreground lg:flex"
        aria-label={isAr ? "أقسام الإعدادات" : "Settings categories"}
      >
        <div className="flex h-16 shrink-0 flex-col justify-center border-b border-sidebar-border/60 px-4">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-teal-500/15 text-teal-500">
              <Settings2 className="size-4" />
            </span>
            <span className="text-base font-extrabold text-foreground">
              {isAr ? "الإعدادات" : "Settings"}
            </span>
          </div>
        </div>
        <div className="shrink-0 border-b border-sidebar-border/60 px-3 py-2">
          <button
            type="button"
            onClick={() => void navigate({ to: "/dashboard" })}
            className="group flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-start text-[13px] font-medium text-muted-foreground transition-all duration-200 hover:bg-sidebar-accent/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <span
              className={`grid size-7 shrink-0 place-items-center bg-teal-500/10 text-teal-600 transition-all group-hover:bg-teal-500/20 group-hover:text-teal-500 dark:text-teal-400 ${preferences.iconShape === "circle" ? "rounded-full" : "rounded-lg"}`}
            >
              <Home className="size-4 transition-transform group-hover:scale-110" />
            </span>
            <span className="truncate leading-tight font-medium">
              {isAr ? "رجوع للرئيسية" : "Back to dashboard"}
            </span>
          </button>
        </div>
        <div className="shrink-0 border-b border-sidebar-border/60 px-3 py-3">
          <VortexSearchInput
            value={search}
            onValueChange={setSearch}
            enableSlashShortcut={false}
            placeholder={isAr ? "ابحث في الأقسام..." : "Search sections..."}
            aria-label={isAr ? "ابحث في الإعدادات" : "Search settings"}
            className="w-full"
          />
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 custom-scrollbar">
          <SettingsSidebar
            sections={filteredSections}
            activeSectionId={activeSectionId}
            onSelectSection={selectSection}
            lang={lang}
            iconShape={preferences.iconShape}
          />
          {filteredSections.length === 0 && (
            <div className="px-3 py-8 text-center text-sm text-muted-foreground">
              {isAr ? "لا توجد أقسام تطابق البحث." : "No settings match your search."}
            </div>
          )}
        </nav>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
          <div className="mx-auto w-full max-w-[1400px] space-y-4 p-3 pb-app-safe sm:p-5 lg:p-6">
            {/* زر رجوع دائم: يخرج من الإعدادات إلى الرئيسية */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void navigate({ to: "/dashboard" })}
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 lg:hidden"
              >
                {isAr ? <ArrowRight className="size-4" /> : <ArrowLeft className="size-4" />}
                <span>{isAr ? "رجوع للرئيسية" : "Back to dashboard"}</span>
              </button>
              {header}
            </div>
            <div className="lg:hidden">
              <VortexSearchInput
                value={search}
                onValueChange={setSearch}
                enableSlashShortcut={false}
                placeholder={isAr ? "ابحث في أقسام الإعدادات..." : "Search settings sections..."}
                aria-label={isAr ? "ابحث في الإعدادات" : "Search settings"}
                className="w-full"
              />
              <div className="mt-3 flex gap-2 overflow-x-auto pb-2">
                {filteredSections.map((section) => {
                  const Icon = section.icon;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      onClick={() => selectSection(section.id)}
                      aria-current={activeSectionId === section.id ? "page" : undefined}
                      className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-semibold ${activeSectionId === section.id ? "border-primary/50 bg-primary/10 text-primary" : "border-border/70 bg-card text-muted-foreground"}`}
                    >
                      <Icon className="size-4" />
                      {isAr ? section.titleAr : section.titleEn}
                    </button>
                  );
                })}
              </div>
            </div>
            {activeMeta ? (
              <div className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card/70 p-3 sm:p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
                    <activeMeta.icon className="size-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-foreground">
                      {isAr ? activeMeta.titleAr : activeMeta.titleEn}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {isAr ? activeMeta.descriptionAr : activeMeta.descriptionEn}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={returnToHub}
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  {isAr ? <ArrowRight className="size-4" /> : <ArrowLeft className="size-4" />}
                  <span className="hidden sm:inline">{isAr ? "كل الإعدادات" : "All settings"}</span>
                </button>
              </div>
            ) : (
              <div className="rounded-2xl border border-border/70 bg-card/70 p-4 sm:p-5">
                <div className="mb-4 flex items-center gap-3">
                  <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
                    <Settings2 className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-foreground">
                      {isAr ? "مركز الإعدادات" : "Settings center"}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {isAr
                        ? "ابحث عن الإعداد الذي تريد تغييره أو اختر قسمًا."
                        : "Search for a setting or choose a category."}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <main className="min-h-64 min-w-0" aria-live="polite">
              {SectionComponent ? (
                <div className="min-w-0 space-y-4">
                  <SectionComponent
                    form={form}
                    setForm={setForm}
                    enablePosServiceFee={enablePosServiceFee}
                    setEnablePosServiceFee={setEnablePosServiceFee}
                    printMode={printMode}
                    setPrintMode={setPrintMode}
                    defaultPrintTemplate={defaultPrintTemplate}
                    setDefaultPrintTemplate={setDefaultPrintTemplate}
                    canEdit={canEdit}
                    lang={lang}
                  />
                </div>
              ) : (
                <div className="grid min-h-64 place-items-center rounded-2xl border border-dashed border-border/70 bg-card/30 p-6 text-center text-muted-foreground">
                  <div>
                    <SearchIcon className="mx-auto mb-3 size-8 opacity-40" aria-hidden="true" />
                    <p className="mb-1 text-sm font-bold text-foreground">
                      {isAr ? "اختر قسمًا لعرض إعداداته" : "Choose a category to view its settings"}
                    </p>
                    <p className="text-xs">
                      {isAr
                        ? "يمكنك البحث باسم القسم أو جزء من وصفه."
                        : "Search by category name or description."}
                    </p>
                  </div>
                </div>
              )}
            </main>
          </div>
        </div>
      </section>
    </div>
  );
}
