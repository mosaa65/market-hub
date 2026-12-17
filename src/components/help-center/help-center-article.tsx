import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Info,
  Lightbulb,
  Menu,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  HELP_CHAPTERS,
  getArticlesForChapter,
  getHelpChapter,
  getNextArticle,
  getPreviousArticle,
  type HelpArticle,
  type HelpCalloutTone,
} from "@/lib/help-center";
import type { TenantRole } from "@/lib/route-access";
import { cn } from "@/lib/utils";
import { HelpCenterFlowDiagram } from "./help-center-flow-diagram";
import { HelpCenterSearchModal } from "./help-center-search-modal";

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
    boxClass: "border-primary/25 bg-primary/8",
    textClass: "text-primary",
  },
  check: {
    label: "نقطة تحقق",
    icon: CheckCircle2,
    boxClass: "border-emerald-500/25 bg-emerald-500/8",
    textClass: "text-emerald-600 dark:text-emerald-400",
  },
  warning: {
    label: "انتبه",
    icon: AlertTriangle,
    boxClass: "border-amber-500/30 bg-amber-500/10",
    textClass: "text-amber-600 dark:text-amber-400",
  },
  danger: {
    label: "تحذير حرج",
    icon: ShieldAlert,
    boxClass: "border-rose-500/35 bg-rose-500/10",
    textClass: "text-rose-600 dark:text-rose-400",
  },
  note: {
    label: "معلومة مرجعية",
    icon: Info,
    boxClass: "border-border/80 bg-surface",
    textClass: "text-foreground",
  },
  best: {
    label: "أفضل ممارسة",
    icon: Sparkles,
    boxClass: "border-violet-500/25 bg-violet-500/8",
    textClass: "text-violet-600 dark:text-violet-400",
  },
};

