import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Boxes,
  Check,
  Factory,
  FileText,
  HandCoins,
  Languages,
  Landmark,
  PackageCheck,
  Receipt,
  ScanBarcode,
  ShoppingCart,
  Sparkles,
  Truck,
  Users,
  Warehouse,
  type LucideProps,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * شاشة الترحيب الافتتاحية — تظهر مرة واحدة عند أول تشغيل قبل تسجيل الدخول.
 *
 * شاشة كاملة (وليست نافذة منبثقة) تعرّف بالنظام في شرائح بسيطة بنقاط تنقّل،
 * بنصوص ثابتة فقط: لا تقرأ أي بيانات أو أرقام من قاعدة البيانات.
 */
const SEEN_KEY = "vortex_welcome_seen";

type Icon = ComponentType<LucideProps>;
type Text = { ar: string; en: string };
type Slide = {
  id: string;
  icon: Icon;
  orbit: Icon[];
  eyebrow: Text;
  title: Text;
  body: Text;
  points: Text[];
};

const SLIDES: Slide[] = [
  {
    id: "welcome",
    icon: Sparkles,
    orbit: [ShoppingCart, Users, Warehouse, BarChart3],
    eyebrow: { ar: "أهلاً بك", en: "Welcome" },
    title: { ar: "مرحباً بك في فورتكس", en: "Welcome to Vortex" },
    body: {
      ar: "منظومة سحابية متكاملة لإدارة نشاطك التجاري؛ من نقطة البيع إلى المخزون والحسابات والتقارير، في مكان واحد.",
      en: "One cloud system to run your whole business — from the point of sale to stock, accounts and reports.",
    },
    points: [
      { ar: "يعمل على الجوال والكمبيوتر", en: "Works on phone and desktop" },
      { ar: "عربي وإنجليزي بالكامل", en: "Fully Arabic and English" },
      { ar: "صلاحيات لكل مستخدم", en: "Permissions for every user" },
    ],
  },
  {
    id: "sales",
    icon: ShoppingCart,
    orbit: [ScanBarcode, Receipt, FileText],
    eyebrow: { ar: "المبيعات", en: "Sales" },
    title: { ar: "بِع بسرعة وبدقة", en: "Sell fast, sell right" },
    body: {
      ar: "نقطة بيع سريعة وفواتير مبيعات احترافية بالباركود والوحدات المتعددة، مع الطباعة والمرتجعات بخطوات قليلة.",
      en: "A fast point of sale and professional invoices with barcodes and multiple units, plus printing and returns in a few taps.",
    },
    points: [
      { ar: "نقطة بيع وفواتير نقد وآجل", en: "POS, cash and credit invoices" },
      { ar: "بحث بالباركود والاسم", en: "Search by barcode or name" },
      { ar: "طباعة ومرتجعات وخصومات", en: "Printing, returns and discounts" },
    ],
  },
  {
    id: "customers",
    icon: Users,
    orbit: [HandCoins, Receipt, FileText],
    eyebrow: { ar: "العملاء والحسابات", en: "Customers & accounts" },
    title: { ar: "أدِر عملاءك وديونك بوضوح", en: "Customers and debts, clearly" },
    body: {
      ar: "حساب لكل عميل يتابع ديونه ومدفوعاته، مع سندات القبض والصرف وكشوف حساب جاهزة للمشاركة.",
      en: "An account for every customer tracking debts and payments, with receipt and payment vouchers and shareable statements.",
    },
    points: [
      { ar: "متابعة الديون والأرصدة", en: "Track debts and balances" },
      { ar: "سندات قبض وصرف", en: "Receipt and payment vouchers" },
      { ar: "كشف حساب وتذكير بالسداد", en: "Statements and payment reminders" },
    ],
  },
  {
    id: "purchases",
    icon: Truck,
    orbit: [PackageCheck, Receipt, HandCoins],
    eyebrow: { ar: "المشتريات", en: "Purchases" },
    title: { ar: "مشترياتك وموردوك تحت السيطرة", en: "Purchases and suppliers in control" },
    body: {
      ar: "سجّل فواتير الشراء والتوريد، وتابع مستحقات الموردين ودفعاتهم، لتعرف دائماً ما لك وما عليك.",
      en: "Record purchase invoices and supplies, and follow supplier dues and payments — always know what you owe.",
    },
    points: [
      { ar: "فواتير شراء وتوريد", en: "Purchase and supply invoices" },
      { ar: "حسابات الموردين ومستحقاتهم", en: "Supplier accounts and dues" },
      { ar: "تحديث المخزون والتكلفة تلقائياً", en: "Stock and cost update automatically" },
    ],
  },
  {
    id: "inventory",
    icon: Boxes,
    orbit: [Warehouse, Factory, PackageCheck],
    eyebrow: { ar: "المخزون والإنتاج", en: "Stock & production" },
    title: { ar: "مخزونك في كل مستودع", en: "Your stock, in every warehouse" },
    body: {
      ar: "أصناف بوحدات متعددة، وتحويل بين المستودعات، وجرد وتسوية، وتشغيلات إنتاج تحسب تكلفة منتجاتك.",
      en: "Items with multiple units, warehouse transfers, counts and adjustments, and production runs that cost your products.",
    },
    points: [
      { ar: "مستودعات وتحويلات", en: "Warehouses and transfers" },
      { ar: "جرد وتسوية ورصيد افتتاحي", en: "Counts, adjustments, opening stock" },
      { ar: "تنبيهات النواقص", en: "Low-stock alerts" },
    ],
  },
  {
    id: "reports",
    icon: BarChart3,
    orbit: [Landmark, FileText, HandCoins],
    eyebrow: { ar: "الخزينة والتقارير", en: "Treasury & reports" },
    title: { ar: "قرارات أوضح بأرقام دقيقة", en: "Clearer decisions, exact numbers" },
    body: {
      ar: "صناديق وحسابات بنكية ومصروفات، وتقارير أرباح ومبيعات ومخزون تمنحك صورة كاملة عن نشاطك.",
      en: "Cash boxes, bank accounts and expenses, with profit, sales and stock reports for the full picture.",
    },
    points: [
      { ar: "صناديق وبنوك ومصروفات", en: "Cash, banks and expenses" },
      { ar: "تقارير أرباح ومبيعات", en: "Profit and sales reports" },
      { ar: "تصدير وطباعة", en: "Export and print" },
    ],
  },
];

