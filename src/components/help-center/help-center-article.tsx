import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Info,
  Lightbulb,
  ListTree,
  Menu,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  getHelpChapter,
  getNextArticle,
  getPreviousArticle,
  type HelpArticle,
  type HelpCalloutTone,
} from "@/lib/help-center";
import type { TenantRole } from "@/lib/route-access";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { HelpCenterFlowDiagram } from "./help-center-flow-diagram";
import { HelpCenterSearchModal } from "./help-center-search-modal";
import { HelpDocsSidebar } from "./help-center-sidebar";

const ROLE_AR: Record<TenantRole, string> = {
  owner: "المالك",
  manager: "المدير",
  accountant: "المحاسب",
  cashier: "الكاشير",
  warehouse: "أمين المستودع",
};

const PLAN_AR: Record<HelpArticle["planTier"], string> = {
  starter: "الأساسية",
  professional: "الاحترافية",
  enterprise: "المؤسسات",
};

const CALLOUT_META: Record<
  HelpCalloutTone,
  { label: string; icon: typeof Lightbulb; boxClass: string; textClass: string }
> = {
  tip: {
    label: "نصيحة عملية",
    icon: Lightbulb,
    boxClass: "border-primary/25 bg-primary/6",
    textClass: "text-primary",
  },
  check: {
    label: "نقطة تحقق",
    icon: CheckCircle2,
    boxClass: "border-emerald-500/25 bg-emerald-500/6",
    textClass: "text-emerald-600 dark:text-emerald-400",
  },
  warning: {
    label: "انتبه",
    icon: AlertTriangle,
    boxClass: "border-amber-500/30 bg-amber-500/8",
    textClass: "text-amber-600 dark:text-amber-400",
  },
  danger: {
    label: "تحذير حرج",
    icon: ShieldAlert,
    boxClass: "border-rose-500/35 bg-rose-500/8",
    textClass: "text-rose-600 dark:text-rose-400",
  },
  note: {
    label: "معلومة مرجعية",
    icon: Info,
    boxClass: "border-border bg-surface",
    textClass: "text-foreground",
  },
  best: {
    label: "أفضل ممارسة",
    icon: Sparkles,
    boxClass: "border-violet-500/25 bg-violet-500/6",
    textClass: "text-violet-600 dark:text-violet-400",
  },
};

function loadSavedSteps(slug: string): Record<number, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(`vortex_help_steps_${slug}`);
    return raw ? (JSON.parse(raw) as Record<number, boolean>) : {};
  } catch {
    return {};
  }
}

