import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  Calculator,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Compass,
  Factory,
  Home,
  Layers,
  LifeBuoy,
  Package,
  Search,
  Settings2,
  ShieldCheck,
  Store,
  Truck,
  Users,
  Wallet,
  Wheat,
  X,
} from "lucide-react";
import {
  ALL_HELP_ARTICLES,
  HELP_CHAPTERS,
  getArticlesForChapter,
  normalizeArabicSearch,
  type HelpAccentTone,
} from "@/lib/help-center";
import { cn } from "@/lib/utils";

export const HELP_CHAPTER_ICONS: Record<string, typeof BookOpen> = {
  "getting-started": Compass,
  "company-setup": Settings2,
  "catalog-opening": Layers,
  "sales-pos": Store,
  procurement: Truck,
  inventory: Package,
  "treasury-expenses": Wallet,
  production: Factory,
  milling: Wheat,
  hr: Users,
  accounting: Calculator,
  "reports-analytics": BookOpen,
  "admin-troubleshooting": ShieldCheck,
};

export const HELP_TONE_ICON_STYLES: Record<HelpAccentTone, string> = {
  sapphire: "bg-primary/12 text-primary border-primary/20",
  teal: "bg-teal-500/12 text-teal-600 dark:text-teal-400 border-teal-500/20",
  cyan: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 border-cyan-500/20",
  emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  amber: "bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/20",
  violet: "bg-violet-500/12 text-violet-600 dark:text-violet-400 border-violet-500/20",
  orange: "bg-orange-500/12 text-orange-600 dark:text-orange-400 border-orange-500/20",
  indigo: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 border-indigo-500/20",
  rose: "bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/20",
};

interface HelpDocsSidebarProps {
  activeSlug?: string;
  activeChapterId?: string;
  onOpenGlobalSearch: () => void;
  onNavigate?: () => void;
}

