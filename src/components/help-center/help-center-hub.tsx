import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  BookOpen,
  Briefcase,
  Calculator,
  Clock,
  Compass,
  Crown,
  Factory,
  Keyboard,
  Layers,
  LifeBuoy,
  Package,
  Search,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  Store,
  Truck,
  Users,
  Wallet,
  Wheat,
} from "lucide-react";
import {
  ALL_HELP_ARTICLES,
  HELP_CHAPTERS,
  ROLE_ONBOARDING_PATHS,
  getArticlesForChapter,
  getHelpArticle,
  searchHelpArticles,
  type HelpAccentTone,
} from "@/lib/help-center";
import { useAuth } from "@/lib/auth";
import type { TenantRole } from "@/lib/route-access";
import { cn } from "@/lib/utils";
import { HelpCenterSearchModal } from "./help-center-search-modal";

const CHAPTER_ICONS: Record<string, typeof BookOpen> = {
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

const TONE_ICON_STYLES: Record<HelpAccentTone, string> = {
  sapphire: "bg-primary/12 text-primary border-primary/25",
  teal: "bg-teal-500/12 text-teal-600 dark:text-teal-400 border-teal-500/25",
  cyan: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 border-cyan-500/25",
  emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25",
  amber: "bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/25",
  violet: "bg-violet-500/12 text-violet-600 dark:text-violet-400 border-violet-500/25",
  orange: "bg-orange-500/12 text-orange-600 dark:text-orange-400 border-orange-500/25",
  indigo: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 border-indigo-500/25",
  rose: "bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/25",
};

const ROLE_ICON: Record<TenantRole, typeof Crown> = {
  owner: Crown,
  manager: ShieldCheck,
  accountant: Briefcase,
  cashier: ShoppingCart,
  warehouse: Package,
};

const ROLE_LABELS_AR: Record<TenantRole, string> = {
  owner: "المالك",
  manager: "المدير والمشرف",
  accountant: "المحاسب",
  cashier: "الكاشير",
  warehouse: "أمين المستودع",
};

const KEY_COMPARISONS = [
  {
    id: "sales",
    tabLabel: "نقطة البيع مقابل فاتورة المبيعات",
    slug: "pos-vs-sales-invoice",
    leftTitle: "نقطة البيع السريعة (/pos)",
    rightTitle: "فاتورة المبيعات الرسمية (/sales-invoice/new)",
    rows: [
      { criteria: "الجمهور والاستخدام", left: "الزبون العابر في الصالة أو الكاونتر", right: "المبيعات الآجلة، الجملة، والشركات" },
      { criteria: "الباركود والسرعة", left: "دخول فوري للماسح + اختصار F9 للترحيل", right: "اختيار مستودع وتاريخ استحقاق وسداد جزئي" },
      { criteria: "فحص حد الائتمان", left: "التحصيل نقدي/بطاقة/مقسم فوري", right: "يفحص رصيد وحد الائتمان للعميل آليًا" },
    ],
  },
  {
    id: "procurement",
    tabLabel: "الشراء السريع مقابل فاتورة الشراء",
    slug: "purchase-pos-vs-invoice",
    leftTitle: "نقطة المشتريات السريعة (/purchase-pos)",
    rightTitle: "فاتورة المشتريات الرسمية (/purchase-invoice)",
    rows: [
      { criteria: "مصاريف الشحن والتخليص", left: "مناسبة للفواتير المباشرة الخفيفة", right: "تحمّل مصاريف النقل والجمارك على تكلفة الوحدة" },
      { criteria: "سداد المورد والآجل", left: "إدخال سريع وفوري", right: "دفع كامل أو جزئي أو آجل وتفصيل دفعات الصلاحية" },
    ],
  },
  {
    id: "production",
    tabLabel: "التصنيع الذاتي مقابل طحن الأمانات",
    slug: "production-vs-milling",
    leftTitle: "التصنيع الذاتي (/production)",
    rightTitle: "طحن أمانات العملاء (/milling)",
    rows: [
      { criteria: "ملكية الخام والنواتج", left: "مملوكة للشركة وتدخل مخزون البيع", right: "أمانة للعميل ولا تدخل أصول مخزون الشركة" },
      { criteria: "الإيراد والتكلفة", left: "يحول الخام + 5251–5253 + المصاريف لتكلفة المنتج التام", right: "فاتورة أجر خدمة الطحن + ديزل وعمالة تشغيل" },
    ],
  },
  {
    id: "hr",
    tabLabel: "الوضع الأساسي مقابل المتقدم في الموارد البشرية",
    slug: "hr-basic-vs-advanced",
    leftTitle: "الوضع الأساسي المبسط (Basic)",
    rightTitle: "الوضع المتقدم المؤسسي (Advanced)",
    rows: [
      { criteria: "الشاشات والعمل", left: "الموظفون + سندات الرواتب الفردية SAL/ADV/BON/DED", right: "+ الحضور CSV، الورديات، الإجازات، العُهد، وربط GL الـ 12" },
      { criteria: "حفظ التبديل", left: "افتراضي لكل متصفح جديد", right: "محفوظ محليًا (hr_complexity_mode) لكل جهاز من /hr/settings" },
    ],
  },
] as const;

export function HelpCenterHub() {
  const { roles } = useAuth();
  const primaryRole: TenantRole = useMemo(() => {
    const first = roles?.[0] as TenantRole | undefined;
    return first && first in ROLE_LABELS_AR ? first : "owner";
  }, [roles]);

  const [selectedRole, setSelectedRole] = useState<TenantRole>(primaryRole);
  const [searchOpen, setSearchOpen] = useState(false);
  const [inlineQuery, setInlineQuery] = useState("");
  const [activeCompTab, setActiveCompTab] = useState<string>("sales");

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

  const searchResults = useMemo(() => {
    if (!inlineQuery.trim()) return [];
    return searchHelpArticles(inlineQuery);
  }, [inlineQuery]);

  const activeRolePath =
    ROLE_ONBOARDING_PATHS.find((p) => p.role === selectedRole) ?? ROLE_ONBOARDING_PATHS[0];
  const activeComp =
    KEY_COMPARISONS.find((c) => c.id === activeCompTab) ?? KEY_COMPARISONS[0];

  const totalReadMinutes = useMemo(
    () => ALL_HELP_ARTICLES.reduce((acc, a) => acc + a.readMinutes, 0),
    [],
  );

  return (
    <div dir="rtl" className="mx-auto max-w-6xl space-y-8 px-3 py-4 sm:px-6 sm:py-6">
      {/* 1. Header & Focused Search */}
      <section className="rounded-2xl border border-border/80 bg-card p-5 sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
              <span className="font-semibold text-primary">مركز المساعدة الرسمي لنظام Vortex ERP</span>
              <span aria-hidden>·</span>
              <span className="tabular-nums">{HELP_CHAPTERS.length} محورًا</span>
              <span aria-hidden>·</span>
              <span className="tabular-nums">{ALL_HELP_ARTICLES.length} دليلًا عمليًا</span>
              <span aria-hidden>·</span>
              <span className="tabular-nums">{totalReadMinutes} دقيقة قراءة إجمالية</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">
              كيف نساعدك في تشغيل أعمالك على Vortex ERP؟
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              مرجع تفاعلي مرتّب حسب رحلة العمل اليومية: من إعداد المنشأة لأول مرة حتى نقطة البيع،
              المستودعات، التصنيع، أمانات المطحنة، الرواتب، والإقفال السنوي بأمثلة عملية بالـ ر.ي.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              to="/help/$slug"
              params={{ slug: "what-is-vortex-erp" }}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-95"
            >
              <BookOpen className="size-4" />
              <span>ابدأ رحلة التعلّم خطوة بخطوة</span>
            </Link>
            <Link
              to="/help/$slug"
              params={{ slug: "troubleshooting-reference" }}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-border/80 bg-surface px-4 text-xs font-semibold text-foreground transition-colors hover:bg-surface-2"
            >
              <LifeBuoy className="size-4 text-rose-500" />
              <span>حلول الأخطاء السريعة</span>
            </Link>
          </div>
        </div>

        {/* Search Input + Quick Open Modal Trigger */}
        <div className="mt-6 space-y-3">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute start-3.5 size-4.5 text-muted-foreground" />
            <input
              type="text"
              value={inlineQuery}
              onChange={(e) => setInlineQuery(e.target.value)}
              placeholder="ابحث مباشرة: مثلاً «إقفال ديسمبر»، «نقطة البيع F9»، «حد الائتمان»، «أمانات»، «مرتجع»..."
              className="h-11 w-full rounded-xl border border-border bg-surface ps-10 pe-28 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="absolute end-2 inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/80 bg-card px-2.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              <Keyboard className="size-3.5" />
              <span>بحث متقدم (/)</span>
            </button>
          </div>

          {!inlineQuery.trim() ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>اقتراحات سريعة:</span>
              {["pos-cashier-journey", "fiscal-periods-and-year-close", "milling-step1-intake", "hr-basic-vs-advanced"].map(
                (slug) => {
                  const art = getHelpArticle(slug);
                  if (!art) return null;
                  return (
                    <Link
                      key={slug}
                      to="/help/$slug"
                      params={{ slug }}
                      className="rounded-md border border-border/70 bg-surface px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/5"
                    >
                      {art.title.split("(")[0].trim()}
                    </Link>
                  );
                },
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-border/80 bg-surface p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  نتائج البحث الفوري ({searchResults.length})
                </span>
                <button
                  type="button"
                  onClick={() => setInlineQuery("")}
                  className="text-muted-foreground hover:text-foreground"
                >
                  إغلاق النتائج
                </button>
              </div>
              {searchResults.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  لا توجد نتائج مطابقة لـ «{inlineQuery}» — جرّب كلمة أقصر أو افتح البحث المتقدم.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {searchResults.slice(0, 8).map((res) => (
                    <Link
                      key={res.article.slug}
                      to="/help/$slug"
                      params={{ slug: res.article.slug }}
                      className="group flex items-start justify-between gap-2 rounded-lg border border-border/70 bg-card p-3 transition-colors hover:border-primary/50"
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-primary">
                          {res.chapter.order}. {res.chapter.title}
                        </p>
                        <p className="mt-0.5 truncate text-xs font-bold text-foreground group-hover:text-primary">
                          {res.article.title}
                        </p>
                        <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                          {res.article.shortSummary}
                        </p>
                      </div>
                      <ArrowLeft className="mt-1 size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 2. Role Onboarding Selector */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-extrabold text-foreground">ابدأ حسب دورك الوظيفي</h2>
            <p className="text-xs text-muted-foreground">
              اختر وظيفتك لعرض مسار الإتقان المقترح ومختصر شاشاتك اليومية بالترتيب الصحيح.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-border/70 bg-surface p-1">
            {ROLE_ONBOARDING_PATHS.map((rp) => {
              const Icon = ROLE_ICON[rp.role];
              const isSelected = rp.role === selectedRole;
              return (
                <button
                  key={rp.role}
                  type="button"
                  onClick={() => setSelectedRole(rp.role)}
                  aria-pressed={isSelected}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                    isSelected
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  <span>{ROLE_LABELS_AR[rp.role]}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-border/80 bg-card p-4 sm:p-5">
          <div className="mb-4 flex flex-col gap-1 border-b border-border/60 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-base font-bold text-foreground">{activeRolePath.title}</h3>
              <p className="text-xs text-muted-foreground">{activeRolePath.summary}</p>
            </div>
            <span className="shrink-0 text-xs font-semibold text-primary">
              {activeRolePath.recommendedSlugs.length} خطوات أساسية
            </span>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {activeRolePath.recommendedSlugs.map((slug, idx) => {
              const art = getHelpArticle(slug);
              if (!art) return null;
              return (
                <Link
                  key={slug}
                  to="/help/$slug"
                  params={{ slug }}
                  className="group flex items-start gap-3 rounded-lg border border-border/70 bg-surface p-3 transition-colors hover:border-primary/40 hover:bg-surface-2/60"
                >
                  <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary/12 font-mono text-xs font-bold tabular-nums text-primary">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-1 text-xs font-bold text-foreground group-hover:text-primary">
                      {art.title}
                    </p>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                      {art.shortSummary}
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Interactive Architecture Decision Switcher */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-extrabold text-foreground">
              أهم 4 مقارنات لاختيار الشاشة الصحيحة
            </h2>
            <p className="text-xs text-muted-foreground">
              لا تخمّن أي شاشة تستخدم؛ قارن الفروق التشغيلية والمحاسبية قبل بدء المعاملة.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {KEY_COMPARISONS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setActiveCompTab(c.id)}
                aria-pressed={activeCompTab === c.id}
                className={cn(
                  "rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                  activeCompTab === c.id
                    ? "border-primary bg-primary/12 text-primary"
                    : "border-border/70 bg-surface text-muted-foreground hover:text-foreground",
                )}
              >
                {c.tabLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-border/80 bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/80 bg-surface text-xs text-muted-foreground">
                  <th className="p-3 text-start font-semibold">وجه المقارنة</th>
                  <th className="p-3 text-start font-semibold text-foreground">
                    {activeComp.leftTitle}
                  </th>
                  <th className="p-3 text-start font-semibold text-foreground">
                    {activeComp.rightTitle}
                  </th>
                </tr>
              </thead>
              <tbody>
                {activeComp.rows.map((row) => (
                  <tr key={row.criteria} className="border-b border-border/50 last:border-0">
                    <td className="p-3 text-xs font-bold text-foreground">{row.criteria}</td>
                    <td className="p-3 text-xs text-muted-foreground">{row.left}</td>
                    <td className="p-3 text-xs text-muted-foreground">{row.right}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-border/60 bg-surface px-4 py-2.5">
            <span className="text-xs text-muted-foreground">
              تريد أمثلة حسابية بالـ ر.ي وجدول الفروق الكامل؟
            </span>
            <Link
              to="/help/$slug"
              params={{ slug: activeComp.slug }}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline"
            >
              <span>اقرأ الدليل الكامل للمقارنة</span>
              <ArrowLeft className="size-3.5" />
            </Link>
          </div>
        </div>
      </section>

      {/* 4. All 13 Business-Journey Chapters Grid */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-extrabold text-foreground">
            محاور الدليل الشامل ({HELP_CHAPTERS.length} محورًا حسب رحلة العمل)
          </h2>
          <p className="text-xs text-muted-foreground">
            تصفح كافة أدلة Vortex ERP مرتّبة منطقيًا من البداية وحتى التقارير والإقفال السنوي.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {HELP_CHAPTERS.map((chapter) => {
            const articles = getArticlesForChapter(chapter.id);
            const Icon = CHAPTER_ICONS[chapter.id] ?? BookOpen;
            const mins = articles.reduce((s, a) => s + a.readMinutes, 0);

            return (
              <div
                key={chapter.id}
                className="flex flex-col justify-between rounded-xl border border-border/80 bg-card p-4 transition-colors hover:border-primary/40"
              >
                <div>
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-lg border",
                          TONE_ICON_STYLES[chapter.accentTone],
                        )}
                      >
                        <Icon className="size-4.5" />
                      </span>
                      <div>
                        <p className="text-[11px] font-semibold text-muted-foreground">
                          المحور {chapter.order} · {chapter.journeyStage}
                        </p>
                        <h3 className="text-sm font-extrabold leading-snug text-foreground">
                          {chapter.title}
                        </h3>
                      </div>
                    </div>
                  </div>

                  <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
                    {chapter.description}
                  </p>

                  <ul className="space-y-1 border-t border-border/50 pt-3">
                    {articles.slice(0, 4).map((article) => (
                      <li key={article.slug}>
                        <Link
                          to="/help/$slug"
                          params={{ slug: article.slug }}
                          className="group flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs text-foreground/90 transition-colors hover:bg-surface-2 hover:text-primary"
                        >
                          <span className="truncate">{article.title.split("(")[0].trim()}</span>
                          <ArrowLeft className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                        </Link>
                      </li>
                    ))}
                    {articles.length > 4 ? (
                      <li className="px-2 pt-0.5 text-[11px] font-medium text-muted-foreground">
                        + {articles.length - 4} أدلة إضافية في هذا المحور
                      </li>
                    ) : null}
                  </ul>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="size-3" />
                    {articles.length} مقالات · {mins} د
                  </span>
                  {articles[0] ? (
                    <Link
                      to="/help/$slug"
                      params={{ slug: articles[0].slug }}
                      className="inline-flex items-center gap-1 font-bold text-primary hover:underline"
                    >
                      <span>فتح المحور</span>
                      <ArrowLeft className="size-3" />
                    </Link>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <HelpCenterSearchModal open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