export function HelpCenterArticleView({ article }: { article: HelpArticle }) {
  const chapter = getHelpChapter(article.chapterId);
  const prevArticle = getPreviousArticle(article);
  const nextArticle = getNextArticle(article);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>(() =>
    loadSavedSteps(article.slug),
  );
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string>("sec-goal");
  const [readProgress, setReadProgress] = useState<number>(0);

  // Sync saved step progress and reset scroll position cleanly on article switch
  useEffect(() => {
    setCheckedSteps(loadSavedSteps(article.slug));
    setOpenFaqIdx(0);
    setMobileNavOpen(false);
    setMobileTocOpen(false);
    setActiveSectionId("sec-goal");
    setReadProgress(0);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [article.slug]);

  // Global "/" shortcut inside Help Center to open Search Modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if (!inInput && e.key === "/") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const tocSections = useMemo(() => {
    const list = [
      { id: "sec-goal", label: "الهدف ومتى تستخدمها" },
      { id: "sec-prereqs", label: "قبل أن تبدأ" },
    ];
    if (article.flow) list.push({ id: "sec-flow", label: "مخطط سير العمل" });
    if (article.comparison) list.push({ id: "sec-comparison", label: "جدول المقارنة والضوابط" });
    list.push({ id: "sec-steps", label: "خطوات التنفيذ العملية" });
    list.push({ id: "sec-impacts", label: "الأثر المحاسبي والمخزني" });
    list.push({ id: "sec-example", label: "مثال عملي بالـ ر.ي" });
    if (article.notes.length > 0) list.push({ id: "sec-notes", label: "تنبيهات ونصائح مهمة" });
    if (article.commonErrors.length > 0) list.push({ id: "sec-errors", label: "الأخطاء الشائعة وحلها" });
    if (article.faqs.length > 0) list.push({ id: "sec-faqs", label: "أسئلة متكررة" });
    return list;
  }, [article]);

  // Scroll tracking bound explicitly to the center scroll container
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const handleScroll = () => {
      const maxScroll = container.scrollHeight - container.clientHeight;
      if (maxScroll <= 0) {
        setReadProgress(100);
      } else {
        setReadProgress(Math.min(100, Math.round((container.scrollTop / maxScroll) * 100)));
      }

      // Deterministic active-section calculation from scroll offset
      const offset = container.scrollTop + 96;
      let current = tocSections[0]?.id ?? "sec-goal";
      for (const sec of tocSections) {
        const el = document.getElementById(sec.id);
        if (el && el.offsetTop <= offset) {
          current = sec.id;
        }
      }
      setActiveSectionId(current);
    };

    handleScroll();
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => container.removeEventListener("scroll", handleScroll);
  }, [tocSections, article.slug]);

  const scrollToSection = useCallback((id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      setActiveSectionId(id);
      setMobileTocOpen(false);
    }
  }, []);

  const completedCount = Object.values(checkedSteps).filter(Boolean).length;
  const totalSteps = article.steps.length;
  const stepsPercent = totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0;

  function toggleStep(idx: number) {
    setCheckedSteps((prev) => {
      const next = { ...prev, [idx]: !prev[idx] };
      try {
        localStorage.setItem(`vortex_help_steps_${article.slug}`, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }

  function resetSteps() {
    setCheckedSteps({});
    try {
      localStorage.removeItem(`vortex_help_steps_${article.slug}`);
    } catch {
      // Ignore storage errors
    }
  }

  function handleCopyLink() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    }
  }

  return (
    <div dir="rtl" className="flex h-full min-h-0 w-full overflow-hidden bg-background">
      {/* Right Docs Navigation Rail (Pinned full height edge-to-edge in RTL) */}
      <aside className="hidden w-[290px] shrink-0 flex-col border-e border-border/70 lg:flex xl:w-[305px] print:hidden">
        <HelpDocsSidebar
          activeSlug={article.slug}
          activeChapterId={article.chapterId}
          onOpenGlobalSearch={() => setSearchOpen(true)}
        />
      </aside>

      {/* Mobile Chapters Drawer */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          side="right"
          className="flex w-[300px] flex-col overflow-hidden border-border/70 bg-card p-0 lg:hidden"
        >
          <HelpDocsSidebar
            activeSlug={article.slug}
            activeChapterId={article.chapterId}
            onOpenGlobalSearch={() => {
              setMobileNavOpen(false);
              setSearchOpen(true);
            }}
            onNavigate={() => setMobileNavOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* Center Independent Scrollable Documentation Workspace */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Flush Sub-Header Bar + Live Reading Progress */}
        <div className="relative z-20 shrink-0 border-b border-border/70 bg-background/95 backdrop-blur-sm print:hidden">
          <div className="flex h-11 items-center justify-between gap-2 px-3 sm:px-5 lg:px-8">
            {/* Right side: Mobile menu + Breadcrumbs */}
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border/80 bg-surface px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-surface-2 lg:hidden"
              >
                <Menu className="size-3.5" />
                <span>الفهرس</span>
              </button>

              <nav
                aria-label="مسار التنقل"
                className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
              >
                <Link
                  to="/help"
                  className="shrink-0 font-semibold text-primary hover:underline"
                >
                  مركز المساعدة
                </Link>
                <span aria-hidden className="shrink-0 text-border">/</span>
                <span className="hidden truncate sm:inline">
                  {String(chapter?.order ?? "").padStart(2, "0")}. {chapter?.title}
                </span>
                <span aria-hidden className="hidden shrink-0 text-border sm:inline">/</span>
                <span className="truncate font-semibold text-foreground">
                  {article.title.split("(")[0].trim()}
                </span>
              </nav>
            </div>

            {/* Left side: Action Strip */}
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMobileTocOpen((v) => !v)}
                aria-expanded={mobileTocOpen}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-border/80 bg-surface px-2 text-xs font-medium text-muted-foreground hover:text-foreground xl:hidden"
                title="محتويات هذه الصفحة"
              >
                <ListTree className="size-3.5" />
                <span className="hidden sm:inline">المحتويات</span>
              </button>

              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/80 bg-surface px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                title="بحث شامل (/)"
              >
                <Search className="size-3.5" />
                <span className="hidden md:inline">بحث</span>
                <kbd
                  dir="ltr"
                  className="hidden rounded border border-border/80 bg-card px-1 font-mono text-[10px] sm:inline"
                >
                  /
                </kbd>
              </button>

              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/80 bg-surface px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                title="نسخ رابط المقال"
              >
                {copiedLink ? (
                  <Check className="size-3.5 text-emerald-500" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                <span className="hidden sm:inline">{copiedLink ? "تم النسخ" : "نسخ"}</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/80 bg-surface px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                title="طباعة هذا الدليل"
              >
                <Printer className="size-3.5" />
                <span className="hidden md:inline">طباعة</span>
              </button>

              <div className="hidden items-center gap-1 border-s border-border/70 ps-1.5 sm:flex">
                {prevArticle ? (
                  <Link
                    to="/help/$slug"
                    params={{ slug: prevArticle.slug }}
                    title={`السابق: ${prevArticle.title}`}
                    aria-label={`السابق: ${prevArticle.title}`}
                    className="grid size-8 place-items-center rounded-md border border-border/80 bg-surface text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                  >
                    <ArrowRight className="size-3.5" />
                  </Link>
                ) : null}
                {nextArticle ? (
                  <Link
                    to="/help/$slug"
                    params={{ slug: nextArticle.slug }}
                    title={`التالي: ${nextArticle.title}`}
                    aria-label={`التالي: ${nextArticle.title}`}
                    className="grid size-8 place-items-center rounded-md border border-border/80 bg-surface text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                  >
                    <ArrowLeft className="size-3.5" />
                  </Link>
                ) : null}
              </div>
            </div>
          </div>

          {/* Mobile/Tablet Dropdown On-Page TOC */}
          {mobileTocOpen ? (
            <div className="border-t border-border/70 bg-surface/95 px-4 py-2.5 xl:hidden">
              <div className="flex flex-wrap gap-1.5">
                {tocSections.map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => scrollToSection(sec.id)}
                    className={cn(
                      "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                      activeSectionId === sec.id
                        ? "border-primary/40 bg-primary/10 font-bold text-primary"
                        : "border-border/70 bg-card text-muted-foreground",
                    )}
                  >
                    {sec.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Semantic Reading Progress Bar flush at bottom edge */}
          <progress
            value={readProgress}
            max={100}
            aria-label="نسبة التقدم في قراءة الدليل"
            className="block h-[2px] w-full appearance-none bg-transparent [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-primary [&::-webkit-progress-value]:transition-all [&::-webkit-progress-value]:duration-150"
          />
        </div>

        {/* Scrollable Editorial Article Body */}
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar print:overflow-visible"
        >
          <article className="mx-auto w-full max-w-[940px] space-y-8 px-4 py-6 sm:px-7 lg:px-10 lg:py-7 print:max-w-none print:p-0">
            {/* 1. Title & Unboxed Metadata + Direct Screen Buttons */}
            <header className="space-y-4 border-b border-border/70 pb-6">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-primary">
                  {chapter?.journeyStage ?? "دليل التشغيل"}
                </span>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Clock className="size-3.5" />
                  وقت القراءة: {article.readMinutes} دقائق
                </span>
                <span aria-hidden>·</span>
                <span>الأدوار: {article.roles.map((r) => ROLE_AR[r]).join("، ")}</span>
                <span aria-hidden>·</span>
                <span>الباقة: {PLAN_AR[article.planTier]}</span>
              </div>

              <h1 className="max-w-3xl text-2xl font-black leading-snug tracking-tight text-foreground sm:text-3xl">
                {article.title}
              </h1>
              <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                {article.shortSummary}
              </p>

              {article.appRoutes.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 pt-1 print:hidden">
                  {article.appRoutes.map((route, i) => {
                    const [pathPart, queryPart] = route.path.split("?");
                    const searchObj = queryPart
                      ? Object.fromEntries(new URLSearchParams(queryPart).entries())
                      : undefined;
                    return (
                      <Link
                        key={route.path}
                        to={pathPart as any}
                        search={searchObj as any}
                        className={cn(
                          "inline-flex h-9 items-center gap-2 rounded-lg px-4 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors",
                          i === 0
                            ? "bg-primary text-primary-foreground hover:opacity-95"
                            : "border border-border/80 bg-surface text-foreground hover:bg-surface-2",
                        )}
                      >
                        <span>{route.label}</span>
                        <ExternalLink className="size-3.5" />
                      </Link>
                    );
                  })}
                </div>
              ) : null}
            </header>

            {/* 2 & 3. Goal & When to Use */}
            <section
              id="sec-goal"
              className="scroll-mt-6 grid gap-5 rounded-xl border border-border/80 bg-surface/60 p-5 sm:grid-cols-2"
            >
              <div>
                <h2 className="mb-2 text-xs font-bold text-primary">الهدف من هذه الشاشة والعملية</h2>
                <p className="text-sm leading-relaxed text-foreground">{article.goal}</p>
              </div>
              <div className="border-t border-border/60 pt-4 sm:border-s sm:border-t-0 sm:ps-5 sm:pt-0">
                <h2 className="mb-2 text-xs font-bold text-foreground">متى تستخدمها؟</h2>
                <ul className="space-y-2 text-xs leading-relaxed text-muted-foreground">
                  {article.whenToUse.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            {/* 4. Prerequisites */}
            <section id="sec-prereqs" className="scroll-mt-6 space-y-3">
              <h2 className="text-base font-extrabold text-foreground">
                قبل أن تبدأ (المتطلبات المسبقة)
              </h2>
              <ul className="divide-y divide-border/60 rounded-xl border border-border/80 bg-card">
                {article.prerequisites.map((pre, i) => (
                  <li key={i} className="flex items-start gap-3 p-3.5 text-sm">
                    <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded border border-border bg-surface font-mono text-[11px] font-bold tabular-nums text-muted-foreground">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-foreground">{pre.label}</span>
                      {pre.detail ? (
                        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                          {pre.detail}
                        </p>
                      ) : null}
                      {pre.linkSlug ? (
                        <Link
                          to="/help/$slug"
                          params={{ slug: pre.linkSlug }}
                          className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                        >
                          <span>راجع الدليل المرتبط</span>
                          <ArrowLeft className="size-3" />
                        </Link>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {/* Optional Flow Diagram */}
            {article.flow ? (
              <div id="sec-flow" className="scroll-mt-6">
                <HelpCenterFlowDiagram flow={article.flow} />
              </div>
            ) : null}

            {/* Optional Comparison Matrix */}
            {article.comparison ? (
              <section id="sec-comparison" className="scroll-mt-6 space-y-3">
                <h2 className="text-base font-extrabold text-foreground">
                  {article.comparison.title}
                </h2>
                <div className="overflow-x-auto rounded-xl border border-border/80 bg-card">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border/80 bg-surface text-xs text-muted-foreground">
                        {article.comparison.headers.map((h) => (
                          <th key={h} className="p-3 text-start font-bold text-foreground">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {article.comparison.rows.map((row, idx) => (
                        <tr
                          key={idx}
                          className="border-b border-border/50 transition-colors last:border-0 hover:bg-surface/50"
                        >
                          {row.map((cell, ci) => (
                            <td
                              key={ci}
                              className={cn(
                                "p-3 text-xs leading-relaxed",
                                ci === 0 ? "font-bold text-foreground" : "text-muted-foreground",
                              )}
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {/* 5. Interactive Checkable Execution Steps */}
            <section id="sec-steps" className="scroll-mt-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-foreground">خطوات التنفيذ العملية</h2>
                  <p className="text-xs text-muted-foreground">
                    انقر على أي خطوة لتعليمها كمكتملة أثناء تطبيقك العملي (تُحفظ تلقائيًا في متصفحك)
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-bold tabular-nums text-primary">
                    {completedCount} / {totalSteps} مكتملة
                  </span>
                  {completedCount > 0 ? (
                    <button
                      type="button"
                      onClick={resetSteps}
                      className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-surface px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      <RotateCcw className="size-3" />
                      <span>إعادة ضبط</span>
                    </button>
                  ) : null}
                </div>
              </div>

              <ol className="space-y-2.5">
                {article.steps.map((step, idx) => {
                  const done = Boolean(checkedSteps[idx]);
                  return (
                    <li key={idx}>
                      <button
                        type="button"
                        onClick={() => toggleStep(idx)}
                        aria-pressed={done}
                        className={cn(
                          "flex w-full items-start gap-3.5 rounded-xl border p-4 text-start transition-colors",
                          done
                            ? "border-emerald-500/40 bg-emerald-500/6"
                            : "border-border/80 bg-card hover:border-primary/40 hover:bg-surface/40",
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 grid size-6 shrink-0 place-items-center rounded-md border font-mono text-xs font-bold tabular-nums transition-colors",
                            done
                              ? "border-emerald-500 bg-emerald-500 text-white"
                              : "border-border bg-surface text-foreground",
                          )}
                        >
                          {done ? <Check className="size-3.5" /> : idx + 1}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span
                              className={cn(
                                "text-sm font-bold",
                                done
                                  ? "text-emerald-700 dark:text-emerald-300"
                                  : "text-foreground",
                              )}
                            >
                              {step.title}
                            </span>
                            {step.shortcut ? (
                              <kbd
                                dir="ltr"
                                className="rounded border border-border/80 bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground"
                              >
                                {step.shortcut}
                              </kbd>
                            ) : null}
                          </div>
                          <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                            {step.detail}
                          </p>
                          {step.uiHint ? (
                            <p className="text-[11px] font-medium text-primary">
                              تلميح الواجهة: {step.uiHint}
                            </p>
                          ) : null}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>

            {/* 6. Post-Execution Impact Matrix */}
            <section id="sec-impacts" className="scroll-mt-6 space-y-3">
              <h2 className="text-base font-extrabold text-foreground">
                ماذا يحدث بعد الحفظ والاعتماد؟
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {article.impacts.accounting ? (
                  <div className="rounded-xl border border-border/80 bg-card p-4">
                    <p className="text-xs font-bold text-violet-600 dark:text-violet-400">
                      الأثر المحاسبي (اليومية والأستاذ)
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-foreground/90">
                      {article.impacts.accounting}
                    </p>
                  </div>
                ) : null}
                {article.impacts.inventory ? (
                  <div className="rounded-xl border border-border/80 bg-card p-4">
                    <p className="text-xs font-bold text-cyan-600 dark:text-cyan-400">
                      الأثر المخزني (الكميات والتكلفة)
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-foreground/90">
                      {article.impacts.inventory}
                    </p>
                  </div>
                ) : null}
                {article.impacts.partyOrTreasury ? (
                  <div className="rounded-xl border border-border/80 bg-card p-4">
                    <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      الذمم والخزينة (العملاء / الموردون / النقدية)
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-foreground/90">
                      {article.impacts.partyOrTreasury}
                    </p>
                  </div>
                ) : null}
                {article.impacts.reportsAndScreens?.length ? (
                  <div className="rounded-xl border border-border/80 bg-card p-4">
                    <p className="text-xs font-bold text-primary">الشاشات والتقارير المتأثرة</p>
                    <ul className="mt-1.5 space-y-1 text-xs text-foreground/90">
                      {article.impacts.reportsAndScreens.map((r) => (
                        <li key={r}>· {r}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </section>

            {/* 7. Practical Example in ر.ي */}
            <section
              id="sec-example"
              className="scroll-mt-6 rounded-xl border border-border/80 bg-surface/60 p-5"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-extrabold text-foreground">
                  مثال عملي بالأرقام — {article.example.businessName}
                </h2>
                <span className="font-mono text-xs font-bold text-muted-foreground">
                  العملة: ر.ي
                </span>
              </div>
              <p className="text-sm leading-relaxed text-foreground/90">
                {article.example.scenario}
              </p>

              {article.example.calculations?.length ? (
                <div className="mt-3.5 overflow-x-auto rounded-lg border border-border/80 bg-card">
                  <table className="w-full text-xs">
                    <tbody>
                      {article.example.calculations.map((calc) => (
                        <tr
                          key={calc.label}
                          className="border-b border-border/50 last:border-0"
                        >
                          <td className="p-2.5 font-medium text-muted-foreground">{calc.label}</td>
                          <td className="p-2.5 text-end font-mono font-bold tabular-nums text-foreground">
                            {calc.value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              <p className="mt-3.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                النتيجة النهائية: {article.example.outcome}
              </p>
            </section>

            {/* 8. Important Callout Notes */}
            {article.notes.length > 0 ? (
              <section id="sec-notes" className="scroll-mt-6 space-y-3">
                <h2 className="text-base font-extrabold text-foreground">تنبيهات ونصائح مهمة</h2>
                <div className="space-y-2.5">
                  {article.notes.map((note, idx) => {
                    const meta = CALLOUT_META[note.type];
                    const Icon = meta.icon;
                    return (
                      <div key={idx} className={cn("rounded-xl border p-4", meta.boxClass)}>
                        <div className="flex items-start gap-2.5">
                          <Icon className={cn("mt-0.5 size-4 shrink-0", meta.textClass)} />
                          <div className="space-y-0.5">
                            <p className={cn("text-xs font-bold", meta.textClass)}>
                              {note.title ?? meta.label}
                            </p>
                            <p className="text-xs leading-relaxed text-foreground/90 sm:text-sm">
                              {note.text}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* 9. Common Errors & Immediate Fixes */}
            {article.commonErrors.length > 0 ? (
              <section id="sec-errors" className="scroll-mt-6 space-y-3">
                <h2 className="flex items-center gap-2 text-base font-extrabold text-foreground">
                  <AlertOctagon className="size-4 text-rose-500" />
                  <span>أخطاء شائعة وكيفية حلها فورًا</span>
                </h2>
                <div className="overflow-x-auto rounded-xl border border-border/80 bg-card">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/80 bg-surface text-muted-foreground">
                        <th className="p-3 text-start font-bold text-foreground">
                          المشكلة / الرسالة
                        </th>
                        <th className="p-3 text-start font-bold text-foreground">السبب المحتمل</th>
                        <th className="p-3 text-start font-bold text-foreground">الحل الفوري</th>
                      </tr>
                    </thead>
                    <tbody>
                      {article.commonErrors.map((err, i) => (
                        <tr
                          key={i}
                          className="border-b border-border/50 transition-colors last:border-0 hover:bg-surface/40"
                        >
                          <td className="p-3 font-bold text-rose-600 dark:text-rose-400">
                            {err.error}
                          </td>
                          <td className="p-3 text-muted-foreground">{err.cause}</td>
                          <td className="p-3 font-medium text-foreground">{err.solution}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {/* 10. Expandable FAQs */}
            {article.faqs.length > 0 ? (
              <section id="sec-faqs" className="scroll-mt-6 space-y-3">
                <h2 className="text-base font-extrabold text-foreground">أسئلة متكررة</h2>
                <div className="divide-y divide-border/60 rounded-xl border border-border/80 bg-card">
                  {article.faqs.map((faq, idx) => {
                    const open = openFaqIdx === idx;
                    return (
                      <div key={idx} className="p-4">
                        <button
                          type="button"
                          onClick={() => setOpenFaqIdx(open ? null : idx)}
                          aria-expanded={open}
                          className="flex w-full items-center justify-between gap-2 text-start text-xs font-bold text-foreground sm:text-sm"
                        >
                          <span>{faq.q}</span>
                          <ChevronDown
                            className={cn(
                              "size-4 shrink-0 text-muted-foreground transition-transform",
                              open && "rotate-180",
                            )}
                          />
                        </button>
                        {open ? (
                          <p className="mt-2 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                            {faq.a}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* 11. Previous / Next Journey Footer */}
            <footer className="grid gap-3 border-t border-border/70 pt-6 sm:grid-cols-2 print:hidden">
              {prevArticle ? (
                <Link
                  to="/help/$slug"
                  params={{ slug: prevArticle.slug }}
                  className="group flex items-center gap-3 rounded-xl border border-border/80 bg-card p-4 transition-colors hover:border-primary/40"
                >
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                  <div className="min-w-0">
                    <p className="text-[11px] text-muted-foreground">الدليل السابق</p>
                    <p className="truncate text-xs font-bold text-foreground group-hover:text-primary">
                      {prevArticle.title}
                    </p>
                  </div>
                </Link>
              ) : (
                <div />
              )}

              {nextArticle ? (
                <Link
                  to="/help/$slug"
                  params={{ slug: nextArticle.slug }}
                  className="group flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/6 p-4 text-start transition-colors hover:border-primary"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-primary">
                      الخطوة التالية في رحلتك
                    </p>
                    <p className="truncate text-xs font-bold text-foreground">
                      {nextArticle.title}
                    </p>
                    {article.nextStep?.reason ? (
                      <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                        {article.nextStep.reason}
                      </p>
                    ) : null}
                  </div>
                  <ArrowLeft className="size-4 shrink-0 text-primary transition-transform group-hover:-translate-x-0.5" />
                </Link>
              ) : null}
            </footer>
          </article>
        </div>
      </div>

      {/* Left Sticky On-Page TOC & Screen Quick Launcher Rail (xl+) */}
      <aside className="hidden w-[240px] shrink-0 flex-col border-s border-border/70 bg-card/30 xl:flex 2xl:w-[260px] print:hidden">
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 custom-scrollbar">
          {/* TOC Track */}
          <div>
            <p className="mb-2.5 text-[11px] font-bold text-muted-foreground">
              محتويات هذه الصفحة
            </p>
            <ul className="space-y-0.5 border-s border-border/80">
              {tocSections.map((sec) => {
                const active = activeSectionId === sec.id;
                return (
                  <li key={sec.id}>
                    <a
                      href={`#${sec.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        scrollToSection(sec.id);
                      }}
                      className={cn(
                        "-ms-px block border-s-2 py-1.5 ps-3 text-xs leading-snug transition-colors",
                        active
                          ? "border-primary font-bold text-primary"
                          : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                      )}
                    >
                      {sec.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Live Steps Progress inside Rail */}
          <div className="border-t border-border/70 pt-4">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-bold text-foreground">تقدم التنفيذ</span>
              <span className="font-mono font-bold tabular-nums text-primary">
                {completedCount}/{totalSteps}
              </span>
            </div>
            <progress
              value={stepsPercent}
              max={100}
              aria-label="نسبة إنجاز الخطوات العملية"
              className="block h-1.5 w-full appearance-none overflow-hidden rounded-full bg-surface-2 [&::-moz-progress-bar]:bg-emerald-500 [&::-webkit-progress-bar]:bg-surface-2 [&::-webkit-progress-value]:bg-emerald-500 [&::-webkit-progress-value]:transition-all"
            />
          </div>

          {/* Quick Screen Links inside Left Rail */}
          {article.appRoutes.length > 0 ? (
            <div className="space-y-2 border-t border-border/70 pt-4">
              <p className="text-[11px] font-bold text-muted-foreground">افتح الشاشة مباشرة</p>
              <div className="space-y-1.5">
                {article.appRoutes.map((route) => {
                  const [pathPart, queryPart] = route.path.split("?");
                  const searchObj = queryPart
                    ? Object.fromEntries(new URLSearchParams(queryPart).entries())
                    : undefined;
                  return (
                    <Link
                      key={route.path}
                      to={pathPart as any}
                      search={searchObj as any}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-2 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary"
                    >
                      <span className="truncate">{route.label}</span>
                      <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
                    </Link>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Scroll-to-Top Control */}
          {readProgress > 12 ? (
            <div className="border-t border-border/70 pt-4">
              <button
                type="button"
                onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-surface px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowUp className="size-3.5" />
                <span>العودة إلى الأعلى</span>
              </button>
            </div>
          ) : null}

          {/* Quiet Keyboard Shortcut Legend */}
          <div className="border-t border-border/70 pt-4 text-[11px] text-muted-foreground">
            <div className="flex items-center justify-between py-0.5">
              <span>بحث فوري في الدليل</span>
              <kbd dir="ltr" className="rounded border border-border bg-surface px-1.5 font-mono">
                /
              </kbd>
            </div>
            <div className="flex items-center justify-between py-0.5">
              <span>دليل الشاشة الحالية</span>
              <kbd dir="ltr" className="rounded border border-border bg-surface px-1.5 font-mono">
                F1
              </kbd>
            </div>
          </div>
        </div>
      </aside>

      <HelpCenterSearchModal open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