export function HelpDocsSidebar({
  activeSlug,
  activeChapterId,
  onOpenGlobalSearch,
  onNavigate,
}: HelpDocsSidebarProps) {
  const [treeFilter, setTreeFilter] = useState("");
  const [expandAll, setExpandAll] = useState(false);
  const [openChapters, setOpenChapters] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    if (activeChapterId) initial[activeChapterId] = true;
    else initial["getting-started"] = true;
    return initial;
  });

  const activeLinkRef = useRef<HTMLAnchorElement | null>(null);

  // Open active chapter automatically when navigating between articles
  useEffect(() => {
    if (activeChapterId) {
      setOpenChapters((prev) => ({ ...prev, [activeChapterId]: true }));
    }
  }, [activeChapterId]);

  // Smoothly keep the active article visible inside the sidebar scroll pane
  useEffect(() => {
    if (activeSlug && activeLinkRef.current) {
      activeLinkRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [activeSlug]);

  const normalizedFilter = normalizeArabicSearch(treeFilter);

  const filteredChapters = useMemo(() => {
    return HELP_CHAPTERS.map((ch) => {
      const articles = getArticlesForChapter(ch.id);
      if (!normalizedFilter) {
        return { chapter: ch, articles };
      }
      const chMatch =
        normalizeArabicSearch(ch.title).includes(normalizedFilter) ||
        normalizeArabicSearch(ch.journeyStage).includes(normalizedFilter);
      const matchingArticles = articles.filter((a) => {
        const titleNorm = normalizeArabicSearch(a.title);
        const kwNorm = normalizeArabicSearch(a.keywords.join(" "));
        const routeNorm = normalizeArabicSearch(a.appRoutes.map((r) => r.path).join(" "));
        return (
          chMatch ||
          titleNorm.includes(normalizedFilter) ||
          kwNorm.includes(normalizedFilter) ||
          routeNorm.includes(normalizedFilter)
        );
      });
      return { chapter: ch, articles: matchingArticles };
    }).filter((item) => item.articles.length > 0);
  }, [normalizedFilter]);

  function toggleChapter(id: string) {
    setExpandAll(false);
    setOpenChapters((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function handleToggleAll() {
    const next = !expandAll;
    setExpandAll(next);
    const updated: Record<string, boolean> = {};
    for (const ch of HELP_CHAPTERS) {
      updated[ch.id] = next;
    }
    if (!next && activeChapterId) {
      updated[activeChapterId] = true;
    }
    setOpenChapters(updated);
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card/60" dir="rtl">
      {/* Pinned Top Controls inside Docs Rail */}
      <div className="shrink-0 space-y-2.5 border-b border-border/70 p-3">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/help"
            onClick={onNavigate}
            className={cn(
              "inline-flex flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-bold transition-colors",
              !activeSlug
                ? "bg-primary/12 text-primary"
                : "text-foreground hover:bg-surface-2",
            )}
          >
            <Home className="size-3.5 shrink-0" />
            <span className="truncate">الرئيسية — فهرس الدليل</span>
          </Link>
          <button
            type="button"
            onClick={handleToggleAll}
            title={expandAll ? "طي جميع المحاور" : "توسيع جميع المحاور"}
            aria-label={expandAll ? "طي جميع المحاور" : "توسيع جميع المحاور"}
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/70 bg-surface text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
          >
            {expandAll ? (
              <ChevronsDownUp className="size-3.5" />
            ) : (
              <ChevronsUpDown className="size-3.5" />
            )}
          </button>
        </div>

        {/* Live Sidebar Filter + Global Search Modal Button */}
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute start-2.5 size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={treeFilter}
            onChange={(e) => setTreeFilter(e.target.value)}
            placeholder="تصفية العناوين والأكواد..."
            className="h-8 w-full rounded-lg border border-border/80 bg-surface ps-8 pe-14 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30"
          />
          {treeFilter ? (
            <button
              type="button"
              onClick={() => setTreeFilter("")}
              aria-label="مسح التصفية"
              className="absolute end-1.5 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenGlobalSearch}
              title="البحث الشامل في كل النصوص والأخطاء (/)"
              className="absolute end-1.5 rounded border border-border/80 bg-card px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
            >
              /
            </button>
          )}
        </div>
      </div>

      {/* Independent Scrollable Chapters Tree */}
      <nav
        aria-label="فهرس محاور مركز المساعدة"
        className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2.5 custom-scrollbar"
      >
        {filteredChapters.length === 0 ? (
          <div className="px-2 py-8 text-center">
            <p className="text-xs font-semibold text-foreground">لا توجد عناوين مطابقة</p>
            <button
              type="button"
              onClick={onOpenGlobalSearch}
              className="mt-2 text-[11px] font-bold text-primary hover:underline"
            >
              ابحث داخل النصوص والشروحات (/)
            </button>
          </div>
        ) : (
          filteredChapters.map(({ chapter, articles }) => {
            const isOpen = Boolean(normalizedFilter) || expandAll || Boolean(openChapters[chapter.id]);
            const isCurrentChapter = chapter.id === activeChapterId;
            const Icon = HELP_CHAPTER_ICONS[chapter.id] ?? BookOpen;

            return (
              <div key={chapter.id} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => toggleChapter(chapter.id)}
                  aria-expanded={isOpen}
                  className={cn(
                    "group flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-start text-xs transition-colors",
                    isCurrentChapter
                      ? "bg-primary/10 font-bold text-primary"
                      : "font-semibold text-foreground/85 hover:bg-surface-2 hover:text-foreground",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "grid size-6 shrink-0 place-items-center rounded-md border",
                        HELP_TONE_ICON_STYLES[chapter.accentTone],
                      )}
                    >
                      <Icon className="size-3.5" />
                    </span>
                    <span className="truncate">
                      <span className="me-1 font-mono text-[11px] tabular-nums opacity-70">
                        {String(chapter.order).padStart(2, "0")}.
                      </span>
                      {chapter.title}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {articles.length}
                    </span>
                    <ChevronDown
                      className={cn(
                        "size-3.5 text-muted-foreground transition-transform duration-150",
                        isOpen && "rotate-180",
                      )}
                    />
                  </span>
                </button>

                {isOpen ? (
                  <ul className="ms-3.5 space-y-0.5 border-s border-border/70 ps-2.5 pb-1">
                    {articles.map((item) => {
                      const active = item.slug === activeSlug;
                      const cleanTitle = item.title.split("(")[0].trim();
                      return (
                        <li key={item.slug}>
                          <Link
                            ref={active ? activeLinkRef : undefined}
                            to="/help/$slug"
                            params={{ slug: item.slug }}
                            onClick={onNavigate}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                              "relative flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs leading-snug transition-colors",
                              active
                                ? "bg-primary/12 font-bold text-primary"
                                : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                            )}
                          >
                            <span className="line-clamp-2">{cleanTitle}</span>
                            {active ? (
                              <span
                                aria-hidden
                                className="size-1.5 shrink-0 rounded-full bg-primary"
                              />
                            ) : null}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            );
          })
        )}
      </nav>

      {/* Compact Pinned Footer Link inside Docs Rail */}
      <div className="shrink-0 border-t border-border/70 p-2.5">
        <Link
          to="/help/$slug"
          params={{ slug: "troubleshooting-reference" }}
          onClick={onNavigate}
          className={cn(
            "flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface px-2.5 py-2 text-xs font-semibold transition-colors hover:border-rose-500/40 hover:bg-rose-500/5",
            activeSlug === "troubleshooting-reference"
              ? "border-rose-500/40 bg-rose-500/8 text-rose-600 dark:text-rose-400"
              : "text-foreground",
          )}
        >
          <span className="flex items-center gap-2 truncate">
            <LifeBuoy className="size-3.5 shrink-0 text-rose-500" />
            <span className="truncate">مرجع حل الأخطاء الشائعة</span>
          </span>
          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
            {ALL_HELP_ARTICLES.length}
          </span>
        </Link>
      </div>
    </div>
  );
}