export function VortexWelcomeOnboarding() {
  const { session, loading } = useAuth();
  const { dir, lang, setLang } = useI18n();
  const isAr = lang === "ar";
  const tx = (v: Text) => (isAr ? v.ar : v.en);

  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const touchX = useRef<number | null>(null);
  const last = SLIDES.length - 1;

  useEffect(() => {
    if (loading || session) {
      if (session) setOpen(false);
      return;
    }
    try {
      if (localStorage.getItem(SEEN_KEY) !== "true") setOpen(true);
    } catch {
      /* التخزين غير متاح: لا نعرض الترحيب */
    }
  }, [session, loading]);

  const finish = useCallback(() => {
    try {
      localStorage.setItem(SEEN_KEY, "true");
    } catch {
      /* ignore */
    }
    setOpen(false);
  }, []);

  const go = useCallback((next: number) => setIndex(Math.max(0, Math.min(last, next))), [last]);
  const next = useCallback(
    () => (index >= last ? finish() : go(index + 1)),
    [index, last, go, finish],
  );
  const prev = useCallback(() => go(index - 1), [index, go]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const forward = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
      const back = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
      if (e.key === forward) next();
      else if (e.key === back) prev();
      else if (e.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, dir, next, prev, finish]);

  if (!open) return null;

  const slide = SLIDES[index];
  const isLast = index === last;
  const NextArrow = dir === "rtl" ? ArrowLeft : ArrowRight;

  return (
    <div
      dir={dir}
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? "مرحباً بك في فورتكس" : "Welcome to Vortex"}
      className="welcome-screen fixed inset-0 z-[200] flex flex-col overflow-hidden bg-background text-foreground lg:flex-row"
      onTouchStart={(e) => (touchX.current = e.touches[0]?.clientX ?? null)}
      onTouchEnd={(e) => {
        const start = touchX.current;
        touchX.current = null;
        if (start == null) return;
        const dx = (e.changedTouches[0]?.clientX ?? start) - start;
        if (Math.abs(dx) < 50) return;
        const forward = dir === "rtl" ? dx > 0 : dx < 0;
        if (forward) next();
        else prev();
      }}
    >
      {/* الرسم — أعلى الشاشة في الجوال، ونصفها الجانبي في الشاشات الكبيرة */}
      <section
        aria-hidden
        className="welcome-art relative flex min-h-0 flex-[1.1] items-center justify-center overflow-hidden lg:flex-1"
      >
        <div key={slide.id} className="welcome-art-enter relative grid place-items-center">
          <span className="welcome-ring absolute size-[15rem] rounded-full sm:size-[19rem] lg:size-[24rem]" />
          <span className="welcome-ring absolute size-[10.5rem] rounded-full opacity-70 sm:size-[13rem] lg:size-[16.5rem]" />
          <div className="welcome-core relative grid size-24 place-items-center rounded-[2rem] text-primary-foreground sm:size-28 lg:size-36 lg:rounded-[2.5rem]">
            <slide.icon className="size-11 sm:size-12 lg:size-16" strokeWidth={1.6} />
          </div>
          {slide.orbit.map((O, i) => {
            const angle = (360 / slide.orbit.length) * i - 90 + 20;
            return (
              <span
                key={i}
                className="welcome-orbit absolute grid size-11 place-items-center rounded-2xl border border-border/60 bg-card text-primary shadow-sm sm:size-12 lg:size-14"
                style={{
                  transform: `rotate(${angle}deg) translate(var(--orbit-r)) rotate(${-angle}deg)`,
                  animationDelay: `${120 + i * 70}ms`,
                }}
              >
                <O className="size-5 lg:size-6" strokeWidth={1.8} />
              </span>
            );
          })}
        </div>
      </section>

      {/* المحتوى */}
      <section className="flex min-h-0 flex-1 flex-col lg:relative lg:max-w-[36rem] lg:flex-none lg:basis-[44%] lg:justify-center lg:border-s lg:border-border/60 xl:basis-[40%]">
        <header className="fixed inset-x-0 top-0 z-10 flex items-center justify-between gap-2 p-4 sm:p-6 lg:static lg:px-12 lg:pt-10">
          <div className="hidden items-center gap-2.5 lg:flex">
            <img
              src="/vortex-erp-mark.png"
              alt=""
              width={32}
              height={32}
              className="size-8 object-contain"
            />
            <span className="text-base font-extrabold tracking-tight">
              {isAr ? "فورتكس" : "Vortex"}
            </span>
          </div>
          <div className="ms-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLang(isAr ? "en" : "ar")}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border/70 bg-card/80 px-3 text-xs font-semibold text-muted-foreground backdrop-blur transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Languages className="size-4" aria-hidden />
              {isAr ? "EN" : "ع"}
            </button>
            {!isLast && (
              <button
                type="button"
                onClick={finish}
                className="inline-flex h-9 items-center rounded-full px-3.5 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {isAr ? "تخطّي" : "Skip"}
              </button>
            )}
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col px-6 pt-6 sm:px-10 lg:flex-none lg:px-12 lg:pt-4">
          <div key={slide.id} className="welcome-copy-enter mx-auto w-full max-w-md lg:mx-0">
            <p className="text-xs font-bold uppercase tracking-wider text-primary">
              {tx(slide.eyebrow)}
            </p>
            <h1 className="mt-2 text-[1.65rem] font-extrabold leading-tight tracking-tight sm:text-3xl lg:text-[2.35rem]">
              {tx(slide.title)}
            </h1>
            <p className="mt-3 text-[15px] leading-7 text-muted-foreground lg:text-base lg:leading-8">
              {tx(slide.body)}
            </p>
            <ul className="mt-5 space-y-2.5">
              {slide.points.map((p, i) => (
                <li
                  key={i}
                  className="flex items-center gap-2.5 text-sm font-medium text-foreground/90"
                >
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/12 text-primary">
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                  {tx(p)}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <footer className="mx-auto flex w-full max-w-md items-center justify-between gap-4 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5 sm:px-10 lg:mx-0 lg:max-w-none lg:px-12 lg:pb-12 lg:pt-10">
          <div
            className="flex items-center gap-1.5"
            role="tablist"
            aria-label={isAr ? "الشرائح" : "Slides"}
          >
            {SLIDES.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={`${i + 1} / ${SLIDES.length}`}
                onClick={() => go(i)}
                className={cn(
                  "h-2 rounded-full transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  i === index ? "w-6 bg-primary" : "w-2 bg-border hover:bg-muted-foreground/40",
                )}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={next}
            className={cn(
              "group inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-primary font-bold text-primary-foreground shadow-lg shadow-primary/25 transition-all duration-300 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              isLast ? "px-7 text-[15px]" : "w-12 sm:w-auto sm:px-6 sm:text-[15px]",
            )}
            aria-label={isLast ? undefined : isAr ? "التالي" : "Next"}
          >
            {isLast ? (
              isAr ? (
                "ابدأ الآن"
              ) : (
                "Get started"
              )
            ) : (
              <span className="hidden sm:inline">{isAr ? "التالي" : "Next"}</span>
            )}
            <NextArrow className="size-5 transition-transform group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5" />
          </button>
        </footer>
      </section>
    </div>
  );
}
