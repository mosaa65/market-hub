"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { splitAmountAndCurrency, formatCount } from "@/lib/format";
import { formatSystemNumber } from "@/lib/format-preferences";
import { AutoFitText } from "@/components/ui/auto-fit-text";
import { useAnimatedNumericText } from "@/hooks/use-count-up";
import { useI18n } from "@/lib/i18n";

export interface VortexMetricCardProps {
  title?: string;
  label?: string;
  value: string | number;
  subtitle?: string;
  description?: string;
  icon?: React.ReactNode | React.ComponentType<{ className?: string }>;
  iconClassName?: string;
  tone?: "default" | "warning" | "success" | "danger" | "info" | string;
  variant?: "default" | "warning" | "success" | "danger" | "info" | string;
  trend?: {
    value: string | number;
    direction?: "up" | "down" | "neutral";
    isPositive?: boolean;
    label?: string;
  };
  highlight?: boolean;
  /**
   * التحكم في رمز العملة:
   * - نص صريح: يعرض رمز العملة المحدد (مثل "ر.ي" أو "$").
   * - false أو null: يمنع إظهار رمز العملة تماماً (للأعداد والكميات).
   * - true: يفرض إظهار رمز العملة للشركة.
   */
  currency?: string | boolean | null;
  /**
   * نوع القيمة: "currency" (مالية) | "count" (أعداد عناصر) | "quantity" (كميات) | "percentage" | "text"
   */
  type?: "currency" | "count" | "quantity" | "percentage" | "text";
  isCurrency?: boolean;
  badge?: string;
  /** حالة تحميل: تُشوب القيمة وتُخفتها بدلاً من عرضها نصياً. */
  loading?: boolean;
  gradient?: string;
  /**
   * تحريك الرقم تصاعديًا (count-up) بدل الوميض: عند التحميل يبقى الرقم الحالي
   * هادئًا بلا شريط تحميل، وعند وصول البيانات يرتفع بنعومة إلى القيمة الجديدة.
   * مفعّل افتراضيًا لكل البطاقات؛ مرّر `false` لإيقافه في بطاقة بعينها.
   */
  animateValue?: boolean;
  /** خلفية متدرجة خفيفة بلون النغمة (tone) مع هالة زخرفية. */
  tinted?: boolean;
  className?: string;
  onClick?: () => void;
}

const tintStyles: Record<string, { card: string; glow: string }> = {
  warning: { card: "from-amber-500/[0.07] border-amber-500/20", glow: "bg-amber-500/15" },
  success: { card: "from-emerald-500/[0.07] border-emerald-500/20", glow: "bg-emerald-500/15" },
  danger: { card: "from-rose-500/[0.07] border-rose-500/20", glow: "bg-rose-500/15" },
  info: { card: "from-sky-500/[0.07] border-sky-500/20", glow: "bg-sky-500/15" },
  default: { card: "from-primary/[0.07] border-primary/20", glow: "bg-primary/15" },
};

const toneStyles: Record<string, string> = {
  warning: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20",
  success: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20",
  danger: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20",
  info: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20",
  default: "bg-primary/10 text-primary",
};

/** الكلمات المفتاحية الدالة على أعداد وكميات لا ترتبط بعملة */
const COUNT_KEYWORDS = [
  "عملاء",
  "عميل",
  "موردين",
  "مورد",
  "أصناف",
  "صنف",
  "منتجات",
  "منتج",
  "موظف",
  "مستخدم",
  "فواتير",
  "دفعة",
  "دفعات",
  "صالح",
  "قريب",
  "منتهي",
  "منتهية",
  "نشط",
  "نشطة",
  "غير نشط",
  "افتراضي",
  "إضافات",
  "خصومات",
  "نتائج",
  "حركة",
  "حركات",
  "تنبيه",
  "تنبيهات",
  "تشغيل",
  "مستودع",
  "تصنيف",
  "إشعارات",
  "سجلات",
  "حركات",
  "كيس",
  "أكياس",
  "شوال",
  "كجم",
  "طن",
  "bag",
  "sack",
  "customer",
  "supplier",
  "product",
  "item",
  "user",
  "employee",
  "invoice",
  "batch",
  "valid",
  "soon",
  "expired",
  "active",
  "inactive",
  "default",
  "addition",
  "deduction",
  "result",
  "movement",
  "alert",
  "notification",
  "batch",
  "warehouse",
  "category",
  "notification",
  "count",
  "total customers",
  "total suppliers",
  "total products",
];