export function HelpCenterArticleView({ article }: { article: HelpArticle }) {
  const chapter = getHelpChapter(article.chapterId);
  const prevArticle = getPreviousArticle(article);
  const nextArticle = getNextArticle(article);

  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [expandedChapterId, setExpandedChapterId] = useState<string>(article.chapterId);
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string>("sec-goal");

  // Reset per-article interactive checklist and expand matching chapter on navigation
  useEffect(() => {
    setExpandedChapterId(article.chapterId);
    setCheckedSteps({});
    setOpenFaqIdx(0);
    setMobileNavOpen(false);
  }, [article.slug, article.chapterId]);

  // Global "/" shortcut inside article to open Help Search Modal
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
    list.push({ id: "sec-steps", label: "خطوات التنفيذ التفاعلية" });
    list.push({ id: "sec-impacts", label: "الأثر المحاسبي والمخزني" });
    list.push({ id: "sec-example", label: "مثال عملي بالـ ر.ي" });
    if (article.notes.length > 0) list.push({ id: "sec-notes", label: "تنبيهات ونصائح مهمة" });
    if (article.commonErrors.length > 0) list.push({ id: "sec-errors", label: "الأخطاء الشائعة وحلها" });
    if (article.faqs.length > 0) list.push({ id: "sec-faqs", label: "أسئلة متكررة" });
    return list;
  }, [article]);

  // Track visible section on scroll for sticky TOC highlight
  useEffect(() => {
    const sections = tocSections
      .map((s) => document.getElementById(s.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting);
        if (visible?.target.id) setActiveSectionId(visible.target.id);
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0.05 },
    );
    for (const el of sections) observer.observe(el);
    return () => observer.disconnect();
  }, [tocSections, article.slug]);

  const completedCount = Object.values(checkedSteps).filter(Boolean).length;
  const totalSteps = article.steps.length;

  function toggleStep(idx: number) {
    setCheckedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }));
  }

  function handleCopyLink() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    }
  }

  const chapterTreeContent = (
    <div className="space-y-1.5">
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <Link
          to="/help"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline"
        >
          <BookOpen className="size-3.5" />
          <span>كل المحاور ({HELP_CHAPTERS.length})</span>
        </Link>
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-surface px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          <Search className="size-3" />
          <span>بحث (/)</span>
        </button>
      </div>

      {HELP_CHAPTERS.map((ch) => {
        const isOpen = expandedChapterId === ch.id;
        const chArticles = getArticlesForChapter(ch.id);
        return (
          <div key={ch.id} className="rounded-lg">
            <button
              type="button"
              onClick={() => setExpandedChapterId(isOpen ? "" : ch.id)}
              aria-expanded={isOpen}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-start text-xs font-bold transition-colors",
                ch.id === article.chapterId
                  ? "bg-primary/10 text-primary"
                  : "text-foreground/85 hover:bg-surface-2",
              )}
            >
              <span className="truncate">
                {ch.order}. {ch.title}
              </span>
              <ChevronDown
                className={cn("size-3.5 shrink-0 transition-transform", isOpen && "rotate-180")}
              />
            </button>
            {isOpen ? (
              <ul className="mt-1 space-y-0.5 ps-3 border-s border-border/70 ms-3">
                {chArticles.map((item) => {
                  const active = item.slug === article.slug;
                  return (
                    <li key={item.slug}>
                      <Link
                        to="/help/$slug"
                        params={{ slug: item.slug }}
                        className={cn(
                          "block rounded-md px-2.5 py-1.5 text-xs transition-colors",
                          active
                            ? "bg-primary/12 font-bold text-primary"
                            : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                        )}
                      >
                        {item.title.split("(")[0].trim()}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        );
      })}
    </div>
  );

  return (
    <div dir="rtl" className="mx-auto max-w-[1380px] px-3 py-4 sm:px-5 lg:py-6">
      {/* Mobile Top Bar for Chapter Drawer */}
      <div className="mb-3 flex items-center justify-between gap-2 lg:hidden print:hidden">
        <button
          type="button"
          onClick={() => setMobileNavOpen((x) => !x)}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border/80 bg-card px-3 text-xs font-semibold text-foreground"
        >
          <Menu className="size-4" />
          <span>فهرس المحاور</span>
        </button>
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border/80 bg-card px-3 text-xs font-semibold text-muted-foreground"
        >
          <Search className="size-4" />
          <span>بحث سريع</span>
        </button>
      </div>

      {mobileNavOpen ? (
        <div className="mb-4 rounded-xl border border-border bg-card p-3 lg:hidden print:hidden">
          {chapterTreeContent}
        </div>
      ) : null}

      {/* 3-Column Documentation Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_210px]">
        {/* Right Rail (in RTL): Chapter Navigation Tree */}
        <aside className="hidden lg:block print:hidden">
          <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-xl border border-border/80 bg-card p-3 custom-scrollbar">
            {chapterTreeContent}
          </div>
        </aside>

        {/* Center Canvas: Official Article Content */}
        <article className="min-w-0 space-y-6 rounded-2xl border border-border/80 bg-card p-5 sm:p-8 print:border-0 print:p-0">
          {/* Breadcrumbs + Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
            <nav aria-label="مسار التنقل" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <Link to="/help" className="font-semibold text-primary hover:underline">
                مركز المساعدة
              </Link>
              <span>/</span>
              <span>
                {chapter?.order}. {chapter?.title}
              </span>
            </nav>

            <div className="flex items-center gap-2 print:hidden">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 bg-surface px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {copiedLink ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                <span>{copiedLink ? "تم النسخ" : "نسخ الرابط"}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 bg-surface px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <Printer className="size-3.5" />
                <span>طباعة</span>
              </button>
            </div>
          </div>

          {/* 1. Title & Short Summary + Unboxed Metadata */}
          <header className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="size-3.5" />
                وقت القراءة: {article.readMinutes} دقائق
              </span>
              <span aria-hidden>·</span>
              <span>الأدوار: {article.roles.map((r) => ROLE_AR[r]).join("، ")}</span>
              <span aria-hidden>·</span>
              <span>الباقة: {PLAN_AR[article.planTier]}</span>
            </div>

            <h1 className="text-2xl font-black leading-tight text-foreground sm:text-3xl">
              {article.title}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
              {article.shortSummary}
            </p>

            {/* Live "Open Screen Now" Action Bar */}
            {article.appRoutes.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 pt-2 print:hidden">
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
                        "inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition-colors",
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

          {/* 2 & 3. Goal & When to use */}
          <section
            id="sec-goal"
            className="scroll-mt-24 grid gap-4 rounded-xl border border-border/70 bg-surface p-4 sm:grid-cols-2"
          >
            <div>
              <h2 className="mb-1.5 text-xs font-bold text-primary">الهدف من هذه الشاشة والعملية</h2>
              <p className="text-sm leading-relaxed text-foreground">{article.goal}</p>
            </div>
            <div>
              <h2 className="mb-1.5 text-xs font-bold text-foreground">متى تستخدمها؟</h2>
              <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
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
          <section id="sec-prereqs" className="scroll-mt-24 space-y-2.5">
            <h2 className="text-base font-extrabold text-foreground">قبل أن تبدأ (المتطلبات المسبقة)</h2>
            <div className="rounded-xl border border-border/70 bg-surface/60 p-4">
              <ul className="space-y-2 text-sm">
                {article.prerequisites.map((pre, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
                    <div className="min-w-0">
                      <span className="font-medium text-foreground">{pre.label}</span>
                      {pre.detail ? (
                        <p className="text-xs text-muted-foreground">{pre.detail}</p>
                      ) : null}
                      {pre.linkSlug ? (
                        <Link
                          to="/help/$slug"
                          params={{ slug: pre.linkSlug }}
                          className="ms-2 inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                        >
                          <span>راجع الدليل</span>
                          <ArrowLeft className="size-3" />
                        </Link>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* Optional Flow Diagram */}
          {article.flow ? (
            <div id="sec-flow" className="scroll-mt-24">
              <HelpCenterFlowDiagram flow={article.flow} />
            </div>
          ) : null}

          {/* Optional Comparison Matrix */}
          {article.comparison ? (
            <section id="sec-comparison" className="scroll-mt-24 space-y-2.5">
              <h2 className="text-base font-extrabold text-foreground">{article.comparison.title}</h2>
              <div className="overflow-x-auto rounded-xl border border-border/80">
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
                      <tr key={idx} className="border-b border-border/50 last:border-0">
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
          <section id="sec-steps" className="scroll-mt-24 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-foreground">
                خطوات التنفيذ العملية (انقر على الخطوة لتعليمها كمكتملة)
              </h2>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold tabular-nums text-primary">
                  {completedCount} / {totalSteps} مكتملة
                </span>
                {completedCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setCheckedSteps({})}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <RotateCcw className="size-3" />
                    <span>إعادة</span>
                  </button>
                ) : null}
              </div>
            </div>

            <ol className="space-y-2.5">
              {article.steps.map((step, idx) => {
                const done = Boolean(checkedSteps[idx]);
                return (
                  <li
                    key={idx}
                    onClick={() => toggleStep(idx)}
                    className={cn(
                      "cursor-pointer rounded-xl border p-4 transition-colors",
                      done
                        ? "border-emerald-500/40 bg-emerald-500/6"
                        : "border-border/80 bg-surface/50 hover:border-primary/40",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "mt-0.5 grid size-6 shrink-0 place-items-center rounded-md border font-mono text-xs font-bold tabular-nums transition-colors",
                          done
                            ? "border-emerald-500 bg-emerald-500 text-white"
                            : "border-border bg-card text-foreground",
                        )}
                      >
                        {done ? <Check className="size-3.5" /> : idx + 1}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p
                            className={cn(
                              "text-sm font-bold",
                              done ? "text-emerald-700 dark:text-emerald-300" : "text-foreground",
                            )}
                          >
                            {step.title}
                          </p>
                          {step.shortcut ? (
                            <kbd
                              dir="ltr"
                              className="rounded border border-border/80 bg-card px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground"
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
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          {/* 6. Post-Execution Impact Matrix */}
          <section id="sec-impacts" className="scroll-mt-24 space-y-2.5">
            <h2 className="text-base font-extrabold text-foreground">ماذا يحدث بعد الحفظ والاعتماد؟</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {article.impacts.accounting ? (
                <div className="rounded-xl border border-border/70 bg-surface p-3.5">
                  <p className="text-xs font-bold text-violet-600 dark:text-violet-400">
                    الأثر المحاسبي (اليومية والأستاذ)
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-foreground/90">
                    {article.impacts.accounting}
                  </p>
                </div>
              ) : null}
              {article.impacts.inventory ? (
                <div className="rounded-xl border border-border/70 bg-surface p-3.5">
                  <p className="text-xs font-bold text-cyan-600 dark:text-cyan-400">
                    الأثر المخزني (الكميات والتكلفة)
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-foreground/90">
                    {article.impacts.inventory}
                  </p>
                </div>
              ) : null}
              {article.impacts.partyOrTreasury ? (
                <div className="rounded-xl border border-border/70 bg-surface p-3.5">
                  <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    الذمم والخزينة (العملاء / الموردون / النقدية)
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-foreground/90">
                    {article.impacts.partyOrTreasury}
                  </p>
                </div>
              ) : null}
              {article.impacts.reportsAndScreens?.length ? (
                <div className="rounded-xl border border-border/70 bg-surface p-3.5">
                  <p className="text-xs font-bold text-primary">الشاشات والتقارير المتأثرة</p>
                  <ul className="mt-1 space-y-0.5 text-xs text-foreground/90">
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
            className="scroll-mt-24 rounded-xl border border-border/80 bg-surface p-4 sm:p-5"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-foreground">
                مثال عملي بالأرقام — {article.example.businessName}
              </h2>
              <span className="font-mono text-[11px] font-bold text-muted-foreground">ر.ي</span>
            </div>
            <p className="text-sm leading-relaxed text-foreground/90">{article.example.scenario}</p>

            {article.example.calculations?.length ? (
              <div className="mt-3 overflow-x-auto rounded-lg border border-border/70 bg-card">
                <table className="w-full text-xs">
                  <tbody>
                    {article.example.calculations.map((calc) => (
                      <tr key={calc.label} className="border-b border-border/50 last:border-0">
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

            <p className="mt-3 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              النتيجة النهائية: {article.example.outcome}
            </p>
          </section>

          {/* 8. Important Callout Notes */}
          {article.notes.length > 0 ? (
            <section id="sec-notes" className="scroll-mt-24 space-y-2.5">
              <h2 className="text-base font-extrabold text-foreground">تنبيهات ونصائح مهمة</h2>
              <div className="space-y-2.5">
                {article.notes.map((note, idx) => {
                  const meta = CALLOUT_META[note.type];
                  const Icon = meta.icon;
                  return (
                    <div
                      key={idx}
                      className={cn("rounded-xl border p-3.5", meta.boxClass)}
                    >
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
            <section id="sec-errors" className="scroll-mt-24 space-y-2.5">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-foreground">
                <AlertOctagon className="size-4 text-rose-500" />
                <span>أخطاء شائعة وكيفية حلها فورًا</span>
              </h2>
              <div className="overflow-x-auto rounded-xl border border-border/80">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/80 bg-surface text-muted-foreground">
                      <th className="p-3 text-start font-bold text-foreground">المشكلة / الرسالة</th>
                      <th className="p-3 text-start font-bold text-foreground">السبب المحتمل</th>
                      <th className="p-3 text-start font-bold text-foreground">الحل الفوري</th>
                    </tr>
                  </thead>
                  <tbody>
                    {article.commonErrors.map((err, i) => (
                      <tr key={i} className="border-b border-border/50 last:border-0">
                        <td className="p-3 font-bold text-rose-600 dark:text-rose-400">{err.error}</td>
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
            <section id="sec-faqs" className="scroll-mt-24 space-y-2.5">
              <h2 className="text-base font-extrabold text-foreground">أسئلة متكررة</h2>
              <div className="divide-y divide-border/60 rounded-xl border border-border/80">
                {article.faqs.map((faq, idx) => {
                  const open = openFaqIdx === idx;
                  return (
                    <div key={idx} className="p-3.5">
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
          <footer className="grid gap-3 border-t border-border/70 pt-5 sm:grid-cols-2 print:hidden">
            {prevArticle ? (
              <Link
                to="/help/$slug"
                params={{ slug: prevArticle.slug }}
                className="group flex items-center gap-3 rounded-xl border border-border/70 bg-surface p-3.5 transition-colors hover:border-primary/40"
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
                className="group flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/6 p-3.5 text-start transition-colors hover:border-primary"
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-primary">الخطوة التالية في رحلتك</p>
                  <p className="truncate text-xs font-bold text-foreground">{nextArticle.title}</p>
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

        {/* Left Rail (in RTL): Sticky On-Page TOC */}
        <aside className="hidden xl:block print:hidden">
          <div className="sticky top-20 rounded-xl border border-border/80 bg-card p-3.5">
            <p className="mb-2.5 text-[11px] font-bold text-muted-foreground">محتويات هذه الصفحة</p>
            <ul className="space-y-1">
              {tocSections.map((sec) => {
                const active = activeSectionId === sec.id;
                return (
                  <li key={sec.id}>
                    <a
                      href={`#${sec.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        document.getElementById(sec.id)?.scrollIntoView({ behavior: "smooth" });
                        setActiveSectionId(sec.id);
                      }}
                      className={cn(
                        "block rounded-md px-2 py-1 text-xs transition-colors",
                        active
                          ? "bg-primary/10 font-bold text-primary"
                          : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                      )}
                    >
                      {sec.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>
      </div>

      <HelpCenterSearchModal open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
