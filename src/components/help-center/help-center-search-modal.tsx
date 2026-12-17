import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, BookOpen, Command, Search, X } from "lucide-react";
import {
  HELP_CHAPTERS,
  searchHelpArticles,
  type HelpSearchResult,
} from "@/lib/help-center";
import type { TenantRole } from "@/lib/route-access";
import { cn } from "@/lib/utils";

const QUICK_SEARCH_PROMPTS = [
  "نقطة البيع",
  "إقفال السنة ديسمبر",
  "أمانات المطحنة",
  "سلفة راتب",
  "حد الائتمان",
  "تسوية جردية",
  "F9",
  "RCV",
];

const ROLE_LABELS: Record<TenantRole | "all", string> = {
  all: "كل الأدوار",
  owner: "المالك",
  manager: "المدير",
  accountant: "المحاسب",
  cashier: "الكاشير",
  warehouse: "أمين المستودع",
};

export function HelpCenterSearchModal({
  open,
  onOpenChange,
  initialQuery = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialQuery?: string;
}) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const [query, setQuery] = useState(initialQuery);
  const [role, setRole] = useState<TenantRole | "all">("all");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      if (initialQuery) setQuery(initialQuery);
      setActiveIndex(0);
      const id = window.setTimeout(() => inputRef.current?.focus(), 20);
      return () => window.clearTimeout(id);
    }
  }, [open, initialQuery]);

  const results = useMemo<HelpSearchResult[]>(
    () => searchHelpArticles(query, { role }).slice(0, 14),
    [query, role],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, role]);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onOpenChange(false);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((prev) => (results.length ? (prev + 1) % results.length : 0));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length ? (prev - 1 + results.length) % results.length : 0,
        );
        return;
      }
      if (e.key === "Enter" && results[activeIndex]) {
        e.preventDefault();
        const chosen = results[activeIndex];
        onOpenChange(false);
        void navigate({ to: "/help/$slug", params: { slug: chosen.article.slug } });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, results, activeIndex, navigate, onOpenChange]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="البحث الفوري في مركز المساعدة"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-3 pt-16 backdrop-blur-[2px] sm:pt-24"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3">
          <Search className="size-4.5 shrink-0 text-primary" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن شاشة، عملية، كود سند (RCV / SAL)، اختصار (F9)، أو رسالة خطأ..."
            className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="rounded-md p-1 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              aria-label="مسح البحث"
            >
              <X className="size-4" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded border border-border/70 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
          >
            ESC
          </button>
        </div>

        {/* Interactive Role Filter Row */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 bg-surface px-4 py-2">
          <span className="text-[11px] font-medium text-muted-foreground me-1">تصفية حسب الدور:</span>
          {(["all", "owner", "manager", "accountant", "cashier", "warehouse"] as const).map(
            (r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                aria-pressed={role === r}
                className={cn(
                  "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                  role === r
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                )}
              >
                {ROLE_LABELS[r]}
              </button>
            ),
          )}
        </div>

        {/* Suggestions when empty */}
        {!query.trim() ? (
          <div className="border-b border-border/60 px-4 py-2.5">
            <p className="mb-2 text-[11px] font-semibold text-muted-foreground">
              عمليات وبنود شائعة:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_SEARCH_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => setQuery(prompt)}
                  className="rounded-md border border-border/70 bg-surface-2 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Results */}
        <div className="max-h-[55vh] overflow-y-auto p-2 custom-scrollbar">
          {results.length === 0 ? (
            <div className="py-10 text-center">
              <BookOpen className="mx-auto mb-2 size-7 text-muted-foreground/50" />
              <p className="text-sm font-semibold text-foreground">
                لم نجد مقالة مطابقة لـ «{query}»
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                جرّب البحث بكلمة أخرى أو تصفح المحاور الـ {HELP_CHAPTERS.length} في مركز المساعدة.
              </p>
            </div>
          ) : (
            <ul className="space-y-1">
              {results.map((res, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li key={res.article.slug}>
                    <button
                      ref={isActive ? activeItemRef : undefined}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onOpenChange(false);
                        void navigate({
                          to: "/help/$slug",
                          params: { slug: res.article.slug },
                        });
                      }}
                      className={cn(
                        "flex w-full items-start justify-between gap-3 rounded-lg px-3 py-2.5 text-start transition-colors",
                        isActive ? "bg-primary/10 text-foreground" : "hover:bg-surface-2/80",
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className="font-semibold text-primary">
                            {res.chapter.order}. {res.chapter.title}
                          </span>
                          {res.article.appRoutes[0] ? (
                            <>
                              <span aria-hidden>·</span>
                              <code dir="ltr" className="font-mono text-[10px]">
                                {res.article.appRoutes[0].path}
                              </code>
                            </>
                          ) : null}
                          {res.matchedIn.length > 0 ? (
                            <>
                              <span aria-hidden>·</span>
                              <span>طابق في: {res.matchedIn.slice(0, 2).join("، ")}</span>
                            </>
                          ) : null}
                        </div>
                        <p className="mt-0.5 truncate text-sm font-bold text-foreground">
                          {res.article.title}
                        </p>
                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                          {res.article.shortSummary}
                        </p>
                      </div>
                      <ArrowLeft
                        className={cn(
                          "mt-1 size-4 shrink-0 transition-transform",
                          isActive ? "text-primary -translate-x-0.5" : "text-muted-foreground/50",
                        )}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer hints */}
        <div className="flex items-center justify-between border-t border-border/70 bg-surface px-4 py-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span>↑↓ للتنقل</span>
            <span>Enter لفتح المقال</span>
          </div>
          <div className="flex items-center gap-1">
            <Command className="size-3" />
            <span>اضغط / من أي مكان في مركز المساعدة للبحث</span>
          </div>
        </div>
      </div>
    </div>
  );
}