export function VortexMetricCard({
  title,
  label,
  value,
  subtitle,
  description,
  icon,
  iconClassName,
  tone,
  variant,
  trend,
  highlight = false,
  currency,
  type,
  isCurrency,
  badge,
  loading = false,
  gradient: _gradient,
  animateValue = true,
  tinted = false,
  className,
  onClick,
}: VortexMetricCardProps) {
  const { currencySymbol } = useCompanyCurrency();
  const { dir } = useI18n();
  const isClickable = Boolean(onClick);
  const displayTitle = title ?? label ?? "";
  const displaySubtitle = subtitle ?? description;
  const appliedTone = tone ?? variant;
  const resolvedIconClass =
    iconClassName || (appliedTone && toneStyles[appliedTone]) || "bg-primary/10 text-primary";

  // استنتاج هل القيمة مالية أم عددية
  const shouldShowCurrency = (() => {
    if (currency === false || currency === null || currency === "") return false;
    if (isCurrency === false) return false;
    if (type === "count" || type === "quantity" || type === "percentage" || type === "text")
      return false;
    if (typeof currency === "string" && currency.length > 0) return true;
    if (isCurrency === true || type === "currency") return true;

    // فحص تلقائي بناءً على العنوان إذا كان مجهولاً
    const lowerTitle = displayTitle.toLowerCase();
    const isCountByTitle = COUNT_KEYWORDS.some((kw) => lowerTitle.includes(kw));
    if (isCountByTitle && typeof value === "number") {
      return false;
    }

    // إذا كانت القيمة نصاً يحتوي على رمز العملة
    if (
      typeof value === "string" &&
      /(?:ر\.?ي|ر\.?س|د\.?إ|د\.?ك|د\.?ب|ر\.?ع|ر\.?ق|د\.?أ|ج\.?م|ريال|\b(?:YER|SAR|USD|EUR|GBP|AED|KWD|QAR|OMR|BHD|JOD|EGP)\b|\$|€|£)/i.test(
        value,
      )
    ) {
      return true;
    }

    // افتراضياً للأرقام البحتة غير المعرفة بنوع مالي: لا نعرض عملة إن كانت عنواناً دالاً على عدد
    return !isCountByTitle;
  })();

  // استخراج القيمة ورمز العملة لمنع التكرار (مثلاً "100 ر.ي ر.ي")
  let displayValue: string;
  let finalCurrencySymbol: string | null = null;

  if (typeof value === "number") {
    if (!shouldShowCurrency) {
      displayValue = formatCount(value);
      finalCurrencySymbol = null;
    } else {
      // Do not use an Arabic browser locale here: digit style is controlled by
      // Settings and `formatSystemNumber` is the single formatter that honours it.
      // بلا `decimals`: تُعرض الكسور الحقيقية كاملة (حتى 9 منازل) ولا تُقص إلى منزلتين.
      displayValue = formatSystemNumber(value);
      finalCurrencySymbol = typeof currency === "string" ? currency : currencySymbol;
    }
  } else {
    // قيمة نصية: فحص ما إذا كانت تحتوي بالفعل على رمز العملة
    const parsed = splitAmountAndCurrency(
      value,
      typeof currency === "string" ? currency : currencySymbol,
    );
    if (!shouldShowCurrency) {
      displayValue = parsed.amount;
      finalCurrencySymbol = null;
    } else {
      displayValue = parsed.amount;
      finalCurrencySymbol =
        parsed.currency || (typeof currency === "string" ? currency : currencySymbol);
    }
  }

  // حركة العدّاد الموحدة (نفس بطاقات الكشوفات) تعمل افتراضيًا على كل بطاقات النظام:
  // للأرقام وللنصوص المنسّقة مسبقًا. أثناء التحميل يبقى آخر رقم ظاهرًا ويخفت قليلًا
  // بدل شريط التحميل، ثم يرتفع بنعومة إلى القيمة الجديدة.
  const animated = useAnimatedNumericText(displayValue, {
    enabled: animateValue && type !== "text",
    paused: loading,
  });
  const animating = animated.active;
  displayValue = animated.text;
  const showShimmer = loading && !animating;
  const tint = tinted ? (tintStyles[appliedTone ?? "default"] ?? tintStyles.default) : null;

  return (
    <div
      onClick={onClick}
      role={isClickable ? "button" : undefined}
      tabIndex={isClickable ? 0 : undefined}
      onKeyDown={(event) => {
        if (!isClickable || event.target !== event.currentTarget || event.repeat) return;
        if (event.key === "Enter") {
          event.preventDefault();
          onClick?.();
        } else if (event.key === " ") {
          event.preventDefault();
        }
      }}
      onKeyUp={(event) => {
        if (!isClickable || event.target !== event.currentTarget || event.key !== " ") return;
        event.preventDefault();
        onClick?.();
      }}
      className={cn(
        "group relative overflow-hidden rounded-2xl sm:rounded-3xl border bg-card p-3 sm:p-5 transition-all duration-200",
        highlight
          ? "border-primary/40 bg-gradient-to-br from-primary/5 via-card to-card shadow-lg shadow-primary/5"
          : tint
            ? cn("bg-gradient-to-br via-card to-card shadow-sm hover:shadow-md", tint.card)
            : "border-border/70 shadow-sm hover:border-border hover:shadow-md",
        isClickable &&
          "cursor-pointer active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
        className,
      )}
    >
      {tint && (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute -end-8 -top-10 size-28 rounded-full blur-2xl transition-opacity duration-300 group-hover:opacity-100 opacity-70",
            tint.glow,
          )}
        />
      )}
      <div className="relative flex items-start justify-between gap-2 sm:gap-3">
        <div className="min-w-0 flex-1 space-y-0.5 sm:space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] sm:text-xs font-semibold text-muted-foreground truncate">
              {displayTitle}
            </span>
            {badge && (
              <span className="rounded-full bg-primary/15 px-1.5 py-0.2 sm:px-2 sm:py-0.5 text-[9px] sm:text-[10px] font-bold text-primary">
                {badge}
              </span>
            )}
          </div>
          <div dir={dir} className="flex min-w-0 items-baseline gap-1 pt-0.5">
            {showShimmer ? (
              <span className="shimmer h-6 w-16 rounded-md bg-surface-3/70 sm:h-8 sm:w-24" />
            ) : (
              // المبلغ يظهر كاملًا دائمًا: يتصغّر الخط تلقائيًا بدل قصّ الأرقام والكسور.
              <AutoFitText
                dir="ltr"
                className={cn(
                  "text-base sm:text-2xl font-black tracking-tight text-foreground font-mono tabular-nums",
                  animating && "transition-opacity duration-300",
                  animating && loading && "opacity-45",
                )}
              >
                {displayValue}
              </AutoFitText>
            )}
            {finalCurrencySymbol && !showShimmer && (
              <span className="text-[10px] sm:text-xs font-bold text-muted-foreground shrink-0">
                {finalCurrencySymbol}
              </span>
            )}
          </div>
        </div>

        {icon && (
          <div
            className={cn(
              "grid size-8 sm:size-11 shrink-0 place-items-center rounded-xl sm:rounded-2xl shadow-sm transition-transform duration-200 group-hover:scale-105",
              resolvedIconClass,
            )}
          >
            {React.isValidElement(icon)
              ? React.cloneElement(icon as React.ReactElement<{ className?: string }>, {
                  className: cn("size-4 sm:size-5", (icon.props as any)?.className),
                })
              : typeof icon === "function" ||
                  (typeof icon === "object" && icon !== null && "$$typeof" in icon)
                ? React.createElement(
                    icon as unknown as React.ComponentType<{ className?: string }>,
                    {
                      className: "size-4 sm:size-5",
                    },
                  )
                : (icon as React.ReactNode)}
          </div>
        )}
      </div>

      {(displaySubtitle || trend) && (
        <div className="relative mt-2 sm:mt-3 flex items-center justify-between text-xs pt-1.5 sm:pt-2 border-t border-border/40 gap-1">
          {trend ? (
            (() => {
              // الأيقونة تتبع الاتجاه، واللون يتبع الدلالة (isPositive) إن وُجدت.
              const dir =
                trend.direction ??
                (trend.isPositive === true
                  ? "up"
                  : trend.isPositive === false
                    ? "down"
                    : "neutral");
              const good = dir === "neutral" ? null : (trend.isPositive ?? dir === "up");
              return (
                <div
                  className={cn(
                    "flex items-center gap-0.5 sm:gap-1 font-bold text-[10px] sm:text-[11px] shrink-0",
                    good === true
                      ? "text-emerald-600 dark:text-emerald-400"
                      : good === false
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-muted-foreground",
                  )}
                >
                  {dir === "up" && <TrendingUp className="size-3 sm:size-3.5" />}
                  {dir === "down" && <TrendingDown className="size-3 sm:size-3.5" />}
                  {dir === "neutral" && <Minus className="size-3 sm:size-3.5" />}
                  <span>{trend.value}</span>
                  {trend.label && (
                    <span className="hidden sm:inline font-normal text-muted-foreground">
                      ({trend.label})
                    </span>
                  )}
                </div>
              );
            })()
          ) : (
            <div />
          )}

          {subtitle && (
            <span className="text-[10px] sm:text-[11px] text-muted-foreground font-medium truncate">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
